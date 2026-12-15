---
name: vibechem-resume
description: >-
  Resumes a paused or stopped VibeChem PR or interrupted docs/handoff/<step-id>.md
  across machines, orchestrating the assigned OpenCode worker via `delegate_task`.
---

# VibeChem Resume (Antigravity Master)

Read first: docs/rules/WORKFLOW.md#session-preflight, docs/rules/WORKFLOW.md#resuming, docs/rules/WORKFLOW.md#stop-conditions, docs/rules/MODELS.md, docs/rules/WORKER.md.

## Procedure
1. **Session preflight:** Run `docs/rules/WORKFLOW.md#session-preflight`. Note if Quan included `contingency` (`--contingency` bypasses auto-Master selection).
2. **Locate step to resume:**
   - Check `gh pr list --search "label:paused,needs-quan" --state open` (pick lowest step ID if multiple), or open draft step PRs / `docs/handoff/*.md` on pushed branches.
   - If the stop required Quan's decision (`QUESTION`, `REUSE`, `ESTIMATE`, `DOC_CONFLICT`, `RED_FLAG`) and no answer was provided in chat or PR comments, surface the question and stop.
3. **Restore state:**
   - Read `AGENTS.md`, the step in `docs/TASKS.md`, and `docs/handoff/<step-id>.md`.
   - Switch to the PR branch, `git pull`, and run tests for finished checkpoints (rebuild handoff from `git log` if missing).
   - Record Quan's answer (if any) in the handoff note and PR (`Decision by Quan: …`), and switch PR label back to `in-progress`.
4. **Continue via Master → Worker:** Run `uv run python scripts/pick_model.py <step-id> --info --platform antigravity [--contingency]` and continue from "Next action" following `.agents/skills/step/SKILL.md`.
