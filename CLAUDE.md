# CLAUDE.md — rules for working on VibeChem

> v1.6 · 2027-01-02 · Minimal by design (≤ 100 lines, checked by `scripts/check_doc_refs.py`). Phase 0–6 details live in `docs/archive/`. Cite rules as `file#heading`.

## What VibeChem is
A free, open-source (GPL-3.0-or-later) desktop app for chemometrics on vibrational and hyperspectral spectra: Python engine and blocks, C++20 kernels, React/TypeScript UI, Electron shell.
Owner and only human reviewer: **Quan**.

## Precedence
1. **Fixed mechanics** (no text changes them): `scripts/permission_gate.py` + `.claude/settings.json`, `scripts/merge_step.py`, branch protection, checkpoint prefix `T<x> cpN:`, the quiet-test hook, and `scripts/pick_model.py`.
2. **Quan's decisions**: D1–D6 (tooling v0.5, revised 2026-12-20), R1–R5 (2026-11-27), and Phase 7 Master/Worker scheme (2026-12-20).
3. **ponytail and ECC reviewer agents** (`.claude/skills/ponytail*`, `.claude/agents/`).
4. Everything else: this file, the rule files, TOOLS.md, QA.md, UI_GUIDE.md, METHODS/DATA_MODEL, Taste Skill, Emil Kowalski's skills.
Details, the conflict table, and D1–D6: docs/rules/PRECEDENCE.md.

## Voice
Keep chat and PR narrative prose concise and plain (or ASD-STE100 when Quan asks). Fixed formats (`▶`/`✓` lines, DONE/STOP blocks, "Stopping safely: <reason>.", Status lines) stay verbatim; questions to Quan in full sentences. Never put shorthand inside files.

## Models & Phase 7 Evaluation Scheme
- **Branch & single PR (Phase 7):** Work stays on `t7-phase7-work` targeting `phase-7` (PR #232). Never push directly to `phase-7` or `main`.
- **Master/Worker swarm:** Write one-page briefs (`.cache/worker-briefs/<id>.md`) and swarm **only** `opencode-go/deepseek-v4.1-flash` (`1×`, max 3–4 disjoint parallel worktrees; serial when stacked). Never swarm Pro or MiniMax. Escalate after 2 failed Flash retries directly to Claude Sonnet 5.5 (UI/TS/review) or Opus 5.5 (core/math/architecture/security).
- **Two-tier evaluation:** Workers run fast 10–20 s area proxies (`vitest <file>` + `tsc`, or `pytest <file>` + `ruff` + `pyright`) and return a 7-field short report (`Task ID`, `Task Name`, `Status`, `How`, `Why`, `Checks`, `Ref`). Master runs full `scripts/check.py --fast` + one Claude Sonnet/Opus audit + `/audit-ui full` (**Taste Skill** + **Emil Kowalski's 4 skills** + `@axe-core/playwright`) **once per section** before pushing one checkpoint.
- **Outside Phase 7 / Master-Solo:** `uv run python scripts/pick_model.py --next <N> --platform claude`; `--contingency` keeps current thread as Master; Master-Solo override logs `Model: <master> (solo)` in `docs/PROGRESS.md`. Full table: docs/rules/MODELS.md.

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
| do any UI or node work; Quan reports something again | docs/rules/RECURRING_MISTAKES.md |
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
- Never start UI or node work without docs/rules/RECURRING_MISTAKES.md, and add to it, in the same commit as the fix, whatever Quan reports twice. One wrong click must never lose the user's work.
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
