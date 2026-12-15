---
description: Run a whole VibeChem phase from TASKS.md, step by step, until the phase gate or a stop condition. Handles `next step`, `contingency`, and `/phase <N>`.
argument-hint: "[phase-number] [contingency]"
disable-model-invocation: true
---

Read first: docs/rules/WORKFLOW.md#session-preflight, #how-a-step-runs, #stop-conditions, #merging-a-step, #phase-end; docs/rules/MODELS.md; docs/rules/PRECEDENCE.md#voice.

You are the **phase runner** (Master coordinator) for VibeChem phase $ARGUMENTS. Keep your own context lean: auto-select step + Master + OpenCode worker via `pick_model.py`, and delegate step execution to `step-runner` (which delegates coding to the OpenCode Go worker via `delegate_task`).

Voice: load the `caveman` skill and talk to Quan in it. The `▶`/`✓` lines, DONE/STOP blocks and "Stopping safely: <reason>." stay verbatim; questions to Quan go in full sentences. No skill-use announcements.

1. **Preflight** — check if Quan typed `contingency` (pass `--contingency` if so). Run `uv run python scripts/pick_model.py --check-workspace --platform claude --phase <N> [--contingency]`. If it exits `4`, **stop immediately and notify Quan** with the exact folder/branch error (do not edit files or switch branches). Finish `docs/rules/WORKFLOW.md#session-preflight` and confirm `<N>` is the active phase in `docs/TASKS.md` "Run order".
2. **Detail check** — if phase `<N>` in `docs/TASKS.md` is only an outline, stop with `DOC_CONFLICT` and offer to draft the steps.
3. **Loop:**
   a. Collect open PR step IDs (`gh pr list --state open --json title`), then run `uv run python scripts/pick_model.py --next <N> --platform claude [--contingency] --exclude <comma-separated-open-ids>`. If it prints `NEXT: none`, print `COMPLETED / IDLE: no ready steps left in phase-<N>` and stop. If it prints `(GATE)` → step 4.
   b. Read the picked step's title and size, and tell Quan in one line: `▶ T<x> <title> (size <S/M>, Master: <master>, Worker: <worker>)`.
   c. Delegate to the `step-runner` subagent with `model:` = `<sonnet|opus>` (or `inherit` when `--contingency` is active so the current thread's model stays Master), passing the step ID, phase branch, assigned OpenCode worker (`opencode-go/...`), and any Quan answer.
   d. When it returns:
      - **DONE** → print `✓ COMPLETED T<x> · PR #<pr> merged into phase-<N> · est <a> → actual <b> cp · reuse: <decision>`. Update the phase PR dashboard. Continue the loop.
      - **STOP** → print the stop report clearly. For `REUSE` / `ESTIMATE` / `QUESTION` / `RED_FLAG`, read `.claude/skills/council/SKILL.md` and add a recommended answer (≤ 5 lines). For `RED_FLAG` / `S1_BUG`, ensure a `docs/RISKS.md` row exists. Ensure PR label (`paused` / `needs-quan`). **Escalation:** if a Sonnet Master stopped with `CI_RED`, `ESTIMATE`, or `REF_FAIL`, re-run once with `pick_model.py <id> --after <CODE>` (escalating Master + Worker to `deepseek-v4-pro`) unless `--contingency` bypasses Master switching. End the loop.
   e. If context is near compaction or > 6 steps ran in this session, stop with `CONTEXT`.
4. **Gate** — run the gate step through `step-runner` (prepares gate report, `docs/rules/WORKFLOW.md#phase-end`) and stop `HUMAN_STEP`.

Final message to Quan: steps merged this session · where it stopped and why · exact next action · command to continue.
