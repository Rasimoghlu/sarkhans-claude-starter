import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  projectDir, readPackageJson, readJson, readText, detectPackageManager, detectStacks,
  findTool, pythonInterpreter, runStack, containerFor, dockerSettings, tscIncrementalArgs,
} from "../hooks/lib.mjs";
import { detectOtherStacks } from "../hooks/stacks.mjs";
import { changedScope, relatedTests, nodeTestRunner, goPackages } from "./verify-scope.mjs";

const changedMode = process.argv.includes("--changed");
const quick = process.argv.includes("--quick") || changedMode;
const scope = changedMode ? changedScope() : { fullReason: "" };
const scoped = Array.isArray(scope.files);
const changedOf = (pattern) => (scoped ? scope.files.filter((file) => pattern.test(file)) : []);
if (scoped && !scope.files.length) {
  console.log("verify --changed: no changed files, nothing to check.");
  process.exit(0);
}
const stacks = detectStacks();
const steps = [];
const add = (stack, name, spec, args, { slow = false } = {}) => steps.push({ stack, name, spec, args, slow });
const skip = (stack, name, reason) => steps.push({ stack, name, reason });
const available = (stack, hostTool) => Boolean(hostTool || containerFor(stack));

const notes = [];
if (changedMode) {
  notes.push(scoped
    ? `Scope: --changed (${scope.files.length} changed file(s)): whole-project typecheck, other checks and tests only for the changed code, no build. The full run (\`verify.mjs\` without flags) belongs to /open-pr.`
    : `Scope: --changed fell back to the full checks (${scope.fullReason}); build skipped.`);
}

function requiredNodeMajor() {
  const fromFile = (readText(".nvmrc") || readText(".node-version")).trim().replace(/^v/, "");
  const fromEngines = String(readPackageJson()?.engines?.node || "");
  const source = fromFile || fromEngines;
  const major = source.match(/(\d+)/)?.[1];
  return major ? { major: Number(major), source: fromFile ? (readText(".nvmrc") ? ".nvmrc" : ".node-version") : "package.json engines" , raw: source } : null;
}

if (stacks.includes("node")) {
  const scripts = readPackageJson()?.scripts || {};
  const pm = findTool(detectPackageManager());
  const tsc = findTool("tsc", { localOnly: true });
  const required = requiredNodeMajor();
  const hostMajor = Number(process.versions.node.split(".")[0]);
  const hostMismatch = Boolean(required) && !new RegExp(`(^|[^\\d])${hostMajor}(\\D|$)`).test(required.raw) && !(/^>=?\s*\d+/.test(required.raw) && hostMajor >= required.major);
  const nodeContainer = containerFor("node");
  if (hostMismatch) {
    notes.push(nodeContainer
      ? `Node: host is v${process.versions.node}, project requires ${required.raw} (${required.source}) — node steps run in the "${nodeContainer.name}" container.`
      : `⚠️ Node: host is v${process.versions.node}, project requires ${required.raw} (${required.source}). Results can differ from CI. Use the required version (e.g. \`nvm use\`) or run inside a Node ${required.major} container.`);
  }
  const nodeSpec = { host: pm, container: detectPackageManager(), preferHost: !(hostMismatch && nodeContainer) };
  if (scripts.typecheck) add("node", "typecheck", nodeSpec, ["run", "typecheck"]);
  else if (tsc && existsSync(join(projectDir, "tsconfig.json"))) add("node", "typecheck", { host: tsc, container: null, preferHost: true }, ["--noEmit", ...tscIncrementalArgs()]);
  const changedScripts = changedOf(/\.[cm]?[jt]sx?$/);
  if (scoped) {
    const eslint = findTool("eslint", { localOnly: true });
    if (!changedScripts.length) skip("node", "lint", "no JS/TS files changed");
    else if (eslint) add("node", "lint (changed files)", { host: eslint, container: null, preferHost: true }, changedScripts);
    else skip("node", "lint", "no local eslint");
  } else if (scripts.lint) add("node", "lint", nodeSpec, ["run", "lint"]);
  const hasTestScript = Boolean(scripts.test) && !/no test specified/.test(scripts.test);
  const runner = nodeTestRunner(readPackageJson());
  const runnerBin = scoped && runner && findTool(runner, { localOnly: true });
  if (!hasTestScript) skip("node", "test", "no test script");
  else if (scoped && !changedScripts.length) skip("node", "test", "no JS/TS files changed");
  else if (runnerBin) {
    const args = runner === "vitest" ? ["related", "--run", "--passWithNoTests", ...changedScripts] : ["--findRelatedTests", ...changedScripts, "--passWithNoTests"];
    add("node", "test (related)", { host: runnerBin, container: null, preferHost: true }, args);
  } else {
    if (scoped) notes.push("Node: no local vitest/jest to pick related tests, so the whole test script runs.");
    add("node", "test", nodeSpec, ["run", "test"]);
  }
  if (scripts.build) add("node", "build", nodeSpec, ["run", "build"], { slow: true });
}

