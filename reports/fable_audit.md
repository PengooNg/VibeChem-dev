# VibeChem audit, 2026-12-24

Base commit `95b56ebd` on `t7-stage11-work`. The model was Claude Opus 5.6, working alone (Fable is not included in the Pro plan). The open findings were then fixed by ten Opus 5.6 agents, at Quan's request; every change was reviewed, tested and committed one finding at a time. In a second round (2026-12-25) two more agents reviewed those commits, four compared every text with the code, and four fixed older open items; see "Second round".

- **CONFIRMED**: a script or test fails because of it. **PLAUSIBLE**: seen in the code only.
- Severity: S1 = silent wrong result or lost data. S2 = wrong result in some cases, crash, or security. S3 = misleading or awkward. S4 = small.
- The scripts are in `reports/fable_scripts/`. Run one with `uv run python reports/fable_scripts/<name>.py`, or in parallel parts with `sh reports/fable_scripts/sharded.sh <script> <n>`.
- Items already in `docs/RISKS.md` are not repeated here.
- Before the audit, `pytest packages/core packages/engine packages/native` gave 4,340 passed and 5 skipped.

## Findings

### F01 · S2 · CONFIRMED, FIXED (`f8b54070`) · Paired tests pair rows by their order in the file
- Where: `packages/core/src/vibechem_core/blocks/stats/group_tests.py:251-262` (`ttest_paired`) and `stats/rank_tests.py` (`wilcoxon`).
- What: the n-th row of group A is paired with the n-th row of group B. Replicate IDs (`group_ids`) are ignored, and neither METHODS nor the Learn page says so. Sorting the table changes t and p with no warning.
- Reproduce: `p1_explore_stats.py`, check "paired, rows shuffled". The same data in another row order gives a different statistic.
- Smallest fix: pair by `group_ids` when each ID occurs exactly once in both groups. Otherwise keep the row order and say so in the results and in METHODS.

### F02 · S3 · CONFIRMED, FIXED (`ddc0ecc3`) · Area normalisation counts the gap left by a two-range cut
- Where: `packages/core/src/vibechem_core/blocks/preprocess/normalise.py`, method `area`.
- What: after `preprocess.cut` with two ranges, the trapezoid rule also integrates a straight line across the removed region, so every divisor is too large. METHODS defines the area over neighbouring points and does not mention gaps.
- Reproduce: `p1_preprocess.py`, check "area after a two-range cut".
- Smallest fix: skip steps that are much wider than the median step, or give a warning.
- Fixed: steps much wider than the median step are left out of the area.

### F03 · S4 · CONFIRMED, FIXED (`6d390c0a`) · Two overflows end in an error without a code
- Where: `preprocess.scale` (`shift_scale`) and `preprocess.convert` (`absorbance_to_transmittance` for A below about -308).
- What: both raise a plain `ValueError: X must not contain inf`. `preprocess.shift_scale` already reports the same case as `BLOCK_PARAM_INVALID`.
- Reproduce: `p1_preprocess.py`, checks "shift_scale overflow" and "A = -400 overflows".
- Smallest fix: reuse the finite check of `preprocess.shift_scale`.
- Fixed: both now give `BLOCK_PARAM_INVALID`.

### F04 · S3 · CONFIRMED, FIXED (`767838cc`) · A wavelength outside the axis silently uses the end point
- Where: `explore.integrate` method `value_at`, and `target = wavelength` in the `stats.*` blocks (`stats/_common.py`, `extract_numeric_series`).
- What: asking for 99999 cm-1 on a 400-4000 axis returns the value at 4000 with no warning. The other `integrate` methods refuse such a range.
- Reproduce: `p1_explore_stats.py`, checks "value_at outside the axis" and "wavelength far outside".
- Smallest fix: raise `BLOCK_PARAM_INVALID` when the wavelength is more than one axis step outside the axis.
- Fixed: a wavelength more than one step outside the axis is refused, in `value_at` and in the statistics blocks.

