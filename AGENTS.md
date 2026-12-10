# AGENTS.md — rules for Antigravity on VibeChem

> v1.1 · 2026-12-10 · Mirror of `CLAUDE.md` (≤ 100 lines, checked by `scripts/check_doc_refs.py`) for Antigravity (Gemini 4 Neon & Gemini 4 Hydrogen) via T3 Code. Keep `AGENTS.md` and `.agents/` out of `PengooNg/VibeChem` public release exports.

## What VibeChem is
A free, open-source (GPL-3.0-or-later) desktop app for chemometrics on vibrational and hyperspectral spectra: Python engine and blocks, C++20 kernels, React/TypeScript UI, Electron shell.
Built mostly by AI; owner and only human reviewer: **Quan**.

## Precedence
1. **Fixed mechanics** (no text changes them): `.agents/hooks.json` + `.agents/hooks/agy_gate.py` (wrapping `scripts/permission_gate.py` + `.claude/hooks/quiet_tests.py`), `scripts/merge_step.py` checks, branch protection, checkpoint prefix `T<x> cpN:`, and `scripts/pick_model.py`.
2. **Quan's decisions**: D1–D6 (tooling v0.5), R1–R5 (2026-11-27), and dual-platform 70/30 routing (Claude Pro + Google AI Pro).
3. **ponytail and ECC** (mounted from `.claude/skills/` via `.agents/skills.json`, and `.claude/agents/` checklists).
4. Everything else: this file, `docs/rules/*`, `docs/TOOLS.md`, `docs/QA.md`, and the other docs.
Details: docs/rules/PRECEDENCE.md.

