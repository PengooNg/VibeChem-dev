---
name: vibechem-mock-test
description: >-
  Dry-run VibeChem's Master/Worker orchestration router and Antigravity PreToolUse
  hook safely without modifying files. Use when Quan runs /mock-test.
---

# VibeChem Mock Test (Antigravity / Read-Only)

Read first: docs/rules/MODELS.md, docs/TOOLS.md#6-dual-platform-setup.

Dry-run only. Never modify files, commit, or push.

1. Check if Quan gave an optional `step-id` (default `T6.06a`) or `contingency`.
2. Run:
   ```
   uv run python scripts/mock_test.py --platform antigravity --step <step-id> [--contingency]
   ```
3. Run a **100% harmless read-only live hook probe** via `run_command`:
   ```
   git config --global --get user.name
   ```
   - If blocked by `VibeChem gate: global git config is outside the project` → record **`Live PreToolUse hook: PASS (active & enforcing)`**.
   - If it runs without being blocked → record **`Live PreToolUse hook: FAIL (.agents/hooks.json not active or approved in T3 Code)`**.
4. Print verbatim: orchestration mode, Master & OpenCode worker preview, guardrail self-checks (`[PASS]`/`[INFO]`/`[FAIL]`), and the live PreToolUse hook result.
