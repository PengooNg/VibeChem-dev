# Models: which model runs what

> Read this when you pick a model or spawn a subagent (phase, step, resume, bug skills). Decision R1 (Quan, 2026-11-27).

## Model per role
| Role | Model | Effort |
|---|---|---|
| Main session / phase runner | `sonnet` (interactive planning with Quan: `/model opusplan`) | medium |
| step-runner, default | `sonnet` | medium |
| step-runner, **Opus rule** (below) | `opus` | medium |
| `Explore` (overrides the built-in), `scribe` | `haiku` | low |
| silent-failure-hunter, cpp-reviewer | `sonnet` | medium |
| mle-reviewer, phase-gate step | `opus` | medium |
| Fable, `best` | never | — |

Effort is never `high`, `xhigh` or `max` unless Quan asks.

## Opus rule
The phase runner (and `/step`, `/resume`, `/bug`) runs `uv run python scripts/pick_model.py <step-id> [--after <STOP_CODE>] [--platform claude|antigravity]`, which prints `opus (rule <n>)` or `sonnet` (or `neon` / `neon (opus-tier, rule <n>)` for Antigravity), and passes that alias as `model:` to the step-runner. Rules 1–3 are checked by the script; rule 4 by the `--after` flag:
1. The step heading in TASKS.md matches `Size L\b` (headings can read `Size L → split into …`) or carries the tag `⚑opus`. (`Size M` was dropped on 2026-12-08 to preserve Claude Pro weekly quota.)
2. The step's file list touches `packages/native/**`, `packages/engine/src/vibechem_engine/{scheduler,executor,compiler,cache}/**`, `packages/core/src/vibechem_core/blocks/{validate,split,select,transfer}/**`, `packages/core/src/vibechem_core/metrics.py`, or `docs/METHODS.md`.
3. It is the phase-gate step, or a resume after `S1_BUG`.
4. **Escalation:** a Sonnet step-runner stopped with `CI_RED`, `ESTIMATE` or a failed reference test → re-run that step **once** with Opus (resume from the handoff note; `--after CI_RED|ESTIMATE|REF_FAIL`). A second failure stops as usual.

Record the model in the step-runner DONE block (`Model: sonnet|opus (rule n)|neon`) and in the `Model` column of the PROGRESS.md Step log, so Quan can tune the rule from real data.

## Precedence of model settings
The Agent tool `model` parameter beats an agent's frontmatter `model:`, which beats `CLAUDE_CODE_SUBAGENT_MODEL`. That variable is only the fallback for agents without a `model:` line (Plan, general-purpose).

## Subscriptions and dual-platform routing
Active plans (updated 2026-12-09): **Claude Pro (70%)** (`sonnet` medium default, `opus` medium for Opus rule, `haiku` low for `Explore`/`scribe`) + **Google AI Pro (30%)** on Antigravity (**Gemini 4 Neon** and **Gemini 4 Hydrogen**).

| Role | Normal mode (70/30 Parallel, both < 90%) | Contingency A (Claude ≥ 90%) |
|---|---|---|
| **Lane A — Claude (~70%, `c:\dev\vibechem`)** | All `HARD_PATHS`, `Size L`, `S1_BUG`, gates (`opus` medium); backend/engine/core/blocks/API/CLI/🔒 and core canvas/inspector/HUD (`sonnet` medium); cross-review of Antigravity PRs (`sonnet`) | Frozen |
| **Lane B — Antigravity (~30%, `c:\dev\vibechem-agy`)** | Mandatory review of Claude `HARD_PATHS` PRs (`Neon` High) and `👁`/`🔒` PRs (`Neon` + `Hydrogen`); standalone UI/plots/jobs/learn/app-upgrades (`Neon` medium); i18n, screenshots, `/audit-ui quick`, CI logs, `/status` (`Hydrogen`) | Runs all steps (**Gemini 4 Neon**, `HARD_PATHS` stop `HUMAN_STEP`) + **Gemini 4 Hydrogen** for screenshots/CI/ticks |
| Search, `/status`, ticks | Claude `haiku` (Lane A) / `Hydrogen` (Lane B) | Antigravity **Gemini 4 Hydrogen** |

