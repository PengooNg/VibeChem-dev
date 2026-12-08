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
Active plans (decided 2026-12-08): **Claude Pro** (`sonnet` medium default, `opus` medium for Opus rule, `haiku` low for `Explore`/`scribe`) + **Google AI Pro** on Antigravity (**Gemini 4 Neon** and **Gemini 4 Hydrogen**).

| Role | Normal mode (both < 90%) | Contingency A (Claude ≥ 90%) |
|---|---|---|
| Code step execution | Claude `sonnet` / `opus` (Opus rule) | Antigravity **Gemini 4 Neon** (thread-pinned) |
| Search, `/status`, ticks | Claude `haiku` (`Explore`, `scribe`) | Antigravity **Gemini 4 Hydrogen** (read-only/ticks) |
| Independent PR & architecture review (R18) | Antigravity **Gemini 4 Neon** (read-only) | Neon self-review + Quan review on `HARD_PATHS` |
| Multi-theme/locale screenshots, `/audit-ui quick`, CI logs | Antigravity **Gemini 4 Hydrogen** | Antigravity **Gemini 4 Hydrogen** |

**Antigravity pinning caveat:** Antigravity subagent calls accept only tiers (`inherit`, `flash_lite`, `flash`, `pro`), not named models. Pin **Gemini 4 Neon** vs **Gemini 4 Hydrogen** at the **T3 Code thread level** instead of relying on subagent tiers, and avoid parallel Antigravity subagent fan-outs (they drain the shared 5-hour/weekly pool).

## Weekly quota gate (>90% golden rule)
Before executing **any** step, review, or subagent run, verify the weekly usage percentage of **both** Claude Code and Antigravity:
1. If Quan has not already given both weekly percentages in the message, **ask Quan to check T3 Code → `Usage → Limits`** (`mod+u` or `/usage-limits`; ensure `Settings → Providers → Usage access` is enabled for Antigravity) or CLI `/usage`, and **confirm both percentages before running anything**.
2. If the active platform is **≥ 90%** and the other is **< 90%**, do **not** run on the saturated platform — immediately tell Quan to switch to the contingency platform (`Claude ≥ 90%` → Gemini 4 Neon in Contingency A; `Antigravity ≥ 90%` → Claude in Contingency B).
3. If both are **≥ 90%** (or unreadable), **HARD STOP** immediately and query Quan without executing anything.
4. **Important T3 behavior:** T3 Code does **not** automatically switch providers at 90% — Orchestrator V2 only pauses and auto-resumes on a 100% hard limit via its server-side queue. Applying the 90% threshold is therefore a mandatory preflight check before starting work.

Log one line at session start: `Quota: Claude <X>% · Antigravity <Y>% → Mode: <Normal|Contingency-A|Contingency-B|STOP>`.

| Claude Weekly % | Antigravity Weekly % | Mode | Action |
|---|---|---|---|
| `< 90%` | `< 90%` | **Normal** | Claude writes and merges; Antigravity performs independent read-only review and Layer 3 UX/UI audits. |
| `≥ 90%` | `< 90%` | **Contingency A** | Freeze Claude completely. **Gemini 4 Neon** executes steps via `AGENTS.md`, `.agents/skills/`, and `.agents/hooks.json`. Steps touching `HARD_PATHS` stop as a draft PR ready for Quan's review (`HUMAN_STEP`, never auto-merged). |
| `< 90%` | `≥ 90%` | **Contingency B** | Freeze Antigravity completely. Claude runs solo with Sonnet default + quiet test hooks. |
| `≥ 90%` | `≥ 90%` | **HARD STOP** | Execute nothing. Do not edit files or spawn subagents; report both percentages, reset windows, and current PR/checkpoint, and query Quan. |
