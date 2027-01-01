# VibeChem — Tasks

> Status: v1.9 · Last updated: 2026-12-20
> Phase 0–6 step descriptions are archived in `docs/archive/TASKS-phases-0-6.md`.
> Phase 0–6 owner decisions (`v0.4`–`v1.8` and resolved stops) are archived in `docs/archive/DECISIONS-phases-0-6.md`.
> The complete Phase 0–6 checklist stays below in `## Status overview`.

## Run order
| Order | Phase | Branch | Ends with |
|---|---|---|---|
| 1 | 0 Foundations + walking skeleton | `phase-0` | Skeleton installers on 3 OS |
| 2 | 1 Core library | `phase-1` | `vibechem-core` 0.1 |
| 3 | 2 Pipeline engine | `phase-2` | `vibechem-core` 0.2 + CLI |
| 4 | 3 Native kernels | `phase-3` | `vibechem-native` 0.1 |
| 5 | 4 Engine API + UI | `phase-4` | Dev build of the app |
| 6 | 5 Desktop hardening | `phase-5` | **Alpha** (internal) |
| 7 | 6 P0 breadth | `phase-6` | **Beta = demo v0** |
| 8 | 7 Internal alpha (Quan) | `phase-7` | Quan's feedback fixed |
| 9 | 8 v1.0 release | `phase-8` | **v1.0** |
A phase starts only after the previous phase's PR is merged into `main`.

## How to run
- Whole phase: `/phase 1` · one step: `/step T1.07` (add `wait` to approve its plan first) · continue after a stop: `/resume [your answer]` · progress: `/status` · bug: `/bug <issue>`.
- A ticked box means "merged into the phase branch". It reaches `main` at the phase gate.

