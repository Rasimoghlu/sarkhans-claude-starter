---
name: verify
description: 'Run the quality gate (typecheck, lint, tests, build) for every stack in the repo. `--changed` checks only what you changed and its tests; no flag runs everything. Required before saying a task is done.'
argument-hint: "[--changed]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/verify.mjs *), Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/verify.mjs)
---
# Verify

Arguments: $ARGUMENTS

1. Pick the scope:
   - **`--changed`** (while working and to finish a task): `node ${CLAUDE_PLUGIN_ROOT}/scripts/verify.mjs --changed`. Typecheck of the whole project (incremental, fast), lint and static analysis of the changed files, and only the tests related to the changed files plus new or changed tests. No build. A change to a project-wide file (package.json, tsconfig, go.mod, test config…) falls back to all checks automatically.
   - **Full** (no flag): `node ${CLAUDE_PLUGIN_ROOT}/scripts/verify.mjs`. Every check, the whole test suite and the build. Runs once in `/sarkhans-starter:open-pr` before commit and push, in `/sarkhans-starter:project-health`, or when the user asks for it. Don't run it after every edit.
   - The script detects every stack (package.json, go.mod, composer.json, pyproject/requirements and the other supported languages) and runs the checks whose tools exist in the project.
2. If a step fails:
   - Read the error, fix the **root cause** in the code.
   - Never "fix" by adding `any`, `@ts-ignore`, `eslint-disable`, `.skip`, or by deleting/loosening tests or lint rules.
   - Re-run the same scope until everything passes.
3. If a test step says no tests cover the changed code, write them (`testing.md`) — that's a missing test, not a pass.
4. If a check is skipped because a tool or script is missing (no tests, no PHPStan, no ruff, no `typecheck` script), tell the user and suggest adding it — don't install tools or edit project config without asking.
5. Report in one short block, with the scope:
   ```
   changed: node:typecheck ✅ | node:test (related) ✅ (12 passed) | go:test (changed packages) ✅
   ```
   If something could not be run, say exactly what and why. Never claim a step passed if you didn't see it pass.
