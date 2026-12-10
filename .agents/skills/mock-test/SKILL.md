---
name: vibechem-mock-test
description: >-
  Dry-run VibeChem's >90% weekly quota router, contingency plan decision, and
  Antigravity PreToolUse hook safely without modifying files. Use when Quan runs
  /mock-test.
---

# VibeChem Mock Test (Antigravity / Read-Only)

Read first: docs/rules/MODELS.md#weekly-quota-gate-90-golden-rule, docs/TOOLS.md#6-dual-platform-setup.

Dry-run only. Never modify files, commit, or push.

1. Check if Quan provided both weekly percentages (`claude%`, `agy%`, optional `step-id` defaulting to `T4.07`).
   - If either percentage is missing, **ask Quan to check T3 `Usage → Limits` (`/usage-limits`) or CLI `/usage` and reply with both weekly percentages** before running the check.
2. Run:
   ```
   uv run python scripts/mock_test.py --claude <claude%> --agy <agy%> --platform antigravity --step <step-id>
   ```
3. Run a **100% harmless read-only live hook probe** via `run_command`:
   ```
   git config --global --get user.name
   ```
   - If blocked by `VibeChem gate: global git config is outside the project` → record **`Live PreToolUse hook: PASS (active & enforcing)`**.
   - If it runs without being blocked → record **`Live PreToolUse hook: FAIL (.agents/hooks.json not active or approved in T3 Code)`**.
4. Print verbatim: the current usage, the plan decision (`70/30-Parallel` / `Contingency-A` / `Contingency-B` / `HARD_STOP`), the action/switch instruction, the model routing preview, the guardrail self-check lines, and the live PreToolUse hook result.
