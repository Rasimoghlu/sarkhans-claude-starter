import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { projectDir, run } from "../hooks/lib.mjs";

const IGNORED = /^(node_modules|vendor|\.venv|venv|\.next|dist|build|coverage)\//;
const PROJECT_WIDE = /(^|\/)(package\.json|tsconfig[^/]*\.json|go\.mod|go\.sum|composer\.json|pyproject\.toml|requirements[^/]*\.txt|setup\.py|Pipfile|(vitest|vite|jest)\.config\.[cm]?[jt]s|jest\.config\.json|phpunit\.xml(\.dist)?|pytest\.ini|setup\.cfg|tox\.ini|conftest\.py)$/;
const TEST_FILE = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|Test\.php$/;
const GENERIC_STEMS = new Set(["index", "main", "mod", "__init__", "init"]);
const MAX_RELATED_SHARE = 0.5;

function gitLines(args) {
  const result = run("git", args, { timeoutMs: 20_000 });
  return result.code === 0 ? result.out.split(/\r?\n/).filter(Boolean) : null;
}

function branchBase() {
  const head = gitLines(["rev-parse", "HEAD"])?.[0];
  for (const ref of ["origin/main", "origin/master", "main", "master"]) {
    const base = gitLines(["merge-base", "HEAD", ref])?.[0];
    if (base && base !== head) return base;
  }
  return null;
}

export function changedScope() {
  const tracked = gitLines(["diff", "HEAD", "--name-only"]);
  if (tracked === null) return { fullReason: "not a git repository" };
  const untracked = gitLines(["ls-files", "--others", "--exclude-standard"]) || [];
  let files = [...tracked, ...untracked];
  if (!files.length) {
    const base = branchBase();
    files = base ? gitLines(["diff", base, "--name-only"]) || [] : [];
  }
  files = [...new Set(files)].filter((file) => !IGNORED.test(file) && existsSync(join(projectDir, file)));
  const projectWide = files.find((file) => PROJECT_WIDE.test(file));
  if (projectWide) return { fullReason: `${projectWide} changed, so everything is checked` };
  return { files };
}

const isTestFile = (file) => TEST_FILE.test(file);

function stemOf(file) {
  const stem = basename(file, extname(file)).replace(/\.(test|spec)$/, "");
  return GENERIC_STEMS.has(stem) ? basename(dirname(file)) : stem;
}

function readSafe(file) {
  try {
    return readFileSync(join(projectDir, file), "utf8");
  } catch {
    return "";
  }
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function relatedTests(changed, extensions) {
  const ofLanguage = (file) => extensions.some((extension) => file.endsWith(extension));
  const allTests = (gitLines(["ls-files", "--cached", "--others", "--exclude-standard"]) || [])
    .filter((file) => isTestFile(file) && ofLanguage(file) && !IGNORED.test(file) && existsSync(join(projectDir, file)));
  const changedTests = changed.filter((file) => isTestFile(file) && ofLanguage(file));
  const stems = [...new Set(changed.filter((file) => !isTestFile(file) && ofLanguage(file)).map(stemOf))].filter((stem) => stem && stem !== ".");
  let tests = changedTests;
  if (stems.length) {
    const mentionsChangedCode = new RegExp(`\\b(${stems.map(escapeRegExp).join("|")})\\b`);
    const related = allTests.filter((file) => mentionsChangedCode.test(basename(file)) || mentionsChangedCode.test(readSafe(file)));
    tests = [...new Set([...changedTests, ...related])];
  }
  const mostOfSuite = allTests.length > 0 && tests.length / allTests.length > MAX_RELATED_SHARE;
  return { tests, mostOfSuite };
}

export function nodeTestRunner(pkg) {
  const script = pkg?.scripts?.test || "";
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies };
  if (/\bvitest\b/.test(script) || (deps.vitest && !/\bjest\b/.test(script))) return "vitest";
  if (/\bjest\b/.test(script) || deps.jest) return "jest";
  return null;
}

export function goPackages(files) {
  return [...new Set(files.filter((file) => file.endsWith(".go")).map((file) => (dirname(file) === "." ? "." : `./${dirname(file)}`)))];
}
