---
description: Run one VibeChem TASKS.md step (supports `next step`, `contingency`, or `/step <ID> [wait]`).
argument-hint: "[step-id|next] [wait] [contingency]"
disable-model-invocation: true
---

Read first: docs/rules/WORKFLOW.md#session-preflight, #how-a-step-runs, #stop-conditions; docs/rules/MODELS.md.

Check whether Quan passed `contingency` (if so, add `--contingency` to `pick_model.py` so auto-Master selection is bypassed and the current thread's model stays Master).
1. Determine phase `<N>` (from active phase in `docs/TASKS.md` if `next`, or from `$0`). Run `uv run python scripts/pick_model.py --check-workspace --platform claude --phase <N> [--contingency]`. If it exits `4`, **stop immediately** with the mismatch error. Do session preflight (`docs/rules/WORKFLOW.md#session-preflight`).
2. If no step ID was given (`next step`), run `uv run python scripts/pick_model.py --next <N> --platform claude [--contingency] --exclude <open-pr-ids>` to auto-pick step, Master tier, and OpenCode worker. Otherwise run `uv run python scripts/pick_model.py <step-id> --info --platform claude [--contingency]`.
3. If `wait` was requested, write the plan (`docs/handoff/<step-id>.md`) and Execution Packet (`.cache/worker-briefs/<step-id>.md`) and wait for Quan's approval before calling `delegate_task`.
4. Otherwise delegate to `step-runner` with the selected Master tier (`opus` / `sonnet`, or `inherit` under `--contingency`) and assigned OpenCode Go worker (`opencode-go/...`). Show the `▶ T<x> <title> (Master: <master>, Worker: <worker>)` line.

Report `COMPLETED T<x>` / `DONE` or `STOP` in caveman voice (load `caveman`; DONE/STOP blocks stay verbatim; `council` answer ≤ 5 lines on stops). Do not start another step.
