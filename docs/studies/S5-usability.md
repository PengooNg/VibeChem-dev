# S5 usability study: from a CSV file to a nested-CV PLS model

> Read this when you run the S5 sessions (TASKS.md T5.06) or use their results. Facilitator guide and study note in one file.
> Protocol decided by Quan, 2026-12-11: 5 participants, one session of about 45 minutes each. The report and template part of PRD §7 item 1 is left out (Phase 6).
> Targets: SUS ≥ 70 and ≥ 80 % unaided success on the core tasks (PRD §7 item 7).

## The kit
| File | For |
|---|---|
| [S5-participant.en.md](S5-participant.en.md) · [ja](S5-participant.ja.md) · [vi](S5-participant.vi.md) | Print one per participant: consent, tasks, SUS |
| [S5-observation-sheet.md](S5-observation-sheet.md) | Print one per participant: your notes |
| `testdata/datasets/gasoline_nir.csv` | The data file the participant gets |

The Japanese and Vietnamese SUS wording is our own translation, not a validated version. Read it once before the first session.

## Read this before you book anyone
**The app does not show the result of the model.** A participant can build the nested-CV PLS model and run it, but no RMSE, R² or prediction value appears anywhere: the Inspector of "Nested cross-validation" shows only the line `results · Results`, and the PLS predictions show only their size (60 × 3). The tasks below therefore end at "the run finished". Expect participants to ask where the result is, and expect that to lower the SUS score (docs/RISKS.md R115).

The engine already sends the metrics to the app (`ResultsSummary.metrics`), so showing them is a small change. Recommended: add it, then run the sessions with a fifth task, "How large is the prediction error of your model?".

## What the dry run found
Done on 2026-12-11 with the app from source at `258b070`, on Windows, in English, window 1440 × 900, driven by Playwright. A script knows where to click, so it shows what is possible and what the screen says, not how long a person needs.

The path works: new project, import (all column roles suggested correctly), 3 blocks added by clicking, 4 wires, Run. The run took 5 s and ended "Done" with the "Leakage-safe" badge. No parameter had to be changed.

| # | Finding | Effect on a tester | What you do in the session |
|---|---|---|---|
| 1 | No validation number is shown anywhere (R115) | Cannot tell how good the model is; may think the run failed | Say "The run is finished; this version does not show the numbers yet" and record the reaction |
| 2 | Run with a missing wire shows only "The engine returned an error (HTTP 422)." (issue #174) | No hint which block or input is wrong; the only other cue is a red hollow dot on the port | Record it. Hint only after 3 minutes |
| 3 | "k-fold CV", "Cross-validation" and "Nested cross-validation" are all in the same list; the first only makes the folds that the others need | Likely to add only "Nested cross-validation" and not know what to plug into `folds` | Record which blocks they try |
| 4 | "Nested cross-validation" shows "Search space" and "Inner folds" as raw JSON and "Parallel workers" as -10 | May think something must be typed there | Nothing needs changing; record if they edit them |
| 5 | Blocks added by clicking are placed so that wires loop back across other blocks | Hard to see which wire goes where | Record if they rearrange or lose track |
| 6 | "Import data" is an icon without text and the empty canvas has no import button (R114 e) | May look for it in the block list and add an empty "Dataset" block | The observation sheet has a line for this |

Not tried: the installed app (CI runs the core flows against it), Japanese and Vietnamese screens, macOS and Linux.

## Alpha build
Installers of `phase-5` at `258b070` (includes the import screen). Download needs a GitHub login, so download the files once and hand them to participants yourself. Install notes: [docs/install/](../install/first-launch.en.md). The "releases page" those notes mention has no release yet.

| For | Download | Size |
|---|---|---|
| Windows | [installers-windows](https://github.com/PengooNg/VibeChem-dev/actions/runs/48714763742/artifacts/16487916452) | 216 MB |
| macOS, Apple chip | [installers-macos](https://github.com/PengooNg/VibeChem-dev/actions/runs/48714763742/artifacts/16488265727) | 232 MB |
| macOS, Intel | [installers-macos-intel](https://github.com/PengooNg/VibeChem-dev/actions/runs/48714763742/artifacts/16487942064) | 249 MB |
| Linux (`.deb` and AppImage) | [installers-linux](https://github.com/PengooNg/VibeChem-dev/actions/runs/48714763742/artifacts/16487012715) | 480 MB |

[Run 48714763742](https://github.com/PengooNg/VibeChem-dev/actions/runs/48714763742), all four builds passed. The files expire on 2026-12-25; after that, use the artifacts of the newest `installers` run on `phase-5`.

## Before each session
1. Install the build on the session computer (not part of the participant's task). Start it once.
2. Set the participant's language under the gear icon, then restart the app so that no project is open.
3. Put `gasoline_nir.csv` on the desktop and make an empty folder `S5-P<n>` next to it.
4. Print the participant file and the observation sheet.

## Session plan (about 45 minutes)
| Minutes | What |
|---|---|
| 5 | Welcome, consent, "we test the app, not you", ask them to think aloud |
| 25 | Tasks 1–4. Do not explain the app |
| 5 | SUS, filled in alone, straight after the tasks |
| 10 | Questions: What was hardest? What did you expect to see after Run? What would stop you using it for your own data? |

**Help rule:** after 3 minutes without progress on a task, give one small hint and mark the task "with help". After 3 more minutes, show the step, mark it "failed", and go on.

## Expected path (for you only)
1. **Task 1:** "New project" (page icon, top left), choose the folder `S5-P<n>`.
2. **Task 2:** "Import data" (third icon, top left), pick the CSV, check that `octane` is "Reference value (y)", press "Import". A "Dataset" block appears.
3. **Task 3:** add "PLS regression", "k-fold CV" and "Nested cross-validation" from the list on the left. Connect:
   - Dataset `spectra` → PLS regression `spectra`
   - Dataset `spectra` → k-fold CV `spectra`
   - PLS regression `model` → Nested cross-validation `model`
   - k-fold CV `folds` → Nested cross-validation `folds`
4. **Task 4:** press Run (the triangle at the top). The "Jobs" tab at the bottom shows "Done".

Another block that makes folds (repeated k-fold, leave-one-out, venetian blinds) in place of "k-fold CV" also counts as success. "Cross-validation" in place of "Nested cross-validation" does not. Preprocessing blocks before PLS are allowed.

## Scoring
- **Task success:** unaided = done without any hint. Success rate = unaided tasks ÷ (4 tasks × participants). Target ≥ 80 %.
- **SUS** (Brooke 1996): for items 1, 3, 5, 7, 9 take answer − 1; for items 2, 4, 6, 8, 10 take 5 − answer; add the ten numbers and multiply by 2.5. Report the mean of the participants. Target ≥ 70.

## Results (Quan fills this in)
| Participant | Date | Language | Task 1 | Task 2 | Task 3 | Task 4 | Found "Import data" alone? | Minutes | SUS |
|---|---|---|---|---|---|---|---|---|---|
| P1 | | | | | | | | | |
| P2 | | | | | | | | | |
| P3 | | | | | | | | | |
| P4 | | | | | | | | | |
| P5 | | | | | | | | | |

Task columns: U = unaided, H = with help, F = failed.

**Task success rate (unaided):** ___ %  **Mean SUS:** ___

### Findings
| Finding | Seen by | Severity (QA.md §10) | Issue or RISKS row |
|---|---|---|---|
| | | | |
