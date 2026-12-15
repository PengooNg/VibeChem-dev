# Models: Master & OpenCode Worker Orchestration

> Read this when running `next step`, `contingency`, `/phase`, `/step`, `/resume`, `/bug`, or delegating via `delegate_task`. Updated 2026-12-15 (cap- & pricing-balanced OpenCode Go routing).

## Master vs. OpenCode Worker Fleet
Masters (**Claude** and **Antigravity**) plan, specify, delegate, review diffs, run checks, and manage PRs/merges — never bulk-coding features or boilerplate tests. Coding execution goes to **OpenCode Go** workers (`docs/rules/WORKER.md`) via T3 `delegate_task`.

| Tier | Model | Monthly Cap & In/Out/Cache ($/1M) | Role & Owns | Does NOT Do |
|---|---|---|---|---|
| **Master (Hard)** | **Claude Opus 5.5** / **Antigravity Gemini 4 Neon (High)** | Subscription | Orchestrates only truly hard tasks (`Size L`, `⚑opus`, `HARD_PATHS`, phase gates, `S1_BUG`, 1× retry after failure), reviews R2 diffs (`mle-reviewer` / security), drafts `council` stops, evaluates Phase 7 competitor Excel items. | Bulk Python/TS coding, routine UI work, boilerplate tests, i18n/Learn drafting. |
| **Master (Default)** | **Claude Sonnet 5.5** / **Antigravity Gemini 4 Neon** | Subscription | Orchestrates all standard steps (standard blocks, stats, reports, templates, UI/plots/settings/guided mode), runs R1/R2 diff reviews, handles PR templates, `PROGRESS.md`/`TASKS.md`, and trivial 1–5 line nits. | Multi-file feature coding, complex new algorithms without Opus/DeepSeek Pro. |
| **QA Support** | **Antigravity Gemini 4 Hydrogen** | Subscription | 4-theme × 3-locale × multi-viewport (`800×600`–`2560×1440`, `200%` zoom) visual sweeps, `/audit-ui`, `pnpm check:i18n`, CI log triage, `/status`, Phase 7 resize/scaling verification. | Coding, architecture, math review. |
| **Worker (Primary Workhorse)** | `opencode-go/deepseek-v4.1-flash` *(1214)* | **$100** · $0.15 / $0.60 / **$0.003** (~1,820 steps) | **Primary high-volume workhorse:** all standard `vibechem_core` blocks, `vibechem_engine` API/exports/CLI, unit/reference/API tests, backend bugs, **plus bulk Learn & i18n** (`T6.18a`, `T6.18b`, `T4.10`). | UI/CSS layout polish, dependency decisions, `TASKS.md`/`PROGRESS.md`, PR merges. |
| **Worker (Hard Backend)** | `opencode-go/deepseek-v4-pro` | **$15** · $0.66 / $1.98 / $0.022 (~69 steps) | Hard math/compiler/leakage steps (`T6.06b`, `T6.06c`, `T6.07a`, `T6.08b`, `T6.09b`), `HARD_PATHS` (`native/`, `compiler/`, `scheduler/`, `executor/`, `cache/`, `transfer/`), and 1× escalations after `flash`. | Routine UI, Learn content, PR merges. |
| **Worker (UI Multi-Plot & Canvas)** | `opencode-go/kimi-k3.1-pro` | **$60** · $2.00 / $10.00 / $0.20 (~55–62 steps) | Heavy multi-plot & spatial canvas screens: `T6.10b` (Diagnostic plots), `T6.11a` (Exploration plots), `T6.12b` (Figure composer), `T6.17a` (Canvas auto-layout/focus/favourites). | Backend math, PR merges. |
| **Worker (Flagship Interactive UX)** | `opencode-go/minimax-m4` | **$15** · $0.80 / $3.10 / $0.05 (~47 steps) | Flagship interactive UX & polish: `T6.11b` (Spectra viewer), `T6.16` (Guided mode), `T6.17b` (Settings/tips/a11y/R127 UI), Phase 7 core UX polish. | Chemometrics math, compiler/leakage code, PR merges. |
| **Worker (High-Volume UI Wiring & E2E)** | `opencode-go/mimo-v2.6-pro` | **$15** · $0.435 / $0.87 / **$0.0036** (~134 steps) | High-throughput non-👁 UI wiring (`T6.14b` UI, `T6.15` UI), Playwright resize/layout stress specs, rapid Phase 7 CSS scale passes & overflow relief. | Complex chemometrics, security formats. |
| **Worker (Phase 7 Visual Refactors)** | `opencode-go/qwen4-max` | **$15** · $1.50 / $4.50 / $0.075 (~25–29 steps) | Reserved for Phase 7 screenshot-to-code bug fixes and multi-file responsive/scaling refactors across many components. | Default Phase 6 single-file steps. |
| **Worker (Short-Turn Backup)** | `opencode-go/glm-5.4` | **$15** · $1.40 / $4.40 / **$0.26** (~23 steps) | **Short-turn (≤ 5 turns) only:** one-shot template JSON fixtures, Jinja templates, or targeted second-opinion fixes (`$0.26/M` cache read is 87× DeepSeek Flash). *(Do not use `glm-5.3-flash`.)* | Long multi-turn coding loops, bulk Learn/i18n, `HARD_PATHS`. |
| **Light native helpers** | `claude` `haiku` (low) | Subscription | Quick local read-only lookups (`Explore`/`scribe`). Never Fable or `best`. | Code edits, gate decisions. |

