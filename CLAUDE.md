# CLAUDE.md — rules for working on VibeChem

> v1.4 · 2026-12-16 · Minimal by design (≤ 100 lines, checked by `scripts/check_doc_refs.py`). Full rules live in the files below; cite rules as `file#heading`.

## What VibeChem is
A free, open-source (GPL-3.0-or-later) desktop app for chemometrics on vibrational and hyperspectral spectra: Python engine and blocks, C++20 kernels, React/TypeScript UI, Electron shell.
Owner and only human reviewer: **Quan**.

## Precedence
1. **Fixed mechanics** (no text changes them): `scripts/permission_gate.py` + `.claude/settings.json`, `scripts/merge_step.py`, branch protection, checkpoint prefix `T<x> cpN:`, the quiet-test hook, and `scripts/pick_model.py`.
2. **Quan's decisions**: D1–D6 (tooling v0.5), R1–R5 (2026-11-27), and Master/Worker orchestration (2026-12-15).
3. **caveman, ponytail, ECC** (`.claude/skills/`, `.claude/agents/`).
4. Everything else: this file, the rule files, TOOLS.md, QA.md, UI_GUIDE.md, METHODS/DATA_MODEL, and the other skills.
Details, the conflict table, and D1–D6: docs/rules/PRECEDENCE.md.

## Voice
caveman for chat with Quan and PR narrative sections only; fixed formats (`▶`/`✓` lines, DONE/STOP blocks, "Stopping safely: <reason>.", Status lines) stay verbatim; questions to Quan in full sentences.
Never caveman inside files (code, comments, docstrings, commits, docs, handoff notes). Full rule: docs/rules/PRECEDENCE.md#voice.

## Models & Master/Worker Orchestration
- **Master role (Claude / Antigravity):** plan from specs, write `.cache/worker-briefs/<step-id>.md`, auto-delegate coding to OpenCode Go workers via `delegate_task` (`docs/rules/WORKER.md`), review the diff, verify `check.py --fast`, update docs, and merge. Masters do not bulk-code features or boilerplate tests unless **Master-Solo override** is active.
- **`next step` (or `/phase` / `/step`):** run `uv run python scripts/pick_model.py --next <N> --platform claude` (or `<step-id> --info`) to auto-select Master tier (`sonnet` default; `opus` ONLY for truly hard steps: `Size L`, `⚑opus`, `HARD_PATHS`, gates, `S1_BUG`, 1× escalation) and shared-meter OpenCode Go Worker (`deepseek-v4.1-flash`, `mimo-v2.6-pro`, `deepseek-v4-pro`, escalation-only `minimax-m4`).
- **`contingency` / Master-Solo override:** `--contingency` keeps orchestration on the current thread's model; when OpenCode Go hits its limit or Quan directs Sonnet/Opus to code directly, skip `delegate_task`, execute solo with no config changes, and log `Model: <master> (solo)` in `docs/PROGRESS.md`.
- No 90% weekly quota gate and no mandatory Neon `/review-pr` stop (Master-reviews-Worker satisfies author ≠ judge). Light helpers: `haiku`, effort low; never Fable or `best`. Full table: docs/rules/MODELS.md.

