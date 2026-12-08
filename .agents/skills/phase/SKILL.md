---
name: vibechem-phase
description: >-
  Runs a VibeChem phase step-by-step on Antigravity (Gemini 4 Neon) during
  Contingency A when Claude Code weekly usage is >= 90%. Checks quota before
  every step and stops cleanly on any stop condition or >= 90% threshold.
---

# VibeChem Phase Runner (Antigravity Contingency A)

Read first: docs/rules/WORKFLOW.md#session-preflight, docs/rules/WORKFLOW.md#how-a-step-runs, docs/rules/WORKFLOW.md#stop-conditions, docs/rules/WORKFLOW.md#phase-end, docs/rules/MODELS.md.

## Procedure
1. **Quota Preflight (Step 0):** Verify both Claude Code and Antigravity weekly % before starting and **before every step** in the loop.
   - If Claude `< 90%` and Antigravity `< 90%`, report that Normal mode uses Claude Code as primary phase runner unless Quan explicitly directs Antigravity.
   - If Antigravity reaches `≥ 90%` at any point, stop cleanly (`CONTEXT`) and report both quotas.
2. **Preflight & detail check:** Follow docs/rules/WORKFLOW.md#session-preflight. Confirm the requested phase is the lowest active phase in `docs/TASKS.md` "Run order" and has detailed step blocks (if outline only → stop `DOC_CONFLICT`).
3. **Sequential step loop:**
   - Pick the next unticked step whose dependencies are ticked. If only the phase gate remains → step 4.
   - Run `uv run python scripts/pick_model.py <step-id> --platform antigravity` and print `▶ T<x> <title> (<size>, <model>)`.
   - Execute the step sequentially following `.agents/skills/step/SKILL.md` (keep context lean; do not spawn parallel Antigravity subagents).
   - On `DONE` → print `✓ T<x> merged (#<pr>) · est <a> → actual <b> cp · reuse: <decision>`, update the phase PR dashboard, and re-check quota before continuing.
   - On `STOP` → for `REUSE` / `ESTIMATE` / `QUESTION` / `RED_FLAG`, read `.claude/skills/council/SKILL.md` and draft a ≤ 5-line recommended answer; ensure PR labels (`paused` / `needs-quan`) and `docs/RISKS.md` rows are updated; end the loop.
4. **Gate:** Prepare the phase-gate report per docs/rules/WORKFLOW.md#phase-end and stop `HUMAN_STEP` (never merge the phase gate or `phase-N → main`).
