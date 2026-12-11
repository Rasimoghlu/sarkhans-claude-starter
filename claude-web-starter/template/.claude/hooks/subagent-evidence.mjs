import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readInput, loadConfig, block, ok, lastAssistantText } from "./lib.mjs";

const EVIDENCE_HEADING = /#{2,4}\s*(Evidence|Sübut|Subut)\b/i;

function starterAgents() {
  try {
    return new Set(readdirSync(join(dirname(fileURLToPath(import.meta.url)), "..", "agents")).map((file) => file.replace(/\.md$/, "")));
  } catch {
    return new Set();
  }
}

function agentType(input) {
  if (typeof input.agent_type === "string" && input.agent_type) return input.agent_type;
  try {
    return JSON.parse(readFileSync(String(input.agent_transcript_path).replace(/\.jsonl$/, ".meta.json"), "utf8")).agentType || "";
  } catch {
    return "";
  }
}

const input = await readInput();
const config = loadConfig();
if (!config.requireSubagentEvidence || input.stop_hook_active) ok();
if (!starterAgents().has(agentType(input).replace(/^[\w-]+:/, ""))) ok();

const text = lastAssistantText(input, "agent_transcript_path");
if (text === null || EVIDENCE_HEADING.test(text)) ok();

block(
  "subagent-evidence: your report has no evidence section. The main agent will verify every claim, so end your final message with:\n\n" +
    "### Evidence\n" +
    "- Files changed: <path — what changed> (or `none`)\n" +
    "- Files/lines relied on: <path:line — what it shows>\n" +
    "- Commands run: <command — exit code — key output line>\n" +
    "- Not verified / assumptions: <anything you could not confirm>\n\n" +
    "Only list what you actually did and saw. Never invent results.",
);
