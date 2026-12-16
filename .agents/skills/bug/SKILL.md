---
name: vibechem-bug
description: >-
  Fixes a VibeChem GitHub issue on Antigravity (Master) following the bug protocol
  (failing test first, root cause before code), delegating code edits to OpenCode workers.
---

# VibeChem Bug Protocol (Antigravity Master)

Read first: docs/QA.md#6-bug-protocol, docs/rules/WORKFLOW.md#session-preflight, docs/rules/WORKFLOW.md#merging-a-step, docs/rules/CODING.md, docs/rules/MODELS.md, docs/rules/WORKER.md.

1. **Preflight & issue read:** Run `docs/rules/WORKFLOW.md#session-preflight`, then `gh issue view <issue-number>`. Load `.claude/skills/ponytail/SKILL.md` (grep every caller of the touched function; fix the root cause once).
2. **Reproduce first:** Branch `bug-<n>-<short>` from `origin/phase-<N>`. Delegate to `deepseek-v4.1-flash` (`1×` default for repro tests and backend) — or `mimo-v2.6-pro` only for `👁` UI visual fixes (with `deepseek-v4-pro` / `minimax-m4` escalation-only, or Neon solo if OpenCode is exhausted or Quan asks) — to write the smallest failing test that reproduces the bug, commit, push, and open a draft PR `[BUG #<n>] …` targeting `phase-<N>`.
3. **Wait for Quan's OK:** Show Quan the failing test and a 2–3 sentence root cause, and wait for approval before changing implementation code.
4. **Fix & review:** Delegate the minimal fix via `.cache/worker-briefs/bug-<n>.md`, verify with `uv run python scripts/check.py --fast`, run tiered review per `docs/QA.md#reviewer-tiers` (`.claude/skills/ponytail-review/SKILL.md` + `.claude/agents/silent-failure-hunter.md` when triggered), fill the PR sections (Root cause, Fix, Test added, Possibly affected areas), and add a `docs/PROGRESS.md` Step-log row (`BUG #<n>`).
5. **Merge rule:** For **S1** bugs stop `HUMAN_STEP` for Quan's review; otherwise merge via `uv run python scripts/merge_step.py <pr>` once CI is green.