## Where to find things
| When you … | Read |
|---|---|
| start any session | docs/rules/WORKFLOW.md#session-preflight |
| run or resume a step | docs/rules/WORKFLOW.md#how-a-step-runs, docs/rules/WORKFLOW.md#resuming |
| delegate to a coding worker | `docs/rules/WORKER.md` |
| must stop / hand off | docs/rules/WORKFLOW.md#stop-conditions, docs/rules/WORKFLOW.md#stop-safely-never-mid-section |
| plan or write code | docs/rules/CODING.md, then the step's row in docs/TOOLS.md#3-step-map |
| write or review a block | the `block-template` skill, docs/rules/CODING.md#block-template-and-comment-style |
| finish a step / merge | docs/QA.md#7-per-step-duties, docs/rules/WORKFLOW.md#merging-a-step |
| fix a bug | docs/QA.md#6-bug-protocol |
| pick Master / OpenCode worker | docs/rules/MODELS.md |
| hit a rule conflict | docs/rules/PRECEDENCE.md |
| use a skill, plugin or MCP tool; permission gate | docs/TOOLS.md#5-rules-for-the-tools, docs/TOOLS.md#52-permission-gate |
| need test/check commands | docs/rules/WORKFLOW.md#commands |
| need the step itself, run order | `docs/TASKS.md` |
| need what happened so far, open stops | `docs/PROGRESS.md` |
| need open risks, audit findings | `docs/RISKS.md` |
| need product features (F-xx) | `docs/PRD.md`, `docs/FUNCTION_CATALOG.md` |
| need design decisions, ADRs | `docs/ARCHITECTURE.md` |
| need fields, codes, formats | `docs/DATA_MODEL.md` |
| need algorithm definitions | `docs/METHODS.md` |
| need versions, layout, commands, CI, reuse register | `docs/TECH_STACK.md` |
| need UI rules & CSS scale discipline | `docs/UI_GUIDE.md` |
| check the UI against the design rules | the audit-ui skill, docs/UI_GUIDE.md#0-craft-rules-c1c16 |
| phase gate | docs/rules/WORKFLOW.md#phase-end, docs/QA.md#91-phase-gate |
Before editing a package, also read that package's `README.md`. Read only what the step tells you.

## Hard rules
These apply even when nothing else is loaded.
- Never invent API fields, file-format fields, error codes or port types: use `docs/DATA_MODEL.md`; propose additions there first.
- Never add a dependency not in `docs/TECH_STACK.md` §1 or approved from its reuse register (§11).
- Never build from scratch what the reuse register or the reuse ladder shows already exists, without Quan's explicit approval.
- Never copy code unless its licence is GPL-3.0-compatible; ported code keeps its copyright, gets a source header and a `THIRD_PARTY.md` row.
- Never trust an external library's numbers blindly: reused algorithms get reference tests against independent values.
- Never use pickle (or `allow_pickle=True`) for anything saved or shared.
- Never loosen a test tolerance, delete/skip a test or regenerate golden files without saying so in the PR (phase mode: stop `RED_FLAG`).
- Never bypass the block contract (`vibechem_core/block.py`) or import across forbidden package boundaries (TECH_STACK.md §3.1).
- Never fit anything on validation/test data; fitted steps `fit` on training rows only.
- Never use global random state; accept a `numpy.random.Generator`.
- Never hard-code user-visible text; use i18n keys (EN/JA/VI).
- Never make network calls from the app or engine (except the update check in the Electron main process).
- Never introduce a new architectural pattern without an ADR in `docs/ARCHITECTURE.md` §7.
- Never stop mid-edit: no half-written file, no uncommitted branch.
- Never commit tokens or secrets; credentials come from environment variables only.
- Never merge into, push to or force-push `main` or `phase-*`, rewrite history, delete branches other than your own merged step branch, or change repository settings, rulesets or label meanings. Step PRs merge only via `scripts/merge_step.py`; `phase-N → main` is Quan's.
- Never merge a step marked 👤: prepare it and stop `HUMAN_STEP`.
- Never push to, comment on, close anything in, tag, release or run workflows on `PengooNg/VibeChem` (the release repo); read-only `gh … list/view/diff -R PengooNg/VibeChem` only.
- Permission rules are allow or deny only: a deny is final; never work around it. Anything Quan must run, give him as an exact `!` command.

## Stop codes
`HUMAN_STEP` · `REUSE` · `ESTIMATE` · `QUESTION` · `DOC_CONFLICT` · `CI_RED` · `RED_FLAG` · `S1_BUG` · `MISSING_INPUT` · `DEPENDENCY` · `CONTEXT` · `DESTRUCTIVE`.
When to use each and what Quan gets: docs/rules/WORKFLOW.md#stop-conditions. When unsure, stop and ask one short question (docs/rules/CODING.md#when-unsure).

## Compact instructions
When compacting, keep: current step ID, branch, PR, checkpoint, failing tests, decisions made, open questions. Drop file dumps and passing test output.
Test and check output is shortened by a hook; the full log is `.cache/test-logs/latest.log` (don't re-run with pipes).
