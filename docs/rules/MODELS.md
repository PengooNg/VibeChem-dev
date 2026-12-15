# Models: Master & OpenCode Worker Orchestration

> Read this when running `next step`, `contingency`, `/phase`, `/step`, `/resume`, `/bug`, or delegating via `delegate_task`. Updated 2026-12-15.

## Master vs. OpenCode Worker Fleet
Masters (**Claude** and **Antigravity**) plan, specify, delegate, review diffs, run checks, and manage PRs/merges — never bulk-coding features or boilerplate tests. Coding execution goes to **OpenCode Go** workers (`docs/rules/WORKER.md`) via T3 `delegate_task`.

| Tier | Model | Role & Owns | Does NOT Do |
|---|---|---|---|
| **Master (Hard)** | **Claude Opus 5.5** / **Antigravity Gemini 4 Neon (High)** | Orchestrates only truly hard tasks (`Size L`, `⚑opus`, `HARD_PATHS`, phase gates, `S1_BUG`, 1× retry after failure), reviews R2 diffs (`mle-reviewer` / security), drafts `council` stops, evaluates Phase 7 competitor Excel items. | Bulk Python/TS coding, routine UI work, boilerplate tests, i18n/Learn drafting. |
| **Master (Default)** | **Claude Sonnet 5.5** / **Antigravity Gemini 4 Neon** | Orchestrates all standard steps (standard blocks, stats, reports, templates, UI/plots/settings/guided mode), runs R1/R2 diff reviews, handles PR templates, `PROGRESS.md`/`TASKS.md`, and trivial 1–5 line nits. | Multi-file feature coding, complex new algorithms without Opus/DeepSeek Pro. |
| **QA Support** | **Antigravity Gemini 4 Hydrogen** | 4-theme × 3-locale × multi-viewport (`800×600`–`2560×1440`, `200%` zoom) visual sweeps, `/audit-ui`, `pnpm check:i18n`, CI log triage, `/status`, Phase 7 resize/scaling verification. | Coding, architecture, math review. |
| **Worker (Primary Backend)** | `opencode-go/deepseek-v4.1-flash` *(Dec 14 "1214")* | Default coding subagent for Python `vibechem_core` blocks, `vibechem_engine` API/exports/CLI, unit/reference/API tests, backend bug fixes. | UI/CSS polish, dependency decisions, `TASKS.md`/`PROGRESS.md`, PR merges. |
| **Worker (Hard Backend)** | `opencode-go/deepseek-v4-pro` | Hard math/compiler/leakage steps (`T6.06b`, `T6.06c`, `T6.07a`, `T6.08b`, `T6.09b`), `HARD_PATHS` (`native/`, `compiler/`, `scheduler/`, `executor/`, `cache/`, `transfer/`), and 1× escalation after `deepseek-v4.1-flash` fails. | Routine UI, Learn content, PR merges. |
| **Worker (Primary UI/UX)** | `opencode-go/minimax-m4` | Primary frontend worker: React/TSX components, uPlot diagnostics/exploration/spectra viewer, Guided mode, Settings, responsive CSS scale fixes, Electron `app/main/` IPC, Playwright e2e & layout stress tests. | Chemometrics math, compiler/leakage code, PR merges. |
| **Worker (Spatial UI)** | `opencode-go/kimi-k3.1-pro` | Spatial canvas, multi-panel Figure Composer (`T6.12b`), Canvas auto-layout/focus/favourites (`T6.17a`), backup for `minimax-m4`. | Backend math, PR merges. |
| **Worker (Refactor / Visual Fix)** | `opencode-go/qwen4-max` | Multi-file cross-cutting refactors and screenshot-driven Phase 7 responsive/scaling fixes across many components. | Default single-file backend blocks. |
| **Worker (Content / i18n)** | `opencode-go/glm-5.4` | Structured high-volume content: `T6.18a`/`T6.18b` Learn entries (KaTeX + EN/JA/VI `learn.json`), template JSON fixtures, JA/VI i18n drafts. *(Do not use `glm-5.3-flash`.)* | `HARD_PATHS`, subtle numerical ports, complex interactive UI/resize bugs. |
| **Worker (Fast UI Overflow)** | `opencode-go/mimo-v2.6-pro` | Low-cost overflow for rapid CSS/styling iterations and small UI adjustments. | Backend logic, complex state bugs. |
| **Light native helpers** | `claude` `haiku` (low) | Quick local read-only lookups (`Explore`/`scribe`). Never Fable or `best`. | Code edits, gate decisions. |

Effort on Claude is `medium` (never `high`, `xhigh`, or `max` unless Quan asks).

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
