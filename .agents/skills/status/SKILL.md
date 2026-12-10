---
name: vibechem-status
description: >-
  Read-only VibeChem status summary (phase progress, last merged steps, open/paused
  PRs, Needs you items, health, and Claude/Antigravity weekly quota mode). Use on
  Antigravity (prefer Gemini 4 Hydrogen) when asked for status or where we are.
---

# VibeChem Status (Read-Only)

Read first: docs/rules/WORKFLOW.md#status-request, docs/rules/MODELS.md#weekly-quota-gate-90-golden-rule.

Read-only: modify nothing.

1. Check weekly quota % for Claude Code and Antigravity (`T3 /usage-limits` or CLI `/usage`).
2. `git fetch --all --prune`.
3. Read `docs/TASKS.md`, `docs/PROGRESS.md`, and open `docs/RISKS.md` rows **from the active phase branch** (`git show origin/phase-<N>:docs/PROGRESS.md`), not only the local working tree.
4. Check `gh pr list --state open`, `gh issue list --search "label:S1,S2" --state open`, and `gh run list --workflow nightly.yml --limit 1`.
5. Reply concisely in this order:
   - **Quota & Mode:** `Claude <X>% · Antigravity <Y>% → <70/30-Parallel|Contingency-A|Contingency-B|STOP>`
   - **Phase:** N — name · steps ticked x/y · phase PR link
   - **Just finished:** last 3 merged steps (date, PR)
   - **In progress / paused / stopped:** step, PR, checkpoint, machine, stop code
   - **Needs you:** each open item with exact action
   - **Health:** nightly result, open S1/S2 bugs, red PRs, open high-impact RISKS rows
   - **Next:** exact command or action Quan should take
