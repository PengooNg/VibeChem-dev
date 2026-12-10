---
description: Dry-run VibeChem's >90% quota router, plan decision, and PreToolUse permission hooks safely without modifying files. Use when Quan types /mock-test [claude%] [agy%] [step-id].
argument-hint: "[claude%] [agy%] [step-id]"
disable-model-invocation: true
---

Read first: docs/rules/MODELS.md#weekly-quota-gate-90-golden-rule, docs/TOOLS.md#6-dual-platform-setup.

Dry-run only. Never modify files, commit, or push.

1. Parse `$ARGUMENTS` (`[claude%] [agy%] [step-id]`, where `step-id` defaults to `T4.07`).
   - If both weekly percentages were **not** provided in `$ARGUMENTS`, **ask Quan to check T3 `Usage → Limits` (`/usage-limits`) or CLI `/usage` and reply with both weekly percentages** before running the check.
2. Run:
   ```
   uv run python scripts/mock_test.py --claude <claude%> --agy <agy%> --platform claude --step <step-id>
   ```
3. Run a **100% harmless read-only live hook probe** via Bash:
   ```
   git config --global --get user.name
   ```
   - If blocked by `VibeChem gate: global git config is outside the project` → record **`Live PreToolUse hook: PASS (active & enforcing)`**.
   - If it runs without being blocked → record **`Live PreToolUse hook: FAIL (hooks not approved in T3 Code — switch to Auto-accept edits and approve .claude/settings.json hooks)`**.
4. Print verbatim: the current usage, the plan decision (`70/30-Parallel` / `Contingency-A` / `Contingency-B` / `HARD_STOP`), the action/switch instruction, the model routing preview, the guardrail self-check lines, and the live PreToolUse hook result.
