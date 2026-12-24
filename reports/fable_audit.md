# VibeChem audit, 2026-12-24

Base commit `95b56ebd` on `t7-stage11-work`. The model was Claude Opus 5.6, working alone (Fable is not included in the Pro plan).

- **CONFIRMED**: a script or test fails because of it. **PLAUSIBLE**: seen in the code only.
- Severity: S1 = silent wrong result or lost data. S2 = wrong result in some cases, crash, or security. S3 = misleading or awkward. S4 = small.
- The scripts are in `reports/fable_scripts/`. Run one with `uv run python reports/fable_scripts/<name>.py`, or in parallel parts with `sh reports/fable_scripts/sharded.sh <script> <n>`.
- Items already in `docs/RISKS.md` are not repeated here.
- Before the audit, `pytest packages/core packages/engine packages/native` gave 4,340 passed and 5 skipped.

## Findings

### F01 · S2 · CONFIRMED, FIXED · Paired tests pair rows by their order in the file
- Where: `packages/core/src/vibechem_core/blocks/stats/group_tests.py:251-262` (`ttest_paired`) and `stats/rank_tests.py` (`wilcoxon`).
- What: the n-th row of group A is paired with the n-th row of group B. Replicate IDs (`group_ids`) are ignored, and neither METHODS nor the Learn page says so. Sorting the table changes t and p with no warning.
- Reproduce: `p1_explore_stats.py`, check "paired, rows shuffled". The same data in another row order gives a different statistic.
- Smallest fix: pair by `group_ids` when each ID occurs exactly once in both groups. Otherwise keep the row order and say so in the results and in METHODS.

### F02 · S3 · CONFIRMED · Area normalisation counts the gap left by a two-range cut
- Where: `packages/core/src/vibechem_core/blocks/preprocess/normalise.py`, method `area`.
- What: after `preprocess.cut` with two ranges, the trapezoid rule also integrates a straight line across the removed region, so every divisor is too large. METHODS defines the area over neighbouring points and does not mention gaps.
- Reproduce: `p1_preprocess.py`, check "area after a two-range cut".
- Smallest fix: skip steps that are much wider than the median step, or give a warning.

### F03 · S4 · CONFIRMED · Two overflows end in an error without a code
- Where: `preprocess.scale` (`shift_scale`) and `preprocess.convert` (`absorbance_to_transmittance` for A below about -308).
- What: both raise a plain `ValueError: X must not contain inf`. `preprocess.shift_scale` already reports the same case as `BLOCK_PARAM_INVALID`.
- Reproduce: `p1_preprocess.py`, checks "shift_scale overflow" and "A = -400 overflows".
- Smallest fix: reuse the finite check of `preprocess.shift_scale`.

### F04 · S3 · CONFIRMED · A wavelength outside the axis silently uses the end point
- Where: `explore.integrate` method `value_at`, and `target = wavelength` in the `stats.*` blocks (`stats/_common.py`, `extract_numeric_series`).
- What: asking for 99999 cm-1 on a 400-4000 axis returns the value at 4000 with no warning. The other `integrate` methods refuse such a range.
- Reproduce: `p1_explore_stats.py`, checks "value_at outside the axis" and "wavelength far outside".
- Smallest fix: raise `BLOCK_PARAM_INVALID` when the wavelength is more than one axis step outside the axis.

### F05 · S4 · CONFIRMED · A one-point range gives area 0 without a warning
- Where: `explore.integrate`, all area methods.
- Reproduce: `p1_explore_stats.py`, check "one-point range area".
- Smallest fix: ask for at least two axis points in the area methods.

### F06 · S4 · CONFIRMED · Interpolation loses an end point to a rounding error
- Where: `packages/core/src/vibechem_core/blocks/data/interpolate.py`, `fill_mode = nan` (the default).
- What: a target axis that ends one floating-point step outside the source axis gives NaN in the whole last column. A missing column can then drop rows further on.
- Reproduce: `p1_data.py`, check "end point off by one rounding error is not lost".
- Smallest fix: clip target points within a relative 1e-9 of the ends, the tolerance `check_axis` already uses.

### F07 · S4 · CONFIRMED · Contiguous blocks can report split replicates that were not split
- Where: `validate.contiguous_blocks`; `groups_respected` is always false.
- What: when the block borders fall between replicates, the user still gets the replicate warning.
- Reproduce: `p1_models.py`, check "each row validated once; group flag tells the truth".
- Smallest fix: compute the flag from the folds.

