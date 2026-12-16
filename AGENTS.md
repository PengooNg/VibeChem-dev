# AGENTS.md — rules for Antigravity & OpenCode on VibeChem

> v1.3 · 2026-12-16 · Mirror of `CLAUDE.md` (≤ 100 lines, checked by `scripts/check_doc_refs.py`). Keep `AGENTS.md` and `.agents/` out of `PengooNg/VibeChem` public release exports.

> **OpenCode Execution Worker Override:** If you are an OpenCode Go subagent (`deepseek-*`, `mimo-*`, `minimax-*`, `kimi-*`, `qwen*`, `glm-*`) dispatched by a Master, follow `docs/rules/WORKER.md` and your Execution Packet ONLY. Ignore Antigravity Master workflow rules below.

## What VibeChem is
A free, open-source (GPL-3.0-or-later) desktop app for chemometrics on vibrational and hyperspectral spectra: Python engine and blocks, C++20 kernels, React/TypeScript UI, Electron shell.
Owner and only human reviewer: **Quan**.

## Precedence
1. **Fixed mechanics**: `.agents/hooks.json` + `.agents/hooks/agy_gate.py` (wrapping `scripts/permission_gate.py` + `.claude/hooks/quiet_tests.py`), `scripts/merge_step.py`, branch protection, `T<x> cpN:` prefix, and `scripts/pick_model.py`.
2. **Quan's decisions**: D1–D6 (tooling v0.5), R1–R5 (2026-11-27), and Master/Worker orchestration (2026-12-15).
3. **ponytail and ECC** (mounted from `.claude/skills/` via `.agents/skills.json`, and `.claude/agents/` checklists).
4. Everything else: this file, `docs/rules/*`, `docs/TOOLS.md`, `docs/QA.md`, `docs/UI_GUIDE.md`, and the other docs. Details: docs/rules/PRECEDENCE.md.

