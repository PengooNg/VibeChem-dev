# VibeChem — Progress log

> Written at section checkpoints on `t7-phase7-work` (PR #232). Phase 0–6 history, stops, harness feedback, and gate reports live in `docs/archive/PROGRESS-phases-0-6.md` and `docs/archive/DECISIONS-phases-0-6.md`.

## Now
| Phase | Branch | Phase PR | Last merged step | Next step | Updated | Machine |
|---|---|---|---|---|---|---|
| 7 | `t7-phase7-work` | #232 (→ `phase-7`) | `T6.21` (`#180`, merged `2026-12-18`) | Stage-by-stage audit of Stages 0S–10 (skipped, partial and changed items), then the `T7.99` gate | 2026-12-24 | work-pc |

## Needs you
- 2026-12-20 · T7.00 · action · Remove `"superpowers@claude-plugins-official": true` from `.claude/settings.json` (Quan-only file).
- 2026-12-20 · T7.00 · action · Copy `UI sources.xlsx` into `docs/research/UI-sources.xlsx` and return filled `docs/research/phase7-feedback-form.xlsx`.
- 2026-12-19 · security · noted · GitHub reported 25 Dependabot alerts on the default branch (1 critical, 21 high, 3 moderate); triage before release.

## Step log
| Date | Step | Result | PR | Size est → actual (cp) | Reuse decision | Notes | Model |
|---|---|---|---|---|---|---|---|
| 2027-01-02 | T7.12 cp6 | Quan's round of 2027-01-02: Day L1 colours, three text sizes, one ground for menu and ribbon without the light; full node names with short notation and ports named for the node; one control per kind of setting and Tune in place; a misclick keeps its values; Dock back, Copy and Pop out; reports of every pipeline with citations; figure framing and palettes. Then a review of all of it in the real app (stage 12, agents A–E). New: `docs/rules/RECURRING_MISTAKES.md` and its guard test. | #pending | not estimated | — | `docs/UI_GUIDE.md` v1.5. Open: the titles and captions of the Learn animations are in English in all languages, and their labels are about 9 px in the drawer | gemini-4-neon + claude-opus-5-6 |
| 2026-12-30 | T7.12 cp5 | Locked prototypes built: Neo-Brutal block menu (Day ink, Night "Midnight Ink") with headers in the class colour; Import data always filled; Day and Night only in Settings; import table with five monochrome data types above seven roles, three of them coloured, `Auto` while the type is the detected one, skipped columns grey throughout. Class and Factor are one role: the first goes in as `class_label`, the others as `factors`, and blocks that group by a column find the class by its name. | #244 | not estimated | — | `docs/UI_GUIDE.md` v0.9. Open for Quan: the class is the first factor in file order, also when the reader recognised another column by its name (`Class`); a text column named `Replicate` is still suggested as a factor, so it can become the class | opus-5.6 (solo) |
| 2026-12-29 | T7.12 cp4 | Quan's six points on cp3: the light has its own room beside the menus; Import data always in its colour; no dots beside the import roles; one line per variable range with no number twice; plain library headings; `--hover` and `--selected` instead of grey; one slider (`ui/Slider.tsx`) everywhere. Also: − and + keep the focus, Esc drops a typed range end before it closes the import window, two thumbs in one place can be parted. | #244 | not estimated | — | `docs/UI_GUIDE.md` v0.8; three `hintTriggers` tests failed since cp3 for want of a query client, now fixed | opus-5.6 (solo) |
| 2026-12-28 | T7.12 cp1 | UI audit with Taste Skill and the Emil Kowalski skills, and the open items of the PR #243 gap report. Fixed: focus rings that never showed in the Block panel and menus, small block names in templates, red Stop, page jump on Stop, minimap over blocks, cut and repeated texts. Added: recent projects, rename a project (`PATCH /projects/{id}`), import a folder, a pasted table and recent files. | none yet, local branch `t7-stage12-polish` on top of #243 | not estimated | — | Open: a label that says which Y a model predicts | opus-5.6 (solo) |
| 2026-12-24 | T7.00–T7.10 (Stages 0S–10) | Phase 7 overhaul committed: 0S dependency overrides; 1 bug fixes; 2 engine speed, limits and kept settings; 3 window frame, themes and menu; 4 canvas (Guided mode removed); 5 import window; 6 block panel, Right drawer and result viewers; 7 `validate.validation`, groups and pipeline format 3; 8 plot blocks, figure composer and reports (bottom drawer removed); 9 profiles, hints, Learn pages and animations, crash recovery, problem reports; 10 installer trim, translation CSV and loader, `zh`, SIMPLS default. | #232 | not recorded | — | Written from the git log, not from stage reports; the checklist audit of skipped and partial items is still open | — |
| 2026-12-20 | T7.00 cp5 | Track 0 harness reset: vendored MIT `taste-skill` (hooks stripped), removed 13 redundant skills + 9 stale handoffs, archived Phases 0–6 docs/decisions/closed risks under `docs/archive/`, added `UI_GUIDE.md` §1.3 Color Principle, updated Phase 7 two-tier evaluation scheme (`deepseek-v4.1-flash` swarm, fast worker proxy, once-per-section cleanroom gate, Emil Kowalski + Taste Skill UI critique). | #232 | S: 1 → 1 | vendor `Leonxlnx/taste-skill` (MIT) | `check_doc_refs.py`, `scripts/tests/`, and `check.py --fast` run before push | neon |
| 2026-12-19 | T7.00 cp4 | Added cleaned VibeChem brand SVGs (`assets/brand/`), multi-OS icons (`app/build/icon.{png,ico,icns}` + window icon), README/App/index.html wiring, unit test, and `PengooNg/orange3` + `PengooNg/orange-spectroscopy` fork pins (`THIRD_PARTY.md`, `TECH_STACK.md`). | #232 | S: 1 → 1 | Playwright Chromium + Pillow; no new dependency | `check.py --fast` PASS (2330 Python + 796 app tests) | neon |
| 2026-12-18 | T7.00 cp2–cp3 | Added and simplified `docs/research/phase7-feedback-form.xlsx` (4-sheet zero-sort intake preloaded with 104 tests). | #232 | S: 1 → 2 | `openpyxl` (installed) | Reload verified (4 sheets, 10 DVs, 323 formulas) | neon |
| 2026-12-18 | T7.00 cp1 | Bootstrapped `phase-7` and `t7-phase7-work` (PR #232), added `@axe-core/playwright` devDependency, `?stress` workbench, and 104-row `docs/research/phase7-test-plan.csv`. | #232 | S: 1 → 1 | `@axe-core/playwright` (dev) | `check.py --fast` PASS (2330 Python + 795 app tests) | neon |

## Stops
| Date | Step | Code | What was needed | Resolved (date, how) |
|---|---|---|---|---|
| — | — | — | Phase 0–6 stops archived in `docs/archive/PROGRESS-phases-0-6.md` and `docs/archive/DECISIONS-phases-0-6.md` | — |

## Harness feedback
| Date | Step / PR | Platform & Model | Signal | Symptom & cost | Fix / follow-up |
|---|---|---|---|---|---|
| 2026-12-20 | T7.00 cp5 / #232 | Antigravity (`neon`) | `context` + `eval-wall` | 30 skills + 1.33 MB docs inflated prompt context; full `check.py --fast` reached 8m 10s per run; `superpowers` remained active in `.claude/settings.json`. | Pruned 13 redundant skills, vendored MIT `taste-skill` (hooks off), archived Phases 0–6 docs, switched workers to 10–20 s proxy checks with once-per-section cleanroom gate. |

## Phase gates
Phase 0–6 gate reports are archived in `docs/archive/PROGRESS-phases-0-6.md`. Phase 7 gate (`T7.99`) will be recorded here.
