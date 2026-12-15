---
description: Resume the paused or stopped VibeChem step, then continue its phase.
argument-hint: "[answer to the last stop question] [contingency]"
disable-model-invocation: true
---

Read first: docs/rules/WORKFLOW.md#session-preflight, #resuming, #stop-conditions; docs/rules/MODELS.md.

1. Session preflight (`docs/rules/WORKFLOW.md#session-preflight`). Note if Quan included `contingency` (`--contingency` bypasses auto-Master switching).
2. Find the step to resume: open PRs labelled `paused` or `needs-quan` in the active phase (`gh pr list --search "label:paused,needs-quan" --state open`). Take the lowest step ID if multiple. If none, check open draft step PRs or `docs/handoff/*.md` and rebuild handoff from git history if needed.
3. Quan's answer for this resume (may be empty): "$ARGUMENTS". If the stop required Quan's answer (`QUESTION`, `REUSE`, `ESTIMATE`, `DOC_CONFLICT`, `RED_FLAG`) and none was given in chat or PR comments, re-surface the question and stop.
4. Run `uv run python scripts/pick_model.py <step-id> --info --platform claude [--after <STOP_CODE>] [--contingency]`. Delegate to `step-runner` with the selected Master tier (`inherit` under `--contingency`), assigned OpenCode worker, and Quan's answer. Record the answer in the handoff note and PR (`Decision by Quan: …`).
5. After DONE, continue like `/phase` (step 3 onward) for the active phase.

Talk to Quan in caveman voice (load `caveman`); DONE/STOP blocks, `▶`/`✓` lines, and full-sentence questions stay verbatim.