**Size** (planning estimate; Claude Code re-estimates in its plan): **S** = 1–2 checkpoints · **M** = 3–4 checkpoints · **L** = split into a/b steps when starting (docs/rules/CODING.md#reuse-first-and-estimate-before-committing (12.4)).
**Reuse** = candidates to evaluate first (TECH_STACK.md §11). "—" means nothing obvious; still do the §12 search if the step is M.
Legend: 👤 = Claude Code prepares, Quan acts and merges (stop `HUMAN_STEP`). Quan reviews every step (docs/QA.md#8-review-checklists); the agents per area are in TOOLS.md §3.

## Status overview
| Phase 0 | Phase 1 | Phase 2 |
|---|---|---|
| [x] T0.01 CI smoke 👤 | [x] T1.00 Quasar port inventory 👤 | [x] T2.00 CI false-pass guards 👤 |
| | [x] T1.00b pengoo port inventory | [x] T2.01 Port types |
| [x] T0.02 Repo skeleton + legal + labels 👤 | [x] T1.01 SpectralDataset | [x] T2.02 Pipeline graph |
| [x] T0.03 Python workspace + check.py | [x] T1.02a Block contract: base + registry | [x] T2.03 Pipeline file format |
| [x] T0.04 App workspace | [x] T1.02b Block contract: state + sklearn wrapper | [x] T2.04 Graph compiler |
| [x] T0.05 Native skeleton | [x] T1.03 Parameter schema | [x] T2.05 Leakage rules + suite |
| [x] T0.06 Full CI + rulesets 👤 | [x] T1.04 METHODS.md part 1 👤 | [x] T2.06 Cache |
| [x] T0.07 QA tooling | [x] T1.05 CSV/Excel readers | [x] T2.07 Executor + seeds |
| [x] T0.08 Reference datasets 👤 | [x] T1.06 JCAMP/SPC readers | [x] T2.08 Scheduler |
| [x] T0.09 Skeleton engine | [x] T1.06b Vendor readers | [x] T2.09 Crash recovery |
| [x] T0.10 Skeleton UI | [x] T1.07 SNV, MSC, detrend, cut | [x] T2.10a CV runner + LV rules 👤 |
| | | [x] T2.10b CV of PLS2 + PLS-DA, `model` output 👤 |
| | | [x] T2.10c Preprocessing grid search 👤 |
| | | [x] T2.10d Nested CV 👤 |
| [x] T0.11 Skeleton shell + installers | [x] T1.08 Savitzky–Golay | [x] T2.11 Python API + CLI |
| [x] T0.12 Spike: transport | [x] T1.09 Scaling blocks | [x] T2.12 Benchmarks + profiling |
| [x] T0.13 Spike: parallel | [x] T1.10 KS, SPXY, random split | [x] T2.13 Golden pipeline |
| [x] T0.14 Port-type design 👤 | [x] T1.11 CV fold generators | [x] T2.15 Dataset transfer by memory map |
| [x] T0.15 Phase gate 👤 | [x] T1.12a PLS: NIPALS wrap + LV sweep | [x] T2.14 Phase gate 👤 (Quan: go, 2026-11-29) |
| | [x] T1.12b PLS: SIMPLS + VIP | |
| | [x] T1.13 PLS-DA | |
| | [x] T1.14 Metrics | |
| | [x] T1.15 Reproduce published result + gate 👤 | |

| Phase 3 | Phase 4 |
|---|---|
| [x] T3.01 Native template hardening | [x] T4.01a Engine server: system, blocks, projects |
| [x] T3.02 Native CI gating 👤 | [x] T4.01b Engine server: imports, datasets, pipelines |
| [x] T3.03 KS/SPXY without the n × n matrix | [x] T4.02a Result cache and memory budget in the run path |
| [x] T3.04 KS/SPXY native kernel *(conditional)* | [x] T4.02b Runs and WebSocket events |
| [x] T3.05 Phase gate 👤 | [x] T4.02c Results and cache routes |
| | [x] T4.03a Engine response and event models |
| | [x] T4.03b OpenAPI → TypeScript client |
| | [x] T4.04 Preview service |
| | [x] T4.04g Glyph set and block widget 👤 |
| | [x] T4.05 Block library panel |
| | [x] T4.06a Block node and typed connectable canvas |
| | [x] T4.06c Canvas tweaks: state rings, node shading, port hit area, multi-select |
| | [x] T4.06b Run states, markers, save and reload |
| | [x] T4.06r Design direction review and redesign 👤 |
| | [x] T4.06d Craft foundation |
| | [x] T4.06h Themes: daylight, golden hour, moonlight, campfire |
| | [x] T4.06e Canvas navigation, shortcuts, undo |
| | [x] T4.06f Quick insert, palette, context menu, selection bar |
| | [x] T4.06g Canvas tabs |
| | [x] T4.07 Auto-generated inspector |
| | [x] T4.02d Engine: block cost, estimates, auto-run lane |
| | [x] T4.09 Jobs panel |
| | [x] T4.09b Run HUD, execution toolbar and run-from-block |
| | [x] T4.09c Resource meter |
| | [x] T4.10b Learn popover and panel framework |
| | [x] T4.10c Learn pilots: SNV, Savitzky–Golay, PLS 👤 |
| | [x] T4.13a Pipeline format v2: groups, frames, notes (engine) |
| | [x] T4.13b Groups, frames and notes on the canvas |
| | [x] T4.08a Spectra viewer |
| | [x] T4.08b Remove the walking skeleton |
| | [x] T4.10 i18n completeness |
| | [x] T4.11 Engine restart handling |
| | [x] T4.11b App dependency major upgrades |
| | [x] T4.12 Phase gate 👤 |

Phase 4 order from T4.06r to T4.13b: revise 261206, approved by Quan 2026-12-06 (Q1); T4.08a, T4.08b, T4.10, T4.11 and T4.11b follow it, before the gate.

| Phase 5 *(proposed, T4.12)* |
|---|
| [x] T5.00 Phase 4 gate fixes |
| [x] T5.00b Phase 4 UI gate fixes 👁 |
| [x] T5.00c Grid search progress + cancel |
| [x] T5.01 Production Electron shell + supervision |
| [x] T5.02 Engine bundle size budget |
| [x] T5.03 Installers + first-launch guide (EN/JA/VI) |
| [x] T5.04 Update check + diagnostics |
| [x] T5.05 e2e tests for the core flows |
| [x] T5.05b Minimal CSV import screen 👁 |
| [x] T5.05c Show validation metrics in the Inspector 👁 |
| [x] T5.05d Ship licence texts and align versions |
| [x] T5.07 Phase gate 👤 (Quan: merged #177, 2026-12-11) |

| Phase 6 *(approved at T5.07, #177)* |
|---|
| [x] T6.00a Predictions and residuals from a model run |
| [x] T6.00b Predicted-vs-measured and residual plots 👁 |
| [x] T6.04a PCA with T² and Q |
| [x] T6.13a Model package and prediction with applicability domain 🔒 |
| [x] T6.13b Predict mode screen 👁 |
| [x] T6.01a Smoothing, signal conversion and scaling blocks |
| [x] T6.01b Normalisations, EMSC, spike removal and PCA denoising |
| [x] T6.02 Baseline correction blocks |
| [x] T6.03a Data handling blocks |
| [x] T6.03b Metadata merge, multi-file import and data export (engine) |
| [x] T6.03c Import screen: all formats, preview and dataset picker 👁 |
| [x] T6.04b Clustering, correlation, SNR and band integration |
| [x] T6.05a Remaining splits and validation schemes |
| [x] T6.05b Permutation test |
| [x] T6.06a Variable importance: VIP, selectivity ratio, jackknife |
| [x] T6.06b iPLS, SPA and CARS |
| [x] T6.06c Selection inside cross-validation and stability map |
| [x] T6.07a PCR and MLR, validation runners for any regression model |
| [x] T6.07b Ridge, Lasso and Elastic Net |
| [x] T6.08a LDA, QDA, PCA-LDA and kNN |
| [x] T6.08b SIMCA |
| [x] T6.09a Statistical test blocks |
| [x] T6.09b Model comparison and ISO 12099 tests |
| [x] T6.10a Diagnostics data: residuals, leverage, influence, confusion matrix, ROC |
| [x] T6.10b Diagnostic plots and peeks 👁 |
| [x] T6.11a Exploration plots 👁 |
| [x] T6.11b Spectra viewer: Quasar-level functions 👁 |
| [x] T6.12a Figure export: TIFF, EPS, PDF, SVG, PNG (engine) |
| [x] T6.12b Figure composer screen 👁 |
| [x] T6.14a Report, methods paragraph and bibliography (engine) 🔒 |
| [x] T6.14b Python export and export buttons |
| [x] T6.15 Pipeline templates |
| [x] T6.16 Guided mode 👁 |
| [x] T6.17a Canvas: favourites, focus mode, auto-layout and open UI defects 👁 |
| [x] T6.17b Settings panel, student tips and accessibility limits 👁 |
| [x] T6.18a Learn content: data, preprocessing and exploration blocks |
| [x] T6.18b Learn content: splits, validation, selection, models and statistics |
| [–] T6.19 S6 study 👤 (waived by Quan 2026-12-18, not run) |
| [–] T6.20 S7 study 👤 (waived by Quan 2026-12-18, not run) |
| [x] T6.21 Phase 6 gate (= demo v0) 👤 (merged #180, 2026-12-18) |

Phase 7 (`t7-phase7-work`, PR #232) and Phase 8 outline follow below.

---

---

## Phase 7 — Internal alpha (Quan)
*Structured 2026-12-16; updated 2026-12-20 with the Phase 7 evaluation scheme.*

### Phase 7 Execution & Evaluation Scheme
- **Branch & single PR:** ALL Phase 7 work lands on `t7-phase7-work` targeting `phase-7` via **one draft PR (`#232`)**. Never push directly to `phase-7` or `main`.
- **Swarm model rule:** Swarm **only** `opencode-go/deepseek-v4.1-flash` (`1×` shared-meter cost) in isolated worktrees. Never swarm `deepseek-v4-pro`, `mimo-v2.6-pro`, or `minimax-m4`. Escalate after 2 failed Flash retries directly to Claude Sonnet 5.5 (UI/TS/review) or Claude Opus 5.5 (core/math/architecture/security).
- **Parallel vs. serial waves:** Spawn up to 3–4 concurrent `deepseek-v4.1-flash` workers only when allowed files do not overlap. Run stacked or shared-file tasks serially.
- **One-page worker briefs & 7-field report:** Workers read only `.cache/worker-briefs/<id>.md`, `docs/rules/WORKER.md`, and named target files. Each worker returns 7 fields: `Task ID` · `Task Name` · `Status` · `How` · `Why` · `Checks` · `Ref`.
- **Two-tier evaluation loop (avoids the 8-minute Evaluation Wall):**
  1. **Fast worker proxy (10–20 s):** Run only targeted checks (`vitest <file>` + `tsc`, or `pytest <file>` + `ruff` + `pyright`, or a targeted micro-benchmark) inside each worker loop.
  2. **Cleanroom section gate (once per section):** After integrating a section into `t7-phase7-work`, Master runs full `uv run python scripts/check.py --fast` + Playwright visual/a11y checks + one Claude Sonnet/Opus audit, then pushes one checkpoint to PR #232.
- **UI/UX critique & overlap rule:** Use **Emil Kowalski's 4 skills** (`break-ui`, `review-animations`, `animation-performance`, `prototype`) + **Taste Skill** (`.claude/skills/taste-skill/SKILL.md`) + `audit-ui` (`probe.js` + `@axe-core/playwright`), following `docs/UI_GUIDE.md` §1.3 Color Principle. When external UI sources overlap (including `UI-sources.xlsx`), present options and ask Quan before locking final tokens or components.
- **Intake workbooks:** Quan returns `docs/research/phase7-feedback-form.xlsx` (4-tab zero-sort intake) and `docs/research/UI-sources.xlsx` (design/component references). Neon classifies every item into Sections A–F (`S1`–`S4`, `Bug` / `Feature` / `UI / Layout` / `Plot / Visual` / `i18n / Copy` / `Perf / Size / Arch`).

### Notes from Quan, from R150 (2026-12-18), for the Phase 7 intake
Phase 7 steps are generated at intake; these are inputs for it, not steps. R150 (a) is fixed (default seed 69; manifest records `seed`).
- (b) A `search_max` model that feeds two `validate.cv` nodes cannot be exported (UX choice for multi-model export).
- (c) A `search_max` model wired straight into `validate.test_set` with no CV scores at maximum LV count (decide whether a warning suffices).
- (d) The package has no `y_units` (do not prompt on every export; wait for Quan's design).
- (e) Latent: `multiple=True` wire gathering inside package replay and `runners/test_set.py` keeps only the last wire if multi-input upstream blocks are added later.

### Track 7A — Feature, i18n (`zh` + single CSV), & architecture intake
- Intake from Quan's unsorted `phase7-feedback-form.xlsx` + `UI-sources.xlsx` + `PengooNg/orange3` & `PengooNg/orange-spectroscopy` reference forks.
- Planned topics: Chinese (`zh`) locale with OS CJK font fallback + `scripts/i18n_csv.py` single-CSV round-trip, UX/UI live CSS token tuner (`?stress`), speed/size/dead-code sweep (`R108`, `R126`, `R145`, Electron `.pak` trim), and ADR-013 capability-driven global post-hoc model nodes.

### Track 7B — UI/UX reset & exhaustive break-testing
- Apply `docs/UI_GUIDE.md` §1.3 Color Principle (60-30-10 balance, crisp surface steps, `>= 3:1` UI/ring contrast, prism-derived accent) + Emil Kowalski / Taste Skill critique + `motion` (if approved by Quan).
- Build and run `app/e2e/layout-stress.spec.ts` (`@axe-core/playwright` + visual checks across `800×600`–`2560×1440`, `125%–200%` zoom, 4 themes × locales, worst-case data).

### T7.12 · Stage 12 UX/UI polish, Waves A–C & layout-stress gate
- Stage 12 UI/UX craft overhaul, now as `docs/UI_GUIDE.md` v1.5 has it (Day L1, three text sizes, one control per kind of setting; the Neo-Brutal frame, Font D and the bar art of earlier rounds are retired), unified Ruler/Capsule Spring Detent sliders, Import column roles/types persistence (`column_types`), 86 Learn visuals, Waves B–C hardening (`<200 ms` import health, calibrated limits, fold warnings, rotated supervisor log, `zh` i18n/docs/reports, dead-code retirement), and `app/e2e/layout-stress.spec.ts`.
- cp6 (2027-01-02): full node names and short notation, ports named for the node, Tune in place, pop-outs that keep their state, reports and citations for every pipeline, figure framing and palettes, and docs/rules/RECURRING_MISTAKES.md with its guard test.

### Track 7C — Deferred debt & Phase 7 gate (`T7.99` 👤)
- Debt sweep (`R122` first-launch guide, `R124` coded error logs, `R125` native KS latch/NaN guard, `R108` compile/cache speed, private-repo CI trimming before flipping `VibeChem-dev` private).
- Gate (`T7.99` 👤): `mle-reviewer`, `ponytail-audit`, `ponytail-debt`, full `layout-stress.spec.ts`, `/audit-ui full`, and full `check.py --fast`, then Quan merges `phase-7 → main`.

## Phase 8 — v1.0 release (outline)
T8.01 release workflow + Zenodo · T8.02 docs site · T8.03 feedback channels · T8.04 JOSS paper draft 👤 · T8.05 SignPath application 👤 · T8.06 release checklist (QA §9.2) 👤 · S8 analysis.

- **Master/Worker routing preview:** `T8.01` release workflow + Zenodo (`Master` + `deepseek-v4.1-flash`) · `T8.02` docs site (`Master` + `mimo-v2.6-pro` layout + `deepseek-v4.1-flash` EN/JA/VI drafts) · `T8.03` feedback channels (`Master` + `deepseek-v4.1-flash`) · `T8.04` JOSS paper 👤 / `T8.05` SignPath 👤 / `T8.06` release checklist (QA §9.2) 👤 / `S8` analysis (`Master` + `Hydrogen` + Quan). (Master runs solo without config changes if OpenCode is exhausted or Quan asks.)
