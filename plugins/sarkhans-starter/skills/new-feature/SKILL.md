---
name: new-feature
description: 'Build a feature, page, form, module or CRUD flow end to end: verify facts, plan, data, server, UI, tests, verify, third-eye report.'
argument-hint: "[feature description]"
---
# New feature workflow

Feature request: $ARGUMENTS

Size it first. One area and a few files → do it yourself, step by step. Several areas (data + server + UI) or many files → run it inside `/sarkhans-starter:orchestrate`: steps 1–3 feed the `architect`, step 4 becomes specialist slices, step 5 is supervision + `reviewer`.

## 1. Understand — no code yet
- Restate the feature in 2–3 sentences and list acceptance criteria.
- Find related code: start from `.claude/PROJECT_MAP.md`, then open only the files this feature touches — similar features, existing components/partials, validation schemas, services, repositories, config module, tests. Don't scan the whole project.
- If anything is ambiguous (who can access it, error behaviour, empty states), ask now — max 3 focused questions.

## 2. Verify facts — never guess
- Check installed versions (package.json / go.mod / composer.json / pyproject or requirements) for every library you will use.
- Confirm every API you plan to call exists in that version (dependency source/types, existing usage, official docs for that version).
- Confirm every path, table, column, env var and route you will reference exists — or plan to create it.

## 3. Plan — show it before implementing anything non-trivial
- Responsibilities and boundaries (handler → service → domain → data), and which principle/pattern applies and why (SOLID, KISS, YAGNI; Strategy/Adapter/Repository/... only if the problem calls for it).
- Files to create / modify.
- Data changes (→ `/sarkhans-starter:db-change`), endpoints (→ `/sarkhans-starter:add-api-route` rules), authorization rule for each action.
- UI states (loading/empty/error/success) if there is a UI.
- Performance: queries, pagination, indexes, N+1, timeouts.
- Tests to add.

## 4. Implement
1. Validation schemas / DTOs / types.
2. Domain + service logic (pure where possible, dependencies injected).
3. Data access + migration if needed.
4. Handlers/controllers/actions following `api-and-server.md`.
5. UI (if any) following `styling-and-a11y.md` and the stack rules.
6. Tests (follow `/sarkhans-starter:write-tests` steps).

Self-explanatory code, no comments. While working, fix critical problems you happen to see in the code you touch (third eye: security holes, data loss, crashes or wrong results, production-breaking performance). Don't go looking for more.

## 5. Finish
- `/sarkhans-starter:verify --changed` until green: tests of the code you touched plus your new tests. The full suite runs once, in `/sarkhans-starter:open-pr`. For non-trivial changes run the `reviewer` agent on the diff.
- Summarize in the response language: what was built, files changed, how to try it, what is left open.
- End with `### Third eye`.