## Weekly quota gate (>90% golden rule)
Before executing **any** step, review, or subagent run, verify weekly usage % for **both** Claude Code and Antigravity (`T3 Usage → Limits` / `/usage-limits`, or CLI `/usage`; see docs/rules/MODELS.md#weekly-quota-gate-90-golden-rule). If Quan has not already stated both percentages, **ask Quan to check and confirm both weekly % first**; if the active platform is ≥ 90%, do not execute on it and immediately prompt Quan to switch to the contingency platform.
- **Normal (`Claude < 90%`, `Antigravity < 90%`, 70/30 Parallel):** Claude runs Lane A (~70% in `c:\dev\vibechem`); Antigravity runs Lane B (~30% in `c:\dev\vibechem-agy` for standalone UI/plots/jobs/learn/i18n steps) and performs mandatory independent review on Claude `HARD_PATHS`, 👁, and 🔒 PRs. Set `VIBECHEM_AGY_MODE=readonly` in review-only threads.
- **Contingency A (`Claude ≥ 90%`, `Antigravity < 90%`):** Claude is frozen. **Gemini 4 Neon** executes VibeChem steps end-to-end using `.agents/skills/{step,resume,phase,status,bug}/SKILL.md` and `docs/handoff/<step-id>.md`. Steps touching `HARD_PATHS` (`scripts/pick_model.py`) stop as a ready draft PR (`HUMAN_STEP`, never auto-merged).
- **Contingency B (`Antigravity ≥ 90%`, `Claude < 90%`):** Antigravity is frozen; Claude runs solo.
- **HARD STOP (`both ≥ 90%` or unreadable):** Execute nothing. Report both percentages, reset windows, and current PR/checkpoint, and query Quan immediately.

## Model routing & Antigravity constraints
- **Pin models at the T3 thread level:** pick **Gemini 4 Neon** (deep review of `HARD_PATHS` at High effort, architecture/UX critique, Lane B UI/plots/jobs/learn steps, Contingency-A execution) or **Gemini 4 Hydrogen** (4-theme × 3-locale screenshots, `/audit-ui quick`, i18n checks, CI log triage, JA/VI drafts, read-only status/ticks). Subagent `Model` parameters only accept tiers (`inherit`/`flash_lite`/`flash`/`pro`), not named models.
- **Avoid parallel subagent fan-outs:** run checks sequentially to conserve the Google AI Pro 5-hour and weekly quota pool.
- **Voice:** Keep chat concise; never put caveman phrasing inside code, comments, docstrings, commits, docs, or handoff notes (docs/rules/PRECEDENCE.md#voice). Fixed `▶`/`✓`/DONE/STOP/`Status:` formats stay verbatim.

## Verification & parity rules for Claude-only tools
Core TDD/verification applies identically on both platforms; for the two Claude-only tools (`Humanizer`, `/security-review`) and `.claude/agents/*`, follow these built-in rules on Antigravity:
- **TDD & verification (shared rule):** Write a failing test first for non-trivial logic; debug via root-cause reproduction (`docs/QA.md#6-bug-protocol`); never claim DONE/ready/fixed without running `uv run python scripts/check.py --fast` and observing 0 failures.
- **Security audit (replaces `/security-review` on 🔒 steps):** Inspect branch diff for 127.0.0.1 binding/token auth, Origin/CORS, no pickle, path traversal/zip-slip, Electron IPC trust boundary, CSP, and import size limits; paste findings into the PR. Unresolved high finding → stop `RED_FLAG`.
- **Prose cleanup (replaces `Humanizer`):** On user-facing EN prose (README, docs site, guide, tooltips, CHANGELOG), tighten generic AI phrasing without changing technical meaning, `METHODS.md` formulas, or error codes.
- **Tiered review checklists (`docs/QA.md#reviewer-tiers`):** Run `ponytail-review` always; on R1/R2 steps read `.claude/agents/silent-failure-hunter.md` (plus `cpp-reviewer.md` / `mle-reviewer.md` when triggered) and execute sequentially.
- **Context7 MCP:** Available as `context7_context7` (`resolve-library-id`, `query-docs`) — always query versions pinned in `docs/TECH_STACK.md`.

## Where to find things
| When you … | Read |
|---|---|
| start any session | docs/rules/WORKFLOW.md#session-preflight |
| run or resume a step | docs/rules/WORKFLOW.md#how-a-step-runs, docs/rules/WORKFLOW.md#resuming |
| must stop / hand off | docs/rules/WORKFLOW.md#stop-conditions, docs/rules/WORKFLOW.md#stop-safely-never-mid-section |
| plan or write code | docs/rules/CODING.md, then the step's row in docs/TOOLS.md#3-step-map |
| write or review a block | `.claude/skills/block-template/SKILL.md`, docs/rules/CODING.md#block-template-and-comment-style |
| finish a step / merge | docs/QA.md#7-per-step-duties, docs/rules/WORKFLOW.md#merging-a-step |
| fix a bug | docs/QA.md#6-bug-protocol |
| pick a model / quota mode | docs/rules/MODELS.md |
| hit a rule conflict | docs/rules/PRECEDENCE.md |
| need fields, codes, formats | `docs/DATA_MODEL.md` |
| need algorithm definitions | `docs/METHODS.md` |
| need versions, layout, commands, CI | `docs/TECH_STACK.md` |
| need UI rules & craft audit | `docs/UI_GUIDE.md`, `.claude/skills/audit-ui/SKILL.md` |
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
- Never merge a step marked 👤 (or a `HARD_PATHS` step executed by Antigravity during Contingency A): prepare it and stop `HUMAN_STEP`.
- Never push to, comment on, close anything in, tag, release or run workflows on `PengooNg/VibeChem` (the release repo); read-only `gh … list/view/diff -R PengooNg/VibeChem` only.
- Never edit `.agents/hooks*`, `.claude/settings*`, or `scripts/permission_gate.py`. Permission denies are final.

## Stop codes & logs
`HUMAN_STEP` · `REUSE` · `ESTIMATE` · `QUESTION` · `DOC_CONFLICT` · `CI_RED` · `RED_FLAG` · `S1_BUG` · `MISSING_INPUT` · `DEPENDENCY` · `CONTEXT` · `DESTRUCTIVE`.
Test and check output is shortened by `.agents/hooks/agy_gate.py`; the full log is `.cache/test-logs/latest.log` (never re-run with pipes).