if (stacks.includes("go")) {
  const go = findTool("go");
  if (!available("go", go)) skip("go", "all", "go not installed on host and no running container");
  else {
    const spec = { host: go, container: "go" };
    const packages = scoped ? goPackages(scope.files) : ["./..."];
    add("go", "build", spec, ["build", "./..."]);
    if (!packages.length) skip("go", "vet, lint, test", "no Go files changed");
    else {
      add("go", "vet", spec, ["vet", ...packages]);
      const lint = findTool("golangci-lint");
      if (lint || containerFor("go")) add("go", "golangci-lint", { host: lint, container: "golangci-lint", preferHost: true }, ["run", ...(scoped ? packages : [])]);
      else skip("go", "golangci-lint", "not installed");
      add("go", scoped ? "test (changed packages)" : "test", spec, ["test", ...packages]);
    }
  }
}

if (stacks.includes("php")) {
  const hostPhp = findTool("php");
  const viaHost = (bin) => (hostPhp ? bin : null);
  if (!available("php", hostPhp)) skip("php", "all", "php not installed on host and no running container");
  else {
    const composerScripts = readJson("composer.json")?.scripts || {};
    const phpstan = findTool("phpstan", { localOnly: true });
    const pint = findTool("pint", { localOnly: true });
    const fixer = findTool("php-cs-fixer", { localOnly: true });
    const pest = findTool("pest", { localOnly: true });
    const phpunit = findTool("phpunit", { localOnly: true });
    const changedPhp = changedOf(/\.php$/).filter((file) => !file.endsWith(".blade.php"));
    const phpFiles = scoped ? changedPhp : [];
    if (scoped && !changedPhp.length) skip("php", "all", "no PHP files changed");
    else {
      if (pint) add("php", "style", { host: viaHost(pint), container: "vendor/bin/pint" }, ["--test", ...phpFiles]);
      else if (fixer) add("php", "style", { host: viaHost(fixer), container: "vendor/bin/php-cs-fixer" }, ["fix", "--dry-run", "--diff", ...phpFiles]);
      if (phpstan) add("php", "phpstan", { host: viaHost(phpstan), container: "vendor/bin/phpstan" }, ["analyse", "--no-progress", "--memory-limit=1G", ...phpFiles]);
      else skip("php", "static analysis", "phpstan not installed");
      const related = scoped ? relatedTests(changedPhp, [".php"]) : null;
      const testNames = related && !related.mostOfSuite ? related.tests.map((file) => file.split("/").pop().replace(/\.php$/, "")) : [];
      const filter = testNames.length ? ["--filter", testNames.join("|")] : [];
      const label = filter.length ? "test (related)" : "test";
      if (related && !related.mostOfSuite && !related.tests.length) skip("php", "test", "no tests mention the changed code — add tests for it");
      else if (existsSync(join(projectDir, "artisan"))) add("php", label, { host: hostPhp, container: "php" }, ["artisan", "test", ...filter]);
      else if (composerScripts.test) add("php", label, { host: findTool("composer"), container: "composer" }, ["test", ...(filter.length ? ["--", ...filter] : [])]);
      else if (pest) add("php", label, { host: viaHost(pest), container: "vendor/bin/pest" }, filter);
      else if (phpunit) add("php", label, { host: viaHost(phpunit), container: "vendor/bin/phpunit" }, filter);
      else skip("php", "test", "no pest/phpunit");
    }
  }
}

