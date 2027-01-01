# AGENTS.md — rules for Antigravity & OpenCode on VibeChem

> v1.5 · 2027-01-02 · Mirror of `CLAUDE.md` (≤ 100 lines, checked by `scripts/check_doc_refs.py`). Phase 0–6 details live in `docs/archive/`. Keep `AGENTS.md` and `.agents/` out of `PengooNg/VibeChem` public release exports.

> **OpenCode Execution Worker Override:** If you are an OpenCode Go subagent (`deepseek-*`, `mimo-*`, `minimax-*`, `kimi-*`, `qwen*`, `glm-*`) dispatched by a Master, follow `docs/rules/WORKER.md` and your Execution Packet ONLY. Ignore Antigravity Master workflow rules below.

## What VibeChem is
A free, open-source (GPL-3.0-or-later) desktop app for chemometrics on vibrational and hyperspectral spectra: Python engine and blocks, C++20 kernels, React/TypeScript UI, Electron shell.
Owner and only human reviewer: **Quan**.

## Precedence
1. **Fixed mechanics**: `.agents/hooks.json` + `.agents/hooks/agy_gate.py` (wrapping `scripts/permission_gate.py` + `.claude/hooks/quiet_tests.py`), `scripts/merge_step.py`, branch protection, `T<x> cpN:` prefix, and `scripts/pick_model.py`.
2. **Quan's decisions**: D1–D6 (tooling v0.5, revised 2026-12-20), R1–R5 (2026-11-27), and Phase 7 Master/Worker scheme (2026-12-20).
3. **ponytail and ECC reviewer agents** (mounted from `.claude/skills/` via `.agents/skills.json`, and `.claude/agents/` checklists).
4. Everything else: this file, `docs/rules/*`, `docs/TOOLS.md`, `docs/QA.md`, `docs/UI_GUIDE.md`, Taste Skill, Emil Kowalski's skills. Details: docs/rules/PRECEDENCE.md.

## Phase 7 Master / Worker Orchestration & Evaluation Scheme
- **Branch & single PR:** Phase 7 stays on `t7-phase7-work` targeting `phase-7` (PR #232). Never push directly to `phase-7` or `main`.
- **Master (Gemini 4 Neon):** read specs, write one-page `.cache/worker-briefs/<id>.md`, swarm **only** `opencode-go/deepseek-v4.1-flash` (`1×`, max 3–4 concurrent disjoint worktrees; serial when stacked). Never swarm Pro or MiniMax. Escalate after 2 failed Flash retries directly to Claude Sonnet 5.5 (UI/TS/review) or Opus 5.5 (core/math/architecture/security).
- **Two-tier evaluation:** Workers run fast 10–20 s area proxies (`vitest <file>` + `tsc`, or `pytest <file>` + `ruff` + `pyright`) and return a 7-field short report (`Task ID`, `Task Name`, `Status`, `How`, `Why`, `Checks`, `Ref`). Master runs full `scripts/check.py --fast` + one Claude Sonnet/Opus audit + `/audit-ui full` (**Taste Skill** + **Emil Kowalski's 4 skills** + `@axe-core/playwright`) **once per section** before pushing one checkpoint.
- **Outside Phase 7 / Master-Solo:** `uv run python scripts/pick_model.py --next <N> --platform antigravity`; `--contingency` keeps current thread as Master; Master-Solo logs `Model: <master> (solo)` in `docs/PROGRESS.md`.
- **Gemini 4 Hydrogen:** multi-theme × locale × viewport (`800×600`–`2560×1440`, `200%` zoom) visual sweeps, `/audit-ui`, i18n checks, CI triage, and `/status`.
- **Voice:** Keep chat concise (use ASD-STE100 when requested); never put shorthand inside files (docs/rules/PRECEDENCE.md#voice). Fixed `▶`/`✓`/DONE/STOP/`Status:` formats stay verbatim.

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
| do any UI or node work; Quan reports something again | docs/rules/RECURRING_MISTAKES.md |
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
- Never start UI or node work without docs/rules/RECURRING_MISTAKES.md, and add to it, in the same commit as the fix, whatever Quan reports twice. One wrong click must never lose the user's work.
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