### F05 · S4 · CONFIRMED, FIXED (`767838cc`) · A one-point range gives area 0 without a warning
- Where: `explore.integrate`, all area methods.
- Reproduce: `p1_explore_stats.py`, check "one-point range area".
- Smallest fix: ask for at least two axis points in the area methods.
- Fixed: the area methods ask for at least two axis points.

### F06 · S4 · CONFIRMED, FIXED (`58cf7cd1`) · Interpolation loses an end point to a rounding error
- Where: `packages/core/src/vibechem_core/blocks/data/interpolate.py`, `fill_mode = nan` (the default).
- What: a target axis that ends one floating-point step outside the source axis gives NaN in the whole last column. A missing column can then drop rows further on.
- Reproduce: `p1_data.py`, check "end point off by one rounding error is not lost".
- Smallest fix: clip target points within a relative 1e-9 of the ends, the tolerance `check_axis` already uses.

### F07 · S4 · CONFIRMED, FIXED (`895c2781`) · Contiguous blocks can report split replicates that were not split
- Where: `validate.contiguous_blocks`; `groups_respected` is always false.
- What: when the block borders fall between replicates, the user still gets the replicate warning.
- Reproduce: `p1_models.py`, check "each row validated once; group flag tells the truth".
- Smallest fix: compute the flag from the folds.
- Fixed: the flag is computed from the folds.

### F08 · S3 · CONFIRMED, FIXED (`c3a2aee7`) · `1,234.5` in a CSV cell becomes a missing value
- Where: `packages/core/src/vibechem_core/io/table.py`, `_to_number`.
- What: a number with both a thousands comma and a decimal point is read as NaN. The user gets the general `IMPORT_NON_NUMERIC_VALUES` warning with a count, not the reason.
- Reproduce: `p1_io.py`, check "thousands separators in values".
- Smallest fix: remove the commas when the whole cell matches `\d{1,3}(,\d{3})+\.\d+`.
- Fixed: `1,234.5` and `1.234,5` are read as numbers. A bare `1,234` stays ambiguous unless another cell of the column settles which mark is the decimal point.

### F09 · S2 · CONFIRMED, FIXED (`6ef50284`) · Opening an old project changes its cross-validation results
- Where: `packages/engine/src/vibechem_engine/formats/upgrade.py` (conversion on open) with `runners/__init__.py:1620` (`_named_seed`).
- What: `validate.cv`, `validate.nested_cv` and `validate.grid_search` become `validate.validation` when a project is opened. The seed of shuffled folds follows the node id, and the fold node is gone, so other folds are drawn. K-fold shuffles by default, so this hits the normal case. On `gasoline_nir` with 6 LV and the same seed, RMSECV goes from 0.2241 to 0.2108. For the grid search, the chosen LV count goes from 6 to 5.
- The test `test_converted_pipeline_gives_the_same_numbers` covers unshuffled folds only. Its docstring says shuffled ones differ, but no user document does.
- Reproduce: `d_reopen.py`, and `p1_sweep.py` checks "same bits after save, reopen, full rerun".
- Smallest fix: store the old fold node's id in the converted test and seed from it. Done with the new field `seed_node` (approved by Quan, 2026-12-24): the gasoline case gives 0.2241 before and after. Two differences stay on purpose: replicates are never split now, and random steps inside an old search space have new ids. A project that was already upgraded keeps its new folds; its backup file still has the old form.

### F10 · S3 · CONFIRMED, FIXED (`449e7344`) · With the app in Chinese, reports are written in English
- Where: `app/renderer/src/state/execution.ts:263` (`uiLanguage` turns `zh` into `en`) and `packages/engine/src/vibechem_engine/report.py:84` (accepts `en`, `ja`, `vi` only).
- What: the app offers four languages, the report three. Nothing in the export dialog says so.
- Reproduce: `p1_api.py`, check "report in zh" (422 from the engine).
- Smallest fix: add the Chinese report texts, or say in the dialog that the report will be in English.
- Fixed: the report has Chinese texts and asks for fonts with Chinese letter shapes.

