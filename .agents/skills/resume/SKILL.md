---
name: vibechem-resume
description: >-
  Resumes a paused or stopped VibeChem PR or interrupted docs/handoff/<step-id>.md
  note across machines or platforms (e.g. when Claude Code hit >= 90% and Gemini 4
  Neon continues in Contingency A).
---

# VibeChem Resume (Antigravity / Gemini 4 Neon)

Read first: docs/rules/WORKFLOW.md#session-preflight, docs/rules/WORKFLOW.md#resuming, docs/rules/WORKFLOW.md#stop-conditions, docs/rules/MODELS.md.

## Procedure
1. **Quota Preflight (Step 0):** Verify weekly usage % for both Claude Code and Antigravity (`T3 /usage-limits` or CLI `/usage`). Stop immediately if both ≥ 90% or unreadable.
2. **Session preflight:** Run docs/rules/WORKFLOW.md#session-preflight.
3. **Locate step to resume:**
   - Check `gh pr list --search "label:paused,needs-quan" --state open` (pick lowest step ID if multiple), or check open draft step PRs / `docs/handoff/*.md` on pushed branches.
   - If the stop required Quan's decision (`QUESTION`, `REUSE`, `ESTIMATE`, `DOC_CONFLICT`, `RED_FLAG`) and no answer was provided in chat or PR comments, surface the question and stop.
4. **Restore state:**
   - Read `CLAUDE.md` / `AGENTS.md`, the step in `docs/TASKS.md`, and `docs/handoff/<step-id>.md`.
   - Switch to the PR branch, `git pull`, and run the existing tests for finished checkpoints. If cut off without a handoff note, reconstruct `docs/handoff/<step-id>.md` from `git log`.
   - Record Quan's answer (if any) in the handoff note and PR (`Decision by Quan: …`), and switch PR label back to `in-progress`.
5. **Continue:** Resume from "Next action" following `.agents/skills/step/SKILL.md` (without redoing finished checkpoints) and respecting the Contingency-A `HARD_PATHS` / 👤 merge guard.