Effort on Claude is `medium` (never `high`, `xhigh`, or `max` unless Quan asks).

### OpenCode Go cap-balancing rules
1. **Exploit `$100` DeepSeek Flash 1214 (`$0.003/M` cache read) for all high-turn loops:** Standard backend code + bulk Learn/i18n (`T6.18a`, `T6.18b`) run here at ~3% cap impact for all of Phase 6.
2. **Split UI across 3 caps instead of burning MiniMax's `$15` alone:** `kimi-k3.1-pro` (`$60`) carries heavy plot/canvas steps (`T6.10b`, `T6.11a`, `T6.12b`, `T6.17a`), `minimax-m4` (`$15`) handles flagship interactive UX (`T6.11b`, `T6.16`, `T6.17b`), and `mimo-v2.6-pro` (`$15`, `$0.0036/M` cache read) absorbs non-👁 UI wiring, Playwright stress specs, and Phase 7 CSS scale sweeps.
3. **Protect `$15` heavy-cache models:** Reserve `deepseek-v4-pro` for hard math/compiler/escalations, hold `qwen4-max` for Phase 7 screenshot-driven multi-file fixes, and keep `glm-5.4` (`$0.26/M` cache read) strictly to short-turn (≤ 5 turns) tasks.
4. **Overflow at ~70–80% cap:** `minimax-m4` → `kimi-k3.1-pro` (complex UX) or `mimo-v2.6-pro` (CSS/wiring); `deepseek-v4-pro` → `deepseek-v4.1-flash` (with tighter Master brief); `qwen4-max` → `kimi-k3.1-pro` or `mimo-v2.6-pro`.

## Opus rule
Run `uv run python scripts/pick_model.py <step-id> [--after <STOP_CODE>] [--platform claude|antigravity] [--contingency]`. It selects **Opus** (on Claude) / **Neon (High)** (on Antigravity) **only** when one of Rules 1–4 holds; every other step uses **Sonnet** / **Neon**:
1. The step heading in `docs/TASKS.md` matches `Size L\b` or carries `⚑opus` (currently `T6.07a`, `T6.08b`).
2. The step's `Files:` list touches genuinely hard engine/native/transfer paths (`HARD_PATHS` in `scripts/pick_model.py`): `packages/native/**`, `vibechem_native/**`, `packages/engine/src/vibechem_engine/{scheduler,executor,compiler,cache}/**`, or `packages/core/src/vibechem_core/blocks/transfer/**`. *(Routine `blocks/validate`, `blocks/split`, `blocks/select`, `metrics.py`, and `docs/METHODS.md` edits run on Sonnet / Neon + DeepSeek.)*
3. It is a phase-gate step (`\bgate\b`), or a resume after `S1_BUG`.
4. **Escalation:** a Sonnet/Neon step stopped with `CI_RED`, `ESTIMATE`, or a failed reference test → re-run **once** with `--after CI_RED|ESTIMATE|REF_FAIL` (escalating both Master tier and OpenCode worker to `deepseek-v4-pro` for backend).

Record the Master and Worker in `docs/PROGRESS.md` (`Model` column, e.g. `sonnet → deepseek-v4.1-flash` or `opus (rule 2) → deepseek-v4-pro`).

## Auto-routing: `next step` vs `contingency`
- **No 90% weekly quota gate:** Both platforms run freely without preflight quota prompts or `HARD_STOP` thresholds.
- **No mandatory cross-platform Neon `/review-pr` stop:** Because an OpenCode Go subagent authors the implementation and the Master (a different model/provider) audits the full diff before merge, author ≠ judge is already preserved. `pick_model.py --check-diff` reports `HARD_PATH` tier info and exits `0` without blocking merge; `.agents/skills/review-pr/SKILL.md` stays available on demand.
- **`next step` (both Claude and Antigravity threads):**
  1. Master runs `uv run python scripts/pick_model.py --next <N> --platform <claude|antigravity> --exclude <open-pr-steps>` (preferring backend/hard steps on Claude and UI/Learn steps on Antigravity, automatically falling back to any ready step if the preferred lane has none left).
  2. Master uses the printed **Master** tier (`sonnet`/`opus` or `neon`/`neon (high)`) — if the step needs a different tier than the active thread, switch or invoke the right tier cleanly — and delegates coding via `delegate_task` to the printed **Worker** (`opencode-go/...`) with `.cache/worker-briefs/<step-id>.md` and `docs/rules/WORKER.md`.
- **`contingency` (when Quan types `contingency`):**
  1. Pass `--contingency` to `pick_model.py`.
  2. **Auto-Master selection is bypassed:** the current thread's pinned model executes Master orchestration directly (never asks Quan to switch platforms or models), and workspace folder checks allow either `c:\dev\vibechem` or `c:\dev\vibechem-agy`.
  3. Master still writes `.cache/worker-briefs/<step-id>.md` and auto-delegates coding to the selected OpenCode Go worker.
