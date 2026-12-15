---
name: vibechem-phase
description: >-
  Runs VibeChem phase steps on Antigravity as Master (`next step` or `contingency`),
  auto-selecting step + Master tier + OpenCode Go coding worker (`delegate_task`).
---

# VibeChem Phase Runner (Antigravity Master)

Read first: docs/rules/WORKFLOW.md#session-preflight, docs/rules/WORKFLOW.md#how-a-step-runs, docs/rules/WORKFLOW.md#stop-conditions, docs/rules/WORKFLOW.md#phase-end, docs/rules/MODELS.md, docs/rules/WORKER.md.

## Procedure
1. **Workspace Preflight:** Check if Quan typed `contingency` (pass `--contingency` if so, bypassing auto-Master switching and worktree locks). Run `uv run python scripts/pick_model.py --check-workspace --platform antigravity --phase <N> [--contingency]`. If it exits `4`, **stop immediately** with the exact mismatch message.
2. **Preflight & detail check:** Follow `docs/rules/WORKFLOW.md#session-preflight`. Confirm `<N>` is the active phase in `docs/TASKS.md` "Run order" and has detailed step blocks (if outline only → stop `DOC_CONFLICT`).
3. **Sequential step loop:**
   - Collect open PR step IDs (`gh pr list --state open --json title`), then run `uv run python scripts/pick_model.py --next <N> --platform antigravity [--contingency] --exclude <comma-separated-open-ids>`.
   - If it prints `NEXT: none`, notify Quan (`COMPLETED / IDLE: no ready steps left in phase-<N>`) and stop. If `(GATE)` → step 4.
   - Print `▶ T<x> <title> (Master: <master>, Worker: <worker>)` and run the step via `.agents/skills/step/SKILL.md`.
   - On `DONE` → print `✓ COMPLETED T<x> · PR #<pr> merged`, update phase PR dashboard, and continue.
   - On `STOP` → for `REUSE` / `ESTIMATE` / `QUESTION` / `RED_FLAG`, read `.claude/skills/council/SKILL.md` and draft a ≤ 5-line recommended answer; update PR labels and `docs/RISKS.md`; end the loop.
4. **Gate:** Prepare the phase-gate report per `docs/rules/WORKFLOW.md#phase-end` (using Hydrogen for full `/audit-ui full` sweep) and stop `HUMAN_STEP` (never merge the phase gate or `phase-N → main`).
