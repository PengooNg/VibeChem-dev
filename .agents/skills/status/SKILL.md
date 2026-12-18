---
name: vibechem-status
description: >-
  Read-only VibeChem status summary (phase progress, last merged steps, open/paused
  PRs, Needs you items, and health). Use on Antigravity (prefer Gemini 4 Hydrogen)
  when asked for status or where we are.
---

# VibeChem Status (Read-Only)

Read first: docs/rules/WORKFLOW.md#status-request, docs/rules/MODELS.md.

Read-only: modify nothing.

1. `git fetch --all --prune`.
2. Read `docs/TASKS.md`, `docs/PROGRESS.md`, and open `docs/RISKS.md` rows **from the active phase branch** (`git show origin/phase-<N>:docs/PROGRESS.md`), not only the local working tree.
3. Check `gh pr list --state open`, `gh issue list --search "label:S1,S2" --state open`, and `gh run list --workflow nightly.yml --limit 1`.
4. Reply concisely in this order:
   - **Phase:** N — name · steps ticked x/y · phase PR link
   - **Just finished:** last 3 merged steps (date, PR)
   - **In progress / paused / stopped:** step, PR, checkpoint, machine, stop code
   - **Needs you:** each open item with exact action
   - **Health:** nightly result, open S1/S2 bugs, red PRs, open high-impact RISKS rows
   - **Next:** exact command (`next step` or `contingency`) Quan should type
