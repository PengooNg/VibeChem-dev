# Archive — Owner Decisions (Phases 0–6)

> Consolidated from `docs/TASKS.md` (`v0.4`–`v1.8` decision log) and `docs/PROGRESS.md` (`## Stops` resolved decisions) on 2026-12-20. Phase gate decision records also live in `docs/archive/PROGRESS-phases-0-6.md`.

## Roadmap & Orchestration Changelog (`TASKS.md` v0.4–v1.8)

> Status: v1.8 · Last updated: 2026-12-16
> v1.8: Shared-meter OpenCode Go routing (2026-12-16): retired `kimi-k3.1-pro`/`qwen4-max`/`glm-5.4`; `deepseek-v4.1-flash` defaults backend/non-👁 UI/Learn/tests/e2e, `mimo-v2.6-pro` handles 👁 UI/Phase 7 CSS, `deepseek-v4-pro`/`minimax-m4` reserved for `HARD_PATHS`/escalations; added zero-config **Master-Solo override** when OpenCode is exhausted or commanded by Quan.
> v1.7: Master/Worker orchestration sync (2026-12-16): `T6.07a`/`T6.08b` tagged `⚑opus` (narrowed `HARD_PATHS`); Phase 7 structured around competitor feature-gap Excel intake (Track 7A), exhaustive resize/scaling break-testing (Track 7B), and gate/debt sweep (Track 7C); Phase 8 outline gains Master/Worker routing preview.
> v1.6: Quan's notes at the T5.07 review (2026-12-11): Phase 6 builds on the existing layout (no rebuild) and starts with result plots, save model and predict (new T6.00a, T6.00b; T6.04a, T6.13a, T6.13b moved up); Phase 7 is Quan's internal alpha, left blank; the v1.0 release is Phase 8. Folding T5.06 into Phase 7 is *proposed* (approved by merging the gate PR).
> v1.5: Phase 6 detailed at the T5.07 gate (*proposed* until Quan merges the gate PR): T6.01a–T6.21. T5.05d (licence texts + versions, R117/R121) *proposed* at the same gate.
> v1.4: T5.00b split (estimate L): grid search progress + cancel (R106 (2)) moved to the new step T5.00c, which needs Quan's approval of `runners/__init__.py`.
> v1.3: Phase 4 gate (T4.12, *proposed* until Quan merges the gate PR) — Phase 5 detailed (T5.00 engine and T5.00b UI gate fixes added before T5.01).
> v1.2: revise 261206 (Quan, 2026-12-06, Q1/Q2 approved) — new Phase 4 steps T4.06r (design direction, 👤), T4.06d, T4.06e, T4.06f, T4.06g, T4.02d, T4.09b, T4.09c, T4.10b, T4.10c (👤), T4.13a, T4.13b; T4.07 and T4.12 amended (`/audit-ui`); Phase 6 outline gains Learn content, per-type peeks, favourites, focus mode, auto-layout, Export `.py`. T4.08, T4.10, T4.11, T4.11b now run after T4.13b.
> v1.1: Phase 2 gate decided (Quan, 2026-11-29): gate PR #92 merged, so T2.15 and the Phase 3–4 detail are approved; T2.15 done (3.1x accepted on the laptop, R65); pipeline format v1 frozen (DATA_MODEL §6).
> v1.0: Phase 2 gate (T2.14, *proposed* until Quan approves the gate PR) — **T2.15 dataset transfer by memory map** *proposed (T2.14)* before `phase-2 → main` (R65); Phases 3 and 4 detailed (Phase 3 kernels from the T2.12 profiling report: Kennard–Stone/SPXY only, NumPy fix first, kernel conditional).
> v0.9: Phase 1 gate (Quan, 2026-11-27) — new first Phase 2 step **T2.00 CI false-pass guards** (R42); leakage and row_index guards in the T2.04, T2.05 and T2.10a "Done when" (R39, R40); Phase 4 outline gains app dependency major upgrades (Dependabot #27).
> v0.8: tooling v0.5 — K removed from the workflow: the `· K ·` / `· Q ·` area tags are gone from the step headings, Quan reviews everything (docs/QA.md#8-review-checklists), risks go to `docs/RISKS.md`.
> v0.7: T1.00b pengoo port inventory (Quan's request) — Phase 1 and T2.10 reuse lines name the pengoo function to port and the defect to fix (TECH_STACK.md §11.2); Duplex in T1.10 *proposed (T1.00b)*.
> v0.6: T1.00 Quasar port inventory — Phase 1 and Phase 6 reuse lines name the Quasar/Orange module to port or the library to wrap (TECH_STACK.md §11.1); **T1.06b vendor readers** *proposed (T1.00)* — Quan approves by merging the T1.00 PR, or deletes the T1.06b row and block.
> v0.5: Playwright CLI + design skills installed in T0.04; first Electron e2e test in T0.10; every `app/` step has a visual check (docs/TOOLS.md#51-visual-check-by-step-type); 👤 glyph-set step added to Phase 4.
> v0.4: **phase mode** — Quan types `/phase N`; Claude Code runs the steps below in order, each step = one PR merged into branch `phase-N`, until the gate or a stop condition (docs/rules/WORKFLOW.md#phase-mode). Phases run in numeric order. 👤 steps are prepared by Claude Code and finished/merged by Quan.

## Resolved Stops & Decisions (`PROGRESS.md` Phases 0–6)

| Date | Step | Code | What was needed | Resolved (date, how) |
|---|---|---|---|---|
| 2026-12-18 | T6.21 | S1_BUG, HUMAN_STEP | Gate mle-reviewer: model package predicts with the maximum LV count in `search_max` (S1 #227, R141, reproduced) and S1 in test-set replay (R142, reproduced); Phase 6 gate review, QA §9.1 items 1–10 on the Beta, merges | S1_BUG resolved: #230 (bugs #227, #228, #229); HUMAN_STEP open |
| 2026-12-16 | T6.07a | MISSING_INPUT | A usable OpenCode worker model (deepseek-v4-pro missing from T3 Code / blocked) | resolved 2026-12-16: Decision by Quan: deepseek-v4.1-flash for cp2–cp4, Master fixes reference failures itself |
| 2026-12-11 | T5.07 | HUMAN_STEP | Phase 5 gate review and decisions 1–7; merge the gate PR; QA §9.1 items 1–9 on the installed Alpha | gate resolved 2026-12-11: Quan merged #177 (approves T5.05d, the Phase 6 detail and folding T5.06 into Phase 7); the manual QA items on the installed Alpha stay open in **Needs you** |
| 2026-12-10 | T5.03 | MISSING_INPUT | Screenshots of the OS warning dialogs (no Mac, no clean Windows VM); decision on the R93 attribution link, which fails `/audit-ui` C1 | resolved 2026-12-11: merge without screenshots (taken at T5.07); hit area enlarged |
| 2026-12-10 | T4.12 | HUMAN_STEP | Phase 4 gate review and decisions; merge #162 and #113 | resolved 2026-12-10: Quan merged #162 and #113 (approves the Phase 5 detail and R105 b–d) |
| 2026-12-09 | T4.13a | HUMAN_STEP | Review ADR-012, format v2 and `flatten_pipeline`; merge #149 | resolved 2026-12-09: Quan merged #149 |
| 2026-12-09 | T4.10c | HUMAN_STEP | Review maths and JA/VI Learn text; merge #148 | resolved 2026-12-09: Quan merged #148 |
| 2026-12-09 | T4.11b | QUESTION | TypeScript 7 has no JS API (typescript-eslint, openapi-typescript, check-i18n.mjs): keep 6.0.x or add `@typescript/typescript6` | resolved 2026-12-09: Decision by Quan: keep TypeScript 6.0.x; TS 7 deferred; R11 stays open |
| 2026-12-06 | T4.06r | HUMAN_STEP | Pick a design direction and decide the ring/sparkline ban; merge #130 after `/resume` records the pick | pick resolved 2026-12-06: A+B with 9 revisions, ring + sparkline kept, changes 2–6 accepted; merge resolved 2026-12-06: Quan merged #130 |
| 2026-12-03 | T4.03 | ESTIMATE | Split T4.03: 30 of 32 operations have no typed response and WebSocket events are not in OpenAPI; 5 checkpoints against size S | resolved 2026-12-03: Decision by Quan: A (if no risk); split into T4.03a (#120) and T4.03b |
| 2026-12-02 | T3.05 | HUMAN_STEP | Phase 3 gate review and decisions; required checks for the T3.02 jobs; merge #111 and #106 | open |
| 2026-12-01 | T3.02 | HUMAN_STEP | Add `tsan (linux)` and `lint (native)` to the rulesets' required checks and `REQUIRED_CHECKS`, merge #107 | resolved 2026-12-02: #107 merged (`REQUIRED_CHECKS` in `merge_step.py` still lists neither job; Quan-only file) |
| 2026-11-28 | T2.14 | HUMAN_STEP | Phase 2 gate review and decisions; merge the gate PR #92 | resolved 2026-11-29: Quan merged #92, decided items 1–9 (see "Phase 2 gate"), QA §9.1 items 2–4 passed on his machine |
| 2026-11-27 | T2.05 | noted | `check.py` `leakage suite` line printed SKIP (R54, Quan-only file) | resolved 2026-11-29: gate patch applied in #100 |
| 2026-11-27 | T2.00 | noted | two Quan-only patches of issue #64 (`check.py` exit 5 → FAIL, `merge_step.py` required jobs) | resolved 2026-11-29: applied in #101 and #102 (Quan's go-ahead) |
| 2026-11-28 | T2.10d | HUMAN_STEP | Review METHODS#nested-cv, N32, `block_ref`, §4.7 point 5, D-026; merge #86 | resolved 2026-11-28: Quan merged #86 |
| 2026-11-28 | T2.10c | HUMAN_STEP | Review METHODS#grid-search, N30, N31, `search_space`; merge #85 | resolved 2026-11-28: Quan merged #85 |
| 2026-11-28 | T2.10b | HUMAN_STEP | Review N28, N29 and two codes; merge #83 | resolved 2026-11-28: Quan merged #83 |
| 2026-11-27 | T2.10a | HUMAN_STEP | Review METHODS §9, N17–N27; merge #81 | resolved 2026-11-28: Quan merged #81 |
| 2026-11-28 | BUG #84 | QUESTION | OpenBLAS wheels on macOS (A) or a bit-identity waiver (B) | resolved 2026-11-28: Quan chose A, applied in #96 |
| 2026-11-27 | T2.08 | RED_FLAG | `check (macos)` red since T2.07 (#76): loosen `test_workers_stay_warm_with_one_blas_thread` (test file outside the step) | resolved 2026-11-27: Quan "yes": set equality → subset (no new worker process) in #75, BLAS=1 assertion unchanged; #76 closed, R59 closed |
| 2026-11-27 | T2.04 | QUESTION | Decide DATA_MODEL §4.7.2 (`refit_per_fold` vs container nodes) before the compiler | resolved 2026-11-27: Quan chose option 1 (`refit_per_fold`, no container nodes); R51 closed |
| 2026-11-27 | T2.00 | HUMAN_STEP | Apply the `check.py` / `merge_step.py` patches, merge #63 | resolved 2026-11-27: Quan merged #63; the two patches deferred to issue #64 |
| 2026-11-26 | T1.15 | S1_BUG, HUMAN_STEP | Suspected S1 #58 (SPXY) from the gate mle-reviewer; Phase 1 gate review and merges | S1_BUG resolved 2026-11-27: Quan approved the recommendation, fixed in #59; gate decisions recorded 2026-11-27; gate item 7 (R script for R32) resolved 2026-11-27: Quan delivered the R values, added in #61; HUMAN_STEP (merges) open |
| 2026-11-25 | T1.00b | HUMAN_STEP (gate item) | Approve proposed catalog rows, Duplex, PyWavelets candidate | resolved 2026-11-27 at the Phase 1 gate: all approved |
| 2026-11-26 | T1.12b | QUESTION | Confirm VIP weights for SIMPLS models (R, unit columns), dropping SIMPLS components on precision loss, `algorithm` default `nipals` | 2026-11-26, Quan: yes to all three |
| 2026-11-26 | T1.12a | QUESTION | Confirm the `model.pls` port layout (DATA_MODEL §4.5) and the `n_components` bound rule | 2026-11-26, Quan: layout accepted; fixed size above n_min → error, searched maximum above n_min → capped with warning, n_min components → MLR caution warning |
| 2026-11-26 | T1.10 | QUESTION | `group_aware` default and the multi-output return convention | 2026-11-26, Quan: both accepted (`group_aware` default true; several data outputs → dict keyed by `port_id`, DATA_MODEL §4.2); recorded in T1.11 |
| 2026-11-25 | T1.04 | HUMAN_STEP | §0 choices answered by Quan 2026-11-25; merge #36 and run `/phase 1` | resolved 2026-11-26: #36 merged, Phase 1 steps T1.07–T1.09 run on it |
| 2026-11-26 | BUG #44 | QUESTION, RED_FLAG ×2, ESTIMATE | Only Quan edits the gate; code-review found bypasses in all three patches | 2026-11-26, Quan: option A (won't fix, gate reverted to `phase-1`, deny tests kept). Earlier patches were applied by Claude with `git apply` on Quan's chat approval, against docs/TOOLS.md#52-permission-gate |
| 2026-11-25 | T1.05 | DOC_CONFLICT | TECH_STACK §3.1 did not allow openpyxl (or jcamp) in `vibechem_core`; pyarrow vs core tables | 2026-11-25, Quan: "pyarrow:B" (core tables = name → NumPy array, no pyarrow in core) and "yes" (file-format libraries from §1.2/§11 allowed inside `vibechem_core/io/`, openpyxl a required runtime dependency, no defusedxml) |
| 2026-11-23 | T0.08 | MISSING_INPUT | Quan to choose the reference datasets | 2026-11-23, Quan chose gasoline NIR (A) + olive oil FTIR (C); Tecator (B) dropped |
