---
description: Dry-run VibeChem's Master/Worker orchestration router and PreToolUse permission hooks safely without modifying files.
argument-hint: "[step-id] [contingency]"
disable-model-invocation: true
---

Read first: docs/rules/MODELS.md, docs/TOOLS.md#6-dual-platform-setup.

Dry-run only. Never modify files, commit, or push.

1. Parse `$ARGUMENTS` (`[step-id]` defaulting to `T6.06a`; include `--contingency` if `contingency` is present).
2. Run:
   ```
   uv run python scripts/mock_test.py --platform claude --step <step-id> [--contingency]
   ```
3. Run a **100% harmless read-only live hook probe** via Bash:
   ```
   git config --global --get user.name
   ```
   - If blocked by `VibeChem gate: global git config is outside the project` → record **`Live PreToolUse hook: PASS (active & enforcing)`**.
   - If it runs without being blocked → record **`Live PreToolUse hook: FAIL (hooks not approved in T3 Code — switch to Auto-accept edits and approve .claude/settings.json hooks)`**.
4. Print verbatim: orchestration mode, Master & OpenCode worker preview, guardrail self-checks (`[PASS]`/`[INFO]`/`[FAIL]`), and the live PreToolUse hook result.
