---
name: vibechem-step
description: >-
  Executes Master orchestration for one VibeChem TASKS.md step on Antigravity:
  auto-picks step/Master/OpenCode worker on `next step` (or keeps current thread as
  Master on `contingency`), writes Execution Packet, delegates coding via `delegate_task`,
  reviews diff, runs checks, and merges (unless 👤).
---

# VibeChem Step Runner (Antigravity Master → OpenCode Worker)

Read first: docs/rules/WORKFLOW.md#session-preflight, docs/rules/WORKFLOW.md#how-a-step-runs, docs/rules/WORKFLOW.md#stop-safely-never-mid-section, docs/rules/WORKFLOW.md#stop-conditions, docs/rules/WORKFLOW.md#merging-a-step, docs/rules/CODING.md, docs/rules/WORKER.md, docs/QA.md#7-per-step-duties, docs/rules/MODELS.md, and the step's row in docs/TOOLS.md#3-step-map.

As Master, you plan, write the Execution Packet, auto-delegate coding via T3 `delegate_task` to the assigned OpenCode Go worker, review the diff, run `check.py --fast`, update docs, and merge. Under **Master-Solo override** (when OpenCode Go hits its limit or Quan commands Neon to replace the worker directly), skip `.cache/worker-briefs/` and `delegate_task` and implement the step directly with zero config changes.

## Procedure
1. **Route & Workspace Preflight:** Detect if Quan included `contingency` (if so, pass `--contingency` to `pick_model.py`, bypassing auto-Master switching and relaxing folder locks).
   - Run `uv run python scripts/pick_model.py --check-workspace --platform antigravity --phase <N> [--contingency]`. If it exits `4`, **stop immediately** with the exact error.
   - If `next step` (no explicit step ID), run `uv run python scripts/pick_model.py --next <N> --platform antigravity [--contingency] --exclude <open-pr-ids>`; otherwise run `uv run python scripts/pick_model.py <step-id> --info --platform antigravity [--contingency]`.
   - Follow `docs/rules/WORKFLOW.md#session-preflight`. Check open PRs (`gh pr list --search "[T<x>]" --state open`); if one exists, switch to `.agents/skills/resume/SKILL.md`.
2. **Plan & Execution Packet:** Read the step in `docs/TASKS.md`, its row in `docs/TOOLS.md#3-step-map`, and only the listed files. Load `.claude/skills/ponytail/SKILL.md` (level `full`). Write `docs/handoff/<step-id>.md` (assumptions, reuse ladder, estimate table for M/L, checkpoints). If "Done when" is vague, read `.claude/skills/intent-driven-development/SKILL.md` and rewrite into AC lines. Check stop conditions before delegating.
   - Write a crisp **Execution Packet** in `.cache/worker-briefs/<step-id>.md` referencing `docs/rules/WORKER.md`, exact target files, schemas/reference numbers/error codes, mandatory CSS scale units (`docs/UI_GUIDE.md#01-responsive-layout-and-scale-units` for `app/`), split-checkpoint boundaries (keep unit tests, i18n, and Playwright e2e scaffolding/debugging on `deepseek-v4.1-flash`), and verification commands. (Skip if Master-Solo override is active.)
   - If Quan asked to wait for approval, show the plan and pause before delegating.
3. **Branch & Delegate (`delegate_task` or Master-Solo):**
   - Branch from `origin/phase-<N>`: `git fetch origin phase-<N> && git switch -c t<step>-<short-name> origin/phase-<N>`.
   - Unless Master-Solo override is active, call `orchestrator_capabilities` once per thread, then call `delegate_task` on the assigned OpenCode Go worker (`opencode-go/...`) with `.cache/worker-briefs/<step-id>.md`.
   - Open a draft PR targeting `phase-<N>` after cp1 (`[T<x>] <title>`, label `in-progress`, starting with the Status line). Update `docs/handoff/<step-id>.md` and the Status line after checkpoints.
   - Stop `ESTIMATE` if actual checkpoints hit `planned + 2` (S/M) or `> 1.5x` planned (L), or an unapproved subsystem is needed.
4. **Master Review, QA & Visual Checks:**
   - Review the diff using `.claude/skills/ponytail-review/SKILL.md` and `docs/QA.md#reviewer-tiers` sequentially (`.claude/agents/silent-failure-hunter.md`, plus `cpp-reviewer.md`, `mle-reviewer.md`, or `AGENTS.md` security checklist for 🔒). Fix tiny 1–5 line typos directly; for larger issues send one focused revision `delegate_task` to the worker (or fix directly if Master-Solo).
   - On `app/` / 👁 steps, verify responsive scale units (`px`/`%`/`rem`/`em`/`ch`), run `.claude/skills/audit-ui/SKILL.md` (`quick`, or `full` + `break-ui` on 👁), and sweep 4 themes × EN/JA/VI × multi-viewport screenshots (attach to PR, never commit `.playwright-cli/`).
   - Run `uv run python scripts/check.py --fast` until 0 failures.
   - Complete `docs/QA.md#7-per-step-duties` (`docs/PROGRESS.md` with `Model: <master> → <worker>`, `<master> (solo)`, or `<master> → <worker> + master solo`, tick `docs/TASKS.md`, delete `docs/handoff/<step-id>.md`).
5. **Ready & Merge:**
   - Mark PR ready and wait for CI via T3 `watch_pull_request` (end turn until woken; never poll with `sleep` or `gh --watch` in T3; use `gh pr checks <n> --watch` only outside T3; up to 2 fix attempts per root cause, then `CI_RED`).
   - Master-reviews-Worker already ensures author ≠ judge; there is no separate Neon `/review-pr` stop or `HARD_PATHS` merge block. Only steps marked 👤 stop `HUMAN_STEP`.
   - Otherwise merge via `uv run python scripts/merge_step.py <n>`.
   - Finish with `COMPLETED T<x>` or `STOP T<x>`.
