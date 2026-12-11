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

## What the dry run found
Done on 2026-12-11 with the app from source at `841db92`, on Windows, in English, window 1440 × 900, driven by Playwright. A script knows where to click, so it shows what is possible and what the screen says, not how long a person needs.

The path works: new project, import (all column roles suggested correctly), 3 blocks added by clicking, 4 wires, Run, then the prediction error in the Inspector. The run took 5 s and ended "Done" with the "Leakage-safe" badge. No parameter had to be changed. With a wire missing, Run says which block and input ("Cannot run. k-fold CV: the input “spectra” is not connected.").

| # | Finding | Effect on a tester | What you do in the session |
|---|---|---|---|
| 1 | The prediction error is at the very bottom of the Inspector, below the block's settings; at 1440 × 900 it is only just on screen (R116 a) | On a smaller screen they have to scroll, and may not think of it | The observation sheet has a line for this |
| 2 | The number depends on the order in which the blocks were added, because that decides how the samples are shuffled into folds | Two participants get different numbers (0.245 to 0.282 in four dry runs) | Accept the number on their screen; do not compare participants |
| 3 | "k-fold CV", "Cross-validation" and "Nested cross-validation" are all in the same list; the first only makes the folds that the others need | Likely to add only "Nested cross-validation" and not know what to plug into `folds` | Record which blocks they try |
| 4 | "Nested cross-validation" shows "Search space" and "Inner folds" as raw JSON and "Parallel workers" as -10 | May think something must be typed there | Nothing needs changing; record if they edit them |
| 5 | Blocks added by clicking are placed so that wires loop back across other blocks | Hard to see which wire goes where | Record if they rearrange or lose track |
| 6 | "Import data" is an icon without text and the empty canvas has no import button (R114 e) | May look for it in the block list and add an empty "Dataset" block | The observation sheet has a line for this |
| 7 | Pressing Run right after drawing the last wire can leave a "Cancelled" line in the Jobs tab below the "Done" one (the automatic run is replaced) | May think their run was cancelled | Record if they react to it |

The first dry run found that no result number was shown at all and that a missing wire gave only "HTTP 422". Both were fixed before the sessions (T5.05c, PR #176).

Not tried: the installed app (CI runs the core flows against it), Japanese and Vietnamese screens, a window smaller than 1440 × 900, macOS and Linux.

## Alpha build
Installers of `phase-5` at `841db92` (includes the import screen and the validation metrics). Download needs a GitHub login, so download the files once and hand them to participants yourself. Install notes: [docs/install/](../install/first-launch.en.md). The "releases page" those notes mention has no release yet.

| For | Download | Size |
|---|---|---|
| Windows | [installers-windows](https://github.com/PengooNg/VibeChem-dev/actions/runs/48724455257/artifacts/16491223225) | 216 MB |
| macOS, Apple chip | [installers-macos](https://github.com/PengooNg/VibeChem-dev/actions/runs/48724455257/artifacts/16492168785) | 232 MB |
| macOS, Intel | [installers-macos-intel](https://github.com/PengooNg/VibeChem-dev/actions/runs/48724455257/artifacts/16492447052) | 249 MB |
| Linux (`.deb` and AppImage) | [installers-linux](https://github.com/PengooNg/VibeChem-dev/actions/runs/48724455257/artifacts/16491922104) | 480 MB |

[Run 48724455257](https://github.com/PengooNg/VibeChem-dev/actions/runs/48724455257), all four builds passed. The files expire on 2026-12-25; after that, use the artifacts of the newest `installers` run on `phase-5`.

## Before each session
1. Install the build on the session computer (not part of the participant's task). Start it once.
2. Set the participant's language under the gear icon, then restart the app so that no project is open.
3. Put `gasoline_nir.csv` on the desktop and make an empty folder `S5-P<n>` next to it.
4. Print the participant file and the observation sheet.

## Session plan (about 45 minutes)
| Minutes | What |
|---|---|
| 5 | Welcome, consent, "we test the app, not you", ask them to think aloud |
| 25 | Tasks 1–5. Do not explain the app |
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
5. **Task 5:** click the "Nested cross-validation" block, scroll to the bottom of the Inspector to "Output preview", and read the first row under `results · Results`: "Prediction error (RMSECV)".

| Language | Block | Panel | Section | Row |
|---|---|---|---|---|
| EN | Nested cross-validation | Inspector | Output preview | Prediction error (RMSECV) |
| JA | ネスト交差検証 | インスペクター | 出力プレビュー | 予測誤差（RMSECV） |
| VI | Kiểm định chéo lồng nhau | Thanh thuộc tính | Xem trước đầu ra | Sai số dự đoán (RMSECV) |

The expected value is about 0.25 to 0.28 octane numbers, with no unit shown (0.282, R² 0.966, when the blocks are added in the order above and no setting is changed). Success is reading the number in that row, whatever it is. The R² or another row does not count.

Another block that makes folds (repeated k-fold, leave-one-out, venetian blinds) in place of "k-fold CV" also counts as success. "Cross-validation" in place of "Nested cross-validation" does not. Preprocessing blocks before PLS are allowed.

## Scoring
- **Task success:** unaided = done without any hint. Success rate = unaided tasks ÷ (5 tasks × participants). Target ≥ 80 %.
- **SUS** (Brooke 1996): for items 1, 3, 5, 7, 9 take answer − 1; for items 2, 4, 6, 8, 10 take 5 − answer; add the ten numbers and multiply by 2.5. Report the mean of the participants. Target ≥ 70.

## Results (Quan fills this in)
| Participant | Date | Language | Task 1 | Task 2 | Task 3 | Task 4 | Task 5 | Found "Import data" alone? | Minutes | SUS |
|---|---|---|---|---|---|---|---|---|---|---|
| P1 | | | | | | | | | | |
| P2 | | | | | | | | | | |
| P3 | | | | | | | | | | |
| P4 | | | | | | | | | | |
| P5 | | | | | | | | | | |

Task columns: U = unaided, H = with help, F = failed.

**Task success rate (unaided):** ___ %  **Mean SUS:** ___

### Findings
| Finding | Seen by | Severity (QA.md §10) | Issue or RISKS row |
|---|---|---|---|
| | | | |
