---
name: vibechem-bug
description: >-
  Fixes a VibeChem GitHub issue on Antigravity (Gemini 4 Neon) following the bug
  protocol (failing test first, root cause before code). Use during Contingency A
  when Claude Code is >= 90% or when explicitly requested.
---

# VibeChem Bug Protocol (Antigravity / Gemini 4 Neon)

Read first: docs/QA.md#6-bug-protocol, docs/rules/WORKFLOW.md#session-preflight, docs/rules/WORKFLOW.md#merging-a-step, docs/rules/CODING.md, docs/rules/MODELS.md.

1. **Quota Preflight (Step 0):** Check both Claude Code and Antigravity weekly % before starting. Stop immediately if both ≥ 90%.
2. **Preflight & issue read:** Run docs/rules/WORKFLOW.md#session-preflight, then `gh issue view <issue-number>`. Load `.claude/skills/ponytail/SKILL.md` (grep every caller of the touched function; fix the root cause once).
3. **Reproduce first:** Branch `bug-<n>-<short>` from `phase-<N>`. Write the smallest failing test that reproduces the bug, commit, push, and open a draft PR `[BUG #<n>] …` targeting `phase-<N>`.
4. **Wait for Quan's OK:** Show Quan the failing test and a 2–3 sentence root cause, and wait for approval before changing implementation code.
5. **Fix & review:** Implement the minimal fix, verify with `uv run python scripts/check.py --fast`, run tiered review per docs/QA.md#reviewer-tiers (`.claude/skills/ponytail-review/SKILL.md`, plus `.claude/agents/silent-failure-hunter.md` on R1/R2 or any error/I/O/state-handling fix), fill the PR sections (Root cause, Fix, Test added, Possibly affected areas), and add a `docs/PROGRESS.md` Step-log row (`BUG #<n>`).
6. **Merge rule:** For **S1** bugs or fixes touching `HARD_PATHS`, stop `HUMAN_STEP` for Quan's review; otherwise merge via `uv run python scripts/merge_step.py <pr>` once CI is green.