### F08 · S3 · CONFIRMED · `1,234.5` in a CSV cell becomes a missing value
- Where: `packages/core/src/vibechem_core/io/table.py`, `_to_number`.
- What: a number with both a thousands comma and a decimal point is read as NaN. The user gets the general `IMPORT_NON_NUMERIC_VALUES` warning with a count, not the reason.
- Reproduce: `p1_io.py`, check "thousands separators in values".
- Smallest fix: remove the commas when the whole cell matches `\d{1,3}(,\d{3})+\.\d+`.

### F09 · S2 · CONFIRMED, FIXED (`6ef50284`) · Opening an old project changes its cross-validation results
- Where: `packages/engine/src/vibechem_engine/formats/upgrade.py` (conversion on open) with `runners/__init__.py:1620` (`_named_seed`).
- What: `validate.cv`, `validate.nested_cv` and `validate.grid_search` become `validate.validation` when a project is opened. The seed of shuffled folds follows the node id, and the fold node is gone, so other folds are drawn. K-fold shuffles by default, so this hits the normal case. On `gasoline_nir` with 6 LV and the same seed, RMSECV goes from 0.2241 to 0.2108. For the grid search, the chosen LV count goes from 6 to 5.
- The test `test_converted_pipeline_gives_the_same_numbers` covers unshuffled folds only. Its docstring says shuffled ones differ, but no user document does.
- Reproduce: `d_reopen.py`, and `p1_sweep.py` checks "same bits after save, reopen, full rerun".
- Smallest fix: store the old fold node's id in the converted test and seed from it. Done with the new field `seed_node` (approved by Quan, 2026-12-24): the gasoline case gives 0.2241 before and after. Two differences stay on purpose: replicates are never split now, and random steps inside an old search space have new ids. A project that was already upgraded keeps its new folds; its backup file still has the old form.

### F10 · S3 · CONFIRMED · With the app in Chinese, reports are written in English
- Where: `app/renderer/src/state/execution.ts:263` (`uiLanguage` turns `zh` into `en`) and `packages/engine/src/vibechem_engine/report.py:84` (accepts `en`, `ja`, `vi` only).
- What: the app offers four languages, the report three. Nothing in the export dialog says so.
- Reproduce: `p1_api.py`, check "report in zh" (422 from the engine).
- Smallest fix: add the Chinese report texts, or say in the dialog that the report will be in English.

### F11 · S3 · PLAUSIBLE · The app writes `.vcz` archives but cannot open them
- Where: `app/main/index.ts:463`, `api/exports.py`. No code reads a `.vcz`.
- What: a user who exports a project as a backup must rename and unzip the file by hand to get it back.
- Smallest fix: let "Open project" accept a `.vcz` and unpack it into a new folder, with checks against entries that leave that folder.

### F12 · S3 · CONFIRMED · Chinese is offered, but most Learn texts are still English
- Where: `app/renderer/src/i18n/zh/learn.json` (2,018 of 2,072 texts equal the English ones, references not counted) and `zh/common.json` (866 of 2,657, mainly block tips, search words and option names).
- What: a user who picks 简体中文 gets a mixed interface and no hint that the translation is partial. JA and VI are complete.
- Reproduce: `p1_text.py`, checks "zh ... sentences are translated".
- Smallest fix: mark the language as partial in the language list, or translate the rest.

### F13 · S3 · CONFIRMED · Five Learn pages leave out parameters the block has
- `validate.validation`: aggregation, lv_rule, alpha, f_alpha, wold_threshold, randomisation_alpha, n_randomisations, micro_metrics, severe_imbalance_ratio, y_variance_ratio.
- `validate.group_kfold` and `validate.monte_carlo`: group_by, group_column. `preprocess.despike`: max_width. `data.dataset`: output_ports.
- Every other page lists the right parameters, and all documented default values match the blocks.
- Reproduce: `p1_text.py`, checks "parameters match the block".
- Smallest fix: add the missing rows, and add this check to the app tests.