### F11 · S3 · CONFIRMED, FIXED (`9f3c6af8`) · The app writes `.vcz` archives but cannot open them
- Where: `app/main/index.ts:463`, `api/exports.py`. No code reads a `.vcz`.
- What: a user who exports a project as a backup must rename and unzip the file by hand to get it back.
- Smallest fix: let "Open project" accept a `.vcz` and unpack it into a new folder, with checks against entries that leave that folder.
- Fixed: File > Open project copy (.vcz). The engine checks every entry before it writes the first file (names, links, clashes, sizes) and unpacks into a new folder; a refused or damaged archive leaves nothing behind. Limits: 100,000 files and 16 GiB unpacked.

### F12 · S3 · CONFIRMED, FIXED (`c92b4b83`) · Chinese is offered, but most Learn texts are still English
- Where: `app/renderer/src/i18n/zh/learn.json` (2,018 of 2,072 texts equal the English ones, references not counted) and `zh/common.json` (866 of 2,657, mainly block tips, search words and option names).
- What: a user who picks 简体中文 gets a mixed interface and no hint that the translation is partial. JA and VI are complete.
- Reproduce: `p1_text.py`, checks "zh ... sentences are translated".
- Smallest fix: mark the language as partial in the language list, or translate the rest.
- Fixed: all texts are translated. It is a machine translation: a native reader should go over it.

### F13 · S3 · CONFIRMED, FIXED (`1b36f504`) · Five Learn pages leave out parameters the block has
- `validate.validation`: aggregation, lv_rule, alpha, f_alpha, wold_threshold, randomisation_alpha, n_randomisations, micro_metrics, severe_imbalance_ratio, y_variance_ratio.
- `validate.group_kfold` and `validate.monte_carlo`: group_by, group_column. `preprocess.despike`: max_width. `data.dataset`: output_ports.
- Every other page lists the right parameters, and all documented default values match the blocks.
- Reproduce: `p1_text.py`, checks "parameters match the block".
- Smallest fix: add the missing rows, and add this check to the app tests.
- Fixed: the rows of the other four pages are added, and an app test compares every page with its block. `validate.validation` was a false alarm of my script: that page reuses the rows of `validate.cv`.

### F14 · S4 · CONFIRMED, FIXED (`2eb16e8f`) · The Import dialog hides three file types it can read
- Where: `app/main/index.ts:419-441`. The filter lacks `.dpt`, `.tab` and `.xlsm`, which `packages/core/src/vibechem_core/io/table.py:120-121` reads.
- What: these files do not show in the file dialog until the user changes the filter to "All files".
- Smallest fix: add the three extensions to the filter.

### F15 · S3 · CONFIRMED, FIXED (`330f5039`) · After undoing a setting, good results stay marked "out of date"
- Where: `app/renderer/src/state/run.ts:419` (`markStale`) and `state/project.ts:55` (`validate`).
- What: an edit marks later blocks as stale at once. Undo restores the exact settings that were run, and the engine then reports nothing stale, but the app never clears its own mark. The user is told to run again for no reason.
- Reproduce: `ui_menus.mjs`, check "Undo of a parameter".
- Smallest fix: when `validate` answers, set nodes that are locally stale and not in `stale_nodes` back to `done`.

### F16 · S4 · CONFIRMED, FIXED (`476c2ac8`) · Esc does not clear the selection, though the shortcut sheet says it does
- Where: `app/renderer/src/canvas/SkeletonCanvas.tsx:1093`; the text is `shortcuts.rows.escape` in `common.json`.
- Reproduce: `ui_menus.mjs`, check "Esc clears the selection".
- Smallest fix: clear the selection when no panel, wire or group is open.
- The same sheet still explains "double-click a collapsed group to enter it". Canvas groups became frames in Stage 7, so check that line too.
- Fixed: Esc clears the selection. It also drops a wire in hand, which the sheet promised and which did not work either. The line about collapsed groups is true and stays.

### F17 · S4 · CONFIRMED, FIXED (`9bda40a0`) · File > Open recent is always disabled
- Where: `app/renderer/src/state/commands.ts:324`; the label reads "Open recent (not available yet)".
- Smallest fix: hide it until it works.
- Fixed: the item is hidden. Stage 9.3 must add the command `file.open_recent` again.