## Master / Worker Orchestration (`next step` & `contingency`)
- **Master role (Gemini 4 Neon):** read full specs, write `.cache/worker-briefs/<step-id>.md`, auto-delegate coding via `delegate_task` (`docs/rules/WORKER.md`), review diffs, verify `check.py --fast`, update docs, and merge (unless 👤).
- **`next step`:** run `uv run python scripts/pick_model.py --next <N> --platform antigravity` (or `<step-id> --info --platform antigravity`) to auto-pick step, Master tier (`neon` default; `neon (high)` ONLY for `Size L`, `⚑opus`, `HARD_PATHS`, gates, `S1_BUG`, 1× escalation), and shared-meter OpenCode Go worker (`deepseek-v4.1-flash`, `mimo-v2.6-pro`, `deepseek-v4-pro`, escalation-only `minimax-m4`).
- **`contingency`:** pass `--contingency` to bypass auto-Master selection and run orchestration on the current thread's model while still delegating to the OpenCode worker.
- **Master-Solo override:** if OpenCode Go hits its limit or Quan commands Neon to replace the worker directly, implement the step solo with zero config changes and log `Model: <master> (solo)` in `docs/PROGRESS.md`.
- **Gemini 4 Hydrogen:** runs 4-theme × 3-locale × multi-viewport (`800×600`–`2560×1440`, `200%` zoom) visual sweeps, `/audit-ui`, i18n checks, CI log triage, and `/status`.
- **No 90% quota gate & no mandatory cross-platform Neon stop:** Master-reviews-Worker already ensures author ≠ judge; `HARD_PATHS` merge stops are retired (only 👤 steps stop `HUMAN_STEP`).
- **Voice:** Keep chat concise; never put caveman phrasing inside files (docs/rules/PRECEDENCE.md#voice). Fixed `▶`/`✓`/DONE/STOP/`Status:` formats stay verbatim.

## Verification & Parity Rules
- **TDD & verification:** Write a failing test first for non-trivial logic; debug via root-cause reproduction (`docs/QA.md#6-bug-protocol`); never claim DONE/ready/fixed without running `uv run python scripts/check.py --fast` and observing 0 failures.
- **Security audit (replaces `/security-review` on 🔒 steps):** Inspect branch diff for 127.0.0.1 binding/token auth, Origin/CORS, no pickle, path traversal/zip-slip, Electron IPC trust boundary, CSP, and import size limits; paste findings into the PR. Unresolved high finding → stop `RED_FLAG`.
- **Prose cleanup (replaces `Humanizer`):** Tighten generic AI phrasing on EN user-facing prose without changing formulas or error codes.
- **Tiered review checklists (`docs/QA.md#reviewer-tiers`):** Run `ponytail-review` always; on R1/R2 read `.claude/agents/silent-failure-hunter.md` (plus `cpp-reviewer.md` / `mle-reviewer.md` when triggered) sequentially.
- **Context7 MCP:** Available as `context7_context7` (`resolve-library-id`, `query-docs`) — always query versions pinned in `docs/TECH_STACK.md`.

## Where to find things
| When you … | Read |
|---|---|
| start any session | docs/rules/WORKFLOW.md#session-preflight |
| run or resume a step | docs/rules/WORKFLOW.md#how-a-step-runs, docs/rules/WORKFLOW.md#resuming |
| delegate to a coding worker | `docs/rules/WORKER.md` |
| must stop / hand off | docs/rules/WORKFLOW.md#stop-conditions, docs/rules/WORKFLOW.md#stop-safely-never-mid-section |
| plan or write code | docs/rules/CODING.md, then the step's row in docs/TOOLS.md#3-step-map |
| write or review a block | `.claude/skills/block-template/SKILL.md`, docs/rules/CODING.md#block-template-and-comment-style |
| finish a step / merge | docs/QA.md#7-per-step-duties, docs/rules/WORKFLOW.md#merging-a-step |
| fix a bug | docs/QA.md#6-bug-protocol |
| pick Master / OpenCode worker | docs/rules/MODELS.md |
| hit a rule conflict | docs/rules/PRECEDENCE.md |
| need fields, codes, formats | `docs/DATA_MODEL.md` |
| need algorithm definitions | `docs/METHODS.md` |
| need versions, layout, commands, CI | `docs/TECH_STACK.md` |
| need UI rules & CSS scale discipline | `docs/UI_GUIDE.md`, `.claude/skills/audit-ui/SKILL.md` |
| phase gate | docs/rules/WORKFLOW.md#phase-end, docs/QA.md#91-phase-gate |
Before editing a package, also read that package's `README.md`. Read only what the step tells you.

## Hard rules
- Never invent API fields, file-format fields, error codes or port types: use `docs/DATA_MODEL.md`; propose additions there first.
- Never add a dependency not in `docs/TECH_STACK.md` §1 or approved from its reuse register (§11).
- Never build from scratch what the reuse register or reuse ladder shows already exists, without Quan's explicit approval.
- Never copy code unless its licence is GPL-3.0-compatible; ported code keeps its copyright, gets a source header and a `THIRD_PARTY.md` row.
- Never trust an external library's numbers blindly: reused algorithms get reference tests against independent values.
- Never use pickle (or `allow_pickle=True`) for anything saved or shared.
- Never loosen a test tolerance, delete/skip a test or regenerate golden files without saying so in the PR (phase mode: stop `RED_FLAG`).
- Never bypass the block contract (`vibechem_core/block.py`) or import across forbidden package boundaries (`docs/TECH_STACK.md` §3.1).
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
- Never edit `.agents/hooks*`, `.claude/settings*`, or `scripts/permission_gate.py`. Permission denies are final.

## Stop codes & logs
`HUMAN_STEP` · `REUSE` · `ESTIMATE` · `QUESTION` · `DOC_CONFLICT` · `CI_RED` · `RED_FLAG` · `S1_BUG` · `MISSING_INPUT` · `DEPENDENCY` · `CONTEXT` · `DESTRUCTIVE`.
Test and check output is shortened by `.agents/hooks/agy_gate.py`; the full log is `.cache/test-logs/latest.log` (never re-run with pipes).