### F14 · S4 · CONFIRMED · The Import dialog hides three file types it can read
- Where: `app/main/index.ts:419-441`. The filter lacks `.dpt`, `.tab` and `.xlsm`, which `packages/core/src/vibechem_core/io/table.py:120-121` reads.
- What: these files do not show in the file dialog until the user changes the filter to "All files".
- Smallest fix: add the three extensions to the filter.

### F15 · S3 · CONFIRMED · After undoing a setting, good results stay marked "out of date"
- Where: `app/renderer/src/state/run.ts:419` (`markStale`) and `state/project.ts:55` (`validate`).
- What: an edit marks later blocks as stale at once. Undo restores the exact settings that were run, and the engine then reports nothing stale, but the app never clears its own mark. The user is told to run again for no reason.
- Reproduce: `ui_menus.mjs`, check "Undo of a parameter".
- Smallest fix: when `validate` answers, set nodes that are locally stale and not in `stale_nodes` back to `done`.

### F16 · S4 · CONFIRMED · Esc does not clear the selection, though the shortcut sheet says it does
- Where: `app/renderer/src/canvas/SkeletonCanvas.tsx:1093`; the text is `shortcuts.rows.escape` in `common.json`.
- Reproduce: `ui_menus.mjs`, check "Esc clears the selection".
- Smallest fix: clear the selection when no panel, wire or group is open.
- The same sheet still explains "double-click a collapsed group to enter it". Canvas groups became frames in Stage 7, so check that line too.

### F17 · S4 · CONFIRMED · File > Open recent is always disabled
- Where: `app/renderer/src/state/commands.ts:324`; the label reads "Open recent (not available yet)".
- Smallest fix: hide it until it works.

### F18 · S2 · CONFIRMED, FIXED in the Validation node · Compare models counts replicate spectra as independent samples
- Where: `packages/engine/src/vibechem_engine/runners/validation.py` (`_rank`) and `packages/core/src/vibechem_core/blocks/validate/compare.py`.
- What: the p-value behind "X is clearly better than the others" took every spectrum as its own sample. With triplicates, two equally good models were called clearly different in 33 % of cases instead of 10 %.
- Reproduce: `p2_compare_replicates.py`. In the new engine test the p-value was 0.0001 and is now 0.002.
- Fix: one mean error per replicate (`group_ids`). `validate.validation` is now version 1.0.1, so cached results are computed again.
- Still open: the separate `validate.compare` block gets tables without replicate IDs, so it keeps the problem. METHODS now says so. A real fix needs a `group_id` column in the predictions table (DATA_MODEL change).
- "Clearly better" now needs p < 0.05 instead of 0.10 (`a6938ac1`, decided by Quan).

### F19 · S3 · CONFIRMED · Hint pop-ups cover the controls they are next to
- Where: `app/renderer/src/hints/HintPopup.tsx`.
- What: hints lie over the Open and Save & Export buttons and over the "Compare models" switch until they time out or are closed.
- Screenshots: `.cache/fable/shots/compare_models.png` and `pca_panel.png`.
- Smallest fix: place the hint where it does not overlap a control.

### F20 · S3 · CONFIRMED · Some damaged `.vcm` files give an unnamed internal error
- Where: `packages/engine/src/vibechem_engine/formats/model.py`, `_npy_fits`.
- What: a control character in an array header raises `tokenize.TokenError`, which the function does not catch. Part of 250 randomly damaged packages ended this way. No code ran and no file was written: path traversal, pickles, 8 TB arrays and zip bombs are all refused correctly.
- Reproduce: `p3_security.py`, check "250 damaged packages".
- Smallest fix: add `tokenize.TokenError` to the `except` line.

### F21 · S3 · CONFIRMED · Opening a project with many blocks freezes the window
- Times until the blocks appear: 32 blocks 2 s, 57 blocks 4 s, 107 blocks 8 to 10 s, 207 blocks 25 to 40 s. The window does not react during that time. Dragging and zooming are smooth afterwards.
- Where: `app/renderer/src/canvas/LibraryNode.tsx:449-498`. Every block searches the whole pipeline (`heldUpBy`, `orderConnectedPorts`, `missingInputs`) at every store change, and each one calls `updateNodeInternals` for itself, which causes the next change.
- Reproduce: `ui_profile_open.mjs 200`.
- Smallest fix: compute the blockers and wired ports of all blocks once per change in one shared selector, and measure all blocks with one `updateNodeInternals([...ids])`.

