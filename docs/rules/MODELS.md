# Models: Master & OpenCode Worker Orchestration

> Read this when running `next step`, `contingency`, `/phase`, `/step`, `/resume`, `/bug`, or delegating via `delegate_task`. Updated 2026-12-16 (shared-meter 2-tier OpenCode Go routing + Master-Solo override).

## Master vs. OpenCode Worker Fleet
Masters (**Claude** and **Antigravity**) plan, specify, delegate, review diffs, run checks, and manage PRs/merges — never bulk-coding features or boilerplate tests unless running in **Master-Solo Override** (below). Coding execution goes to **OpenCode Go** workers (`docs/rules/WORKER.md`) via T3 `delegate_task`.

OpenCode Go operates a **single unified monthly dollar pool** (`meter_% = token_cost / model_cap`, with rolling guardrails: **5h = 20%**, **weekly = 50%**, **monthly = 100%**). Each model's dollar cap is a burn-rate divisor, not a separate bucket.

| Tier | Model | Divisor & In/Out/Cache ($/1M) · Burn vs Flash | Role & Owns | Does NOT Do |
|---|---|---|---|---|
| **Master (Hard)** | **Claude Opus 5.5** / **Antigravity Gemini 4 Neon (High)** | Subscription | Orchestrates truly hard tasks (`Size L`, `⚑opus`, `HARD_PATHS`, phase gates, `S1_BUG`, 1× retry after failure), reviews R2 diffs (`mle-reviewer` / security), drafts `council` stops, evaluates Phase 7 competitor Excel items; runs solo when OpenCode is exhausted or commanded by Quan. | Bulk coding when OpenCode Flash/MiMo quota is healthy. |
| **Master (Default)** | **Claude Sonnet 5.5** / **Antigravity Gemini 4 Neon** | Subscription | Orchestrates standard steps, runs R1/R2 diff reviews, handles PR templates, `PROGRESS.md`/`TASKS.md`, trivial 1–5 line nits; runs solo when OpenCode is exhausted or commanded by Quan. | Multi-file feature coding when OpenCode Flash/MiMo quota is healthy. |
| **QA Support** | **Antigravity Gemini 4 Hydrogen** | Subscription | 4-theme × 3-locale × multi-viewport (`800×600`–`2560×1440`, `200%` zoom) visual sweeps, `/audit-ui`, `pnpm check:i18n`, CI log triage, `/status`, Phase 7 resize/scaling verification. | Coding, architecture, math review. |
| **Worker (Default Workhorse)** | `opencode-go/deepseek-v4.1-flash` *(1214)* | **$100** · $0.15 / $0.60 / **$0.003** (**1×** baseline) | **Default workhorse:** standard backend (`T6.06a/b`, `T6.07b`, `T6.08a`, `T6.09a/b`, `T6.10a`, `T6.12a`, `T6.14a`), non-👁 UI wiring (`T6.14b`, `T6.15`), Learn/i18n (`T6.18a/b`, `T4.10`), **plus** unit tests, i18n, and Playwright/e2e scaffolding & debugging on every step. | Visual layout/CSS polish on `👁` screens, `TASKS.md`/`PROGRESS.md`, PR merges. |
| **Worker (UI Visual / Layout)** | `opencode-go/mimo-v2.6-pro` | **$15** · $0.435 / $0.87 / **$0.0036** (**13×** · 8× cache) | Primary `👁` UI/plots/canvas visual component & CSS worker (`T6.10b`, `T6.12b`, `T6.16`, `T6.17a`, `T6.17b` UI, Phase 7 responsive passes) and 1× non-👁 UI escalation. Focused component/CSS checkpoints only. | Unit/e2e/Playwright debug loops, chemometrics math, PR merges. |
| **Worker (Hard Core / Escalation)** | `opencode-go/deepseek-v4-pro` | **$15** · $0.66 / $1.98 / $0.022 (**29×**) | Surgical core checkpoints on `HARD_PATHS` / `⚑opus` / `Size L` (`T6.06c`, `T6.07a`, `T6.08b`) and 1× backend escalation (`--after`). | Routine backend/UI, Playwright/test debug loops, PR merges. |
| **Worker (UX Escalation Only)** | `opencode-go/minimax-m4` | **$15** · $0.80 / $3.10 / $0.05 (**46×**) | **1× capped visual/UX escalation only** when `mimo-v2.6-pro` fails a visual/UX audit on a `👁` step (`--after`). | Multi-checkpoint builds, Playwright debug loops, backend math, PR merges. |
| **Light native helpers** | `claude` `haiku` (low) | Subscription | Quick local read-only lookups (`Explore`/`scribe`). Never Fable or `best`. | Code edits, gate decisions. |

**Retired from default routing:** `opencode-go/kimi-k3.1-pro` (**38×** — `$60` cap divisor is offset by `$10/M` output and `$0.20/M` cache read), `opencode-go/qwen4-max` (**74×**), `opencode-go/glm-5.4` (**133×**, `$0.26/M` cache read), and `glm-5.3-flash`.

Effort on Claude is `medium` (never `high`, `xhigh`, or `max` unless Quan asks).