### F18 · S2 · CONFIRMED, FIXED (`14c9a989`, `ebc1dccb`) · Compare models counts replicate spectra as independent samples
- Where: `packages/engine/src/vibechem_engine/runners/validation.py` (`_rank`) and `packages/core/src/vibechem_core/blocks/validate/compare.py`.
- What: the p-value behind "X is clearly better than the others" took every spectrum as its own sample. With triplicates, two equally good models were called clearly different in 33 % of cases instead of 10 %.
- Reproduce: `p2_compare_replicates.py`. In the new engine test the p-value was 0.0001 and is now 0.002.
- Fix: one mean error per replicate (`group_ids`). `validate.validation` is now version 1.0.1, so cached results are computed again.
- The separate `validate.compare` block had the same problem. The engine now tells it the replicate of each row, without a change to the predictions table (`ebc1dccb`, version 1.0.1). If the wired results name different replicates, every row counts as before; `details.replicates` then says `mismatch`, but no warning is shown.
- "Clearly better" now needs p < 0.05 instead of 0.10 (`a6938ac1`, decided by Quan).

### F19 · S3 · CONFIRMED, FIXED (`c3e06667`) · Hint pop-ups cover the controls they are next to
- Where: `app/renderer/src/hints/HintPopup.tsx`.
- What: hints lie over the Open and Save & Export buttons and over the "Compare models" switch until they time out or are closed.
- Screenshots: `.cache/fable/shots/compare_models.png` and `pca_panel.png`.
- Smallest fix: place the hint where it does not overlap a control.
- Fixed: a hint takes the free place nearest to its anchor. With no free place it waits, hidden, until there is one.

### F20 · S3 · CONFIRMED, FIXED (`334395f8`) · Some damaged `.vcm` files give an unnamed internal error
- Where: `packages/engine/src/vibechem_engine/formats/model.py`, `_npy_fits`.
- What: a control character in an array header raises `tokenize.TokenError`, which the function does not catch. Part of 250 randomly damaged packages ended this way. No code ran and no file was written: path traversal, pickles, 8 TB arrays and zip bombs are all refused correctly.
- Reproduce: `p3_security.py`, check "250 damaged packages".
- Smallest fix: add `tokenize.TokenError` to the `except` line.
- Fixed: all errors that `zipfile` and NumPy raise on damaged files now have a code; two more kinds turned up in a run of 30,000 damaged packages. `load_state` keeps its promise of a `ValueError`.

### F21 · S3 · CONFIRMED, FIXED (`455180b9`) · Opening a project with many blocks freezes the window
- Times until the blocks appear: 32 blocks 2 s, 57 blocks 4 s, 107 blocks 8 to 10 s, 207 blocks 25 to 40 s. The window does not react during that time. Dragging and zooming are smooth afterwards.
- Where: `app/renderer/src/canvas/LibraryNode.tsx:449-498`. Every block searches the whole pipeline (`heldUpBy`, `orderConnectedPorts`, `missingInputs`) at every store change, and each one calls `updateNodeInternals` for itself, which causes the next change.
- Reproduce: `ui_profile_open.mjs 200`.
- Smallest fix: compute the blockers and wired ports of all blocks once per change in one shared selector, and measure all blocks with one `updateNodeInternals([...ids])`.
- Fixed: 207 blocks are on the screen and the window answers 3.7 s after the click (`ui_profile_open.mjs 200`, with its profiler running). What a block must know about the rest of the pipeline is worked out once per change for all blocks, and their ports are measured together.

### F22 · S3 · CONFIRMED, FIXED (`1ba4fb3e`) · `select.spa` takes 56 s on 300 spectra with 1,000 points
- Where: `packages/core/src/vibechem_core/blocks/select/spa.py:125-160`. It builds one chain per start variable in Python, so the time grows with the square of the number of points (250 points: 2.5 s). Inside cross-validation this repeats for every fold.
- Reproduce: `p3_speed.py`.
- Smallest fix: update the projections of all start variables together as one array, or move the chain to the native package.
- Fixed: all chains grow together as one array: 1.6 s on one thread for 300 x 1,000, with the same selection as before.