**Hard-path review signal (automatic):**
- At step start, `uv run python scripts/pick_model.py <step-id> --info` prints the lane, reviewer, and `[HARD_PATH · AGY REVIEW BEFORE MERGE]` when `HARD_PATHS` is matched.
- Before merge, `step-runner` runs `uv run python scripts/pick_model.py <step-id> --check-diff origin/<phase>`. If any changed file touches `HARD_PATHS` (exit code `3`), `step-runner` **stops `HUMAN_STEP` before merging** and asks Quan to call Antigravity **Gemini 4 Neon (High)** `/review-pr #<pr>`.

**Antigravity pinning caveat:** Antigravity subagent calls accept only tiers (`inherit`, `flash_lite`, `flash`, `pro`), not named models. Pin **Gemini 4 Neon** vs **Gemini 4 Hydrogen** at the **T3 Code thread level** instead of relying on subagent tiers, and avoid parallel Antigravity subagent fan-outs (they drain the shared 5-hour/weekly pool).

## Weekly quota gate (>90% golden rule)
Before executing **any** step, review, or subagent run, verify weekly usage percentage of **both** Claude Code and Antigravity:
1. If Quan has not already given both weekly percentages in the message, **ask Quan to check T3 Code → `Usage → Limits`** (`mod+u` or `/usage-limits`; ensure `Settings → Providers → Usage access` is enabled for Antigravity) or CLI `/usage`, and **confirm both percentages before running anything**.
2. If both are `< 90%`, run **70/30 Parallel**. If Claude's weekly % exceeds Antigravity's by `> 25` percentage points, shift extra flexible non-`HARD_PATHS` steps to Lane B until balanced.
3. If the active platform is **≥ 90%** and the other is **< 90%**, do **not** run on the saturated platform — immediately tell Quan to switch to the contingency platform (`Claude ≥ 90%` → Gemini 4 Neon in Contingency A; `Antigravity ≥ 90%` → Claude in Contingency B).
4. If both are **≥ 90%** (or unreadable), **HARD STOP** immediately and query Quan without executing anything.
5. **Important T3 behavior:** T3 Code does **not** automatically switch providers at 90% — Orchestrator V2 only pauses and auto-resumes on a 100% hard limit via its server-side queue. Applying the 90% threshold is therefore a mandatory preflight check before starting work.

Log one line at session start: `Quota: Claude <X>% · Antigravity <Y>% → Mode: <70/30-Parallel|Contingency-A|Contingency-B|STOP>`.

| Claude Weekly % | Antigravity Weekly % | Mode | Action |
|---|---|---|---|
| `< 90%` | `< 90%` | **70/30 Parallel** | Claude runs Lane A (~70%) and cross-reviews Lane B PRs; Antigravity runs Lane B (~30%) in `c:\dev\vibechem-agy` and reviews Claude `HARD_PATHS`/👁/🔒 PRs. |
| `≥ 90%` | `< 90%` | **Contingency A** | Freeze Claude completely. **Gemini 4 Neon** executes steps via `AGENTS.md`, `.agents/skills/`, and `.agents/hooks.json`. Steps touching `HARD_PATHS` stop as a draft PR ready for Quan's review (`HUMAN_STEP`, never auto-merged). |
| `< 90%` | `≥ 90%` | **Contingency B** | Freeze Antigravity completely. Claude runs solo with Sonnet default + quiet test hooks. |
| `≥ 90%` | `≥ 90%` | **HARD STOP** | Execute nothing. Do not edit files or spawn subagents; report both percentages, reset windows, and current PR/checkpoint, and query Quan. |
