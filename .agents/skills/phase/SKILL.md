---
name: vibechem-phase
description: >-
  Runs VibeChem phase steps on Antigravity: Lane B (~30% standalone UI/plots/jobs/learn/i18n)
  in 70/30 Parallel Normal mode inside vibechem-agy, or all steps in Contingency A when
  Claude Code weekly usage is >= 90%. Checks quota and worktree/branch before starting.
---

# VibeChem Phase Runner (Antigravity Lane B & Contingency A)

Read first: docs/rules/WORKFLOW.md#session-preflight, docs/rules/WORKFLOW.md#how-a-step-runs, docs/rules/WORKFLOW.md#stop-conditions, docs/rules/WORKFLOW.md#phase-end, docs/rules/MODELS.md.

## Procedure
1. **Quota & Workspace Preflight (Step 0):** Verify both Claude Code and Antigravity weekly % before starting and **before every step** in the loop.
   - If Antigravity reaches `≥ 90%` at any point, stop cleanly (`CONTEXT`) and report both quotas.
   - Immediately run `uv run python scripts/pick_model.py --check-workspace --platform antigravity --phase <N>` (add `--contingency-a` if Claude `≥ 90%`). If it exits `4`, **stop immediately and notify Quan** with the exact wrong-worktree or wrong-branch message (do not edit files or switch branches).
2. **Preflight & detail check:** Follow docs/rules/WORKFLOW.md#session-preflight. Confirm the requested phase is the lowest active phase in `docs/TASKS.md` "Run order" and has detailed step blocks (if outline only → stop `DOC_CONFLICT`).
3. **Sequential step loop:**
   - List open PRs (`gh pr list --state open --json title`) to exclude any step already in flight, then run `uv run python scripts/pick_model.py --next <N> --lane <antigravity in Normal mode | any in Contingency A> --platform antigravity --exclude <comma-separated-open-ids>`.
   - If it prints `NEXT: none`, notify Quan clearly (`COMPLETED / IDLE: no ready Antigravity steps left in phase-<N>`) and stop. If `(GATE)` and running in Contingency A → step 4 (in Normal mode, gates belong to Lane A Claude).
   - Print `▶ T<x> <title> (<size>, <model>)` and execute the step sequentially following `.agents/skills/step/SKILL.md` (keep context lean; do not spawn parallel Antigravity subagents).
   - On `DONE` → notify Quan clearly (`✓ COMPLETED T<x> · PR #<pr> ready/merged · reminder: Claude cross-review required for Lane B PRs`), update the phase PR dashboard if merged, and re-check quota before continuing.
   - On `STOP` → for `REUSE` / `ESTIMATE` / `QUESTION` / `RED_FLAG`, read `.claude/skills/council/SKILL.md` and draft a ≤ 5-line recommended answer; ensure PR labels (`paused` / `needs-quan`) and `docs/RISKS.md` rows are updated; end the loop.
4. **Gate (Contingency A only):** Prepare the phase-gate report per docs/rules/WORKFLOW.md#phase-end and stop `HUMAN_STEP` (never merge the phase gate or `phase-N → main`).