### Shared-meter anti-burn rules
1. **One unified OpenCode meter:** Switching between OpenCode Go models draws from the same 5h (`20%`), weekly (`50%`), and monthly (`100%`) pool — never "overflow" to retired high-burn models (`kimi-k3.1-pro`, `qwen4-max`, `glm-5.4`).
2. **Split checkpoints on every `👁` and `HARD_PATHS` step:** Keep data/state helpers, i18n keys, unit tests, and Playwright e2e scaffolding/debugging on `deepseek-v4.1-flash` (`1×`). Restrict `>1×` workers (`mimo-v2.6-pro`, `deepseek-v4-pro`, `minimax-m4`) strictly to focused component/CSS or core-algorithm checkpoints.
3. **2-retry circuit breaker on `>1×` workers:** If `mimo-v2.6-pro`, `deepseek-v4-pro`, or `minimax-m4` hits the same harness, environment, or test failure twice (for example `ELECTRON_RUN_AS_NODE=1`), stop immediately and return `WORKER_BLOCKED` instead of burning cached turns.
4. **Escalation ladder (`--after CI_RED|ESTIMATE|REF_FAIL|S1_BUG`):** Backend `deepseek-v4.1-flash` → `deepseek-v4-pro`; non-👁 UI `deepseek-v4.1-flash` → `mimo-v2.6-pro`; `👁` UI `mimo-v2.6-pro` → `minimax-m4` (1-checkpoint cap).

## Opus rule
Run `uv run python scripts/pick_model.py <step-id> [--after <STOP_CODE>] [--platform claude|antigravity] [--contingency]`. It selects **Opus** (on Claude) / **Neon (High)** (on Antigravity) **only** when one of Rules 1–4 holds; every other step uses **Sonnet** / **Neon**:
1. The step heading in `docs/TASKS.md` matches `Size L\b` or carries `⚑opus` (currently `T6.07a`, `T6.08b`).
2. The step's `Files:` list touches genuinely hard engine/native/transfer paths (`HARD_PATHS` in `scripts/pick_model.py`): `packages/native/**`, `vibechem_native/**`, `packages/engine/src/vibechem_engine/{scheduler,executor,compiler,cache}/**`, or `packages/core/src/vibechem_core/blocks/transfer/**`. *(Routine `blocks/validate`, `blocks/split`, `blocks/select`, `metrics.py`, and `docs/METHODS.md` edits run on Sonnet / Neon + DeepSeek Flash.)*
3. It is a phase-gate step (`\bgate\b`), or a resume after `S1_BUG`.
4. **Escalation:** a Sonnet/Neon step stopped with `CI_RED`, `ESTIMATE`, or a failed reference test → re-run **once** with `--after CI_RED|ESTIMATE|REF_FAIL` (escalating Master tier and OpenCode worker: backend → `deepseek-v4-pro`, non-👁 UI → `mimo-v2.6-pro`, `👁` UI → `minimax-m4`).

Record the Master and Worker in `docs/PROGRESS.md` (`Model` column, e.g. `sonnet → deepseek-v4.1-flash`, `neon → mimo-v2.6-pro`, or `neon (solo)` / `neon → mimo-v2.6-pro + master solo`).

## Auto-routing: `next step` vs `contingency`
- **No 90% weekly quota gate:** Both platforms run freely without preflight quota prompts or `HARD_STOP` thresholds.
- **No mandatory cross-platform Neon `/review-pr` stop:** Because an OpenCode Go subagent authors the implementation and the Master (a different model/provider) audits the full diff before merge, author ≠ judge is already preserved. `pick_model.py --check-diff` reports `HARD_PATH` tier info and exits `0` without blocking merge; `.agents/skills/review-pr/SKILL.md` stays available on demand.
- **Master-Solo Override (OpenCode exhausted or Quan command):** Whenever OpenCode Go hits its 5h, weekly, or monthly limit (before or mid-step) **or** Quan directly instructs Claude (`Sonnet`/`Opus`) or Antigravity (`Neon`) to replace the worker (*"do it solo"*, *"no worker"*, *"code it yourself"*), the active Master executes the implementation directly with **zero config, hook, or flag changes** — skip `.cache/worker-briefs/` and `delegate_task`, follow the same TDD, `ponytail-review` / tiered checklists, `check.py --fast`, and `merge_step.py` flow, and log `Model: <master> (solo)` (or `<master> → <worker> + master solo` for mid-step takeover) in `docs/PROGRESS.md`. If a `HARD_PATHS` or `⚑opus` step is authored completely solo, Quan may optionally request cross-platform `/review-pr #<pr>` on demand.
- **`next step` (both Claude and Antigravity threads):**
  1. Master runs `uv run python scripts/pick_model.py --next <N> --platform <claude|antigravity> --exclude <open-pr-steps>` (preferring backend/hard steps on Claude and UI/Learn steps on Antigravity, automatically falling back to any ready step if the preferred lane has none left).
  2. Master uses the printed **Master** tier (`sonnet`/`opus` or `neon`/`neon (high)`) — if the step needs a different tier than the active thread, switch or invoke the right tier cleanly — and delegates coding via `delegate_task` to the printed **Worker** (`opencode-go/...`) with `.cache/worker-briefs/<step-id>.md` and `docs/rules/WORKER.md` (unless Master-Solo Override is active).
- **`contingency` (when Quan types `contingency`):**
  1. Pass `--contingency` to `pick_model.py`.
  2. **Auto-Master selection is bypassed:** the current thread's pinned model executes Master orchestration directly (never asks Quan to switch platforms or models), and workspace folder checks allow either `c:\dev\vibechem` or `c:\dev\vibechem-agy`.
  3. Master still writes `.cache/worker-briefs/<step-id>.md` and auto-delegates coding to the selected OpenCode Go worker (or executes solo if OpenCode Go is exhausted or Quan says so).