### F22 · S3 · CONFIRMED · `select.spa` takes 56 s on 300 spectra with 1,000 points
- Where: `packages/core/src/vibechem_core/blocks/select/spa.py:125-160`. It builds one chain per start variable in Python, so the time grows with the square of the number of points (250 points: 2.5 s). Inside cross-validation this repeats for every fold.
- Reproduce: `p3_speed.py`.
- Smallest fix: update the projections of all start variables together as one array, or move the chain to the native package.

### F23 · S3 · CONFIRMED · One missing Y value stops the whole model
- What: a row with an empty reference value makes the model fail with `BLOCK_MISSING_VALUES`. The error is clear, but the only way out is to list the sample IDs by hand: `data.impute` looks at X only and `data.select` cannot filter empty cells.
- Reproduce: `p2_workflows.py`, check "NaN in Y" (it passes, because a clear error was accepted there).
- Smallest fix: let `data.impute` remove rows with an empty Y, or have the model leave them out with a warning, as already happens for X.

### F24 · S3 · CONFIRMED · File > Export > Figures opens an empty composer for a selected plot block
- What: with a finished plot block selected, the composer says "Add a panel from the exploration view to start a figure". No screen is called "exploration view".
- Screenshot: `.cache/fable/shots/figures.png`. The Template and Columns fields are also cut off ("Single c", "A"; the first is R149 f).
- Smallest fix: add the selected plot as the first panel, and name the "Add to figure" button in the hint.

### F25 · S4 · CONFIRMED · Code that nothing uses (listed, not changed)
- `app/renderer/src/inspector/InspectorDock.tsx` (323 lines) and `plots/SpectraTab.tsx` (86 lines): only their own tests import them.
- Used by tests only: `core/metrics.py:204 roc_auc`, `engine/figures.py:103 recommended_formats`, `engine/report.py:821 load_presets`, `engine/compiler/combinations.py:108 sequential_candidates`.
- Repeated helpers: 13 private `_invalid`, 5 `_cell`, 4 `_text`, 4 `_param_invalid`.
- Dev packages that the app code, configs and scripts do not mention: `@playwright/cli`, `@testing-library/dom`. Check the skills and peer dependencies before removing them.
- The glyph prototypes and the two `write_atomic` functions are already in RISKS.md (R126, R145).

### F26 · DECIDED (`1d5b7df7`) · The default VIP is not the VIP of the cited papers
- `model.pls` switched to SIMPLS as its default, and `select.vip` follows it. VIP from SIMPLS weights (the MATLAB way) differs from Wold's definition: on `gasoline_nir` scores differ by up to about 1.1, and 1.0 is the selection limit. METHODS and R32 record the choice, but it was made while NIPALS was the default.
- Decided by Quan: the user chooses. `select.vip` has an `algorithm` setting; SIMPLS stays the default.

### F27 · S4 · CONFIRMED · One known advisory in shipped Python packages
- `pillow 13.0.0`, GHSA-rr9w-vmjp-9cg9 (ImageMath). No fixed version exists yet, and VibeChem does not use ImageMath. `pnpm audit` finds nothing, in shipped or development packages. I did not read the GitHub Dependabot page.

## Ten slowest actions (this computer, nothing else running)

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

Fast enough: import of a 2,000 x 2,000 CSV 1.7 s, previews 0.1 to 0.2 s, cached rerun 0.2 s, dragging and zooming at about 100 frames per second with 107 blocks.

## Worst screen faults

1. Many blocks freeze the window while opening (F21).
2. Hints cover the controls beside them (F19).
3. The figure composer opens empty and names a screen that does not exist (F24).
4. "Clearly better" at p < 0.10 (F18).
5. Good results marked out of date after undo (F15).
6. Chinese is mostly English in the Learn pages (F12), and reports are English (F10).
7. In an 800 x 600 window the Block panel shows about two settings and no result without scrolling (`small_validation.png`).
8. The range field in the import window cuts "2000.000-1000.000" (`small_import.png`).
9. Esc does not clear the selection (F16).
10. A menu item that never works (F17).

Accessibility: 30 axe scans (WCAG 2.1 A and AA; six screens in day, night, small window, JA and VI) found nothing serious, and 30 layout checks found no cut or covered button. A screen reader was not tried.