### F23 · S3 · CONFIRMED, FIXED (`64ec7456`) · One missing Y value stops the whole model
- What: a row with an empty reference value makes the model fail with `BLOCK_MISSING_VALUES`. The error is clear, but the only way out is to list the sample IDs by hand: `data.impute` looks at X only and `data.select` cannot filter empty cells.
- Reproduce: `p2_workflows.py`, check "NaN in Y" (it passes, because a clear error was accepted there).
- Smallest fix: let `data.impute` remove rows with an empty Y, or have the model leave them out with a warning, as already happens for X.
- Fixed: `data.select` has the option `drop_missing_y`. The import still refuses a file with an empty Y cell (decision N1), so today the option only helps data that reaches the block another way. Open question for Quan: accept such files with a warning?

### F24 · S3 · CONFIRMED, FIXED (`497d3741`, `db468274`) · File > Export > Figures opens an empty composer for a selected plot block
- What: with a finished plot block selected, the composer says "Add a panel from the exploration view to start a figure". No screen is called "exploration view".
- Screenshot: `.cache/fable/shots/figures.png`. The Template and Columns fields are also cut off ("Single c", "A"; the first is R149 f).
- Smallest fix: add the selected plot as the first panel, and name the "Add to figure" button in the hint.

### F25 · S4 · CONFIRMED, FIXED (`611455ae`) · Code that nothing uses (listed, not changed)
- `app/renderer/src/inspector/InspectorDock.tsx` (323 lines) and `plots/SpectraTab.tsx` (86 lines): only their own tests import them.
- Used by tests only: `core/metrics.py:204 roc_auc`, `engine/figures.py:103 recommended_formats`, `engine/report.py:821 load_presets`, `engine/compiler/combinations.py:108 sequential_candidates`.
- Repeated helpers: 13 private `_invalid`, 5 `_cell`, 4 `_text`, 4 `_param_invalid`.
- Dev packages that the app code, configs and scripts do not mention: `@playwright/cli`, `@testing-library/dom`. Check the skills and peer dependencies before removing them.
- The glyph prototypes and the two `write_atomic` functions are already in RISKS.md (R126, R145).
- Fixed: the two components, `recommended_formats` and `sequential_candidates` are removed. `roc_auc` and `load_presets` stay: they are public and documented. The repeated helpers and the two dev packages are left as they are.

### F26 · DECIDED (`1d5b7df7`) · The default VIP is not the VIP of the cited papers
- `model.pls` switched to SIMPLS as its default, and `select.vip` follows it. VIP from SIMPLS weights (the MATLAB way) differs from Wold's definition: on `gasoline_nir` scores differ by up to about 1.1, and 1.0 is the selection limit. METHODS and R32 record the choice, but it was made while NIPALS was the default.
- Decided by Quan: the user chooses. `select.vip` has an `algorithm` setting; SIMPLS stays the default.

### F27 · S4 · CONFIRMED · One known advisory in shipped Python packages
- `pillow 13.0.0`, GHSA-rr9w-vmjp-9cg9 (ImageMath). No fixed version exists yet, and VibeChem does not use ImageMath. `pnpm audit` finds nothing, in shipped or development packages. I did not read the GitHub Dependabot page.

### F28 · S2 · CONFIRMED, FIXED (`2b76bc82`) · A saved model repeats the row choice of its training data on new data
- Where: `packages/engine/src/vibechem_engine/formats/package.py`, `predict`.
- What: with a `data.select` block before the model, the row filter of the training data was applied to new spectra too. Rows whose sample ID or metadata matched were left out of the predictions, with no warning. The audit had missed this; it turned up while F23 was fixed.
- Reproduce: `p2_workflows.py`, check "rows chosen by ID".
- Fixed: the row choices are ignored when a saved model predicts. The choice of wavelengths still applies.

### F29 · S2 · CONFIRMED, FIXED (`b94f6258`) · Constant data passed the t-tests as highly significant
- What: three values of 0.1 gave t = 1e16 and p = 1e-32. The mean of equal values is rounded, so their SD is 1e-17 and the guard `std == 0` did not see it. The same in the two-sample and the paired test, `stats.describe`, correlation distances in `explore.hierarchical`, and (fixed in `a9299c3e` and `212bbbe5`) the ISO 12099 tests and the model comparison.
- Normal data are not affected.

