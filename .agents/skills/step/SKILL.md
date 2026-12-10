---
name: vibechem-step
description: >-
  Executes one VibeChem TASKS.md step end-to-end on Antigravity (Gemini 4 Neon)
  during Contingency A when Claude Code weekly usage is >= 90%, or when explicitly
  invoked for a single step. Handles quota check, planning, checkpoints, tests,
  reviews, and PR/merge rules.
---

# VibeChem Step Runner (Antigravity / Gemini 4 Neon)

Read first: docs/rules/WORKFLOW.md#session-preflight, docs/rules/WORKFLOW.md#how-a-step-runs, docs/rules/WORKFLOW.md#stop-safely-never-mid-section, docs/rules/WORKFLOW.md#stop-conditions, docs/rules/WORKFLOW.md#merging-a-step, docs/rules/CODING.md, docs/QA.md#7-per-step-duties, docs/rules/MODELS.md, and the step's row in docs/TOOLS.md#3-step-map.

Run one VibeChem step in a **Gemini 4 Neon** T3 thread (sequentially; do not fan out parallel Antigravity subagents).

## Procedure
1. **Quota Preflight (Step 0):** Check weekly usage % for both Claude Code and Antigravity (T3 `/usage-limits` or CLI `/usage`).
   - Both `< 90%` (**70/30 Parallel Normal mode**): Antigravity runs Lane B standalone UI/plots/jobs/learn/i18n steps in `c:\dev\vibechem-agy` alongside Claude in `c:\dev\vibechem`, and reviews Claude `HARD_PATHS`/👁/🔒 PRs. Keep `VIBECHEM_AGY_MODE=readonly` during review-only threads.
   - Claude `≥ 90%`, Antigravity `< 90%` (**Contingency A**): proceed on Gemini 4 Neon.
   - Both `≥ 90%` or unreadable: **HARD STOP** immediately and query Quan without touching files.
2. **Workspace, preflight & step lookup:** Immediately run `uv run python scripts/pick_model.py --check-workspace --platform antigravity --phase <N>` (add `--contingency-a` if Claude `≥ 90%`). If it exits `4`, **stop immediately and notify Quan** with the exact wrong-worktree or wrong-branch error. Follow docs/rules/WORKFLOW.md#session-preflight. Run `uv run python scripts/pick_model.py <step-id> --info --platform antigravity`. Read the step in `docs/TASKS.md`, its row in docs/TOOLS.md#3-step-map, and only the files listed there. Check open PRs (`gh pr list --search "[T<x>]" --state open`); if one exists, switch to the `vibechem-resume` procedure.
3. **Plan:** Load `.claude/skills/ponytail/SKILL.md` (level `full`). Write the plan (assumptions, reuse ladder, estimate table for M/L steps, tools/review checklists, files, checkpoints) to `docs/handoff/<step-id>.md`. If "Done when" is vague, read `.claude/skills/intent-driven-development/SKILL.md` and rewrite it into checkable AC lines. Check every stop condition before writing code. If Quan asked to wait for approval, pause after writing the plan.
4. **Branch & checkpoints:** Branch from `origin/phase-<N>` (`git fetch origin phase-<N> && git switch -c t<step>-<short-name> origin/phase-<N>`, avoiding Git's worktree branch-lock error on `phase-<N>`). Implement one checkpoint at a time:
   - Run `uv run python scripts/check.py --fast --only <area>`.
   - Commit (`T<x> cp<k>: <summary>`) and push.
   - After cp1, open a draft PR targeting `phase-<N>` titled `[T<x>] <title>`, label `in-progress`, starting with the Status line.
   - Update `docs/handoff/<step-id>.md` and the PR Status line after every checkpoint.
   - Stop cleanly with `ESTIMATE` if actual checkpoints hit `planned + 2` (S/M steps) or `> 1.5x` planned (L steps with ≥ 4 cp), or if an unapproved subsystem/file is required.
5. **Quality, review & visual checks:**
   - Complete docs/QA.md#7-per-step-duties (`docs/PROGRESS.md` Step log with `Model: neon` or `neon (opus-tier, rule <n>)`, tick in `docs/TASKS.md`).
   - Run `uv run python scripts/check.py --fast` (must be all PASS).
   - Run `.claude/skills/ponytail-review/SKILL.md` on the branch diff (`origin/phase-<N>...HEAD`).
   - Follow docs/QA.md#reviewer-tiers sequentially: skip specialist checklists on R0 (`Size S`, diff ≤ 150 lines, low-risk); on R1/R2 apply `.claude/agents/silent-failure-hunter.md` (and `cpp-reviewer.md`, `mle-reviewer.md`, or the `AGENTS.md` security checklist for 🔒 steps when triggered).
   - On `app/` steps, read `.claude/skills/audit-ui/SKILL.md` (`quick`, or `full` + `break-ui` on 👁 steps) and attach screenshots to the PR (never commit `.playwright-cli/`).
6. **Ready & merge policy:**
   - Mark PR ready and run `gh pr checks <n> --watch` (at most 2 fix attempts per failing check/root cause, then stop `CI_RED`).
   - **Cross-review & HARD_PATHS / 👤 guard:** Lane B PRs require a Claude `Sonnet` cross-review (`ponytail-review` + `silent-failure-hunter`) before merge. If the step is marked 👤 OR `pick_model.py` returned `rule 2` (`HARD_PATHS`: `packages/native/`, scheduler/executor/compiler/cache, validate/split/select/transfer, `metrics.py`, `METHODS.md`) while running on Antigravity, **do NOT merge** — mark ready and stop `HUMAN_STEP` so Quan reviews and merges.
   - Otherwise merge only via `uv run python scripts/merge_step.py <n>`.
   - **Notify Quan:** Always finish with a clear `COMPLETED T<x>` (PR number, merged/ready status, cross-review status) or `STOP T<x>` banner so T3 notifies Quan immediately.