if (stacks.includes("python")) {
  const python = pythonInterpreter();
  if (!available("python", python)) skip("python", "all", "python not installed on host and no running container");
  else {
    const pySpec = { host: python, container: "python" };
    const ruff = findTool("ruff");
    const black = findTool("black");
    const pyproject = readText("pyproject.toml");
    const changedPy = changedOf(/\.py$/);
    const targets = scoped ? changedPy : ["."];
    if (scoped && !changedPy.length) skip("python", "all", "no Python files changed");
    else {
      if (ruff || containerFor("python")) {
        add("python", "ruff check", { host: ruff, container: "ruff", preferHost: true }, ["check", ...targets]);
        add("python", "format", { host: ruff, container: "ruff", preferHost: true }, ["format", "--check", ...targets]);
      } else if (black) add("python", "format", { host: black, container: "black", preferHost: true }, ["--check", ...targets]);
      if (/\[tool\.mypy\]/.test(pyproject) || existsSync(join(projectDir, "mypy.ini"))) add("python", "mypy", { host: findTool("mypy"), container: "mypy" }, targets);
      if (existsSync(join(projectDir, "manage.py"))) add("python", "django check", pySpec, ["manage.py", "check"]);
      const hasTests = existsSync(join(projectDir, "tests")) || readdirSync(projectDir).some((f) => /^test_.*\.py$/.test(f)) || /pytest/.test(pyproject);
      const related = scoped ? relatedTests(changedPy, [".py"]) : null;
      if (!hasTests) skip("python", "pytest", "no tests found");
      else if (related && !related.mostOfSuite && !related.tests.length) skip("python", "pytest", "no tests mention the changed code — add tests for it");
      else if (related && !related.mostOfSuite) add("python", "pytest (related)", pySpec, ["-m", "pytest", "-q", ...related.tests]);
      else add("python", "pytest", pySpec, ["-m", "pytest", "-q"]);
    }
  }
}

const otherStacks = detectOtherStacks(projectDir);
if (changedMode && otherStacks.length) notes.push(`${otherStacks.map((other) => other.label).join(", ")}: no per-file test selection, so these run their usual checks and tests.`);
for (const other of otherStacks) {
  if (!other.commands.length) skip(other.id, "all", other.skipReason || "no build or test setup found");
  for (const command of other.commands) {
    const host = /[\\/]/.test(command.tool) ? command.tool : findTool(command.tool);
    if (!host) skip(other.id, command.name, `${command.tool} not installed`);
    else if (command.requires && !findTool(command.requires)) skip(other.id, command.name, `${command.requires} not installed`);
    else add(other.id, command.name, { host, container: null, preferHost: true }, command.args, { slow: command.slow && !changedMode });
  }
}
const allStacks = [...stacks, ...otherStacks.map((other) => other.id)];

if (!allStacks.length) {
  console.log("verify: no build or test toolchain detected in this project, so there is nothing to run automatically.\nCheck the change by reading and running it yourself, and say in the report that no automated checks exist.");
  process.exit(0);
}

const docker = dockerSettings();
if (docker) {
  const declared = Object.entries(docker.services || {}).filter(([stack]) => stacks.includes(stack));
  const down = declared.filter(([stack]) => !containerFor(stack)).map(([, s]) => s.name);
  if (down.length) console.log(`note: docker services not running (${down.join(", ")}) — using host tools where available. Start them with: docker compose up -d`);
}

const results = [];
let failed = false;
for (const step of steps) {
  const label = `${step.stack}:${step.name}`;
  if (step.reason) {
    results.push(`${label} ⏭️ ${step.reason}`);
    continue;
  }
  if (step.slow && (quick || failed)) {
    results.push(`${label} ⏭️ ${quick ? "skipped (--quick)" : "skipped (earlier step failed)"}`);
    continue;
  }
  process.stdout.write(`\n▶ ${label}: ${step.args.join(" ")}\n`);
  const started = Date.now();
  const r = runStack(step.stack, step.spec, step.args, { timeoutMs: 15 * 60 * 1000, env: { CI: "1", FORCE_COLOR: "0" } });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const where = r.where && r.where !== "host" ? ` [${r.where}]` : "";
  if (r.skipped) {
    results.push(`${label} ⏭️ tool not available`);
  } else if (r.code === 0) {
    const summary = /test|pytest/.test(step.name) ? r.out.match(/(\d+\s+(tests?\s+)?passed[^\n]*|ok\s+\S+.*|OK \(\d+ tests?[^)]*\)|Tests:\s+\d+[^\n]*)/i)?.[1] ?? "" : "";
    results.push(`${label} ✅${where} ${summary ? `(${summary.trim().slice(0, 60)}) ` : ""}${secs}s`);
  } else {
    failed = true;
    const lines = r.out.trim().split(/\r?\n/);
    process.stdout.write((lines.length > 80 ? ["...", ...lines.slice(-80)] : lines).join("\n") + "\n");
    results.push(`${label} ❌${where} (exit ${r.timedOut ? "timeout" : r.code}) ${secs}s`);
  }
}

console.log(`\n==== VERIFY SUMMARY (${allStacks.join(", ")}) ====\n${results.join("\n")}${notes.length ? `\n\n${notes.join("\n")}` : ""}`);
process.exit(failed ? 1 : 0);
