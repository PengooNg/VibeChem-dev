# Workflow: steps, stops, resuming, commands, phase mode

> Read this when you start a session, run `next step`, `contingency`, `/phase`, `/step`, `/resume`, or merge a step. Updated 2026-12-16 for shared-meter Master/Worker orchestration and Master-Solo override.

## How a step runs
A step runs via **`next step`**, **`contingency`**, **`/phase N`**, or **`/step <ID>`**. **Master** (Claude or Antigravity) plans from specs, writes `.cache/worker-briefs/<step-id>.md`, and auto-delegates coding via `delegate_task` to the selected **OpenCode Go worker** (`docs/rules/WORKER.md`), then reviews, runs `check.py --fast`, updates docs, and merges.

1. **Select step, Master & Worker:** Run `uv run python scripts/pick_model.py --next <N> --platform <claude|antigravity> --exclude <open-pr-steps>` (or `<step-id> --info --platform <claude|antigravity>`). Add `--contingency` when Quan typed `contingency` (bypasses auto-Master switching so the current thread's model stays Master).
2. **Prepare:** read the step in `docs/TASKS.md`, its row in `docs/TOOLS.md` §3, and only the files/sections the step lists. Check dependencies are ticked; if not → stop (docs/rules/WORKFLOW.md#stop-conditions `DEPENDENCY`).
3. **Already started?** `gh pr list --search "[T<x>]" --state open`. If a PR exists, follow **Resuming** (docs/rules/WORKFLOW.md#resuming).
4. **Plan & Execution Packet:** settle assumptions, reuse scan (`docs/rules/CODING.md#reuse-first-and-estimate-before-committing`), exact schemas/formulas/reference values/CSS scale units (`docs/UI_GUIDE.md#01-responsive-layout-and-scale-units`), target files, and checkable checkpoints (`A4`). Write the handoff plan in `docs/handoff/<step-id>.md` and write a crisp **Execution Packet** in `.cache/worker-briefs/<step-id>.md` (referencing `docs/rules/WORKER.md`). On `👁` or `HARD_PATHS` steps, split checkpoints so unit tests, i18n, and Playwright e2e scaffolding/debugging stay on `deepseek-v4.1-flash` (`1×`), keeping `>1×` workers strictly on focused component/CSS or core-algorithm checkpoints.
   - In normal `next step` / `/phase` mode, proceed unless a stop condition applies. With `/step <ID> wait`, show Quan the plan before delegating.
5. **Branch from the current phase branch:** `git fetch origin phase-<N> && git switch -c t<step>-<short-name> origin/phase-<N>`. Never commit to `main` or directly to `phase-*`.
6. **Delegate & Monitor Checkpoints:** call `orchestrator_capabilities` once per thread, then call `delegate_task` on the selected OpenCode Go worker (`opencode-go/...`) with `.cache/worker-briefs/<step-id>.md`.
   - **Master-Solo override (OpenCode exhausted or Quan command):** if OpenCode Go hits its 5h/weekly/monthly limit (before or mid-step) or Quan instructs the Master (`Sonnet`/`Opus`/`Neon`) to replace the worker directly, skip `.cache/worker-briefs/` and `delegate_task`, implement the step solo with zero config changes, and record `Model: <master> (solo)` (or `<master> → <worker> + master solo` for mid-step takeover) in `docs/PROGRESS.md`.
   - Open a **draft PR** targeting `phase-<N>` after the first checkpoint (`[T<x>] <title>`, label `in-progress`, starting with the Status line).
   - Keep `docs/handoff/<step-id>.md` and the PR Status line current. Stop with `ESTIMATE` if actual checkpoints hit **planned + 2** (S/M steps) or **> 1.5× planned** (L steps with ≥ 4 cp), or if an unapproved subsystem is required.
7. **Master Review & Polish:** review the worker's diff against `docs/QA.md#reviewer-tiers` (`ponytail-review`, plus `silent-failure-hunter` / specialists / security checklist / `/audit-ui` when triggered). Fix tiny 1–5 line nits yourself; for anything larger send one focused revision `delegate_task` to the worker.
8. **Finish:** run full `uv run python scripts/check.py --fast` until 0 failures, tick `docs/TASKS.md`, update `docs/PROGRESS.md` (recording `Master → Worker` in `Model`), delete `docs/handoff/<step-id>.md`, mark PR ready, wait for CI, and merge via `scripts/merge_step.py` (unless 👤).

## Status, context limits and resuming
### Status line
_(first line of every step PR description)_
`Status: <state> · next: <action> · machine: <$VIBECHEM_MACHINE> · updated <YYYY-MM-DD HH:MM>`
States: `cp2/4 done` · `PAUSED at cp2/4` · `STOPPED: <CODE>` · `complete — merging`.

### Stop safely, never mid-section
You cannot see exactly how much context or usage is left, so work so that an interruption at any moment is harmless.

**Always:** keep every checkpoint small (one block, one module, one test group); after each checkpoint tests pass → commit → push → update handoff note and Status line; never start a new file or large edit unless you expect to finish and commit it.

**Stop and hand off (`CONTEXT`) when an observable signal fires:**
- the host warns that context is low or will be compacted;
- **≥ 2 failed attempts** on the same root cause without new evidence (spinning);
- you notice you are re-reading already-inspected files or losing track of earlier decisions.

Whenever a stop, retry loop (> 1 attempt on the same cause), compaction, false gate deny, or tool/review-harness miss occurs, append a one-line entry to `docs/PROGRESS.md#harness-feedback` so phase gates tune the harness from real data.

**How to stop (any stop code, in this order):**
1. Finish or revert the edit in progress so every file is complete and valid.
2. Run the tests for the finished part; record failures rather than hiding them.
3. Commit (`T1.07 WIP cp3: <what is done>`) and push. If no PR exists yet, open the draft PR now.
4. Write/update `docs/handoff/<step-id>.md`:
   ```
   # Handoff — T1.07
   Branch: t1-07-snv-msc   Base: phase-1   Last commit: <hash>   PR: #<number>
   Stop code: CONTEXT   Machine: work-pc
   Plan: <link to plan section or copy>
   Done: cp1 SNV + tests; cp2 MSC + tests
   Not done: cp3 detrend (not started), cp4 cut
   Failing tests (if any): none
   Decisions made: MSC wraps chemotools
   Question for Quan (if any): —
   Files read that matter: docs/METHODS.md#msc, packages/core/src/vibechem_core/block.py
   Next action: implement detrend per METHODS.md#detrend, then property tests
   ```
5. PR: Status line `PAUSED at cp2/4` (for `CONTEXT`) or `STOPPED: <CODE>`; label `paused` (context) or `needs-quan` (any other code); comment with the question or the required action.
6. Report to Quan: **"Stopping safely: <reason>."** + step ID, PR, done, remaining, what Quan must do, and that `/resume` continues.

### Resuming
Read `CLAUDE.md` / `AGENTS.md`, the step in `TASKS.md`, and the handoff note; check out the branch; `git pull`; run the tests; apply Quan's answer if the stop was a question; switch the label back to `in-progress`; continue from "Next action" via Master → OpenCode worker. Do not redo finished checkpoints. If cut off without a note, rebuild the note from the commit history first.

### Two machines
_(work PC on weekdays, laptop on weekends)_
- Every session starts with the **session preflight** (docs/rules/WORKFLOW.md#session-preflight): fetch, clean tree, pull the phase branch, sync environments.
- Never leave work only on one machine: every stop ends with commit + push (docs/rules/WORKFLOW.md#stop-safely-never-mid-section).
- `$VIBECHEM_MACHINE` (set once per machine: `work-pc` / `laptop`) goes in the Status line and handoff note.
- If an open step PR is labelled `in-progress` (not `paused`) when a session starts, it may be running on the other machine or was cut off: ask Quan before touching it.

### Cross-platform handoff (T3 Code)
- **Two persistent Master workspaces:** Claude normally runs in `c:\dev\vibechem` and Antigravity in `c:\dev\vibechem-agy` (`git worktree add --detach C:\dev\vibechem-agy origin/phase-<N>`, with its own `.venv` and `app/node_modules`). OpenCode workers spawned via `delegate_task` operate inside the Master's workspace (or `isolation:"worktree"` when explicitly requested for parallel steps). Run `uv run python scripts/pick_model.py --check-workspace` at start (`--contingency` relaxes the folder check so either platform can run anywhere).
- **Parallel guardrails:** (1) disjoint `Files:` scopes when two Masters run concurrently, (2) independent `depends` in `docs/TASKS.md`, (3) set `VIBECHEM_E2E_PORT` on `vibechem-agy` so Playwright tests do not collide, (4) update `docs/PROGRESS.md` and `docs/TASKS.md` ticks right before merge after pulling the latest `phase-<N>`.
- **T3 permissions & settings:** set new threads to **`Auto-accept edits`** (never `Full access`). Allow `t3-code` MCP in the Quan-only PreToolUse hooks so Masters can call `delegate_task` cleanly.
- **Shared state:** cross-platform/cross-session handoffs communicate through the git branch, `docs/handoff/<step-id>.md`, `.cache/worker-briefs/<step-id>.md`, and the PR Status line — never chat memory alone.

### Status request
_(`/status`, or "where are we?")_
Follow `.claude/skills/status/SKILL.md` or `.agents/skills/status/SKILL.md` (read-only; change nothing).

## Commands
| Command | Use |
|---|---|
| `uv run python scripts/check.py --fast --only <area>` | After each checkpoint (`core`, `engine`, `native`, `app`) |
| `uv run python scripts/check.py --fast` | Before marking a PR ready (must be all PASS) |
| `uv run pytest <test file>` | One test file |
| `pnpm --dir app dev` | Run the app in development |
| `gh pr list --state open` | Steps in progress, paused, stopped |
| `watch_pull_request` (T3) / `gh pr checks <n> --watch` | Wait for CI on a PR (prefer T3 `watch_pull_request` — zero-token wait; `gh --watch` fallback outside T3) |
| `uv run python scripts/merge_step.py <pr>` | The only way to merge a step PR (docs/rules/WORKFLOW.md#merging-a-step) |
Full list: `docs/TECH_STACK.md` §7.

Test and check output is shortened by a hook. If you need the full output, read `.cache/test-logs/latest.log` — don't re-run with pipes.

## Phase mode
### Session preflight
_(every session, every machine)_
1. `git fetch --all --prune`. If the working tree has uncommitted changes → stop and ask Quan (never discard them).
2. Find the active phase: the lowest phase in `TASKS.md` "Run order" with unticked steps. If branch `phase-<N>` does not exist, create it from `main`: `git switch main && git pull && git switch -c phase-<N> && git push -u origin phase-<N>`.
3. In `c:\dev\vibechem`, `git switch phase-<N> && git pull`; in `c:\dev\vibechem-agy`, pull/branch from `origin/phase-<N>`. If `main` has commits the phase branch lacks (e.g. Dependabot), open a small PR `[SYNC] main → phase-<N>` and merge it with `merge_step.py` first.
4. Sync environments when needed: `uv sync` (if `uv.lock` exists), `pnpm --dir app install --frozen-lockfile` (if `app/pnpm-lock.yaml` exists).
5. Open PRs: a `paused` or `needs-quan` step PR in this phase is handled first (docs/rules/WORKFLOW.md#resuming; for `needs-quan` check whether Quan answered in the PR comments or the chat — if not, report it and stop). An `in-progress` PR → ask Quan (docs/rules/WORKFLOW.md#two-machines).

### Merging a step
`uv run python scripts/merge_step.py <pr>` refuses unless: base is `phase-*`; PR is not draft; all CI checks are green; the step is not 👤; title starts with `[T`, `[BUG` or `[SYNC]`. It squash-merges with the PR title as the commit message and deletes the remote step branch.
After the merge, update the **phase PR** (`phase-<N> → main`, draft, title `[PHASE N] <name>`): its description is the live dashboard — steps done, current step, open stops, link to `PROGRESS.md` on the phase branch. Edit it with `gh pr edit`.

### Stop conditions
_(stop the step *and* the phase loop)_
| Code | When | What Quan gets |
|---|---|---|
| `HUMAN_STEP` | A 👤 step: do Master/Worker prep, mark PR ready, don't merge | What to check / do, and "merge the PR, then `next step`" |
| `REUSE` | Any docs/rules/CODING.md#reuse-first-and-estimate-before-committing (12.5) condition | The options table and the recommended answer (drafted with `council`) |
| `ESTIMATE` | Actual ≥ planned + 2 cp (S/M), > 1.5× planned (L, ≥ 4 cp), or a split/unapproved subsystem changes scope | Why, and a re-plan or split proposal (drafted with `council`) |
| `QUESTION` | An assumption that changes behaviour, results, defaults or architecture; vague "Done when" (try `intent-driven-development` first) | One short question with the recommended answer (drafted with `council`) |
| `DOC_CONFLICT` | Docs contradict each other or code; a field/code/type is missing in DATA_MODEL/METHODS | The conflict and a proposed doc change |
| `CI_RED` | Same failing check / root cause still red after 2 fix attempts, or flaky | Failing job, cause found so far |
| `RED_FLAG` | A QA.md §4 red flag you can't avoid (tolerance, deleted test, golden regeneration, files outside step) | Reason and recommended answer (`council`), plus a `docs/RISKS.md` row |
| `S1_BUG` | Suspected silent wrong result or leakage, anywhere | Evidence (test, numbers); a `docs/RISKS.md` row |
| `MISSING_INPUT` | Dataset, pengoo file, credential, tool or account needed and absent | Exactly what is needed and where to put it |
| `DEPENDENCY` | The step depends on an unticked step | Which step |
| `CONTEXT` | docs/rules/WORKFLOW.md#stop-safely-never-mid-section limits | Resume with `/resume` |
| `DESTRUCTIVE` | The step seems to need deleting data, rewriting history or changing settings/rulesets | What and why |
Never stop for something you can answer from the docs. Never continue past a stop by guessing.

### Phase end
When only the phase-gate step is left: run it (it is 👤):
1. Prepare the gate report in `PROGRESS.md` "Phase gates": exit criteria with evidence, health summary on the phase branch, estimate-vs-actual per step, reuse ratio, ADRs to accept, QA.md §9.1 items for this phase, open issues, and a review of `docs/PROGRESS.md#harness-feedback`.
2. Audits, each read by path from `.claude/skills/` or run as an agent: `ponytail-audit` (whole repo), `ponytail-debt` (`shortcut:` ledger), **mle-reviewer**, `production-audit` (from Phase 5), and the infrastructure checklist (QA.md §8, with cpp-reviewer / silent-failure-hunter). Findings go into `docs/RISKS.md`.
3. A `council` go/no-go note (≤ 5 lines) in the gate report.
4. Detail the next phase's steps in `TASKS.md` if they are only an outline, with `product-capability` (from PRD F-xx) and `intent-driven-development` (checkable "Done when" lines).
5. Merge that PR into the phase branch, mark the phase PR **ready**, and stop with `HUMAN_STEP`. Quan does the manual gate and merges the phase PR into `main` (merge commit).