### F30 · S3 · CONFIRMED, FIXED (`b94f6258`) · Two-way ANOVA refused valid data in small units
- What: values around 1e-8, such as band areas, were "zero variance". The same data times 1e6 gave a result.

### F31 · S3 · CONFIRMED, FIXED (`b94f6258`) · A correlation of three samples showed an interval of zero width
- Fixed: no interval is given; Fisher's z has no standard error for n = 3.

### F32 · S3 · CONFIRMED, FIXED (`8e65e56a`) · One flat interval stopped the whole `select.ipls` block
- What: an interval of zeros ended the block with a message about `n_components`. It is now scored and never chosen. The LDA page also showed a covariance divided by n - G; scikit-learn divides by n.

### F33 · S2 · CONFIRMED, FIXED (`212bbbe5`) · The model comparison depended on the unit of Y
- What: the sign-swap test had an absolute tolerance of 1e-15. With Y in units of about 1e-7, two clearly different models got p = 1.

## Second round: review of the fixes, and older open items

"Audit R1" to "audit R11" are the numbers of the independent review of the engine commits. They have nothing to do with the rows of `docs/RISKS.md`.

| Id | Severity | What the first round had wrong or left out | Commit |
|---|---|---|---|
| R1 | S1 | A saved model with area normalisation after a cut predicted other values (up to 1.6 RON) after F02, with no warning. The Predict panel now says which block has changed since the model was saved. The old numbers do not come back: build and save the model again. | `1b8d7f0a` |
| R2 | S2 | Compare models could call the wrong model clearly better when replicates are very uneven: the best model is chosen over all rows, the test compares replicates. No claim is made when the two disagree. | `212bbbe5` |
| R3 | S2 | The fix of F28 was missing for `validate.test_set`: external test rows were left out, or the node failed. | `7421c52c` |
| R4 | S2 | The fix of F08 could read wrong numbers: an axis from 1.0 instead of 1000, or 1.234 as 1234. A number that nothing settles now stays text. | `da9295d2` |
| R5, R6 | S3, S4 | The gap of a cut still counted in band areas and in the spectral map; and the gap rule dropped real wide steps of filter instruments. | `6ff6980a` |
| R7, R8, R9 | S4 | An axis end at 0, an empty replicate label, a scale without an inverse. | `7d120a47` |
| R10, R11 | S4 | A project copy with very many entries used much memory before it was refused; a Mac icon file made a copy that could not be opened. | `013f78ee` |
| App | S3 | A copy with one damaged pipeline left the app without a project; a copy could be unpacked twice; a hint whose block was gone blocked all others. | `3a0f1e4f`, `cd69fc8c` |

Older open items that are closed now:

- **Replicates in the validation statistics** (R143 a, c, d in RISKS): with triplicates and nothing to find, the permutation test gave a "significant" training score in 86 % of the runs, now 4.5 %; the ISO 12099 bias test in 27 %, now 5 % (`d045e07f`, `a9299c3e`).
- **Texts**: every block text and message was compared with the code. About 160 of the English ones were wrong or misleading (45 in explore, stats and plot, 16 in model and select, 44 in data and preprocess, 56 in validate, split and messages). They are corrected in all four languages (`50048f9c`). METHODS has new sections on spike removal and PCA denoising.
- **Damaged datasets** get an error that names them, and the other datasets stay usable (`013f78ee`).
- **Speed with 207 blocks**: dragging a block 15 to 47 frames per second, a selection of 51 blocks 17 to 60, zooming 36 to 75, undo of a drag 520 to 50 ms, measured old against new on a busy computer (`fbf017c2`). Editing a setting, starting a run and starting a wire still take 0.1 to 0.2 s there. The drag speed in the first round (about 100 frames per second with 107 blocks) was wrong: that test did not move a block.
- **Small interface faults** of R149 and R127 (`b066f072`). One is left: the middle one of three stacked ports is small when the canvas is zoomed far out.

## Ten slowest actions before the fixes (this computer, nothing else running)

The first two are fixed (F22: 1.6 s, F21: 3.7 s); the other eight are as they were.

| Time | Action | Cause |
|---|---|---|
| 55.7 s | `select.spa`, 300 x 1,000 | Python loop over every start variable (F22) |
| 25 to 40 s | Open a project with 207 blocks | Every block re-reads the pipeline (F21) |
| 8.1 s | PCA, 2,000 x 2,000 | Full SVD; the covariance route takes 0.9 s instead of 2.3 s for the decomposition (R130 c) |
| 7.2 s | First run in the app, 7 blocks with validation | Starting the worker processes; later runs are much faster |
| 4.9 s | First 5-fold validation of a session, 300 x 1,000 | Same; the larger 2,000 x 2,000 case then took 2.3 s |
| 4.5 s | `select.ipls`, 300 x 1,000 | Many small cross-validations |
| 3.3 s | Hierarchical clustering, 2,000 x 2,000 | All pair distances |
| 2.9 s | Engine start | Python imports; the window itself is ready in 0.8 s |
| 2.9 s | ALS baseline, 2,000 x 2,000 | One solve per spectrum |
| 2.3 s | Export 300 x 1,000 to Excel | openpyxl writes cell by cell |

Fast enough: import of a 2,000 x 2,000 CSV 1.7 s, previews 0.1 to 0.2 s, cached rerun 0.2 s, zooming at 70 frames per second with 107 blocks.

## Worst screen faults

All ten are fixed; the numbers in brackets lead to the finding or the commit.

1. Many blocks froze the window while opening (F21).
2. Hints covered the controls beside them (F19).
3. The figure composer opened empty and named a screen that does not exist (F24).
4. "Clearly better" at p < 0.10 (F18).
5. Good results were marked out of date after undo (F15).
6. Chinese was mostly English in the Learn pages (F12), and reports were English (F10).
7. In an 800 x 600 window the Block panel showed about two settings and no result without scrolling (`0fcab1a3`: three settings, and the result is one click away).
8. The range field in the import window cut "2000.000-1000.000" (`bd604b02`).
9. Esc did not clear the selection or drop a wire (F16).
10. A menu item that never worked (F17).

Three Learn texts were wrong as well (`2c537031`): a smaller SIMCA alpha widens the acceptance region, alpha is the rate of falsely rejected members, and a good classifier must clearly beat the same one trained on shuffled labels. English, Japanese and Vietnamese said the opposite.

Accessibility: 42 axe scans (WCAG 2.1 A and AA; seven screens in day, night, small window, JA, VI and ZH) found nothing serious, and 42 layout checks found no cut or covered control. A screen reader was not tried.

## Decided by Quan on 2026-12-25, all built

1. **Empty Y cells on import** are accepted with a warning, in the import window and the command line; so are empty group and class cells.
2. **Spike removal, Coca-López:** the default minimum height is 7 times the noise of each spectrum (block version 1.2.0). Pure noise: 0.04 to 0.11 % of the points change, 88 to 98 % before. Without measurable noise (rounded values) it is 2.5 rounding steps.
3. **SIMCA** warns when a class would reject too many of its own new samples.
4. **The interactive plots** are back in the Results tab and the block panel.
5. **Damaged datasets** are listed in the Data tab with what to do and "Delete dataset". Left: a dataset whose number files are missing looks normal until it is opened.
6. **Old projects** get one note that names only the blocks whose results can differ.
7. **Temporary folders** of a killed engine are deleted at the next start.
8. **Interface round** of 2026-12-25: every text and input reworked for people, new window bars, connections behind the cards, texts proofread in Japanese, Vietnamese and Chinese (by Claude, not by a native reader).

## Not checked

- macOS and Linux: every run was on Windows 11.
- A real screen reader, and 125 to 200 % zoom after the layout changes.
- Files from real instruments beyond the ones in `testdata/`.
- Project copies above about 1 GB.
- Japanese, Vietnamese and Chinese by a native reader.
- The full text of the two spike removal papers (no access); the code was compared with their abstracts.
