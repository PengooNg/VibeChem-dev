<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
# VibeChem — Methods

> v0.1 · 2026-11-25 · **DRAFT (T1.04): Quan corrects and approves.** Part 1 covers the methods of T1.07–T1.14. Later phases add entries in the same format. Block headers cite entries by anchor (`docs/METHODS.md#snv`); the numbered `# Step N:` comments in a block follow the **Steps** of its entry. Citation keys refer to `docs/references.bib`.

## Contents
- [0. Choices for Quan to confirm](#0-choices-for-quan-to-confirm)
- [1. Conventions](#1-conventions)
- [2. Preprocessing](#2-preprocessing): [cut](#cut) · [SNV](#snv) · [MSC](#msc) · [detrend](#detrend) · [Savitzky–Golay](#savgol) · [smoothing](#smooth) · [signal conversion](#convert) · [shift and scale](#shift-scale) · [baseline](#baseline)
- [3. Scaling](#3-scaling): [mean-centre](#mean-centre) · [autoscale](#autoscale) · [Pareto](#pareto) · [range scaling](#range-scale) · [Y scaling](#y-scaling)
- [4. Splits](#4-splits): [random](#random-split) · [Kennard–Stone](#kennard-stone) · [SPXY](#spxy) · [Duplex](#duplex) · [group-aware selection](#group-aware-split)
- [5. Cross-validation folds](#5-cross-validation-folds): [k-fold](#k-fold) · [venetian blinds](#venetian-blinds) · [contiguous blocks](#contiguous-blocks) · [LOO](#loo) · [repeated k-fold](#repeated-k-fold) · [group k-fold](#group-k-fold)
- [6. PLS regression](#6-pls-regression): [PLS](#pls) · [LV sweep](#pls-lv-sweep) · [SIMPLS](#simpls) · [VIP](#vip) · [PCR](#pcr) · [MLR](#mlr)
- [7. PLS-DA](#plsda): [LDA, QDA, PCA-LDA, kNN](#classifiers) · [SIMCA](#simca)
- [8. Metrics](#8-metrics): [regression](#regression-metrics) · [RMSECV aggregation](#rmsecv) · [classification](#classification-metrics)
- [9. Validation](#9-validation): [cross-validation](#cv) · [any regression model](#cv-any-model) · [LV-number rules](#lv-rules) · [preprocessing grid search](#grid-search) · [nested CV](#nested-cv)
- [10. Exploration](#10-exploration): [PCA with T² and Q](#pca) · [hierarchical clustering](#hierarchical) · [k-Means](#kmeans) · [correlation](#correlation) · [SNR per group](#snr) · [band integration](#integrate)
- [11. Variable selection](#11-variable-selection): [VIP selection](#vip-selection) · [subset scorer](#subset-scorer) · [selectivity ratio](#selectivity-ratio) · [jackknife](#jackknife) · [iPLS](#ipls) · [SPA](#spa) · [CARS](#cars) · [selection inside CV](#selection-in-cv)
- [12. Statistical testing](#12-statistical-testing): [descriptive statistics](#stats-describe) · [normality & variance](#stats-normality) · [group tests](#stats-group-tests) · [rank tests](#stats-rank-tests) · [correlation tests](#stats-correlation)

---

## 0. Choices for Quan to confirm
Every item marked **(T1.04)** in TECH_STACK.md §11.2, plus the new choices found while drafting. "Suggested" is what the entries below use until Quan decides.

**Decided by Quan, 2026-11-25:** Q1–Q10 as suggested. N2, N3, N6, N7, N9, N10, N11, N13, N16 as suggested (N3: warn, centre, do not block later steps; N10: warn, do not block; N11, N13: warn and block = node error). N1, N4, N5, N8, N12, N14, N15 changed as written in their rows below; the entries follow these decisions. pengoo defects D1 and D2 (TECH_STACK.md §11.2) are noted where an entry touches them.

**(T1.04) items from the pengoo inventory**
| # | Question | Suggested answer | Why |
|---|---|---|---|
| Q1 | SNV: ddof of the per-spectrum SD (pengoo 0, skeleton engine 1) | **ddof = 1**, parameter with choices 0/1 | Same as the block template and the skeleton engine. The factor √((p−1)/p) is the same for every spectrum, so PLS predictions do not change; only the printed SNV values differ. Barnes et al. 1989 divisor checked by Quan 2026-11-25. |
| Q2 | Savitzky–Golay edge mode (pengoo `nearest`, SciPy default `interp`) | **`interp`** default; `nearest`, `mirror`, `constant`, `wrap` as options | `interp` fits the same polynomial to the last window, which is the Savitzky–Golay idea carried to the edge. `nearest` repeats the edge value and bends derivatives near the edges. |
| Q3 | Savitzky–Golay derivative `delta` | **signed axis step** `delta = λ₂ − λ₁` (derivative per axis unit); non-uniform axis → error | pengoo used `delta = 1` (per point), so its derivatives depend on the point spacing. With the signed step a descending wavenumber axis still gives d/dν. |
| Q4 | PLS X scaling default (scikit-learn `scale=True`; every pengoo PLS result used it) | **mean-centring only** (`scale=False`); autoscaling is a visible scaling block | Spectra share one unit, and autoscaling raises noise-only variables to the same weight as bands. `scale=False` reproduces the published gasoline results of Mevik & Wehrens 2007 (testdata PROVENANCE sanity check). Old pengoo results are not comparable 1:1. |
| Q5 | Kennard–Stone / SPXY distance space (pengoo: PCA scores of unit means, 99 % variance) | **raw X, Euclidean** default; option "PCA scores" (number of components or variance fraction); group-aware mode averages each sampling unit first | Raw X is the method as published (Kennard & Stone 1969, Galvão et al. 2005) and what the `kennard-stone` cross-check uses. PCA scores stay available for wide, noisy spectra. |
| Q6 | RMSECV aggregation default (pengoo `fold_mean`) | **`pooled`** = √(PRESS/n); `fold_mean` as option; per-fold RMSE always stored | Pooled is the chemometrics definition (Martens & Næs 1989), is correct for unequal folds and is what the R `pls` package reports (our T1.15 reference). Per-fold values are kept, so the 1-SE and t-test LV rules still work. |
| Q7 | Bias sign | **bias = mean(ŷ − y)**, positive = over-prediction | ISO 12099:2010 Eq. (1)–(3): "a positive bias when the predictions are too high" (checked in the official preview). Same sign as pengoo, so no old results flip. |
| Q8 | "int ≥ n → LOO" rule in `make_cv_splitter` | **no silent switch**: 2 ≤ k ≤ n_units (samples, or groups when grouped); k > n_units → `BLOCK_PARAM_INVALID` (reason `constraint`); k = n_units allowed (equals LOO / leave-one-group-out); LOO is its own scheme | A silent change of scheme hides a typo (k = 100 on 60 samples). The result is the same as asking for LOO, so nothing is lost. |
| Q9 | PLS2 VIP | **offer it**: SS of component a summed over all Y columns (Eq. in [VIP](#vip)); documented as depending on Y scaling; per-response VIP not in T1.12b | pengoo's formula already sums over Y columns, so it is PLS2-ready. Multi-response VIP is the form used in the original VIP chapter (Wold et al. 1993). |
| Q10 | Model-comparison defaults `n_perm = 9999`, `n_boot = 2000` (marked T1.04 / P6) | **`n_perm = 9999` settled in T6.09b** (`validate.compare`); `n_boot = 2000` remains deferred to the Phase 6 bootstrap step | `validate.compare` fixes 9999 sign-swap randomisations by default, with exact enumeration when n ≤ 12 and 2^n ≤ n_perm. |

**New choices found while drafting**
| # | Question | Suggested answer | Why |
|---|---|---|---|
| N1 | Missing values (NaN is allowed in `SpectralDataset.X`) | **Decided (2026-11-25; confirmed & wired end-to-end 2026-12-14, D4):** import commit accepts `NaN` in `X` (still rejecting `±inf` in `X` and any non-finite value in `y`, `DATASET_VALUES_NOT_FINITE`). At pipeline run entry, unless every immediate downstream consumer of a `data.dataset` node handles NaNs (`data.impute` or `data.interpolate`), the engine removes rows with `NaN` in `X` once with warning `DATA_MISSING_VALUES_REMOVED` (`count`, `sample_ids`) and a `RemoveMissing` history entry (if every row has `NaN`, node error `BLOCK_MISSING_VALUES`). Each named output of a `data.dataset` node (`output_ports`, DATA_MODEL.md §4.3) follows the rule on its own, by its own consumers; an output nothing reads is left alone when another one is in use. `package.py:predict()` follows the same rule: `NaN` in `X` is allowed only when `data.impute` or `data.interpolate` is directly downstream. Direct Python calls that still pass `NaN` to other blocks raise `BLOCK_MISSING_VALUES` | Removing rows in one visible place keeps y, groups and sample IDs aligned while allowing imported NaN datasets (and multi-file union-axis imports) to reach `data.impute` and `data.interpolate` end-to-end. |
| N2 | Autoscale/Pareto SD ddof | **ddof = 1** | Same as SNV, SEP, RPD and scikit-learn's own PLS `scale=True`. A common factor, so PLS predictions do not change. `StandardScaler` uses ddof 0, so T1.09 corrects its `scale_` or uses two lines of NumPy. |
| N3 | Autoscale/Pareto on a zero-variance column | centre it, leave it unscaled (scale 1) and **warn** in the node log | Flat columns occur after cuts or detector saturation; an error would block common pipelines. Same as `StandardScaler`, but not silent. |
| N4 | Savitzky–Golay on a non-uniform axis | **Decided:** relative spacing deviation max\|Δλᵢ − Δλ̄\| / \|Δλ̄\| ≤ 1 % → `delta` = mean signed step Δλ̄, no warning; > 1 % → `delta` = 1 (per point), warning `BLOCK_AXIS_NOT_UNIFORM` (params `max_deviation`) and the derivative unit recorded as "per point" in the output | SG assumes equal spacing. Real axes (Raman CCD in cm⁻¹, rounded wavenumbers) are often slightly uneven; the mean step is exact enough there. Large deviations fall back to per-point derivatives, visibly. An interpolation block is the clean fix. |
| N5 | Kennard–Stone start | **Decided:** both variants as a block parameter `start` ∈ {`most_distant` (default: the two most distant samples, as in pengoo and Daszykowski et al. 2002), `nearest_mean` (first the sample nearest the mean of z, then the max–min loop)}; same parameter in SPXY; ties → lowest row index | The user picks the variant in the block's parameter panel like any other hyperparameter. References checked by Quan 2026-11-25; the T1.10 cross-check runs the `kennard-stone` package with the `start` it implements. |
| N6 | RMSEC divisor | **n** (not n − A − 1) | Same as RMSECV/RMSEP and pengoo; degrees-of-freedom versions are not comparable across LV counts in the UI. |
| N7 | Slope | **b in y = a + b·ŷ** (reference regressed on prediction) | ISO 12099:2010 §5.4.1 (checked in the preview). The predicted-vs-measured plot shows ŷ against y, so the plot's visual slope is the reverse regression; the UI labels it. |
| N8 | RPD and RPIQ denominator (pengoo: RPD = SD/RMSE) | **Decided (current practice):** **RMSE of the same set** for both, i.e. RPD = SD(y)/RMSE, RPIQ = (Q3 − Q1)/RMSE (RMSEC, RMSECV or RMSEP) | Current applied practice (soil, food and recent NIR papers) and pengoo; the ratio includes bias, so a biased model scores lower. Same as SEP-based ratios when bias ≈ 0. Fearn 2002 (RPD) and Bellon-Maurel et al. 2010 (RPIQ) are still cited as the original papers (Quan, 2026-11-25). |
| N9 | Repeated k-fold RMSECV | pooled RMSECV **per repeat**, then mean and SD over repeats | One prediction per sample per repeat; pooling across repeats would count samples several times. |
| N10 | Split / CV when the dataset has groups but the scheme ignores them | warning `VALIDATION_GROUPS_IGNORED` (already in DATA_MODEL.md §7) | Replicates in both training and validation inflate results (Esbensen & Geladi 2010). |
| N11 | MSC with slope bᵢ ≤ 0 | node error, proposed code `BLOCK_MSC_SLOPE_INVALID` | Dividing by a negative or zero slope flips or explodes the spectrum; it means the reference does not fit that spectrum. |
| N12 | Default parameter values (the values a block starts with on the canvas; users change them) | **Decided:** SG window 11 / polyorder 2; random split test fraction 0.25, 5 y-bins; k-fold **k = 5**; repeats 5; PLS maximum LVs **20** (capped at min(n_train − 1, p)) | Common starting values; no paper prescribes them. k = 5 and 20 LVs follow pengoo. |
| N13 | SPXY with all y equal | node error, proposed code `BLOCK_CONSTANT_RESPONSE` | max d_y = 0 makes the y term undefined; a silent fall-back to Kennard–Stone would hide it. |
| N14 | New codes | **Decided:** errors `BLOCK_MSC_SLOPE_INVALID` (N11), `BLOCK_CONSTANT_RESPONSE` (N13) and the guard error `BLOCK_MISSING_VALUES` (N1); warnings `DATA_MISSING_VALUES_REMOVED` (N1) and `BLOCK_AXIS_NOT_UNIFORM` (N4). All are **proposals**; each implementing step adds its code to DATA_MODEL.md §7 in its own PR | CLAUDE.md#hard-rules: codes are added to DATA_MODEL.md first, not invented in code. This PR changes DATA_MODEL.md only for the metric names (N15). |
| N15 | Metric names in `Results.metrics` | **Decided:** every metric is computed and stored **for every set** (calibration `c`, cross-validation `cv`, prediction `p`): `rmsec/rmsecv/rmsep`, `r2c/r2cv/r2p`, `sec/secv/sep`, `bias_c/bias_cv/bias_p`, `slope_c/slope_cv/slope_p`, `intercept_c/intercept_cv/intercept_p`, `rpd_c/rpd_cv/rpd_p`, `rpiq_c/rpiq_cv/rpiq_p`, `rss_c/press/rss_p`; `n_lv` | Chemometric names per set (SEC/SECV/SEP). PRESS is the CV sum by definition; for calibration and test the same sum is a residual sum of squares. DATA_MODEL.md §2.8 example updated. |
| N17 | LV counts an LV rule may choose (T2.10a) | **a = 1 … A**; a = 0 (training mean) is in the CV curve but never chosen | A PLS model needs at least one component (`n_components ≥ 1`); same as pengoo. A curve whose minimum is at a = 0 shows that the model does not beat the mean |
| N18 | Default LV rule of `validate.cv` | **`global_min`** | pengoo default; the other rules are options in the parameter panel |
| N19 | 1-SE rule with repeated CV | SE over **all r · k folds** of all repeats: SE = SD(RMSE_f, ddof 1) / √(r·k) | Every LV count is scored on the same folds, so the r·k fold errors are the sample the rule needs; with one repeat this is the §8 SE. The fold errors are not independent (training sets overlap, repeats reuse rows), so this SE is too small and 1-SE leans to fewer LVs less than it should; the corrected variance of Nadeau & Bengio is a later option (RISKS.md R61) |
| N20 | Paired t-test rule | pengoo's **forward stepping**: from a = 1, add an LV while the two-sided paired t-test of the fold RMSEs of a and a + 1 gives p < α **and** RMSECV falls; α a parameter, default 0.05 (pengoo fixed 0.05); an option, not the default (N18) | **pengoo rule (Quan)**: Quan's own rule, carried over for pengoo users; no paper. The published alternatives are the options `haaland_thomas` (N25) and `van_der_voet` (N26). Dependent fold errors make the test reject too often, i.e. choose more LVs (RISKS.md R61) |
| N21 | Wold R threshold | **0.95**, parameter; R(a) = PRESS(a)/PRESS(a−1) from a = 2 | The value 0.95 is pengoo's default (Quan accepts it). Wold 1978 is cited for the PRESS-ratio criterion only; the 0.95 value is not taken from that paper |
| N22 | Classification metric names in `Results.metrics` (R36) | Always both averages over the classes g, for every set c/cv/p: **macro** (unweighted mean) `sensitivity_c/cv/p`, `specificity_c/cv/p`, `auc_c/cv/p`; **weighted** (weight n_g / n, n_g = true count of class g in the set) `sensitivity_w_c/cv/p`, `specificity_w_c/cv/p`, `auc_w_c/cv/p`; plus `accuracy_c/cv/p` and the class ratio `class_ratio_c/cv/p` (N27). Per-class values in `details.per_class` (`{class: {sensitivity, specificity}}`). Optional, parameter `micro_metrics` (bool, default **false**): micro averages `sensitivity_micro_*`, `specificity_micro_*`, `auc_micro_*` (counts or one-vs-rest scores pooled over the classes before the ratio), computed only when on | Quan's design (2026-11-28). Class labels are user text, so they stay out of metric names. Macro does not let a large class hide a poor small one; weighted shows what a class-blind reader expects; showing both with the class ratio lets the reader judge, with no hidden gate. Identities: weighted sensitivity = accuracy (Σ_g (n_g/n)·C[g,g]/n_g = Σ_g C[g,g]/n), and for single-label multi-class data micro sensitivity = accuracy too (pooled TP = Σ_g C[g,g], pooled TP + FN = n); both are still stored so each family is complete. Computed in T2.10b (CV of PLS-DA), names fixed now |
| N23 | Fold sets that are not a partition, in CV | node error `VALIDATION_FOLDS_INVALID` (new, `params.reason` ∈ `duplicate_prediction`, `missing_prediction`; `params.repeat`) | One out-of-fold prediction per row per repeat (R41); a `custom` or hold-out `Folds` can break it, and RMSECV would silently count rows twice or skip them |
| N24 | LV range of a CV curve when folds were capped differently | A = **smallest** fitted component count over the folds | A fold with fewer training rows can be capped lower (n_min = n_train − 1); every LV count of the curve then has a prediction for every row |
| N25 | Haaland–Thomas F-test rule (`haaland_thomas`) | a_min = argmin over a ≥ 1 of PRESS(a); F(a) = PRESS(a)/PRESS(a_min); p(a) = P(F_{n,n} ≥ F(a)), n = rows of the `Folds`; the smallest a ≤ a_min with p(a) > α. α a parameter, **default 0.25** | Haaland & Thomas 1988: the fewest factors whose PRESS is not significantly larger than the minimum PRESS, with an F-ratio probability of 0.75 (α = 0.25) chosen empirically by the authors. α = 0.25 and the (n, n) degrees of freedom are taken from secondary restatements (e.g. Bunseki Kagaku 45 (1996) 85, which tests against F(10,10; α) with α = 0.25 "as Haaland et al."); the 1988 paper itself was not read here. With repeats PRESS is the mean over repeats (§9 step 4) and n stays the number of rows |
| N26 | van der Voet randomisation rule (`van_der_voet`) | a_min as in N25; for a = 1 … a_min − 1: d_i = ē_i(a)² − ē_i(a_min)², ē_i² = squared out-of-fold residual of row i averaged over repeats; T = mean(d); T*_b = mean(s_b · d) with independent random signs s_b ∈ {−1, +1}, b = 1 … B; p(a) = (#{T*_b ≥ T} + ½)/(B + 1); the smallest a with p(a) > α, else a_min. α **default 0.05**, B **default 1000**, signs from the run's `numpy.random.Generator` | van der Voet 1994 sign-swap (randomisation) test of squared prediction errors; the p formula and the a < a_min search follow R `pls` `selectNcomp(method = "randomization")` (Mevik & Wehrens 2007), which defaults to α = 0.01, B = 999 and also allows a = 0; here α = 0.05 and B = 1000 (Quan) and a ≥ 1 (N17). Averaging the squared residuals over repeats keeps one paired value per row |
| N27 | Class ratio and the severe-imbalance warning (N22) | `class_ratio` = largest / smallest true class count in the set (∞ when a class of the model is absent from the set: §8 edge cases already warn), always reported. Warning `METRIC_CLASSES_SEVERELY_UNBALANCED` only when ratio **> threshold** (strictly), parameter `severe_imbalance_ratio`, **default 20** ("20:1") | The ratio is the imbalance ratio IR of Fernández, García, del Jesus & Herrera 2008 (§2.1: majority / minority instances; for several classes we take the largest over the smallest class). **20 is Quan's chosen heuristic default; no source was found that defines 20:1 as "severe"** (published cut-offs differ, e.g. Fernández et al. 2008 §5 call IR > 9 "high imbalance" in their benchmark grouping) |
| N28 | CV curve of PLS2 (k > 1 Y columns) (T2.10b) | **PRESS summed over the k columns in the space the model was fitted in**: each fold's residuals are divided per column by the fold model's Y scale (built-in `scale` SD, times the `y_transform` scale when connected; 1 when neither), so RMSECV(a) = √(PRESS(a)/(n·k)); RMSE_f and the row residuals ē_i² are summed the same way, so all six LV rules work unchanged. `metrics` = `rmsecv`, `press` of that curve at n_lv and `n_lv`; the §8 CV metrics of every column, in original units, in `details.per_column` (`{column: {rmsecv, r2cv, …}}`). PLS1 (k = 1) keeps the curve in original Y units, as T2.10a. Unscaled PLS2 (fitted Y scale 1 for every column: `scale` = false and no `y_transform`, or one that only centres) whose largest / smallest Y column variance (ddof 1, all rows of the `Folds`) is > `y_variance_ratio` (parameter, **default 10**) → warning `VALIDATION_Y_SCALES_DIFFER` (`params.ratio`, `params.threshold`) | Decision by Quan (2026-11-28, option 1): one model has one LV count, so the rules need one curve; the fitted space is the one PLS2 itself optimises in (MATLAB `plsregress` also sums the MSE over responses). Column names are user text, so per-column values stay out of metric names (as class labels, N22). Unscaled, a column with 10× the variance weighs 10× in PRESS and can decide the LV count alone; the warning says so and the user can scale Y. **The default 10 (one order of magnitude of variance) is a heuristic; no source was checked for it** |
| N29 | LV criterion of PLS-DA in CV (T2.10b) | **PRESS of the indicator matrix** (PLS-DA = PLS2 on the G indicator columns, fitted unscaled, so the raw indicator space; N28 curve), so all six LV rules work. The CV error rate 1 − accuracy for every a = 0 … A (mean over repeats) is stored as `details.error_rate` for display. `metrics` = the N22/N27 CV names at n_lv (mean over repeats) and `n_lv`; `details.per_class` = per-class sensitivity and specificity (mean over repeats). A class absent from a fold's training rows → its predicted value is 0 in that fold (its indicator was 0 on every training row) and warning `VALIDATION_CLASS_MISSING_IN_FOLD` (`params.class`, `params.fold`, `params.repeat`). A fold whose training rows hold **one class only** predicts that class (score 1) for its rows and does not limit A (B20; `model.plsda`, `lda`, `qda`, `pca_lda`, `knn`, not SIMCA). Every fold like that → `BLOCK_CONSTANT_RESPONSE`; the model on all rows still refuses one class | Decision by Quan (2026-11-28): the PRESS criterion keeps every rule usable; an error-rate criterion (minimum CV classification error) only suits `global_min`/`one_se` and is a later option, not built |
| N30 | Preprocessing grid search (T2.10c): candidate order, duplicates, the best candidate, no `model` output | **Order**: the product of the `search_space` slots in the order written, the last slot changing fastest; a `null` option skips its slot. **Duplicates**: chains with the same blocks and the same parameters (defaults filled in) in the same order are one candidate, the first one kept. **Best**: the smallest RMSECV at the candidate's own chosen LV count on its own CV curve (the curve its LV rule worked on: Y units for PLS1, the fitted space for PLS2 and PLS-DA, N28, N29); ties → the first candidate. `Results.metrics` = the best candidate's CV metrics. **No `model` output** in v1, why: the search re-fits each candidate's preprocessing per fold and on all training rows only inside its generated branch; the fitted states of the best chain's steps (MSC reference, autoscaling means and SDs, …) are not collected into a `Model`. A PLS (or PLS-DA) state alone holds only the regression on *preprocessed* X, so applied to raw spectra it predicts wrong values without an error. **What the user does instead:** read `details.best_chain` (the full chain with every parameter), wire those blocks between the data and the model block on the canvas and run `validate.cv`; that pipeline's `model` output is the one to save and apply. **Options** (DATA_MODEL.md §4.7 point 4): (a) no `model` output in v1 (current): nothing new to store and the deployed chain stays visible on the canvas, at the cost of one manual rewiring step; (b) a `Model` that bundles the fitted chain states with the PLS state: one-click deploy, but a new state layout for `.vcm` packages, prediction and the leakage audit (`fitted_rows` per step); (c) the UI turns `best_chain` into canvas nodes: the graph stays the only truth and no format changes, but it is canvas work (Phase 4). **Revisited with the UI**, when (b) and (c) can be weighed on a real flow | Product order is the order the user wrote, so the table reads like the search space; pengoo sorts by step identity only to share prefixes between neighbours, which our cache will do by content hash. Duplicates come from the same block in two slots or from writing a default out; running them twice changes nothing. The RMSECV at n_lv is what every LV rule already chose on, and it exists for all three model kinds. **The best candidate's metrics are optimistic** (the same folds chose the chain and the LV count); an unbiased estimate is nested CV (T2.10d) |
| N31 | Grid-search size caps and workers (T2.10c; revised Phase 7 T3) | **Decided by Quan (2026-11-28; revised 2026-12-22, `plan_phase7.md` §12.3/T3).** N = candidates after deduplication, M = LV counts swept = the model block's `n_components` (default 20). **Hard caps**, checked before any candidate is built or run: N ≤ 1000, M ≤ 1000 and N·M ≤ 50000; above any → `BLOCK_PARAM_INVALID` on the search node, `reason` `too_many_candidates` / `too_many_lv` / `search_too_large` (checked in that order), params `n_candidates`, `n_lv`, `n_iterations` (= N·M), `limit`. **Serial runs (T3):** one worker is never refused based on core count so default searches run on any laptop; `VALIDATION_SEARCH_PARALLEL_ONLY` warns when N·M > 1000 on multiple workers (`params.n_iterations`, `params.workers`). **`n_jobs`** (int, default −10): positive = that many workers, negative = all cores minus \|n_jobs\|, clamped to ≥ 1; 0 is invalid. | Hard caps stop typos (e.g. 2.5 million chains) regardless of core count, while T3 ensures laptops with ≤ 11 cores can still run the default search. |
| N32 | Nested CV (T2.10d): what the inner loop tunes, how the outer folds predict, no `model` output | **Inner loop:** on each outer fold's training rows, the `inner_folds` block (`{block_id, params}` of a fold block, a scheme parameter, decided by Quan 2026-11-28) makes the inner folds, and a [grid search](#grid-search) with the node's `search_space` and `validate.cv` parameters picks the chain and the LV count (best = lowest inner RMSECV at the candidate's n_lv, N30). Default `search_space` = `[[null]]`: one empty chain, so only the LV count is tuned (the LV rule on the inner curve). Selection parameters are tuned the same way once selection blocks exist (they are Spectra steps; none in v1). **Outer prediction:** the chosen chain and the model re-fitted on the outer training rows, at the chosen n_lv (the fold model's first n_lv components = a refit, [LV sweep](#pls-lv-sweep)). **Outer metrics:** the `validate.cv` CV metrics (§8 names, same `aggregation`, mean over repeats, N9) of the out-of-fold predictions, each fold at its own n_lv; no LV count is chosen on the outer folds. **Seeds:** each outer fold's inner run has its own seed from the run's Generator (a shuffled inner fold block gives different inner folds per outer fold). **No `model` output** in v1 (DATA_MODEL.md §4.7 point 5): nested CV estimates the performance of the *tuning procedure*; every outer fold may pick another chain and n_lv, so there is no single model to return. The model to deploy is the procedure run once on all rows: a `validate.cv` (LVs only) or a grid search and then `validate.cv` on its best chain (N30); the nested result is that model's honest performance estimate. | The inner search sees only the outer training rows (the compiler's leakage rules check each inner run), so the outer metrics carry no selection bias (Varma & Simon 2006; Filzmoser et al. 2009, repeated double CV). Reusing the grid search keeps one tuning rule for both. The outer folds use the node's own `folds` input, so any fold scheme works on either level (PRD F-43). A bundled final model has the same open questions as N30 (b) |
| N33 | PCA (`explore.pca`, T6.04a): scaling, component count, confidence, the T² limits | **Centring only** inside the block (training means; autoscaling is a visible block, as Q4); `n_components` A **default 10**, capped at n_max = min(n_train − 2, p − 1) with warning `BLOCK_PCA_COMPONENTS_CAPPED`; `confidence` **default 0.95**; T², Q and leverage use **all A components**; the state keeps **two T² limits**: the Beta limit for the calibration rows and the F limit for new rows | pengoo `_fit_pca` autoscaled inside, fitted 10 components and took T²/Q on the count reaching 95 % cumulative variance; here the count is the user's and visible. n_train − 2 keeps both limits defined (the Beta limit needs n − A − 1 > 0) and p − 1 keeps a residual for Q. pengoo used the new-row F limit for the calibration rows (TECH_STACK.md §11.2 defect); the calibration rows were part of the fit, so their T² follows a scaled Beta distribution (Tracy, Young & Mason 1992). The scores table cannot tell which rows were fitted, so the consumer picks the limit (diagnostics: Beta; prediction, T6.13a: F). Defaults 10 and 0.95 follow pengoo; no source prescribes them |
| N34 | PCA Q limit when Jackson–Mudholkar is undefined | **h₀ ≤ 0 → Box's approximation** Q_α = g·χ²_{h,1−α}, g = θ₂/θ₁, h = θ₁²/θ₂, with warning `BLOCK_PCA_Q_LIMIT_APPROXIMATED` (`params.h0`); **no residual variance** (A ≥ rank of the centred training X) → `BLOCK_PARAM_INVALID` (`constraint` = `n_components < <rank>`) | pengoo fell back to the 95th percentile of the calibration Q without saying so; Box's moment-matched χ² is the published alternative (Box 1954; Nomikos & MacGregor 1995) and is defined whenever θ₁ > 0. h₀ ≤ 0 happens with one large residual eigenvalue over a flat noise floor. With no residual every Q is rounding noise, so no limit can mean anything |
| N35 | PCR and MLR (`model.pcr`, `model.mlr`, T6.07a): scaling, component count, how MLR is fitted and validated | **Centring only** inside both blocks (autoscaling is a visible block, Q4); no `y_transform` input (scale Y with a visible block and read the CV per column); PCR `n_components` **default 20** with `n_components_mode` as PLS, bound n_min = min(n_train − 1, p, rank), cap warning `BLOCK_PCR_COMPONENTS_CAPPED`; no PCR counterpart of `BLOCK_PLS_EQUIVALENT_MLR`. **MLR = PCR with all p components** (same least-squares solution, same state layout); rank < p → `BLOCK_MLR_UNDERDETERMINED`, never a pseudo-inverse; no tuning parameter, so its CV curve has a = 0 and a = 1 and `n_lv` = 1; model packages store `q_limit` = null for MLR | Same defaults as PLS so a user can swap the model block without retuning. A pseudo-inverse MLR with p > n fits the training rows exactly and predicts new rows badly without a warning; the typed error points to variable selection instead. One state layout lets every validation block, the test set and the package code run PCR and MLR without a second code path; MLR's Q is 0 by construction (its components span X), so a Q limit would be meaningless. |
| N36 | Ridge, Lasso and Elastic Net (`model.ridge`, `model.lasso`, `model.elastic_net`, T6.07b): scaling, penalty defaults, tuning, convergence | **Centring only** (as N35); scikit-learn's own objectives, so `alpha` means what it means there (Ridge: sum of squares; Lasso and Elastic Net: sum of squares / 2n). Defaults **`alpha` = 0.001** (all three), `l1_ratio` = 0.5 in [0.01, 1], `max_iter` = 10000, coordinate-descent `tol` = 1e-6 (not a parameter); `alpha` and `l1_ratio` are tuned as model options of the grid search and nested CV search space; no component sweep (`tuning_param` = null, as MLR); a fit that reaches `max_iter` warns `BLOCK_SOLVER_NOT_CONVERGED`; model packages do not include these models yet | scikit-learn's default `alpha` = 1 sets every Lasso coefficient to zero on typical absorbance spectra. Tuning `alpha` is expected; the default only has to give a usable first model. A package needs T² and Q from scores, which a penalised regression does not have. |
| N16 | PLS component sign | fix after fitting: largest-\|w\| element of each weight vector positive (scores and loadings flipped with it) | Signs from SVD/NIPALS can differ between BLAS builds; predictions do not change, plots and saved states do (ARCHITECTURE.md: same results across OS). |

---

## 1. Conventions
- **Data.** X is n × p (rows = spectra, columns = axis points λ₁ … λ_p); y is n × k (k = 1: PLS1, k > 1: PLS2). x̄ⱼ is a column mean, x̄ᵢ· a row (spectrum) mean. "Training rows" are the rows a fitted block's `fit` sees; `apply` uses only statistics learned in `fit` (CLAUDE.md#hard-rules; this is why pengoo defect D2 cannot happen).
- **Residual.** e = ŷ − y (Q7). All metrics are in original Y units: any Y scaling is inverted before metrics.
- **Standard deviation.** ddof = 1 unless an entry says otherwise.
- **Missing values.** Rows with NaN are removed once where the data enters the pipeline, with a warning (N1); blocks never see NaN.
- **Randomness.** Every random choice takes a `numpy.random.Generator`; scikit-learn functions that need an integer seed get one drawn from that Generator (`int(rng.integers(2**32))`). In an engine run a block's Generator is `default_rng(SeedSequence([task_seed, seed]))` when the block has a `seed` parameter (fold and split blocks), else `default_rng(task_seed)`: a new `seed` gives a new draw, the same run seed and `seed` the same draw (issue #93; Quan 2026-11-28). `task_seed` comes from the run seed and the task's own id (`SeedSequence(stage root, spawn_key=(hash of the task or node id,))`), not from its place in a task list, so a full run, run-from-block and the auto lane give a node the same draw (R105 b, Quan 2026-12-10).
- **Ties** (distances, class scores) go to the lowest row or class index, so results are deterministic.
- **Tolerance classes** used in the entries (QA.md §3: tolerances always explicit):
  | Class | Use | `assert_close` |
  |---|---|---|
  | `T-exact` | closed-form hand calculation, algebraic identity | `rtol=1e-10, atol=1e-12` |
  | `T-lib` | our block vs the library it wraps, same algorithm | `rtol=1e-10, atol=1e-12` |
  | `T-iter` | iterative algorithm vs another implementation (NIPALS PLS2, SIMPLS vs NIPALS) | `rtol=1e-6, atol=1e-9` |
  | `T-pub` | published values | the tolerance recorded in the `testdata/expected/` file (gasoline: `rtol=1e-3`, proposed in T0.08); otherwise half a unit of the last printed digit (`atol`), `rtol=0` |
- **Software and data cited by the entries:** scikit-learn `pedregosa2011sklearn`, SciPy `virtanen2020scipy`, gasoline data `kalivas1997`.
- **Entry fields.** Definition · Formula · Steps (what `# Step N:` comments follow) · Parameters (defaults) · Edge cases · Reference values (independent, never pengoo or Quasar: TECH_STACK.md §11.1 rule 3, §11.2 rule 5) · Tolerance · Implementation · Library differences.

---

## 2. Preprocessing

<a id="cut"></a>
### Range cut (`preprocess.cut`) · T1.07
- **Definition.** Keep the axis points that lie inside one or more ranges.
- **Formula.** keep j ⇔ ∃ r: lo_r ≤ λⱼ ≤ hi_r (bounds inclusive).
- **Steps.** 1 for each range, mark λⱼ with lo ≤ λⱼ ≤ hi (lo/hi may be given in either order) · 2 union of the marks · 3 reject an empty selection · 4 keep the marked columns in their original axis order.
- **Parameters.** `ranges`: list of (lo, hi) in axis units, at least one (parameter type `wavelength_ranges`, DATA_MODEL.md §5.2). Default `[[-1e9, 1e9]]`: keeps every point of any real spectral axis (no-op until the user sets ranges) *(proposed T1.07)*.
- **Edge cases.** Descending axis (wavenumbers): order kept. Overlapping ranges: union, no duplicate columns. No point selected → `BLOCK_PARAM_INVALID` (reason `constraint`). A range outside the axis selects nothing from that range (allowed if another range selects points).
- **Reference values.** Hand-made axis with points exactly on the bounds.
- **Tolerance.** Exact (index sets equal).
- **Implementation.** Own NumPy; behaviour as Quasar `Cut` (inclusive bounds, several ranges, unsorted axis), ported per TASKS.md T1.07.

<a id="snv"></a>
### Standard Normal Variate (`preprocess.snv`) · T1.07
- **Definition.** Centre and scale each spectrum by its own mean and SD. Row-wise, not fitted.
- **Formula.** zᵢⱼ = (xᵢⱼ − x̄ᵢ·) / sᵢ, with x̄ᵢ· = (1/p) Σⱼ xᵢⱼ and sᵢ = √( Σⱼ (xᵢⱼ − x̄ᵢ·)² / (p − ddof) ).
- **Steps.** 1 row means · 2 row SDs (ddof) · 3 reject rows with sᵢ = 0 · 4 (X − mean)/SD.
- **Parameters.** `ddof` ∈ {0, 1}, default 1 (Q1).
- **Edge cases.** Constant spectrum (sᵢ = 0) → `BLOCK_CONSTANT_SPECTRA` with the row list; no `+1e-10` guard (pengoo's silently returns 0). p = 1 with ddof = 1 → division by zero: rejected as `BLOCK_CONSTANT_SPECTRA` too (p − ddof = 0).
- **Reference values.** Hand calculation on a 2 × 4 matrix; properties: each output row has mean 0 and SD 1 (same ddof); SNV(aX + b) = SNV(X) for a > 0.
- **Tolerance.** `T-exact`.
- **Implementation.** Own NumPy (4 lines; the `block-template` example).
- **Library differences.** chemotools `StandardNormalVariate` and pengoo use ddof 0.
- **Reference.** `barnes1989snv`; review `rinnan2009review`.

<a id="msc"></a>
### Multiplicative Scatter Correction (`preprocess.msc`) · T1.07
- **Definition.** Regress each spectrum on a reference spectrum m and remove the offset and the multiplicative effect. Fitted: m is learned in `fit`.
- **Formula.** xᵢ = aᵢ + bᵢ·m + eᵢ, (aᵢ, bᵢ) by ordinary least squares over the p points; corrected x̃ᵢ = (xᵢ − aᵢ)/bᵢ. Default m = mean spectrum of the training rows.
- **Steps.** `fit`: 1 m = column mean of training X (or the user reference). `apply`: 2 for each spectrum, least-squares fit of aᵢ + bᵢ·m · 3 reject bᵢ ≤ 0 or bᵢ = 0 (a constant spectrum has bᵢ = 0, detected as "all values equal" because rounding can leave a tiny positive bᵢ) · 4 x̃ᵢ = (xᵢ − aᵢ)/bᵢ. `apply` on an axis other than the fitted one → `BLOCK_INPUT_AXIS_MISMATCH` *(T1.07)*.
- **Parameters.** `reference`: `mean` (default) or a second input port with one spectrum on the same axis (`axis_match`). A reference input with more than one row is replaced by the mean of its rows (one row = that spectrum); the history entry records which option and how many rows were used.
- **Edge cases.** **D1:** aᵢ, bᵢ come from one least-squares solve (`np.linalg.lstsq` on [1, m]), never from `cov(x, m)` (ddof 1) / `var(m)` (ddof 0). Constant reference (var(m) = 0) → `BLOCK_CONSTANT_SPECTRA`. bᵢ ≤ 0 (spectrum anti-correlated with the reference) → node error with its own code, proposed `BLOCK_MSC_SLOPE_INVALID` (N11; T1.07 adds it to DATA_MODEL.md §7). Applied to new data: m from training only (D2).
- **Reference values.** Exact case xᵢ = a + b·m (a, b known, 50 points) → x̃ᵢ = m (`T-exact`; this is the D1 regression test). Hand calculation on 3 × 5. Cross-check: chemotools `MultiplicativeScatterCorrection` (`T-lib`, extra check only).
- **Tolerance.** `T-exact`.
- **Implementation.** Port of pengoo `msc` with the D1 fix, as a fitted block.
- **Reference.** `geladi1985msc`; review `rinnan2009review`.

<a id="detrend"></a>
### Detrend (`preprocess.detrend`) · T1.07
- **Definition.** Fit a polynomial in the axis value to each spectrum and subtract it. Row-wise, not fitted.
- **Formula.** For spectrum i: cᵢ = argmin Σⱼ (xᵢⱼ − Σ_{d=0..D} c_{id} uⱼ^d)², x̃ᵢⱼ = xᵢⱼ − Σ_d c_{id} uⱼ^d, where uⱼ is λⱼ mapped linearly to [−1, 1] (this only improves conditioning; the fitted curve is the same as for λⱼ).
- **Steps.** 1 u = axis mapped to [−1, 1] · 2 Vandermonde matrix of degree D · 3 least-squares fit for all spectra at once · 4 subtract the fitted curves.
- **Parameters.** `degree` D ∈ {1, 2, 3, …}, default 2 (Barnes et al. 1989 use a second-degree polynomial after SNV). Constraint D < p.
- **Edge cases.** Uses the real axis, never the index (pengoo falls back to the index). D ≥ p → `BLOCK_PARAM_INVALID`.
- **Reference values.** A spectrum that is exactly a degree-D polynomial in λ → output 0 (`T-exact`); a polynomial plus a known orthogonal component → that component back; result independent of the axis direction.
- **Tolerance.** `T-exact` (on well-conditioned u).
- **Implementation.** Own NumPy (`np.linalg.lstsq`), or chemotools/pybaselines `poly` if T1.07's reuse check prefers it; either must pass the same tests.
- **Reference.** `barnes1989snv`.

<a id="savgol"></a>
### Savitzky–Golay smoothing and derivatives (`preprocess.savgol`) · T1.08
- **Definition.** Fit a polynomial of order P by least squares in a moving window of w points; the output is the fitted value (smoothing) or its d-th derivative at the window centre.
- **Formula.** Output = convolution of each spectrum with the Savitzky–Golay coefficients for (w, P, d), times d!/Δλ^d for derivatives, where Δλ is the signed axis step (Q3). Edges by `mode` (Q2).
- **Steps.** 1 spacing check (N4): deviation ≤ 1 % → Δ = mean signed step Δλ̄; otherwise Δ = 1 (per point) and warning `BLOCK_AXIS_NOT_UNIFORM` · 2 validate w, P, d · 3 one `savgol_filter` call on the whole matrix (`axis=1`) with `delta = Δ`.
- **Parameters.** `window` w: odd, 3 ≤ w ≤ p, default 11 (N12); `polyorder` P: 0 ≤ P < w, default 2; `deriv` d: 0 ≤ d ≤ P, default 0; `mode` ∈ {`interp`, `nearest`, `mirror`, `constant`, `wrap`}, default `interp`.
- **Edge cases.** w > p → `BLOCK_PARAM_INVALID` (`interp` needs w ≤ p). Even w → `BLOCK_PARAM_INVALID` (reason `not_odd`, DATA_MODEL.md §5.3). Non-uniform axis → N4 (mean step, or per point with warning `BLOCK_AXIS_NOT_UNIFORM`). Derivative units: signal unit per axis unit to the power d, or per point to the power d after the N4 fall-back (recorded in the output).
- **Reference values.** Coefficients published by Savitzky & Golay 1964 with the corrections of Steinier et al. 1972: 5-point quadratic smoothing (−3, 12, 17, 12, −3)/35 and 5-point first derivative (−2, −1, 0, 1, 2)/10 (interior points, `T-exact`). A polynomial of order ≤ P is reproduced exactly, and its d-th derivative equals the analytic one in physical units (`T-exact`, any mode on interior points, `interp` everywhere).
- **Tolerance.** `T-exact` against the published coefficients; `T-lib` against `savgol_filter`.
- **Implementation.** Wrap `scipy.signal.savgol_filter` (SciPy 1.18.1: `mode` default `interp` — "a degree polyorder polynomial is fit to the last window_length values of the edges"; `delta` "the spacing of the samples", used only if deriv > 0).
- **Library differences.** pengoo: `mode='nearest'`, `delta=1`, one call per spectrum. Quasar: same SciPy call (its NaN and unsorted-axis handling is the behaviour reference, T1.08).
- **Reference.** `savitzky1964`, `steinier1972`.

<a id="smooth"></a>
### Gaussian, moving-average and median smoothing (`preprocess.smooth`) · T6.01a
- **Definition.** Replace each point of a spectrum by a weighted mean (Gaussian), the plain mean (moving average) or the median of its neighbours along the axis. Row-wise, not fitted.
- **Formula.** Gaussian: zᵢⱼ = Σ_{k=−r..r} g_k xᵢ,ⱼ₋ₖ with g_k = exp(−k²/(2σ²)) / Σ_l exp(−l²/(2σ²)) and radius r = ⌊4σ + ½⌋. Moving average: zᵢⱼ = (1/w) Σ over the w points of the centred window. Median: zᵢⱼ = median of the w points of the centred window. Points beyond an edge repeat the edge value (xᵢ,₋ₖ = xᵢ,₀).
- **Steps.** 1 pad each spectrum by repeating its edge values (`nearest`) · 2 filter along the axis with the chosen kernel · 3 return the filtered matrix (same axis, same signal unit).
- **Parameters.** `method` ∈ {`gaussian` (default), `moving_average`, `median`}; `sigma` σ in points, ≥ 0.1, default 10 (Quasar's default); `window` w in points, odd, ≥ 3, default 5 (pengoo `median_denoise` default; same for the moving average). σ and w are in points, like the Savitzky–Golay window *(proposed T6.01a)*.
- **Edge cases.** Edges by `nearest`, as Quasar's Gaussian smoothing (no `mode` parameter). A window longer than the spectrum is allowed (the padding repeats the edge values). NaN never reaches the block (N1), so Quasar's NaN interpolation is not needed.
- **Reference values.** Independent direct convolution in NumPy (edge-padded spectrum, kernel written out from the formula, one dot product per point) for all three methods (`T-exact`); a constant spectrum is unchanged.
- **Tolerance.** `T-exact`.
- **Implementation.** Wrap `scipy.ndimage.gaussian_filter1d` (`truncate` 4, so r = ⌊4σ + ½⌋), `uniform_filter1d` and `median_filter` (`size` (1, w)), each one call on the whole matrix, `mode="nearest"`.
- **Library differences.** Quasar `GaussianSmoothing`: same SciPy call and edge mode, interpolates NaN first. pengoo `median_denoise`: `scipy.signal.medfilt`, which pads with zeros, so its edge points are pulled to 0.
- **Reference.** `virtanen2020scipy`.

<a id="convert"></a>
### Signal conversion (`preprocess.convert`) · T6.01a
- **Definition.** Convert the signal between transmittance T and absorbance A, or turn diffuse reflectance R into log(1/R) or the Kubelka–Munk function. Point-wise, not fitted. T and R are fractions (1 = all light); data in percent are first scaled by 0.01 with [shift and scale](#shift-scale).
- **Formula.** A = −log₁₀ T · T = 10^(−A) · log(1/R) = −log₁₀ R · f(R) = (1 − R)² / (2R).
- **Steps.** 1 for the conversions that take a logarithm or divide by the value (T → A, R → log(1/R), R → Kubelka–Munk), reject spectra with a value ≤ 0 · 2 apply the formula to every point · 3 set the output signal unit (`absorbance`, `transmittance`, `log(1/R)`, `kubelka_munk`).
- **Parameters.** `conversion` ∈ {`transmittance_to_absorbance` (default), `absorbance_to_transmittance`, `reflectance_to_log_inverse`, `reflectance_to_kubelka_munk`}.
- **Edge cases.** A value ≤ 0 where the formula needs a positive one → node error `BLOCK_VALUES_NOT_POSITIVE` with the row positions (`params.rows`), never `inf` or NaN (Quasar replaces the `inf` with NaN). T or R above 1 (noise, a reference darker than the sample) is converted as it is (A < 0). A result beyond the number range (A below about −308) → `BLOCK_PARAM_INVALID` (`param_id` = `conversion`) *(audit F03)*. The input `signal_unit` is not checked.
- **Reference values.** Hand calculation: T = 0.1, 0.5, 1, 2 → A = 1, 0.30103, 0, −0.30103; A → T is its inverse (round trip); R = 0.5 → f(R) = 0.25, R = 0.25 → 1.125, R = 1 → 0 (`T-exact`).
- **Tolerance.** `T-exact`.
- **Implementation.** Port of Quasar `Absorbance`/`Transmittance` (`preprocess/transform.py`, transmittance branch only: the optional single-channel reference spectrum is not ported); log(1/R) and Kubelka–Munk are ours (one NumPy line each).
- **Reference.** `kubelka1931`.

<a id="shift-scale"></a>
### Shift and scale (`preprocess.shift_scale`) · T6.01a
- **Definition.** Multiply every signal value by a constant and add an offset. Point-wise, not fitted. Use it for unit changes (percent → fraction: scale 0.01) and fixed offsets.
- **Formula.** zᵢⱼ = scale · xᵢⱼ + offset.
- **Steps.** 1 scale · xᵢⱼ + offset on the whole matrix.
- **Parameters.** `offset`, default 0; `scale`, default 1 (Quasar's defaults).
- **Edge cases.** scale = 0 is allowed (every value becomes `offset`). A result beyond the number range → `BLOCK_PARAM_INVALID` (`param_id` = the larger of `scale` and `offset`). The signal unit is not changed.
- **Reference values.** Hand calculation (`T-exact`).
- **Tolerance.** `T-exact`.
- **Implementation.** Port of Quasar `ShiftAndScale` (one line).

<a id="normalise"></a>
### Normalisation (`preprocess.normalise`) · T6.01b
- **Definition.** Divide every spectrum by a number computed from the spectrum itself (its length, range or area) or read from a metadata column, so spectra of different size or amount become comparable. Row-wise, not fitted: nothing is learned from the training rows, so it is safe inside cross-validation without refitting.
- **Formula.** Vector: zᵢⱼ = xᵢⱼ / ‖xᵢ‖₂ with ‖xᵢ‖₂ = √(Σⱼ xᵢⱼ²). Min-max: zᵢⱼ = (xᵢⱼ − minⱼ xᵢⱼ) / (maxⱼ xᵢⱼ − minⱼ xᵢⱼ). Area: zᵢⱼ = xᵢⱼ / Aᵢ with Aᵢ = Σⱼ ½ (xᵢⱼ + xᵢ,ⱼ₊₁) |λⱼ₊₁ − λⱼ| (trapezoid rule on the real axis). Attribute: zᵢⱼ = xᵢⱼ / aᵢ with aᵢ the value of a numeric metadata column in row i.
- **Steps.** 1 compute the offset (min-max only: the row minimum) and the divisor of every row; reject rows whose divisor cannot be used · 2 (x − offset) / divisor.
- **Gaps (area).** Steps across a gap, such as the one a cut with several ranges leaves, are left out of the sum. Step j is a gap when |λⱼ₊₁ − λⱼ| > 10 · the median of the steps next to it (up to 3 on each side). The comparison is local because the steps of wavelengths converted from wavenumbers grow smoothly, up to a hundredfold over the whole axis; for a uniform axis with first value ≥ its step, the ratio of a converted step to that median is at most 6, so no step is lost. A removed region up to 10 steps wide is still bridged by the trapezoid rule. Without a gap nothing changes *(audit F02, 2026-12-24; before, the area included the gap)*.
- **Parameters.** `method` ∈ {`vector` (default), `min_max`, `area`, `attribute`}; `attribute`: name of the metadata column, used only with `method = attribute`.
- **Edge cases.** Vector and min-max: a row with divisor 0 (all values 0, or all values equal for min-max) → `BLOCK_CONSTANT_SPECTRA` with the row list; no `+1e-10` guard and no NaN. Area: Aᵢ ≤ 0 or not finite (negative or zero area, a single-point spectrum) → `BLOCK_DIVISOR_INVALID` (`params.rows`); a descending axis gives the same area as an ascending one (|Δλ|). Attribute: the column is missing or not numeric (text, boolean) → `BLOCK_INPUT_REQUIREMENT_MISSING` (`requirement` = `metadata:<name>`); a value ≤ 0 or not finite (zero, negative, NaN, ∞) → `BLOCK_DIVISOR_INVALID` (`params.rows`). The signal unit is not changed. The area covers the whole spectrum; use the range cut block first for a part of it.
- **Reference values.** Hand calculation: row [3, 4, 0, 0] → [0.6, 0.8, 0, 0] (norm 5); row [−1, 0, 3] → [0, 0.25, 1]; axis 0, 1, 3, 4 and row [1, 3, 3, 1] → area 10 → [0.1, 0.3, 0.3, 0.1] (`T-exact`). Properties: Normalise(c·X) = Normalise(X) for c > 0 (vector, min-max, area); the trapezoid area of an area-normalised spectrum is 1.
- **Tolerance.** `T-exact`.
- **Implementation.** Port of Orange-Spectroscopy `Normalize` (vector, area, attribute, min-max; the `Integrate` call and `sklearn.preprocessing.normalize` are replaced by one NumPy expression each). Our own NumPy, as the arithmetic is one line per method.
- **Library differences.** osp `MinMax` divides by the range without subtracting the minimum (x / (max − min)); here min-max is the usual (x − min) / (max − min), as pengoo `perform_scaling('Normalization')`. osp `Area` integrates with a method and limits chosen by the user and may divide by a negative area; here the whole spectrum is integrated and a non-positive area is an error. osp replaces the infinities of a zero divisor by NaN and interpolates NaN before the vector norm (NaN never reaches a block here, N1). osp's `SNV` option is the SNV block (T1.07).

<a id="normalise-reference"></a>
### Normalisation by reference (`preprocess.normalise_reference`) · T6.01b
- **Definition.** Divide every spectrum point by point by a reference spectrum, for example to remove the source profile of an instrument. The reference is a second input port. Not fitted.
- **Formula.** zᵢⱼ = xᵢⱼ / rⱼ with r the reference spectrum; when the reference input has more than one row, r is the mean of its rows (as for MSC and EMSC).
- **Steps.** 1 r = column mean of the reference rows · 2 reject points where rⱼ = 0 or not finite · 3 x / r.
- **Parameters.** none. Input `reference` (required, `axis_match: spectra`).
- **Edge cases.** The reference must be on the axis of the spectra (equal unit and values, relative tolerance 1e-9), otherwise `BLOCK_INPUT_AXIS_MISMATCH` (port `reference`); the fix is an interpolation block. A zero or non-finite reference point → `BLOCK_DIVISOR_INVALID` with the point positions (`params.points`). A negative reference value is allowed (a difference spectrum as reference).
- **Reference values.** Hand calculation: x = [2, 4, 6], r = [2, 2, 3] → [1, 2, 2]; reference rows [1, 2, 3] and [3, 2, 3] give r = [2, 2, 3] (`T-exact`).
- **Tolerance.** `T-exact`.
- **Implementation.** Port of Orange-Spectroscopy `NormalizeReference` (`X / ref_X`, without its interpolation of the reference to the data axis and its exactly-one-row rule: the engine never interpolates silently, DATA_MODEL.md §4.5, and several rows are averaged).
- **Library differences.** osp `NormalizePhaseReference` (phase spectra) is not ported.

<a id="baseline"></a>
### Baseline correction (`preprocess.baseline`) · T6.02
- **Definition.** Estimate the smooth background under each spectrum and subtract it, so the peaks sit on zero. Six methods with different assumptions about the background: a polynomial, a penalised least-squares fit (AsLS), its adaptive-weights variant (airPLS), iterative clipping (SNIP), the lower convex hull (rubber-band) and a straight line through the two end points (linear). Row-wise, not fitted: every baseline comes from its own spectrum, so the block is safe inside cross-validation without refitting.
- **Formula.** With u the axis mapped linearly to [−1, 1] (as in [detrend](#detrend)), y the spectrum and b the baseline:
  polynomial: b = Σ_{d=0..D} c_d uᵈ, c = argmin Σⱼ (yⱼ − Σ_d c_d uⱼᵈ)².
  AsLS: b = argmin Σⱼ wⱼ (yⱼ − bⱼ)² + λ Σⱼ (Δ²b)ⱼ², with wⱼ = p where yⱼ > bⱼ and 1 − p otherwise, iterated (weights recomputed from the previous b) until the baseline stops moving (relative change < 10⁻³ or `iterations` reached).
  airPLS: the same penalty with adaptive weights wⱼ = 0 where yⱼ ≥ bⱼ and wⱼ = t·exp(t·|dⱼ| / Σ|d|) otherwise, d = y − b, t = 1, 2, … the iteration; the end points are forced baseline points; stop when the weighted residual norm < 0.001·Σ|y|.
  SNIP: start from z = y, then for m = 1 … M replace zⱼ by min(zⱼ, ½(zⱼ₋ₘ + zⱼ₊ₘ)) at every interior point (the statistics-sensitive clipping operator); b = z after the last pass.
  rubber-band: b is the linear interpolation of the vertices of the **lower** convex hull of the points (λⱼ, yⱼ).
  linear: b is the straight line through (λ₁, y₁) and (λ_p, y_p).
- **Steps.** 1 reject parameters the method cannot use on this axis · 2 sort the axis ascending (a descending wavenumber axis is common) · 3 estimate the baseline of every row with the chosen method · 4 subtract it and restore the input column order. The output keeps the axis and the signal unit.
- **Parameters.** `method` ∈ {`polynomial` (default), `als`, `airpls`, `snip`, `rubberband`, `linear`}; `poly_order` D ≥ 1, default 5, constraint D < p (polynomial); `lam` λ ≥ 1e-8, default 10⁶ (AsLS, airPLS); `p` ∈ [10⁻⁴, 0.5], default 0.01 (AsLS); `iterations` ≥ 1, default 50 (AsLS, airPLS); `window` M ≥ 1, default 40, constraint M ≤ (p − 1)/2 (SNIP). `window` is in points, like the smoothing and Savitzky–Golay windows; λ is pybaselines' penalty on the second difference and grows with the point count.
- **Edge cases.** A descending axis gives the same corrected spectrum as an ascending one (the axis is sorted internally; the output keeps the input order). A constant spectrum has a constant baseline, so the output is zero — no error (AsLS and airPLS reach it to their iteration tolerance, ~10⁻⁷ of the level). Polynomial D ≥ p → `BLOCK_PARAM_INVALID` (`param_id` = `poly_order`, reason `constraint`); SNIP M > (p − 1)/2 → `BLOCK_PARAM_INVALID` (`window`); AsLS/airPLS on fewer than 3 points (the second difference needs three) → `BLOCK_PARAM_INVALID` (`method`). A very large λ or a very small p gives a flatter baseline, a very small λ follows the peaks — a property of the method, not an error. Rubber-band: when fewer than three points are free of duplicates or every point lies on one line, `ConvexHull` cannot triangulate and the hull is the edge line (osp returned the spectrum unchanged, leaving the baseline in). Linear with one point returns zero. No new error code: invalid parameters are `BLOCK_PARAM_INVALID`; NaN never reaches a block (N1).
- **Reference values.** Synthetic spectrum of 600 points on 400–2500 nm: baseline 0.20 + 0.30u + 0.15u² plus two positive Gaussians of height 1.0 (1200 nm, σ 18 nm) and 0.8 (1700 nm, σ 25 nm). Maximum absolute error of the recovered baseline, as a fraction of the higher peak (1.0):
  | Method | Parameters | Tolerance |
  |---|---|---|
  | polynomial | D = 5 | ≤ 0.15 |
  | AsLS | λ = 10⁶, p = 0.01 | ≤ 0.05 |
  | airPLS | λ = 10⁶ | ≤ 0.10 |
  | SNIP | M = 40 | ≤ 0.01 |
  | rubber-band | — | ≤ 0.01 |
  | linear | — | ≤ 0.20 |
  Hand calculations (`T-exact`): rubber-band of y = [2, 3, 0, 3, 2] → baseline [2, 1, 0, 1, 2]; linear through x = [0, 1, 2, 3], y = [1, 5, 2, 3] → baseline 1 + 2x/3; a spectrum that is exactly a degree-D polynomial in λ → output 0 (D = 3). A convex spectrum is its own hull, so rubber-band returns zero. The ported hull equals `pybaselines.rubberband` with `lam=None` to 10⁻¹⁰ (`T-lib`, same algorithm).
- **Tolerance.** `T-exact` for the hand calculations and the polynomial recovery; the table above for the synthetic baseline (the methods are iterative or hull-based, so an exact recovery is not expected); `T-lib` for the hull cross-check.
- **Implementation.** Wrap `pybaselines` 1.2.1 (BSD-3): `Baseline.poly`, `asls`, `airpls` and `snip`, one row at a time because the library is one-dimensional. `rubberband` and `linear` are ports of Orange-Spectroscopy `RubberbandBaseline` and `LinearBaseline` (convex hull with `scipy.spatial.ConvexHull`, then `np.interp`; the edge line is `linear_baseline(x, y, [x[0], x[-1]])`).
- **Library differences.** osp's rubber-band options `PeakNegative` (upper hull), `View` (return the baseline instead of the corrected spectrum) and `zero_points` are not ported; the block always subtracts. osp removes NaN rows before `ConvexHull` and returns the spectrum unchanged on `QhullError` (its FIXME); NaN never reaches a block here (N1), and a flat hull falls back to the edge line. osp interpolates with `scipy.interpolate.interp1d` (same linear result). Quasar's own ALS/airPLS (LGPL) is not ported; `pybaselines` implements the same algorithms.
- **Reference.** `eilers2005asls`, `zhang2010airpls`, `ryan1988snip`, `morhac2008snip`.


### Extended multiplicative scatter correction, basic (`preprocess.emsc`) · T6.01b
- **Definition.** Fit every spectrum as a polynomial baseline in the axis plus a multiple of a reference spectrum m, and remove the baseline and the multiple. MSC is the polynomial-of-order-0 case. Fitted: m is learned in `fit`.
- **Formula.** xᵢ = Σ_{d=0..D} c_{id} uᵈ + bᵢ·m + eᵢ, with u the real axis mapped linearly to [−1, 1] (as in detrend), all coefficients by ordinary least squares over the p points. Corrected x̃ᵢ = (xᵢ − Σ_d c_{id} uᵈ) / bᵢ, or without scaling x̃ᵢ = xᵢ − Σ_d c_{id} uᵈ.
- **Steps.** `fit`: 1 m = column mean of the training X (or of the user reference rows) · check that [1, u, …, u^D, m] has full column rank. `apply`: 2 one least-squares solve for all spectra on that matrix · 3 subtract the polynomial; with `scaling`, reject bᵢ ≤ 0 or a constant spectrum and divide by bᵢ. `apply` on another axis → `BLOCK_INPUT_AXIS_MISMATCH`.
- **Parameters.** `order` D ≥ 0, default 2 (osp's default); `scaling` (bool), default true (osp's default); reference as for MSC (`mean` of the training rows, or the second input port; several rows are averaged). `order` and `scaling` are stored in the fitted state and `apply` uses those.
- **Edge cases.** D + 2 > p → `BLOCK_PARAM_INVALID` (param `order`, reason `constraint`). A reference that is constant, or a polynomial of degree ≤ D in the axis (it lies in the span of the baseline terms, so bᵢ is not identifiable) → `BLOCK_CONSTANT_SPECTRA` with `params.reference` (`mean`/`input`). With `scaling`: bᵢ ≤ 0 or a constant spectrum → `BLOCK_MSC_SLOPE_INVALID` with the rows. Without `scaling` no division happens and the sign of bᵢ is not checked. D1: all coefficients come from one `lstsq`, never from covariances.
- **Reference values.** A spectrum built as a known polynomial of degree ≤ D plus b times the reference is returned as the reference (`scaling`) or as b times the reference (no `scaling`), 60 points, descending axis (`T-exact`); order 0 equals MSC with the same reference (`T-lib`, cross-check); the training-mean reference gives the same result as a hand-built least-squares solve.
- **Tolerance.** `T-exact` is written for hand arithmetic; for a solve with p = 60, order 2 the tests use `rtol=1e-9, atol=1e-10`.
- **Implementation.** Port of Orange-Spectroscopy `EMSC` (basic model). Not ported: weights and `ranges`, interferent (bad) spectra, `output_model` (extended EMSC, P1), and osp's interpolation of the reference to the data axis (axis mismatch is an error here). osp builds its polynomial columns from m₀(λ − c) which spans the same space as u; the corrected spectra are identical.
- **Library differences.** osp requires a reference spectrum; here the default is the training mean, as for MSC. osp turns the infinities of zero weights into NaN (no weights here). osp's tests carry "TODO find test values": its own values are not used as references.
- **Reference.** `martens1991emsc`, `afseth2012emsc`.

<a id="select"></a>
### Select / exclude rows and columns (`data.select`) · T6.03a
- **Definition.** Keep (or drop) rows by sample_id, by the values of a Factor, the Replicate or the class, and axis points by ranges. Not fitted. The optional reason is logged in the output history, next to the kept counts.
- **Formula.** Row kept ⇔ (`sample_id` ∈ listed) = (`row_mode` = `include`); an empty list keeps everything (no restriction). With `filter_column` and `filter_values` both set, a row must also have (label ∈ `filter_values`) = (`row_mode` = `include`): the rows kept are those that both lists keep. With `drop_missing_y`, a kept row must also have no `NaN` in any Y column, whatever `row_mode` is. When `column_mode` = `all`, all columns are kept; otherwise column kept ⇔ (λⱼ inside a range) = (`column_mode` = `include`).
- **Steps.** 1 resolve the listed sample_ids (comma-separated, input order kept; matched by set membership) · 2 with a Factor filter, make each row's label (as in [group-aware split](#group-aware-split): several columns are joined with `" × "`) and keep the listed rows it keeps too · 3 with `drop_missing_y`, drop the remaining rows with a `NaN` in any Y column · 4 if `column_mode` ≠ `all`, union of the range marks (as in [cut](#cut)); an empty row or column result is rejected · 5 subset the rows (every annotation travels with its row, `row_index` unchanged) and cut the columns in axis order; history `Select(rows=…, filter=…, missing_y=…, cols=…, reason=…)` (`filter` only when it is on; `missing_y`, the number of rows dropped for it, only with `drop_missing_y`).
- **Parameters.** `row_mode` ∈ {`include` (default), `exclude`}; `row_sample_ids`: string, default `""` (no restriction); `filter_column`: string, default `""`: a metadata column, `Replicate` (also `group`, `group_id`, `group_ids`, `__replicate__`), `class` (also `classes` or the class column's own name), or several of them, comma-separated; a metadata column wins over these names; `filter_values`: string, default `""`: comma-separated labels, numbers as shown (`1`, `2.5`), combined labels as `A × North` or `A x North`; the filter is off until both are set *(Factor filter: version 1.1.0, Quan 2026-12-24)*; `drop_missing_y`: bool, default false: drop the rows with a missing Y value, so that a model does not stop with `BLOCK_MISSING_VALUES`; nothing is learned from the data, so the block can stand before validation *(audit F23)*; `column_mode` ∈ {`all` (default), `include`, `exclude`}; `column_ranges`: `wavelength_ranges`, default `[[-1e9, 1e9]]` (`visible_if` `column_mode` ∈ {`include`, `exclude`}); `reason`: string, default `""`. **Decision D1 (Quan 2026-12-14):** uses existing §5.2 parameter types rather than implementing the reserved `list` type yet; comma-separated `row_sample_ids` cannot address sample IDs containing a literal `,` (tracked in RISKS.md R134 and DATA_MODEL.md §5.2 for future upgrade).
- **Edge cases.** Unknown sample_id → `BLOCK_PARAM_INVALID` (`param_id` = `row_sample_ids`, reason `constraint`, `value` = the id). Unknown `filter_column` (or a Replicate or class the data does not have) → the same with `param_id` = `filter_column`; a listed value no row has, or no row left by the filter → `param_id` = `filter_values`. A row whose Factor cell is empty matches no value: `include` drops it, `exclude` keeps it. `drop_missing_y` without Y → `BLOCK_INPUT_REQUIREMENT_MISSING` (`requirement` = `y`); no row left by it → `BLOCK_PARAM_INVALID` with `param_id` = `drop_missing_y`. Kept rows stay in input order whatever the list order; duplicates in the list are harmless. Include and exclude are complements for every non-empty list; excluding every row (or every column) is rejected, not silently empty.
- **Reference values.** Hand-made 4 × 4 dataset: include/exclude by id and by ranges, annotations (y, groups, metadata) checked row by row; all 15 non-empty id subsets checked for complementarity. Hand-made 6-row, 2-Factor dataset for the Factor filter: one Factor, numbers, Replicate, class and combined Factors, include and exclude, alone and with sample_ids and ranges. The same rows with two Y columns and gaps in either for `drop_missing_y`, every annotation checked.
- **Tolerance.** Exact (index sets and values equal).
- **Implementation.** Own NumPy; rows via `SpectralDataset.subset`, columns as in `preprocess.cut`.
- **Library differences.** Orange core has select-rows/columns widgets over Table columns; here rows are named by sample_id and columns by axis ranges, the two keys a `Spectra` object offers.

<a id="interpolate"></a>
### Interpolate / resample to a common axis (`data.interpolate`) · T6.03a
- **Definition.** Evaluate every spectrum on a new axis — the axis of a second input, or a linspace. NaN source points split a spectrum into valid segments; only inside a segment is interpolated (the osp behaviour), never across a gap. Not fitted. **Decision D2 (Quan 2026-12-14):** confirmed `linear`/`nearest`/`cubic` + osp NaN-segment splitting + `extrapolate`/`nan`/`edge` fill modes.
- **Formula.** For segment s = contiguous non-NaN knots (x, y): ỹ(λ) = interp1d_s(λ) for λ inside s; a one-point segment contributes its exact point only. Outside every segment, `fill_mode` decides: `nan` → NaN; `edge` → the nearest segment's edge value; `extrapolate` → the nearest segment's interpolant extended (a lone point extrapolates as a constant).
- **Steps.** 1 resolve the target axis (second input: unit must equal the spectra unit, else `BLOCK_INPUT_AXIS_MISMATCH`; linspace: start ≠ stop; at least 2 points required) · 2 sort input and target axes ascending · 3 vectorize all finite rows in a single SciPy `interp1d(..., axis=1)` call; for rows containing NaN, interpolate each valid segment with SciPy `interp1d` (`cubic` falls back to `linear` on segments of < 4 points) and vectorize out-of-segment fill per `fill_mode` · 4 restore the target order; the output axis is the target axis with the input unit.
- **Parameters.** `target` ∈ {`second_input` (default), `linspace`}; `start`/`stop` (floats, defaults 0/1) and `n_points` (int ≥ 2, default 2) only for `linspace`; `kind` ∈ {`linear` (default), `nearest`, `cubic`}; `fill_mode` ∈ {`nan` (default), `extrapolate`, `edge`}. Custom explicit wavelength-list targets wait for the reserved `list` parameter type (D1, RISKS.md R134).
- **Edge cases.** Fewer than 2 input or target points → `BLOCK_PARAM_INVALID`. Missing second input or a non-monotonic linspace (start = stop) → `BLOCK_PARAM_INVALID` (`param_id` = `target`). An all-NaN row stays NaN. A target point outside a segment by no more than a relative 1e-9 (rounding; the tolerance of the axis check, DATA_MODEL.md §4.5) counts as its end point, in every fill mode; the output axis keeps the target value *(audit F06)*. Descending input or target axes give the same values (target order kept). Under D4/N1, the engine preserves NaN in `X` when `data.interpolate` is directly downstream of `data.dataset` (e.g. multi-file union-axis imports).
- **Reference values.** `linear` against `numpy.interp` (`T-lib`); `nearest` against closest source knots; `cubic` exact on a cubic polynomial strictly between knots; hand calculations for the three fill modes outside the axis and for a NaN gap; finite fast-path equivalence with the per-row NaN path.
- **Tolerance.** `T-lib` for the linear cross-check; `T-exact` for the hand cases and cubic polynomial.
- **Implementation.** Port of Orange-Spectroscopy `Interpolate`/`InterpolateToDomain` and the `interp1d_with_unknowns_*` helpers on SciPy `interp1d` (THIRD_PARTY.md); Orange Table plumbing replaced by `SpectralDataset`, with a vectorized fast path for finite rows.
- **Library differences.** The `spline` kind of osp is not offered; `cubic` is `interp1d`'s cubic (a cubic spline through the knots), with the linear fall-back on short segments noted above.

<a id="average"></a>
### Average replicates by group (`data.average`) · T6.03a
- **Definition.** Collapse replicate rows into one row per group. Not fitted. Aggregation is NaN-aware (over the non-NaN values; an all-NaN group column stays NaN). **Decision D3 (Quan 2026-12-14):** supports multiple grouping keys (`group_by`) and configurable mixed-class policies (`class_conflict`). **Stage 5 (§7.6):** when averaging by a metadata/combined key (such as `__replicate__, temp`), each averaged row preserves its original `group_id` whenever all of its members share one, so downstream grouped CV keeps replicates together.
- **Formula.** For group g, column j: x̄_gj = mean or median of {x_ij : i ∈ g, x_ij not NaN}. The same aggregation applies to `y` and to numeric metadata (integer metadata widens to `float64`; see RISKS.md R134); non-numeric metadata takes the first member's value. When `classes` are present and unanimous within every group, classes are kept; when any group is mixed, `class_conflict` decides (`drop` → `classes = None`; `majority` → most frequent label per group, ties broken by first appearance; `first` → first member's class; `error` → `BLOCK_PARAM_INVALID`).
- **Steps.** 1 resolve per-row group labels per `group_by` (`group_ids`, `classes`, `metadata` column `group_column`, `sample_id`, or `all`) in first-appearance order · 2 aggregate X and y · 3 resolve `classes` via `class_conflict` and aggregate metadata as above · 4 build the output rows: `sample_id` = group label, `row_index` = first member's `row_index`, `group_ids` = group label, `spatial` dropped (DATA_MODEL.md §4.2); history records method, `group_by`, `class_conflict`, group count, and dropped classes.
- **Parameters.** `method` ∈ {`mean` (default), `median`}; `group_by` ∈ {`group_ids` (default), `classes`, `metadata`, `sample_id`, `all`}; `group_column`: string, default `""` (`visible_if` `group_by` = `metadata`; comma-separated names combine Factors, and `__replicate__` or `group_ids` adds the Replicate; the labels are joined with `" × "`, e.g. `"Cultivar × Farm"`); `class_conflict` ∈ {`drop` (default), `majority`, `first`, `error`}.
- **Edge cases.** Missing/empty `group_ids` (when `group_by = group_ids`) or `classes` (when `group_by = classes`) → `BLOCK_INPUT_REQUIREMENT_MISSING`. Missing, unknown, blank, or non-finite `group_column` (when `group_by = metadata`) → `BLOCK_PARAM_INVALID` (`param_id = group_column`). A single-member group passes its values through. Groups need not be contiguous or sorted. Averaging followed by group-aware CV cannot split a group: the averaged row carries the group label and one member's `row_index`, and no other row carries that group (tested with `validate.group_kfold`).
- **Reference values.** Hand calculations on a 5-row, 2-group dataset covering mean/median, all five `group_by` modes, all four `class_conflict` policies, y, metadata, NaN members, and all-NaN groups — `T-exact`.
- **Tolerance.** `T-exact`.
- **Implementation.** Port of osp `owaverage.average_table` logic on `SpectralDataset` (THIRD_PARTY.md), extended with `group_by` and `class_conflict`.
- **Library differences.** osp averages Orange Table data columns and keeps metas per widget settings; here `y` is always aggregated like X, mixed classes follow `class_conflict`, and the spatial layout is dropped (averaged pixels have no position).

<a id="impute"></a>
### Missing values: detect, remove, impute (`data.impute`) · T6.03a
- **Definition.** Handle NaN in X: fill with a per-column statistic fitted on the training rows, drop rows holding NaN, drop columns that held NaN in the training rows, or reject the data. `y` and metadata are untouched. Fitted (`impute` learns per-column statistics; `remove_columns` learns the kept-column mask and fitted axis from training rows only so validation/test data never leaks or changes feature count).
- **Formula.** Imputed: x̃_ij = s_j where x_ij is NaN, with s_j the training statistic of column j (mean/median/most-frequent over the non-NaN training values, or the constant fill value). For `remove_columns`, `keep_cols` = `~isnan(X_train).any(axis=0)` is learned in `fit` and reused in `apply`.
- **Steps.** `fit`: 1 for `remove_columns`, compute training `keep_cols` (reject if none kept → `BLOCK_PARAM_INVALID`) and save `keep_cols`, `axis`, and `axis_unit` in `State` · 2 for `impute`, reject all-NaN training columns when `strategy` ≠ `constant` (`BLOCK_MISSING_VALUES`), fit `SimpleImputer` on training X, and store `statistics_` + axis in `State` (ADR-007). `apply`: 3 `impute` — axis must equal fitted axis (`BLOCK_INPUT_AXIS_MISMATCH`), fill NaN with s_j · `remove_columns` — axis must equal fitted axis (`BLOCK_INPUT_AXIS_MISMATCH`), apply training `keep_cols`, and raise `BLOCK_MISSING_VALUES` if any kept column still has NaN · `remove_rows` — drop every row holding NaN (empty result → `BLOCK_PARAM_INVALID`) · `error` — any NaN → `BLOCK_MISSING_VALUES` (`port_id` = `spectra`).
- **Parameters.** `action` ∈ {`impute` (default), `remove_rows`, `remove_columns`, `error`}; `strategy` ∈ {`mean` (default), `median`, `most_frequent`, `constant`} (`visible_if` `action` = `impute`); `fill_value` float, default 0 (`visible_if` `strategy` = `constant`, evaluated transitively in the UI so it hides whenever `action` ≠ `impute`).
- **Edge cases.** No NaN → values unchanged, history counts 0. An all-NaN training column raises `BLOCK_MISSING_VALUES` for `mean`/`median`/`most_frequent` (no finite statistic exists), while `constant` fills it with `fill_value`. Under D4/N1 (Quan 2026-12-14), the engine skips entry NaN-row removal when `data.impute` is directly downstream of `data.dataset` (and `package.py:predict()` allows NaN in `X` on the same condition).
- **Reference values.** Hand calculations (mean/median/mode/constant on a 3 × 3 matrix with NaNs); train-only statistics and train-only `remove_columns` mask across validation/test splits with distinct NaN patterns.
- **Tolerance.** `T-exact` for the hand cases; `T-lib` against `SimpleImputer.statistics_`.
- **Implementation.** Wrap scikit-learn `SimpleImputer` in `fit`; only its statistics (or `remove_columns` mask) are stored in `State` (never the estimator object).
- **Library differences.** scikit-learn drops all-NaN columns by default and reports statistic 0 for them with `keep_empty_features=True`; here non-constant strategies reject all-NaN training columns explicitly instead of silently writing 0 or leaking NaN downstream. Orange's `preprocess/impute.py` (Average/Model/Random/DropInstances) is not ported; `SimpleImputer` covers the catalog row.
- **Reference.** `pedregosa2011sklearn`.

<a id="transform-columns"></a>
### Transform Y or metadata columns (`data.transform_columns`) · T7.06
- **Definition.** Replace the values of chosen Y or numeric metadata columns by an elementary function of them, or append the result as new columns. X never changes. Point-wise with fixed constants, so not fitted and safe inside CV.
- **Formula.** With u = v + offset: `log10` → log₁₀ u; `ln` → ln u; `sqrt` → √u; `power` → u^exponent; `inverse` → 1/u.
- **Steps.** 1 resolve the listed columns (none listed: every Y column) · 2 check the domain and transform the values of each column · 3 replace the columns, or append them as `<name>_<method>`; the history records every parameter.
- **Parameters.** `target` ∈ {`y` (default), `metadata`}; `columns`: comma-separated names, default `""` (every Y column; for `metadata` at least one name is needed; a name that contains a comma cannot be listed, RISKS.md R134); `method` ∈ {`log10` (default), `ln`, `sqrt`, `power`, `inverse`}; `exponent`, default 2 (`visible_if` `method` = `power`); `offset`, default 0; `overwrite`, default true (false = append).
- **Edge cases.** NaN stays NaN (also for exponent 0). u ≤ 0 for `log10`/`ln`, u < 0 for `sqrt`, u = 0 for `inverse`, and every other result that is not finite → `BLOCK_PARAM_INVALID` (`param_id` = `method`, or `exponent` for `power`), never a new NaN or infinity. Unknown, text or boolean column → `BLOCK_PARAM_INVALID` (`param_id` = `columns`); an appended name that is taken → `param_id` = `overwrite`. No Y with `target = y` → `BLOCK_INPUT_REQUIREMENT_MISSING`. A replaced or appended Y column has no unit: log₁₀(mg/kg) is not in mg/kg. A model trained on transformed Y predicts and is scored in the transformed values (there is no inverse), and a `target = y` node upstream of a model is refused on `.vcm` export.
- **Reference values.** Hand calculation for every method, both targets and both `overwrite` values.
- **Tolerance.** `T-exact`.
- **Implementation.** Own NumPy (one ufunc per method).

---

## 3. Scaling
All column scalings are **fitted**: x̄ⱼ and sⱼ come from the training rows and are reused unchanged by `apply` (D2: pengoo recomputed them on whatever it was given). Done-when test of T1.09: applying to new rows uses the training statistics only.

<a id="mean-centre"></a>
### Mean-centring (`preprocess.mean_centre`) · T1.09
- **Formula.** x̃ᵢⱼ = xᵢⱼ − x̄ⱼ (training means).
- **Steps.** `fit`: 1 column means. `apply`: 2 subtract.
- **Reference values.** Hand calculation; property: training output has column means 0; test rows are shifted by the training means, not their own.
- **Tolerance.** `T-exact`.
- **Implementation.** Own NumPy or `StandardScaler(with_std=False)` (`T-lib`).
- **Reference.** `vandenberg2006scaling`.

<a id="autoscale"></a>
### Autoscaling (`preprocess.autoscale`) · T1.09
- **Formula.** x̃ᵢⱼ = (xᵢⱼ − x̄ⱼ) / sⱼ, sⱼ = training column SD with ddof 1 (N2).
- **Steps.** `fit`: 1 column means · 2 column SDs (ddof 1) · 3 sⱼ = 0 → scale 1 + warning (N3). `apply`: 4 (X − mean)/SD.
- **Reference values.** Hand calculation; training output has column mean 0 and SD 1.
- **Library differences.** `StandardScaler` uses ddof 0 (its `scale_` differs by √(n/(n−1))); scikit-learn `PLSRegression(scale=True)` uses ddof 1.
- **Tolerance.** `T-exact`.
- **Reference.** `vandenberg2006scaling`.

<a id="pareto"></a>
### Pareto scaling (`preprocess.pareto`) · T1.09
- **Formula.** x̃ᵢⱼ = (xᵢⱼ − x̄ⱼ) / √sⱼ (training statistics, ddof 1).
- **Edge cases.** As autoscaling (N3).
- **Reference values.** Hand calculation; property: Pareto(X) column SDs = √sⱼ.
- **Tolerance.** `T-exact`.
- **Implementation.** Own NumPy (two lines), or chemotools if T1.09 shows it is a better fit.
- **Reference.** `vandenberg2006scaling`.

<a id="range-scale"></a>
### Range scaling (`preprocess.range_scale`) · T6.01a
- **Formula.** x̃ᵢⱼ = (xᵢⱼ − x̄ⱼ) / (maxⱼ − minⱼ), training mean, maximum and minimum of column j (van den Berg et al. 2006, Table 1).
- **Steps.** `fit`: 1 column means · 2 column ranges maxⱼ − minⱼ · 3 range 0 → scale 1 + warning `BLOCK_CONSTANT_COLUMNS` (as N3). `apply`: 4 (X − mean)/range.
- **Parameters.** `target` ∈ {`X`, `y`}, as the other column scalings.
- **Edge cases.** As autoscaling (N3). New rows outside the training range give values outside [−1, 1]; nothing is clipped.
- **Reference values.** Hand calculation; property: the training output of each column spans exactly 1 (max − min = 1) and has mean 0.
- **Tolerance.** `T-exact`.
- **Implementation.** Own NumPy in the shared column-scaling block (`scaling.py`). Not the same as min-max normalisation to [0, 1] per spectrum (T6.01b).
- **Reference.** `vandenberg2006scaling`.

<a id="y-scaling"></a>
### Y centring and autoscaling · T1.09
- **Definition.** The same fitted scalings applied to y; the block also offers the inverse transform, which the model applies to predictions before any metric, so metrics are in original Y units (replaces pengoo's hand-passed `y_sdev`).
- **Reference values.** Round trip y → scaled → inverse = y (`T-exact`); metrics of a model trained on scaled y equal those of the same model with the scaling folded in.
- **Note.** For PLS1, Y scaling does not change predictions (PLS is scale-equivariant in y). For PLS2 it changes the model and VIP (Q9).

<a id="scale"></a>
### Scale: one block, five methods (`preprocess.scale`) · T7.06
- **Definition.** [Mean-centring](#mean-centre), [autoscaling](#autoscale), [Pareto](#pareto), [range scaling](#range-scale) and [shift and scale](#shift-scale) in one block, on X or on Y. The separate blocks stay registered, so saved projects keep running.
- **Formula.** `mean_centre`, `autoscale`, `pareto`, `range_scale`: z = (v − mean) / spread, with the training mean and the spread of the linked section. `shift_scale`: z = scale · v + offset; nothing is learned from the rows.
- **Steps.** `fit`: 1 column means · 2 column spreads · 3 spread 0 → scale 1 + warning (N3); `shift_scale` skips 1–3. `apply`: 4 (v − mean) / spread, or scale · v + offset.
- **Parameters.** `method` ∈ {`mean_centre`, `autoscale` (default), `pareto`, `range_scale`, `shift_scale`}; `target` ∈ {`X` (default), `y`}; `offset`, default 0, and `scale`, default 1 (both `visible_if` `method` = `shift_scale`).
- **Inverse for Y.** v = z · spread + mean ([Y scaling](#y-scaling)). For `shift_scale` the state keeps it in the same form, spread = 1 / scale and mean = −offset / scale, so a negative `scale` works too.
- **Edge cases.** As the separate blocks, also for a `shift_scale` result beyond the number range *(audit F03)*. `shift_scale` of Y with `scale` = 0 has no inverse → `BLOCK_PARAM_INVALID` (`param_id` = `scale`). `model.pls` refuses a `y_transform` that did not scale its Y (`BLOCK_INPUT_REQUIREMENT_MISSING`, `requirement` = `y_scaled_by_transform`): the four fitted methods must give a centred training Y; `shift_scale` does not centre, so its state also holds the scaled training Y, and the Y of the model must equal it.
- **Reference values.** Bit-for-bit equal to the separate blocks; round trip of Y through a saved state; PLS1 predictions and RMSECV with `shift_scale` of Y (positive and negative `scale`) equal those on the raw Y.
- **Tolerance.** `T-exact`; `rtol=1e-9` for the RMSECV comparison.
- **Implementation.** Own NumPy in the shared column-scaling file (`scaling.py`).
- **Reference.** `vandenberg2006scaling`.

---

## 4. Splits
Hold-out split blocks output `folds: Folds` (one train/test hold-out) plus `train` and `test` spectra (DATA_MODEL.md §4.6). They select rows only; nothing is fitted on test rows. The test fraction (or count) is a parameter; selection methods below return an **order**, and the first n_train rows of the order form the training set.

<a id="random-split"></a>
### Random and stratified split (`split.random`) · T1.10
- **Definition.** Draw the test rows at random; optionally stratified by class or by y quantile bins, so both sets cover the same range.
- **Steps.** 1 strata = classes, or y binned into `n_bins` quantile bins (default 5, N12), or none · 2 within each stratum draw the test share with the Generator · 3 union.
- **Parameters.** `test_fraction` (0 < f < 1, default 0.25, N12) or `n_test`; `stratify` ∈ {none, classes, y}; `rng`.
- **Edge cases.** Fewer than 2 rows in a stratum → that stratum goes to training and a warning is logged. Groups present → group-aware selection (see below) or `VALIDATION_GROUPS_IGNORED` warning (N10).
- **Reference values.** Properties: train ∪ test = all rows, disjoint, sizes as requested (± 1 per stratum), stratum shares kept; same seed → same split.
- **Tolerance.** Exact.
- **Implementation.** Wrap scikit-learn `train_test_split` (seed drawn from the Generator).

<a id="kennard-stone"></a>
### Kennard–Stone (`split.kennard_stone`) · T1.10
- **Definition.** Select training samples that cover the X space uniformly: start with the two most distant samples (or, with `start = nearest_mean`, the sample nearest the mean), then repeatedly add the sample whose distance to its nearest selected sample is largest.
- **Formula.** d(i, j) = ‖zᵢ − zⱼ‖₂, z = raw X rows (default) or PCA scores (Q5). Next k = argmax_{k ∉ S} min_{s ∈ S} d(k, s).
- **Steps.** 1 distance space z (raw X, or PCA scores fitted on all rows of the split input — the split is a design step, not a model fit) · 2 distance matrix · 3 start (N5): `most_distant` → pair argmax d; `nearest_mean` → the row with the smallest ‖zᵢ − z̄‖₂ · 4 max–min loop until all rows are ordered · 5 first n_train rows of the order → training.
- **Parameters.** `test_fraction`/`n_test`; `start` ∈ {`most_distant`, `nearest_mean`}, default `most_distant` (N5); `space` ∈ {`x`, `pca`}, default `x`; `n_components` or `variance` (for `pca`, default 0.99 as in pengoo).
- **Edge cases.** Ties → lowest index. **Near-ties (R76):** values within tol = max(10⁻⁶, 2√((p + 2) ε)) · max ‖zᵢ − z̄‖ (p = columns of z; for SPXY the joint distance to the mean) of the largest (start pair, next row) or smallest (`nearest_mean`) count as ties, lowest index first, in the NumPy path and the native kernel alike. The second term is the worst-case rounding of the Gram identity (T3.03: about 10⁻⁷ of the spread at small p, 2 · 10⁻⁶ at p = 4 000), which differs between backends and CPUs; below tol it cannot decide which row is picked. Limit: a value within that rounding of the threshold tol itself can still go either way; distinct rows closer than tol are taken in index order. The split history records the backend of the order (`backend=native|numpy`; SPXY's max d_x can come from the kernel while the order falls back to NumPy). Duplicate spectra (d = 0) are fine. n ≤ 2 → order is the row order. Memory: the n × n matrix (n = 5 000 → 200 MB in float64) — above a size threshold compute the min-distance vector incrementally (O(n) memory).
- **Reference values.** Hand-worked example of 6 points in 2-D with a unique order; hand-worked example for `nearest_mean` too; cross-check with the `kennard-stone` package (run with the `start` it implements, N5) on the gasoline data. Kennard & Stone 1969 printed example as an extra reference.
- **Tolerance.** Exact (orders equal).
- **Implementation.** Port pengoo `_ks_order` (vectorised update of the min-distance vector instead of the Python `max(rest, key=…)` loop).
- **Reference.** `kennard1969`, `daszykowski2002`.

<a id="spxy"></a>
### SPXY (`split.spxy`) · T1.10
- **Definition.** Kennard–Stone on a joint distance in X and y.
- **Formula.** d_xy(i, j) = d_x(i, j) / max d_x + d_y(i, j) / max d_y, with d_x as in Kennard–Stone and d_y(i, j) = ‖yᵢ − yⱼ‖₂ (|yᵢ − yⱼ| for one response).
- **Steps.** 1 d_x · 2 d_y · 3 normalise each by its maximum · 4 sum · 5 Kennard–Stone order on d_xy.
- **Parameters.** As Kennard–Stone (incl. `start`, N5); requires y (`requires: ["y"]`).
- **Edge cases.** Near-ties as in Kennard–Stone (R76). All y equal, or with groups all unit-mean y equal (max d_y = 0, up to rounding: max d_y ≤ 10⁻¹⁰ · max |y|) → node error, proposed code `BLOCK_CONSTANT_RESPONSE` (N13); no silent fall-back to Kennard–Stone. NaN in y → removed at entry (N1).
- **Reference values.** Hand-worked example (5 samples, 1 response) where SPXY and KS give different orders.
- **Tolerance.** Exact (orders equal); distances `T-exact`.
- **Implementation.** Port pengoo SPXY distance (`Dx/max + Dy/max`).
- **Reference.** `galvao2005spxy`.

<a id="duplex"></a>
### Duplex (`split.duplex`) · T6.05a
- **Definition.** Build training and test sets that both cover the X space: the two most distant samples go to training, the next two most distant (of the rest) to test, then the sets alternately take the remaining sample farthest from their own members.
- **Steps.** 1 distance space z (raw X or PCA scores) and chunked Gram distance rows (O(n p) memory, no n × n matrix) · 2 farthest pair → training · 3 farthest remaining pair → test · 4 alternate: each set takes the remaining sample with the largest min-distance to that set (ties within `tie_tol` → lowest index) · 5 when either set reaches its target size, the rest go to the other set.
- **Parameters.** `size_by` (`fraction` | `count`), `test_fraction` (default 0.25), `n_test` (default 1), `group_aware` (default true), `space` (`x` | `pca`), `variance` (default 0.99 when `space = pca`).
- **Edge cases.** As Kennard–Stone. Single-slot initialisation (`n_cal = 1` or `n_test = 1`): picks the unit with the largest sum of distances inside the remaining pool (matching pengoo `_duplex_order`). All distances zero → first available indices.
- **Reference values.** Hand-worked example (8 points in 2-D, `n_test = 4`, exact selection order `[0, 3, 1, 2, 4, 5, 6, 7]`, test `[1, 2, 5, 7]`).
- **Tolerance.** Exact.
- **Implementation.** Port of pengoo `_duplex_order` using chunked Gram rows and `tie_tol` from `split.kennard_stone`.
- **Reference.** `snee1977duplex`, `daszykowski2002`, `esbensen2010validation`.

<a id="split-by-group"></a>
### Split by group (`split.by_group`) · T6.05a
- **Definition.** Hold out whole groups (batches, replicates, classes or a metadata column) into the test set so no selected group is split across training and test.
- **Steps.** 1 resolve per-row group label from `group_by` (`group_ids` | `classes` | `metadata` + `group_column`; comma-separated names combine Factors, and `__replicate__` or `group_ids` adds the Replicate; the labels are joined with `" × "`, e.g. `"Cultivar × Farm"`) and collect unique groups in first-appearance order · 2 select test groups either by explicit comma-separated `test_groups` (`select_by = groups`) or by seeded random draw (`select_by = fraction | count`, `seed`) · 3 expand chosen groups to rows and record `groups_respected` (`true` iff `group_ids` is absent or no `group_id` spans train and test).
- **Edge cases.** Missing `group_ids`/`classes` → `BLOCK_INPUT_REQUIREMENT_MISSING`; fewer than 2 groups, empty/unknown `test_groups`, all groups selected, or missing/non-finite `group_column` → `BLOCK_PARAM_INVALID`; NaN in X/y → `BLOCK_MISSING_VALUES`.
- **Reference values.** Exact membership test on 4 named groups holding out two explicit groups (`T-exact`).
- **Implementation.** Own NumPy code using shared split helpers.
- **Reference.** `esbensen2010validation`.

<a id="split-by-column"></a>
### Split by user column (`split.by_column`) · T6.05a
- **Definition.** Partition rows into training and test sets using a user-supplied metadata column containing explicit training and test labels.
- **Steps.** 1 validate `column` exists in `metadata` and `train_value` / `test_value` are non-empty and distinct · 2 match every row against `train_value` (default `"train"`) or `test_value` (default `"test"`), rejecting unrecognized values or an empty side · 3 when `group_aware` is true and `group_ids` is present, refuse any split that breaks a group across train and test (`BLOCK_PARAM_INVALID`) · 4 build `holdout` `Folds`, `train` and `test`.
- **Edge cases.** Missing column, unexpected cell value, equal labels, empty side, or split group with `group_aware = true` → `BLOCK_PARAM_INVALID`; empty group label with `group_aware = true` → `BLOCK_INPUT_REQUIREMENT_MISSING`; `group_aware = false` allows split groups and sets `groups_respected = false`.
- **Reference values.** Exact row assignment on string and numeric metadata columns (`T-exact`).
- **Implementation.** Own NumPy code using shared split helpers.
- **Reference.** `esbensen2010validation`.

<a id="group-aware-split"></a>
### Group-aware selection (option of all split blocks) · T1.10
- **Definition.** Keep sampling units (replicate spectra of one sample, `group_ids`) whole: a unit is entirely in training or entirely in test.
- **Steps.** 1 unit means of X (and y) · 2 run the selected method on the unit means · 3 expand selected units back to their rows.
- **Edge cases.** Stratified random split with groups: strata are assigned per unit (majority class or unit-mean y). An empty group label → node error `BLOCK_INPUT_REQUIREMENT_MISSING` (`requirement` = `groups`), as in the grouped CV schemes.
- **Reference values.** Property: no `group_id` appears in both sets; with one row per group, results equal the plain method.
- **Implementation.** Port of the unit-preserving selection in pengoo `split_cal_test` (`rank_rotate` and `protect_extremes` are a proposed P1 row, not here).
- **Reference.** `esbensen2010validation`.

---

## 5. Cross-validation folds
Fold blocks output `folds: Folds` (DATA_MODEL.md §4): for each fold, the validation row indices; training = the other rows. Folds are made **once** and reused by every model and every LV count that is compared on them (pengoo `PredefinedFolds`). Common rules:
- **Number of folds** k: 2 ≤ k ≤ n_units, where n_units = number of rows, or number of groups when grouped. k > n_units → `BLOCK_PARAM_INVALID` (reason `constraint`); no silent switch to LOO (Q8).
- **Groups.** When the input has `group_ids` and a scheme that ignores them puts a group in training and validation of any fold, `groups_respected` is `false` and `VALIDATION_GROUPS_IGNORED` is logged (N10). It is computed from the folds, so blocks whose borders fall between the groups do not warn *(audit F07, 2026-12-24; before, such a scheme always warned)*. Grouped schemes never split a group (group-leak assertion ported from pengoo).
- **Order-based schemes** (venetian blinds, contiguous blocks) use the row order of the input, which is the import order unless an upstream block sorted it.
- **Reference values** for all schemes: property tests (Done when of T1.11) — validation sets partition the rows (each row validated exactly once per repeat), groups never split, sizes differ by at most one unit, same Generator seed → same folds; plus a hand-listed small case per scheme.

<a id="k-fold"></a>
### k-fold (`validate.kfold`) · T1.11
- **Definition.** Rows (optionally shuffled with the Generator) are cut into k folds of near-equal size.
- **Parameters.** `k` (default 5, N12), `shuffle` (default true), `rng`.
- **Implementation.** Wrap scikit-learn `KFold`.
- **Reference.** `stone1974cv`.

<a id="venetian-blinds"></a>
### Venetian blinds (`validate.venetian_blinds`) · T1.11
- **Definition.** Row i (0-based, input order) goes to fold i mod k.
- **Implementation.** Own code (one line of NumPy).
- **Reference.** `eigenvector_cv`.

<a id="contiguous-blocks"></a>
### Contiguous blocks (`validate.contiguous_blocks`) · T1.11
- **Definition.** Rows in input order are cut into k consecutive blocks of near-equal size (the first n mod k blocks one row larger).
- **Implementation.** Own code, or scikit-learn `KFold(shuffle=False)`, which gives exactly these blocks (`T-lib` test).
- **Reference.** `eigenvector_cv`.

<a id="loo"></a>
### Leave-one-out (`validate.loo`) · T1.11
- **Definition.** n folds, one row each; with groups: leave-one-group-out.
- **Implementation.** Wrap scikit-learn `LeaveOneOut` / `LeaveOneGroupOut`.
- **Reference.** `stone1974cv`.

<a id="repeated-k-fold"></a>
### Repeated k-fold (`validate.repeated_kfold`) · T1.11
- **Definition.** k-fold repeated r times with different shuffles; each repeat is a full partition.
- **Parameters.** `k`, `repeats` (default 5, N12), `rng`.
- **Metrics.** RMSECV per repeat, then mean and SD over repeats (N9).
- **Implementation.** Wrap scikit-learn `RepeatedKFold`.

<a id="group-k-fold"></a>
### Group k-fold (`validate.group_kfold`) · T1.11
- **Definition.** k-fold over groups: every group is in exactly one validation fold. Several group columns are combined into one label (`A × B`; pengoo `validate_cv_groups` writes `A|B`); a missing group label → node error (group labels are metadata; N1 covers X and y only).
- **Parameters.** `k`, `shuffle`, `rng`; `group_by` (`group_ids` (default) | `classes` | `metadata`), `group_column` (for `metadata`; comma-separated names combine Factors, and `__replicate__` or `group_ids` adds the Replicate; the labels are joined with `" × "`, e.g. `"Cultivar × Farm"`).
- **Replicates.** `groups_respected` is `true` iff `group_ids` is absent or no `group_id` spans training and validation in any fold. Grouping by a Factor that cuts across the Replicates therefore warns `VALIDATION_GROUPS_IGNORED` (N10); add the Replicate as the group, or a Factor it is nested in, to avoid it.
- **Implementation.** Wrap scikit-learn `GroupKFold(shuffle=True, random_state=…)` (needs scikit-learn ≥ 1.6; we pin 1.9.x): shuffled groups are cut into k sets whose group counts differ by at most one. With `shuffle` false scikit-learn instead gives the largest remaining group to the fold with the fewest rows (balanced rows, not balanced group counts).
- **Reference.** `esbensen2010validation`.

<a id="monte-carlo"></a>
### Monte-Carlo CV (`validate.monte_carlo`) · T6.05a
- **Definition.** Repeated random subsampling: draw `n_splits` independent train/validation splits, each holding out `test_fraction` (or `n_test`) of the sampling units. Each split is stored as `Fold(fold=0, repeat=i)` (`scheme = "monte_carlo"`).
- **Parameters.** `n_splits` (≥ 2, default 20), `size_by` (`fraction` | `count`), `test_fraction` (default 0.25), `n_test` (default 1), `group_aware` (default true), `group_by` (`group_ids` (default) | `classes` | `metadata`), `group_column` (for `metadata`; comma-separated names combine Factors, and `__replicate__` or `group_ids` adds the Replicate; the labels are joined with `" × "`, e.g. `"Cultivar × Farm"`), `seed` (default 0).
- **CV aggregation.** Unlike partition schemes (N23), each Monte-Carlo split validates a random subset rather than all rows. `validate.cv` requires ≥ 2 splits with non-empty unique validation rows per split, averages RMSECV and metrics over splits (recording `rmsecv_repeat_sd`), and averages per-row squared errors across the splits in which each row was validated for `haaland_thomas` and `van_der_voet`.
- **Edge cases.** With `group_aware = true` and a grouping (`group_ids` present, or `group_by` = `classes` / `metadata`), uses `GroupShuffleSplit` so no chosen group ever spans train and validation (checked by the group-leak assertion); `groups_respected` follows the Replicates, as in [group k-fold](#group-k-fold); with `group_aware = false` it is `false` when a split breaks a `group_id`. `n_test` outside `[1, n_units - 1]` → `BLOCK_PARAM_INVALID`.
- **Reference values.** RMSECV curve on `n = 80` (`test_fraction = 0.25`, 6 splits) matches an independent scikit-learn `PLSRegression` loop (`T-lib`); same seed reproduces identical splits.
- **Implementation.** Wraps scikit-learn `ShuffleSplit` and `GroupShuffleSplit`.
- **Reference.** `xu2001mccv`, `esbensen2010validation`, `pedregosa2011sklearn`.

---

## 6. PLS regression

<a id="pls"></a>
### PLS regression (`model.pls`) · T1.12a
- **Definition.** Find A latent variables (scores T = X₀R) that maximise covariance with Y, and regress Y on them. PLS1: one y column; PLS2: several.
- **Formula.** X₀ = X − x̄ (training means), Y₀ = Y − ȳ; X is **not** scaled by default (Q4). For a = 1 … A on the deflated matrices Xₐ, Yₐ:
  wₐ = first left singular vector of XₐᵀYₐ (‖wₐ‖ = 1; PLS1: wₐ = Xₐᵀy / ‖Xₐᵀy‖) · tₐ = Xₐwₐ · pₐ = Xₐᵀtₐ / (tₐᵀtₐ) · qₐ = Yₐᵀtₐ / (tₐᵀtₐ) · Xₐ₊₁ = Xₐ − tₐpₐᵀ · Yₐ₊₁ = Yₐ − tₐqₐᵀ.
  Rotations R = W(PᵀW)⁻¹, coefficients B = RQᵀ (p × k), prediction ŷ = ȳ + (x − x̄)B.
- **Steps.** `fit`: 1 centre X and Y with training means · 2 [SIMPLS](#simpls) (default) or the NIPALS loop (scikit-learn) · 3 store x̄, ȳ, W, P, Q, R, T, B. `apply`: 4 ŷ = ȳ + (x − x̄)B.
- **Outputs.** scores T, loadings P, weights W, y-loadings Q, rotations R, coefficients B per LV count, intercept, explained X and Y variance per component.
- **Parameters.** `n_components` A (maximum LVs of the fit and the LV sweep): A ≥ 1, default 20 (N12); bound n_min = min(n_train − 1, p) per the edge cases; `n_components_mode` ∈ {`search_max`, `fixed`}, default `search_max` (see edge cases); `scale` ∈ {false, true}, default false (Q4; true is kept only to reproduce old pengoo results); `algorithm` ∈ {`nipals`, `simpls`}, default `simpls` (Quan, Stage 7.5; was `nipals`, `model.pls` 1.2.0): `simpls` follows [SIMPLS](#simpls); both take the same `n_components`, `n_components_mode`, `scale`, edge cases and sign rule.
- **Edge cases.** Bound n_min = min(n_train − 1, p) (Quan, 2026-11-26): `n_components_mode = fixed` (A is the chosen model size) and A > n_min → `BLOCK_PARAM_INVALID` (reason `constraint`, `constraint` = `1 <= n_components <= <n_min>`; DATA_MODEL.md §5.3 has no reason `bounds`), the block does not run. `n_components_mode = search_max` (default; A is the upper end of the LV sweep) and A > n_min → A is capped at n_min with warning `BLOCK_PLS_COMPONENTS_CAPPED` (`from`, `to`). A fit with exactly n_min components warns `BLOCK_PLS_EQUIVALENT_MLR` (equivalent to MLR). One training row (n_min = 0) → `BLOCK_PARAM_INVALID` (`constraint` = `n_train >= 2`). Errors are raised before any warning. Constant y (PLS2: every Y column constant) → `BLOCK_CONSTANT_RESPONSE` (N13). NaN → removed at entry (N1). PLS2 NIPALS inner loop is iterative: we pass `max_iter=10000`, `tol=1e-20` (scikit-learn compares `tol` with the squared change of w, so this stops at ‖Δw‖ < 1e-10; the default `tol=1e-06` stopped PLS2 early, VIP off by 1.8e-5 relative, #60); non-convergence warning from scikit-learn is passed to the node log.
- **Reference values.** Mevik & Wehrens 2007 on `gasoline_nir` (`testdata/expected/gasoline_nir_pls.json`: LOO RMSEP for 0–10 components, test RMSEP, explained variance, 2-component test predictions; R `pls` kernel PLS, same predictions as NIPALS for PLS1). Hand calculation for PLS1 with A = 1 (w ∝ X₀ᵀy). PLS2: R values in `testdata/expected/r_pls_reference.json` (R 4.6.2, run by Quan 2026-11-27): `mixOmics` NIPALS PLS2 on R `oliveoil` (autoscaled Y), checked through VIP (`T-iter`, see [VIP](#vip)).
- **Tolerance.** `T-pub` against the paper; `T-lib` against scikit-learn `PLSRegression(scale=False)` predictions (PLS1); `T-iter` for PLS2.
- **Implementation.** Wrap scikit-learn `PLSRegression` (1.9.1 signature `n_components=2, scale=True, max_iter=500, tol=1e-06`: we always pass `scale` explicitly, and `max_iter=10000`, `tol=1e-20`, see edge cases). Sign of each component is fixed after the fit (largest-|w| element positive, N16) so outputs are reproducible across BLAS builds.
- **Library differences.** scikit-learn default `scale=True` autoscales X and Y with ddof 1 (all pengoo PLS results). R `pls` default: centring only.
- **Reference.** `wold1984collinearity`, `geladi1986pls`, `hoskuldsson1988`, `wold2001pls`, `mevik2007pls`.

<a id="pls-lv-sweep"></a>
### LV sweep from one fit · T1.12a
- **Definition.** Predictions for every LV count a = 1 … A from one fit with A components.
- **Formula.** Bₐ = R₍:,1..a₎ Q₍:,1..a₎ᵀ, ŷₐ = ȳ + (x − x̄)Bₐ. Valid because the first a NIPALS (and SIMPLS) components do not depend on later ones. a = 0: ŷ₀ = ȳ (training mean).
- **Reference values.** Property: sweep at a equals a separate fit with `n_components = a` (`T-lib` for PLS1, `T-iter` for PLS2), for every a.
- **Note.** The intercept-only (a = 0) prediction is the **training** mean; R `pls` prints the test-set mean for its 0-component test RMSEP (see the notes in the expected file).
- **Implementation.** Port pengoo `_predict_pls_at_lv` (one function replacing its two copies).

<a id="simpls"></a>
### SIMPLS (default algorithm of `model.pls`) · T1.12b
- **Definition.** de Jong's algorithm: weights are computed from the cross-product S = X₀ᵀY₀, deflated by projection, so scores are linear combinations of the **original** centred X.
- **Steps** (de Jong 1993, Appendix; in T1.12b checked line by line against R `pls` `simpls.fit`, the adapted de Jong algorithm of Mevik & Wehrens 2007 — the paper itself was not at hand): 1 S = X₀ᵀY₀ · for a = 1 … A: 2 rₐ = first left singular vector of S · 3 tₐ = X₀rₐ, centre, normalise ‖tₐ‖ = 1 and divide rₐ by the same norm · 4 pₐ = X₀ᵀtₐ, qₐ = Y₀ᵀtₐ · 5 vₐ = pₐ orthogonalised against v₁ … vₐ₋₁, normalised · 6 S ← S − vₐ(vₐᵀS) · 7 B = RQᵀ.
- **State arrays** (decided, Quan 2026-11-26): same names as NIPALS — `rotations` R (t = X₀R), `scores` T (unit length, orthogonal), `loadings` P = X₀ᵀT, `y_loadings` Q = Y₀ᵀT, `coefficients` B; `weights` = R with unit-length columns (SIMPLS has no separate W; R `pls` returns R as `projection` and no `loading.weights`). With T unit length, the NIPALS formulas for explained variance, the LV sweep and VIP apply unchanged (pₐ = X₀ᵀtₐ/(tₐᵀtₐ)).
- **Edge cases.** As [PLS](#pls). If S has no covariance left (largest singular value ≤ ε·max(n, p)·‖S₀‖₂, e.g. rank(X₀) < A) the loop stops and later components stay 0 with warning "y residual is constant at iteration a" (the text scikit-learn's NIPALS uses), passed to the node log. SIMPLS works on the cross-product S, which keeps fewer digits than the deflated X of NIPALS: when the scores of the first a components deviate from orthonormal by more than 1e-6 (`T-iter`), the fit warns `BLOCK_PLS_PRECISION_LOST` (`n_components` = first such a, `max_deviation`) and drops the components from a on (set to 0, as the rank stop, so predictions for more LVs equal those for a − 1) (decided, Quan 2026-11-26). Gasoline (50 × 401): fine at 20 LV (deviation 1e-10), lost before n_min = 49; NIPALS stays orthonormal there.
- **Reference values.** PLS1: identical predictions to NIPALS (de Jong 1993) — gasoline values of Mevik & Wehrens 2007 (`T-pub`) and NIPALS (`T-iter`). PLS2: de Jong's criterion solved directly (rₐ maximises ‖Y₀ᵀX₀r‖ with ‖r‖ = 1 and X₀r orthogonal to t₁ … tₐ₋₁: top eigenvector on the null space of the constraints), predictions for a = 1 … 6 (`T-iter`); full rank = least squares. R `pls` 2.9.0 `method = "simpls"` predictions for a = 1 … 5 on R `oliveoil` (raw Y, centring only; `testdata/expected/r_pls_reference.json`, `T-iter`).
- **Implementation.** Own code (≈ 40 lines of NumPy; T1.12b repeated the §12 search: scikit-learn has NIPALS only; `mbpls` and `pyls` carry SIMPLS inside multiblock / neuroimaging packages, `pyls` not on PyPI).
- **Reference.** `dejong1993simpls`.

<a id="vip"></a>
### Variable Importance in Projection (VIP) · T1.12b
- **Definition.** Weighted sum of squared weights per variable, each component weighted by the Y variance it explains.
- **Formula.** SSₐ = (tₐᵀtₐ) Σ_m q_{ma}² (sum over the k Y columns; PLS1: k = 1). VIPⱼ = √( p Σₐ SSₐ (wⱼₐ / ‖wₐ‖)² / Σₐ SSₐ ).
- **Steps.** 1 SSₐ from T and Q · 2 normalised weights · 3 weighted sum · 4 scale by p and take the square root.
- **Edge cases.** PLS2 (Q9): VIP depends on the relative scaling of the Y columns (documented in the block tooltip). The "VIP > 1" rule of thumb is a display threshold, not part of the method.
- **Reference values.** Properties: Σⱼ VIPⱼ² = p (`T-exact`, PLS1 and PLS2, both algorithms); A = 1 → VIPⱼ = √p·|w̃ⱼ| (hand calculation); A = 2 from NIPALS by hand (`T-exact`); PLS2 with two identical Y columns = PLS1 (`T-iter`). Other software (`testdata/expected/r_pls_reference.json`, `T-iter`): R `plsVarSel` 0.10.0 `VIP` on NIPALS PLS1, gasoline rows 1–50, A = 1 … 5; `mixOmics` 6.38.0 `vip` on NIPALS PLS2, R `oliveoil` autoscaled Y, A = 1 … 5. VIP of SIMPLS models stays provisional: it follows MATLAB `plsregress`, which has no R equivalent (RISKS.md). No pengoo regression test: `pengoo/` is not in the repository, so CI cannot run one.
- **Tolerance.** `T-exact` for properties; `T-iter` against other software.
- **Implementation.** Port of pengoo `calculate_vip` (already sums over Y columns) as `vibechem_core.blocks.model.pls.vip(state, n_lv=None)`: VIP from the first `n_lv` components of the fitted state (default all, so a `search_max` fit gives VIP at the chosen LV count); uses the state's `weights` — NIPALS W, SIMPLS R with unit columns (decided, Quan 2026-11-26; the convention of MATLAB `plsregress`, which computes VIP from its normalised SIMPLS weights). So for PLS1 the VIP of a SIMPLS model differs from the VIP of a NIPALS model, although the predictions are the same. SIMPLS is the default of `model.pls` (Stage 7.5), so the default VIP is the SIMPLS one; `select.vip` has its own `algorithm` parameter for the choice. Computed on demand, not stored.
- **Reference.** `wold1993vip`, `chong2005vip`, `mehmood2012review`.

<a id="pcr"></a>
### Principal component regression (`model.pcr`) · T6.07a
*DRAFT (T6.07a): new entry, Quan corrects and approves; choices in N35 (§0).*
- **Definition.** PCA of the centred training X, then least squares of the centred Y on the first A principal component scores.
- **Formula.** X₀ = X − x̄, Y₀ = Y − ȳ (training means; X is **not** scaled, as Q4 and N33). X₀ = U S Vᵀ; loadings V_A = the first A columns of V (p × A); scores T = X₀V_A. The scores are orthogonal, so the least-squares Y-loading of each component is independent of the others: qₐ = Y₀ᵀtₐ / (tₐᵀtₐ) (Q = k × A). B = V_A Qᵀ (p × k), ŷ = ȳ + (x − x̄)B.
- **Steps.** `fit`: 1 centre X and Y with the training means · 2 SVD of X₀ (scikit-learn `PCA`), numerical rank r, keep A loadings, largest-|v| element of each loading positive (N16) · 3 Y-loadings qₐ by least squares on each score · 4 store x̄, ȳ, V_A, T, Q, B and the explained X/Y variance per component. `apply`: 5 ŷ = ȳ + (x − x̄)B.
- **LV sweep.** Components are fitted one after another and q₁ … q_a do not depend on later components, so the [LV sweep](#pls-lv-sweep) and `truncate` of `model.pls` apply unchanged: B_a = V₍:,1..a₎ Q₍:,1..a₎ᵀ.
- **State.** The array names of `model.pls`, so validation, test-set and model packages treat both alike: `x_mean`, `y_mean`, `x_std` = 1, `y_std` = 1, `weights` = `loadings` = `rotations` = V_A, `y_loadings` Q, `scores` T, `coefficients` B, `x_explained` = tₐᵀtₐ‖vₐ‖² / ‖X₀‖², `y_explained` = tₐᵀtₐ‖qₐ‖² / ‖Y₀‖², `axis`; values `n_components`, `y_columns`, `axis_unit`, `y_transform` = false.
- **Parameters.** `n_components` A: A ≥ 1, default 20; `n_components_mode` ∈ {`search_max`, `fixed`}, default `search_max`, as [PLS](#pls). No `scale` (autoscaling is a visible block upstream, Q4) and no `y_transform` input (N35).
- **Edge cases.** Bound n_min = min(n_train − 1, p, r), r = singular values of X₀ above ‖X‖_F·max(n, p)·ε (the `explore.pca` rank rule, N34). `fixed` and A > n_min → `BLOCK_PARAM_INVALID` (reason `constraint`, `constraint` = `1 <= n_components <= <n_min>`); `search_max` and A > n_min → A capped at n_min with warning `BLOCK_PCR_COMPONENTS_CAPPED` (`from`, `to`). n_min < 1 (one training row, or a constant X) → `BLOCK_PARAM_INVALID` (`constraint` = `n_train >= 2 and rank(X) >= 1`). Errors are raised before any warning. Constant y (every Y column constant) → `BLOCK_CONSTANT_RESPONSE`. Missing y → `BLOCK_INPUT_REQUIREMENT_MISSING`. NaN → `BLOCK_MISSING_VALUES` (N1). New rows on another axis → `BLOCK_INPUT_AXIS_MISMATCH`.
- **Reference values.** Gasoline rows 1–50: predictions for every a = 1 … 10 on rows 51–60 equal scikit-learn `Pipeline(PCA(n_components=a), LinearRegression())` fitted on rows 1–50 (`T-lib`), and an independent NumPy fit: `np.linalg.svd` of X₀, then `np.linalg.lstsq` of y on [1, X₀V_a] (`T-lib`). PLS2 layout (k = 2): each Y column equals its own PCR1 (`T-exact`). LV sweep at a equals a separate fit with `n_components = a` (`T-lib`).
- **Tolerance.** `T-lib`.
- **Implementation.** Wrap scikit-learn `PCA(svd_solver="full")` (as `explore.pca`); the Y-loadings are one line of NumPy on the orthogonal scores (scikit-learn `LinearRegression` on the scores gives the same values and is the test reference).
- **Reference.** `massy1965pcr`, `martens1989`, `mevik2007pls`.

<a id="mlr"></a>
### Multiple linear regression (`model.mlr`) · T6.07a
*DRAFT (T6.07a): new entry, Quan corrects and approves; choices in N35 (§0).*
- **Definition.** Ordinary least squares of Y on every X variable, with an intercept. Meant for a few variables (selected wavelengths, band areas), not for full spectra.
- **Formula.** B = (X₀ᵀX₀)⁻¹X₀ᵀY₀, ŷ = ȳ + (x − x̄)B. Computed as [PCR](#pcr) with all A = p components: X₀ = USVᵀ gives B = V S⁻¹ UᵀY₀, the same solution, and the PCR state layout.
- **Steps.** `fit`: 1 centre X and Y with the training means · 2 SVD of X₀ and its numerical rank r (the PCR rule) · 3 r < p → error (below) · 4 PCR fit with A = p. `apply`: 5 ŷ = ȳ + (x − x̄)B.
- **State.** The PCR state with `n_components` = p, plus value `tuning_param` = null: the model has no tuning parameter and no LV sweep.
- **Parameters.** None.
- **Validation (no tuning parameter).** The sweep of an MLR state has two levels: a = 0 (the training mean) and a = 1 (the fitted model). Every [LV rule](#lv-rules) then picks 1, so `validate.cv`, `validate.nested_cv` and `validate.test_set` report `n_lv` = 1 and the `model` output is the input model unchanged; the grid search and permutation test work as for PLS (see [any regression model](#cv-any-model)).
- **Applicability (model packages).** T² over all p components is the Mahalanobis distance of a row to the training rows (leverage h = 1/n + T²/(n − 1)). The p components span X, so Q is 0 for every row: `q_limit` is null and no row is outside Q (DATA_MODEL.md §6.4). A PCR or PLS model whose training residual is zero with fewer than p components (A = n − 1 < p) has no Q limit either, but new rows can leave its span, so the package export refuses it (use fewer components).
- **Edge cases.** r < p (more variables than training rows minus one, or collinear columns) → node error `BLOCK_MLR_UNDERDETERMINED` (`n_train`, `n_variables`, `rank`); the fix is to select variables first (`select.*`, `data.select`, `preprocess.cut`). Constant y, missing y, NaN and axis mismatch as [PCR](#pcr).
- **Reference values.** Intercept and coefficients equal `np.linalg.lstsq` on [1, X] and scikit-learn `LinearRegression` (`T-lib`), PLS1 and two Y columns; predictions of new rows the same (`T-lib`). p > n_train − 1 and a duplicated column → `BLOCK_MLR_UNDERDETERMINED`.
- **Tolerance.** `T-lib`.
- **Implementation.** The PCR fit with A = p (scikit-learn `PCA`); no extra dependency.
- **Reference.** `draper1998regression`, `martens1989`.

---

<a id="ridge"></a>
### Ridge regression (`model.ridge`) · T6.07b
*DRAFT (T6.07b): new entry, Quan corrects and approves; choices in N36 (§0).*
- **Definition.** Least squares with a penalty on the sum of squared coefficients (L2), fitted with an intercept.
- **Formula.** B = argmin ‖Y₀ − X₀B‖² + α‖B‖² = (X₀ᵀX₀ + αI)⁻¹X₀ᵀY₀, with X₀ = X − x̄, Y₀ = Y − ȳ (training means; X is not scaled, Q4). ŷ = ȳ + (x − x̄)B. The intercept is not penalised.
- **Steps.** `fit`: 1 centre X and Y with the training means · 2 solve the penalised least squares (scikit-learn `Ridge`) · 3 store x̄, ȳ and B. `apply`: 4 ŷ = ȳ + (x − x̄)B.
- **State.** Arrays `x_mean`, `y_mean`, `x_std` = 1, `y_std` = 1, `coefficients` (p × k), `axis`; values `n_components` = 1, `tuning_param` = null, `y_columns`, `axis_unit`, `y_transform` = false. No scores or loadings.
- **Parameters.** `alpha` > 0, default 0.001 (N36).
- **Validation.** As [MLR](#mlr): the sweep has two levels (training mean, fitted model), so `n_lv` = 1. `alpha` is tuned as a model option of the grid search or nested CV search space ([any regression model](#cv-any-model)).
- **Edge cases.** Constant y, missing y, NaN and axis mismatch as [PCR](#pcr). More variables than samples is allowed.
- **Reference values.** Coefficients and predictions equal the closed form solved with `np.linalg.solve`, one and two Y columns (`T-lib`).
- **Tolerance.** `T-lib`.
- **Implementation.** Wrap scikit-learn `Ridge`.
- **Reference.** `hoerl1970ridge`.

<a id="lasso"></a>
### Lasso regression (`model.lasso`) · T6.07b
*DRAFT (T6.07b): new entry, Quan corrects and approves; choices in N36 (§0).*
- **Definition.** Least squares with a penalty on the sum of absolute coefficients (L1), which sets coefficients to exactly zero.
- **Formula.** For each Y column: b = argmin ‖y₀ − X₀b‖² / (2n) + α‖b‖₁. With X₀ᵀX₀/n = cI (orthogonal design) the solution is bⱼ = S(zⱼ, α) / c, z = X₀ᵀy₀/n, S(z, α) = sign(z)·max(|z| − α, 0).
- **Steps.** `fit`: 1 centre X and Y with the training means · 2 coordinate descent (scikit-learn `Lasso`), each Y column on its own, with a warning if a fit reaches `max_iter` · 3 store x̄, ȳ and B. `apply`: 4 ŷ = ȳ + (x − x̄)B.
- **State.** As [Ridge](#ridge).
- **Parameters.** `alpha` > 0, default 0.001; `max_iter` ≥ 1, default 10000 (advanced). `tol` = 1e-6, fixed (N36).
- **Validation.** As [Ridge](#ridge).
- **Edge cases.** As [Ridge](#ridge). Not converged within `max_iter` → warning `BLOCK_SOLVER_NOT_CONVERGED` (`max_iter`); the coefficients of the last iteration are used.
- **Reference values.** Orthogonal design: coefficients equal the soft-threshold solution, some of them exactly zero (`T-exact`).
- **Tolerance.** `T-exact`.
- **Implementation.** Wrap scikit-learn `Lasso`.
- **Reference.** `tibshirani1996lasso`.

<a id="elastic-net"></a>
### Elastic Net regression (`model.elastic_net`) · T6.07b
*DRAFT (T6.07b): new entry, Quan corrects and approves; choices in N36 (§0).*
- **Definition.** Least squares with a mixed L1 and L2 penalty.
- **Formula.** For each Y column: b = argmin ‖y₀ − X₀b‖² / (2n) + αρ‖b‖₁ + α(1 − ρ)‖b‖² / 2, ρ = `l1_ratio`. With X₀ᵀX₀/n = cI: bⱼ = S(zⱼ, αρ) / (c + α(1 − ρ)).
- **Steps.** As [Lasso](#lasso) with scikit-learn `ElasticNet`.
- **State.** As [Ridge](#ridge).
- **Parameters.** `alpha` > 0, default 0.001; `l1_ratio` in [0.01, 1], default 0.5 (1 is the Lasso); `max_iter` ≥ 1, default 10000 (advanced). `tol` = 1e-6, fixed (N36).
- **Validation.** As [Ridge](#ridge); `alpha` and `l1_ratio` can both be tuned.
- **Edge cases.** As [Lasso](#lasso).
- **Reference values.** Orthogonal design: coefficients equal the closed form above (`T-exact`); `l1_ratio` = 1 equals `model.lasso` (`T-exact`).
- **Tolerance.** `T-exact`.
- **Implementation.** Wrap scikit-learn `ElasticNet`.
- **Reference.** `zou2005elasticnet`.

<a id="plsda"></a>
## 7. PLS-DA (`model.plsda`) · T1.13
- **Definition.** PLS2 on a dummy-coded class matrix; a sample is assigned to the class with the largest predicted value.
- **Formula.** Classes sorted by label c₁ … c_G; Y = n × G indicator matrix (yᵢg = 1 if sample i is in class g, else 0); fit PLS (mean-centred X and Y, no Y scaling); ĉᵢ = argmax_g ŷᵢg.
- **Steps.** `fit`: 1 sorted class list · 2 indicator matrix · 3 PLS2 fit. `apply`: 4 predicted indicator values · 5 argmax (ties → lowest class index).
- **Decision rule.** Max rule only in T1.13. Binary case: two indicator columns; because rows of Ŷ sum to 1 (centred PLS with an intercept preserves the constant row sum), the max rule equals "ŷ of class 2 > 0.5". Threshold, LDA-on-scores and probabilistic rules are later options.
- **Outputs.** Predicted class, the G predicted values (used for ROC), PLS outputs.
- **Edge cases.** Only one class in the training rows → node error `BLOCK_CONSTANT_RESPONSE` (a constant response, N13). A class missing from a training fold: its column is constant in that fold → that class cannot be predicted; logged as a warning per fold. Unknown class at apply time is impossible (labels come from the training set).
- **Reference values.** Hand-worked binary example (4 samples, 2 variables, A = 1); property: row sums of Ŷ = 1 (`T-exact`); multi-class property tests; loose published check on `olive_oil_ftir` (leave-one-oil-out CV accuracy ≥ 0.90 at the LV count `validate.cv` chooses on the indicator PRESS, N29, from 20 searched; `testdata/expected/olive_oil_ftir_classification.json`, protocol unverified; choosing the LV count on the same CV is optimistic, nested CV in T2.10d).
- **Implementation.** Our PLS block (NIPALS, `scale = false`) on a G-column indicator matrix built with NumPy (`np.unique` + `np.eye`; scikit-learn `LabelBinarizer` gives one column for two classes, so it is not used). Parameters `n_components`, `n_components_mode` as [PLS](#pls). Predictions table: `row_index`, `sample_id`, `class_pred`, `score_<class>` (DATA_MODEL.md §4.2 `Results`). The block only sees the training rows, so its class list never has an empty class; the per-fold "class missing from a training fold" warning needs the full class list and belongs to the CV loop (engine, Phase 2).
- **Reference.** `barker2003plsda`, `ballabio2013plsda`.

<a id="classifiers"></a>
### LDA, QDA, PCA-LDA and kNN (`model.lda`, `model.qda`, `model.pca_lda`, `model.knn`) · T6.08a
*DRAFT (T6.08a): new entry, Quan corrects and approves.*
- **Common contract.** All four blocks are fitted classifiers (`inputs = spectra` requiring `classes`; `outputs = predictions (Table), model (Model)`) producing the exact same prediction table columns as [PLS-DA](#plsda): `row_index`, `sample_id`, `class_pred`, `score_<class>` (max rule, ties → lowest sorted class index). Every state is stored as JSON + plain NumPy arrays (no pickle, ADR-007) with `model_type` ∈ {`lda`, `qda`, `pca_lda`, `knn`}; `predict_sweep` and `truncate` dispatch on `model_type` so `validate.cv`, `validate.nested_cv`, `validate.grid_search`, `validate.permutation`, and `validate.test_set` run all four blocks unchanged.
- **LDA (`model.lda`).** Wraps scikit-learn `LinearDiscriminantAnalysis` (`solver` ∈ {`svd`, `lsqr`, `eigen`}, `shrinkage` ∈ {`none`, `auto`}). Requires ≥ 2 classes and ≥ 2 training samples per class (`BLOCK_CLASS_TOO_SMALL`). Binary case stores `±0.5` of sklearn's binary coefficient vector and intercept so `score_<second> − score_<first>` equals the hand-calculated linear discriminant decision value `xᵀΣ⁻¹(μ₁ − μ₀) − ½(μ₁ + μ₀)ᵀΣ⁻¹(μ₁ − μ₀) + log(π₁/π₀)`; multi-class stores sklearn's `(G, p)` `coef_` and `(G,)` `intercept_`. `tuning_param = None` (2-level CV sweep: prior baseline and full model, reporting `n_lv = 1`).
- **QDA (`model.qda`).** Wraps scikit-learn `QuadraticDiscriminantAnalysis(reg_param)` (`reg_param` ∈ [0, 1]). Stores per-class `means`, `priors`, `rotations_<g>`, and `scalings_<g>`; scores are computed in NumPy via the exact quadratic log-posterior `−½(‖(x − μ_g)R_g S_g^{−½}‖² + Σ log S_g) + log π_g`. Requires ≥ 2 classes, ≥ 2 samples per class, and strictly positive finite scalings (`BLOCK_CLASS_TOO_SMALL`). `tuning_param = None`.
- **PCA-LDA (`model.pca_lda`).** Full-SVD PCA on mean-centred training X (reusing the [PCR](#pcr) SVD/rank rule; `n_components` capped at `n_min = min(n − 1, p, rank)` with `BLOCK_PCA_LDA_COMPONENTS_CAPPED` in `search_max` mode or `BLOCK_PARAM_INVALID` in `fixed` mode), followed by LDA on the first `k = 1 … A` PCA scores. Stores sign-fixed `loadings` and `sweep_coef`/`sweep_intercept` for every `k = 1 … A`, giving an exact `(A + 1, n, G)` CV sweep (`tuning_param = "n_components"`).
- **kNN (`model.knn`).** Wraps scikit-learn `KNeighborsClassifier(n_neighbors, weights, metric)` (`weights` ∈ {`uniform`, `distance`}, `metric` ∈ {`euclidean`, `manhattan`, `cosine`}). Stores `X_train`, `y_codes`, and `priors`; `apply` returns class vote fractions from `predict_proba`. Requires ≥ 2 classes and `n_neighbors ≤ n_train` (`BLOCK_CLASS_TOO_SMALL`). `tuning_param = None`.
- **Reference values.** 2-class LDA decision values against explicit hand calculation (`T-lib`); multi-class LDA and QDA against scikit-learn (`T-lib`); PCA-LDA sweep against `Pipeline(PCA(k), LDA)` for every `k = 1 … A` (`T-lib`); kNN against independent brute-force Euclidean/Manhattan/Cosine distance search (`T-lib`); end-to-end engine CV, nested CV, and test-set metrics for all four blocks.
- **Reference.** `pedregosa2011sklearn`.

<a id="simca"></a>
### SIMCA (`model.simca`) · T6.08b
*DRAFT (T6.08b): new entry, Quan corrects and approves. Reuse decision approved by Quan 2026-12-17: build on the T6.04a PCA, DD-SIMCA default, classic T²/Q limits as an option, ddsimca-py only as an outside reference.*
- **Definition.** Soft independent modelling of class analogy: one [PCA](#pca) model per class, fitted on that class's training rows only. A sample is accepted by (is a member of) every class model whose acceptance rule it passes, so it can belong to no class, one class or several (Wold 1976). Data-driven SIMCA (DD-SIMCA, Pomerantsev 2008; Kucheryavskiy, Rodionova & Pomerantsev 2024) is the default acceptance rule.
- **Formula.** For class g with nᵍ training rows and Aᵍ components, the T6.04a PCA gives each row its score distance hᵍ = T² = Σₐ tₐ²/λₐ (λₐ = sₐ²/(nᵍ − 1)) and its orthogonal distance qᵍ = Q = ‖x₀ − t Pᵀ‖². On the class's training rows: h₀ = mean(h), N_h = clip(round(2h₀²/var(h)), 1, 250), and the same for q₀, N_q (method of moments, `var` with ddof = 1; `round` halves to even). Full distance f = N_h·h/h₀ + N_q·q/q₀, critical value f_crit = χ²₁₋α(N_h + N_q). Relative distance d = f / f_crit (`dd_simca`) or d = max(T²/T²_lim, Q/Q_lim) with the T6.04a limits at confidence 1 − α (`classic`; T²_lim is the F limit for new rows, `t2_limit_new`, for every row, Q_lim the Jackson–Mudholkar limit or Box's fallback, N34). Member of class g ⇔ d < 1 (strict, as the reference software). Score `score_<class>` = 1 − d (larger = closer; member ⇔ score > 0).
- **Steps.** `fit`: 1 class labels, finite X, ≥ 3 training rows per class · 2 per class: cap Aᵍ at min(nᵍ − 2, p − 1) (warning `BLOCK_SIMCA_COMPONENTS_CAPPED`) and fit the T6.04a PCA at confidence 1 − α · 3 per class: T² and Q of the training rows from the PCA block's `apply` · 4 per class: h₀, N_h, q₀, N_q and f_crit. `apply`: 5 T² and Q of every row against every class model (PCA `apply` on the stored per-class state) · 6 relative distance d, member flags (d < 1), scores 1 − d · 7 `class_pred` = class with the largest score (the nearest class model, ties → lowest class index), given even when the row is a member of no class.
- **Parameters.** `n_components` = 3 (per class, capped per class); `acceptance` ∈ {`dd_simca` (default), `classic`}; `alpha` = 0.05 (type I error of each class model; 1 − `alpha` is the PCA `confidence` for the classic limits, so 0.0001 ≤ α ≤ 0.5). X is centred per class, not scaled (as PCA, N33); per-class scaling is not offered.
- **Outputs.** Predictions table (DATA_MODEL.md §4.2): `row_index`, `sample_id`, `class_pred`, `score_<class>`, plus `member_<class>` (bool), `t2_<class>`, `q_<class>`. In `validate.cv`, `validate.nested_cv` and `validate.test_set` the predictions keep `member_<class>` (= `score_<class>` > 0); the metrics are the [classification metrics](#classification-metrics) of `class_pred` (nearest class), like every other classifier. Membership-based figures of merit (per-class sensitivity of acceptance, specificity of rejection) are not computed yet.
- **CV.** `tuning_param = None`: the CV sweep has the prior baseline and the full model (`n_lv` = 1), as LDA; Aᵍ is a fixed parameter. A class absent from a fold's training rows has score 0 in that fold, so it is never a member there (`VALIDATION_CLASS_MISSING_IN_FOLD` warns, as for every classifier).
- **Edge cases.** Fewer than 2 classes, or a class with fewer than 3 training rows → `BLOCK_CLASS_TOO_SMALL`. A class whose centred X has rank ≤ Aᵍ → the PCA's `BLOCK_PARAM_INVALID`. var(h) or var(q) = 0 → N = 250 (the cap), scale-free (the reference clamps the moments at an absolute 1e-12 instead, which would wrongly fire on spectra with tiny residuals; never reached on the reference data). With `dd_simca` the PCA's Q-limit warning `BLOCK_PCA_Q_LIMIT_APPROXIMATED` is dropped, because the Q limit is not used.
- **Reference values.** `testdata/expected/olive_oil_ftir_simca.json`: ddsimca-py 1.1.0 (MIT; Kucheryavskiy; same results as the mda.tools DD-SIMCA web app of Kucheryavskiy et al. 2024), run once in a throwaway environment, never a project dependency (testdata PROVENANCE.md). One model per country of `olive_oil_ftir` (3 components, centring only, classic estimators), applied to all 120 spectra: h, q, f for every row and class, h₀, N_h, q₀, N_q, f_crit and accept/reject decisions at α = 0.05 and 0.01 (`T-lib` on h, q, f, h₀, q₀, f_crit; exact on N_h, N_q and decisions). On these data 8 spectra are members of no class and 8 of two classes. Classic option: decisions equal the T6.04a `t2_limit_new` and `q_limit` comparisons (`T-exact`; the limits have their own reference tests, #pca). End-to-end engine CV, nested CV and test set with `model.simca`.
- **Tolerance.** `T-lib` (measured largest relative difference 2.1e-12, on q).
- **Implementation.** Own NumPy/SciPy code on the T6.04a `explore.pca` block (`fit`/`apply` per class) and `scipy.stats.chi2`; state as JSON + per-class arrays (`model_type = "simca"`, ADR-007), dispatched by `predict_sweep`/`truncate` like the other classifiers. Robust (median/IQR) DD-SIMCA estimators, outlier limits (γ), one-class authentication with a target class and the type II error are not in T6.08b (DD-SIMCA one-class, FUNCTION_CATALOG.md §10, P1).
- **Library differences.** ddsimca-py accepts with f < f_crit (strict), as here. It clamps h₀², q₀² and the variances at 1e-12 before dividing; we do not (see edge cases). Its q is ‖x₀‖² − Σ t² (Pythagoras), ours the squared residual: they differ by rounding only (≈ 2e-12 relative on the reference data).
- **Reference.** `wold1976simca`, `pomerantsev2008ddsimca`, `kucheryavskiy2024ddsimca`, `jackson1979q`, `tracy1992t2`.

---

## 8. Metrics (`vibechem_core/metrics.py`) · T1.14
All metrics are computed in **original Y units** (inverse Y scaling first) and per Y column for PLS2. e = ŷ − y (Q7). n = number of predictions in the set. "Set" is calibration (predictions of the model fitted on all training rows, on those rows), cross-validation (out-of-fold predictions) or prediction (external test set).

<a id="regression-metrics"></a>
### Regression metrics
| Name | Formula | Notes |
|---|---|---|
| RMSEC / RMSECV / RMSEP | √( Σ eᵢ² / n ) | divisor n (N6); RMSECV aggregation see below |
| Bias | ē = (1/n) Σ eᵢ = mean(ŷ) − mean(y) | ISO 12099:2010 Eq. (1)–(3); positive = over-prediction (Q7) |
| SEP | √( Σ (eᵢ − ē)² / (n − 1) ) | bias-corrected SD of residuals; ISO 12099 §6.5, `fearn2002sep` |
| R² (R²c, R²cv, R²p) | 1 − Σ eᵢ² / Σ (yᵢ − ȳ)² , ȳ = mean of y **in the same set** | not the squared correlation; can be negative on test data |
| Slope, intercept | least squares y = a + b·ŷ | reference on prediction, ISO 12099:2010 §5.4.1 (N7) |
| RPD | SD(y) / RMSE of the same set (RPDc = SD/RMSEC, RPDcv = SD/RMSECV, RPDp = SD/RMSEP), SD with ddof 1 over the same set | N8 (RMSE denominator); original paper `fearn2002sep` |
| RPIQ | (Q3 − Q1) / RMSE of the same set, quartiles of y in the same set (linear interpolation, NumPy default) | N8 (RMSE denominator); original paper `bellonmaurel2010rpiq` |
| PRESS / RSS | Σ eᵢ² — `press` over the out-of-fold predictions; `rss_c`, `rss_p` over calibration and test predictions | N15 |
- **Reference values.** Every metric: hand calculation on a 5-sample example (Done when of T1.14), written out in the test file. Identity (property): RMSE² = ē² + SEP²·(n − 1)/n (`T-exact`).
- **Edge cases.** n < 2 → SEP, slope, R², RPD, RPIQ are undefined: returned as NaN with a warning (metrics are reported, not block inputs). SD(y) = 0 → R², RPD, RPIQ NaN with a warning; RMSE = 0 (perfect fit) → RPD, RPIQ NaN with a warning (T1.14; "constant" means all values equal, not a zero sum of squares, which rounding can miss). ISO 12099 asks for ≥ 20 validation samples for SEP and ≥ 10 for bias: below that, a warning (not an error).
- **Names in `Results.metrics`** (DATA_MODEL.md §4.2 takes them from here, N15): every metric for every available set — `rmsec/rmsecv/rmsep`, `r2c/r2cv/r2p`, `sec/secv/sep`, `bias_c/bias_cv/bias_p`, `slope_c/slope_cv/slope_p`, `intercept_c/intercept_cv/intercept_p`, `rpd_c/rpd_cv/rpd_p`, `rpiq_c/rpiq_cv/rpiq_p`, `rss_c/press/rss_p`; `n_lv` is the LV count. A set that was not computed is absent (not NaN). The SE column of the table above is SEC, SECV or SEP by set.
- **Expected calibration values.** A PLS model with an intercept has bias_c ≈ 0 and slope_c ≈ 1 by construction; the help text says so (they are stored anyway).
- **Implementation.** Own NumPy (each metric is one line), scikit-learn `r2_score` as a `T-lib` cross-check. Port of pengoo `regression_metrics` definitions plus RPIQ and slope.
- **Reference.** `iso12099_2010`, `fearn2002sep`, `bellonmaurel2010rpiq`, `martens1989`.

<a id="rmsecv"></a>
### RMSECV aggregation
- **`pooled`** (default, Q6): RMSECV = √( PRESS / n ), PRESS over all out-of-fold predictions (each row predicted once per repeat). Same as R `pls` `RMSEP(…, estimate = "CV")` (gasoline reference).
- **`fold_mean`** (option): RMSECV = (1/k) Σ_f RMSE_f, RMSE_f over the rows of fold f. Unequal fold sizes make it differ from pooled.
- **Always stored:** RMSE_f per fold, their SD (ddof 1) and SE = SD/√k, so the 1-SE and paired t-test LV rules (T2.10a) work with either default.
- **Repeated CV:** per repeat, then mean and SD over repeats (N9).
- **Bias, R², SECV, slope, intercept, RPD, RPIQ in CV** use the pooled out-of-fold predictions in both modes (as pengoo); RPDcv and RPIQcv divide by the reported RMSECV.
- **D2.** Out-of-fold predictions come from a pipeline re-fitted on each fold's training rows only (DATA_MODEL.md §4.6), never from preprocessing re-fitted on the validation fold.
- **Reference values.** Hand calculation with unequal folds (3 + 2 rows) where pooled ≠ fold mean; gasoline LOO values (`T-pub`, pooled). With LOO, `fold_mean` becomes the mean absolute error (each fold RMSE is |eᵢ|), which is another reason not to make it the default.
- **Reference.** `martens1989`, `mevik2007pls`.

<a id="classification-metrics"></a>
### Classification metrics
| Name | Definition |
|---|---|
| Confusion matrix C | C[t, p] = number of samples of true class t predicted as p (rows true, columns predicted; class order = sorted labels) |
| Accuracy | Σ_g C[g, g] / n |
| Sensitivity of class g | C[g, g] / Σ_p C[g, p] |
| Specificity of class g | Σ_{t≠g} Σ_{p≠g} C[t, p] / Σ_{t≠g} Σ_p C[t, p] |
| ROC-AUC | binary: AUC of the class-2 predicted value; multi-class: one-vs-rest AUC of each class's predicted value, then the unweighted (macro) mean |
- **Edge cases.** A class absent from the set → its sensitivity is NaN with a warning; AUC needs both labels present per class, otherwise NaN with a warning.
- **Reference values.** Hand-computed 3-class confusion matrix; AUC by hand as the fraction of (positive, negative) pairs ranked correctly, ties counting ½ (Fawcett 2006).
- **Tolerance.** `T-exact`.
- **Implementation.** scikit-learn `confusion_matrix`, `accuracy_score`, `roc_auc_score` (binary, called per class for one-vs-rest so PLS-DA values outside [0, 1] are accepted).
- **Names in `Results.metrics`** *(proposed T2.10a, N22, N27)*: per set c/cv/p always `accuracy_*`, macro means `sensitivity_*`, `specificity_*`, `auc_*`, class-size-weighted means `sensitivity_w_*`, `specificity_w_*`, `auc_w_*` (weight n_g/n; a class absent from the set has weight 0 and drops out of the weighted sums, its macro terms are NaN), and `class_ratio_*` (largest / smallest true class count); per-class sensitivity and specificity in `details.per_class`. With `micro_metrics` = true (default false) also `sensitivity_micro_*`, `specificity_micro_*`, `auc_micro_*` (pooled one-vs-rest counts or scores; single-label micro sensitivity = accuracy). `class_ratio` > `severe_imbalance_ratio` (default 20) → warning `METRIC_CLASSES_SEVERELY_UNBALANCED` (`params.ratio`, `params.threshold`, `params.set`). Computed from T2.10b (`vibechem_core.metrics.classification_metrics`; binary: the class-2 AUC is the AUC of both classes, because class 1 against class 2 on −score₂ is the same ROC; reference values: hand-worked 3-class example with one-hot scores, `T-exact`).
- **Reference.** `fawcett2006roc`, `ballabio2013plsda`, `fernandez2008imbalanced` (imbalance ratio, N27).

---

## 9. Validation
*DRAFT (T2.10a): new entries, Quan corrects and approves; choices N17–N27 in §0. T2.10b adds PLS2 and PLS-DA (N28, N29, for Quan). T2.10c adds the preprocessing grid search (N30, for Quan; N31 decided by Quan). T2.10d adds nested CV (N32, for Quan).*

<a id="cv"></a>
### Cross-validation (`validate.cv`) · T2.10a, T2.10b
- **Definition.** For each fold f of each repeat r of the input `Folds`, the subgraph feeding the `model` input is re-fitted on the fold's training rows (compiler fold plan, DATA_MODEL.md §4.6) and the fold's PLS or PLS-DA model predicts the fold's validation rows for every LV count a = 0 … A ([LV sweep](#pls-lv-sweep)); PLS-DA predicts the indicator values. The out-of-fold predictions of one repeat are one CV set.
- **Steps.** 1 per fold: LV sweep of the fold model on its validation rows (rows taken by `row_index`) · 2 per repeat: one out-of-fold prediction for every row of the `Folds` (N23) · 3 per repeat and LV count: PRESS_r(a), RMSECV_r(a) with the chosen [aggregation](#rmsecv), RMSE_f(a) per fold (PLS2 and PLS-DA: over all k columns in the fitted space, N28, N29) · 4 curve: RMSECV(a) and PRESS(a) = mean over repeats; SD (ddof 1) and SE = SD/√(r·k) of the r·k fold RMSEs (N19); squared residual ē_i(a)² of each row = mean over repeats (N26; every repeat must predict the same rows, else `VALIDATION_FOLDS_INVALID` `missing_prediction`) · 5 choose n_lv with the [LV rule](#lv-rules) · 6 §8 CV metrics at n_lv per repeat, then the mean over repeats (N9): PLS1 the regression names, PLS2 per column (N28), PLS-DA the classification names (N22, N27, N29) · 7 `model` output: the input model (fitted on all training rows) cut to its first n_lv components, B = R Q′ rebuilt from them; components are fitted one after another, so this equals a refit at n_lv ([LV sweep](#pls-lv-sweep)) *(T2.10b)*.
- **Parameters.** `aggregation` ∈ {`pooled`, `fold_mean`}, default `pooled` (Q6) · `lv_rule` ∈ {`global_min`, `one_se`, `ttest`, `wold`, `haaland_thomas`, `van_der_voet`}, default `global_min` (N18) · `alpha` 0.05 (`ttest`, N20) · `wold_threshold` 0.95 (`wold`, N21) · `f_alpha` 0.25 (`haaland_thomas`, N25) · `randomisation_alpha` 0.05 and `n_randomisations` 1000 (`van_der_voet`, N26; the signs come from a seed drawn from the run's Generator, recorded as `details.randomisation_seed`, `null` for other rules) · `micro_metrics` false and `severe_imbalance_ratio` 20 (PLS-DA, N22, N27) · `y_variance_ratio` 10 (unscaled PLS2, N28).
- **Outputs.** `results: Results`, `kind = cv`: `metrics` = the §8 CV names at n_lv plus `n_lv`; `predictions` = `row_index`, `sample_id`, `fold`, `repeat`, `y_true_<col>`, `y_pred_<col>` at n_lv (PLS-DA: `class_true`, `class_pred`, `score_<class>`); `details` = `lv` (0 … A), `rmsecv`, `press`, `rmsecv_fold_sd`, `rmsecv_fold_se` (one value per a), `rmsecv_repeat_sd` (SD over repeats at n_lv, NaN for one repeat), `n_lv_global_min`, `lv_rule`, `randomisation_seed`, `aggregation`; PLS2 `per_column`, PLS-DA `per_class` and `error_rate` (N28, N29); `selections` when a selection block is re-fitted per fold ([selection in CV](#selection-in-cv), T6.06c). `y_unit` = the Y unit when all columns share one, else null (PLS-DA null). `model: Model` = the step-7 model at n_lv (`n_components` = n_lv) *(T2.10b)*. Reference value: its predictions equal scikit-learn `PLSRegression(n_components = n_lv)` fitted on all rows (`T-lib`).
- **Edge cases.** A = smallest fitted component count over the folds (N24). A row predicted twice or never in a repeat → `VALIDATION_FOLDS_INVALID` (N23; also a hold-out `Folds`, whose validation rows are only the test rows: use the test-set block). `Folds` with `groups_respected = false` → warning `VALIDATION_GROUPS_IGNORED` (N10, `params.n_groups`; R25, R41). PLS-DA validation rows without classes → `BLOCK_INPUT_REQUIREMENT_MISSING` (`requirement` = `classes`). A class absent from a fold's training rows → `VALIDATION_CLASS_MISSING_IN_FOLD` (N29). Unscaled PLS2 with very different Y variances → `VALIDATION_Y_SCALES_DIFFER` (N28). The metrics at n_lv come from the same folds that chose n_lv, so they are optimistic (selection bias); an unbiased estimate needs nested CV (T2.10d). PLS2 with `scale` or `y_transform`: `rmsecv`/`press` are in fitted units, so `y_unit` is null; per-column values in `details.per_column` stay in Y units. PLS-DA max rule with a class absent from a fold's training rows: its predicted value 0 can be the largest, so that fold can predict the class it never saw (the same value a model whose indicator column was all 0 gives).
- **Reference values.** `gasoline_nir` rows 1–50 with leave-one-out: RMSECV for 1–10 LV = Mevik & Wehrens 2007 (`rmsep_cv` in `testdata/expected/gasoline_nir_pls.json`, `T-pub`). 5-fold contiguous blocks: RMSECV curve = a hand-written scikit-learn `KFold` + `PLSRegression(scale=False)` loop (`T-lib`). Hand case for repeats and per-fold SD/SE (`T-exact`). Runner on a dataset whose `row_index` is offset from its positions and unsorted. PLS2 (scaled and unscaled) curve = a hand-written scikit-learn loop with the residuals divided by each fold's training Y SD (`T-iter`). PLS-DA: indicator PRESS, error rate and the N22 metrics = a hand-written scikit-learn loop with `accuracy_score`, `recall_score`, `roc_auc_score` (`T-iter`).
- **Implementation.** Block `validate.cv` (core) computes steps 1–7 from the per-fold states and validation spectra the engine runner hands it (`vibechem_engine.runners`); the fold loop is our compiler and scheduler (TECH_STACK.md §11.2: pengoo `calculate_cv_rmse` aggregation ported, loop ours).
- **Reference.** `stone1974cv`, `martens1989`, `mevik2007pls`.

<a id="cv-any-model"></a>
**Any regression model (T6.07a).** `validate.cv`, `validate.grid_search`, `validate.nested_cv`, `validate.permutation` and `validate.test_set` take any model whose state has the array layout of `model.pls` (`x_mean`, `x_std`, `y_mean`, `y_std`, `rotations`, `y_loadings`, `coefficients`): PLS, PLS-DA, [PCR](#pcr) and [MLR](#mlr); [Ridge](#ridge), [Lasso](#lasso) and [Elastic Net](#elastic-net) carry no `rotations` or `y_loadings`, which only a component sweep reads (T6.07b). A model block declares its tuning parameter in the class attribute `tuning_param`: `n_components` for PLS, PLS-DA and PCR, `None` for MLR, Ridge, Lasso and Elastic Net. The engine runners touch only that parameter: the permutation test fixes it at n_lv, the grid search's LV cap M (N31) reads it, and a model without one counts as M = 1. A state without a sweep (value `tuning_param` = null) gives the two-level sweep of [MLR](#mlr) and `truncate` returns it unchanged. PLS states carry no `tuning_param` value, so their results and golden files do not change.

<a id="lv-rules"></a>
### LV-number rules (`vibechem_core.lv_rules`) · T2.10a
Inputs: the CV curve RMSECV(a) and PRESS(a) for a = 0 … A, the fold RMSEs RMSE_f(a) of all K = r·k folds (every LV count scored on the same folds) and, for `haaland_thomas` and `van_der_voet`, the squared out-of-fold residual ē_i(a)² of each of the n rows (mean over repeats). Candidates a = 1 … A (N17).
| Rule | Choice |
|---|---|
| `global_min` | a* = argmin over a ≥ 1 of RMSECV(a); ties → smallest a |
| `one_se` | threshold = RMSECV(a*) + SE(a*), SE(a) = SD(RMSE_f(a), ddof 1)/√K; the smallest a ≥ 1 with RMSECV(a) ≤ threshold |
| `ttest` | a = 1; while a < A: two-sided paired t-test of RMSE_f(a) against RMSE_f(a + 1) over the K folds; p < α and RMSECV(a + 1) < RMSECV(a) → a + 1, else stop. K < 2 or all differences 0: not significant; all differences equal and non-zero: t is infinite, p = 0 |
| `wold` | R(a) = PRESS(a)/PRESS(a − 1) for a = 2 … A; the first a with R(a) ≥ threshold gives a − 1; none → A; PRESS(a − 1) = 0 → a − 1 |
| `haaland_thomas` | a_min = argmin_{a ≥ 1} PRESS(a) (ties → smallest a); the smallest a ≤ a_min with P(F_{n,n} ≥ PRESS(a)/PRESS(a_min)) > α (N25); PRESS(a_min) = 0 → a_min |
| `van_der_voet` | a_min as above; the smallest a < a_min whose randomisation p (N26) > α, else a_min |
- **Edge cases.** No candidate (A = 0) or a non-finite curve value → `ValueError` (the CV block never passes either). `one_se` and `ttest` need K ≥ 2. `haaland_thomas` and `van_der_voet` without row residuals, or `van_der_voet` without a Generator → `ValueError`. `van_der_voet` with all d_i = 0: every T*_b = T, p ≈ 1, not significant. Both rules take a_min from PRESS, so with `aggregation` = `fold_mean` a_min can differ from `n_lv_global_min` (the RMSECV argmin).
- **Reference values.** Hand-built curves per rule, each decision worked out in the test; for `ttest` the t statistic d̄/(s_d/√K) by hand (`T-exact`), p from SciPy (`T-lib`). `haaland_thomas`: for F(n, n) with n = 2 the tail has the closed form P(F ≥ x) = 1/(1 + x) (`T-exact`). `van_der_voet`: exact sign-flip p over all 2^n sign vectors for n = 10 (enumerated in the test), Monte Carlo p within 4·√(p(1 − p)/B) of it (Monte Carlo error, tolerance stated in the test, no class of §1); fixed Generator seed gives the same choice twice.
- **Library differences.** pengoo rejects `1se`/`ttest` with pooled RMSECV; here the fold RMSEs are always kept, so every rule works with both aggregations (#rmsecv). pengoo's α is fixed at 0.05; its Wold ratio adds 1e-12 to the denominator (here: the explicit zero rule).
- **Implementation.** Port of pengoo `select_n_components` and `_wold_r_criterion` (TECH_STACK.md §11.2); SciPy `ttest_rel` and `scipy.stats.f.sf`; the randomisation test is own NumPy code after R `pls` `randomiz.test` (Mevik & Wehrens 2007).
- **Reference.** `wold1978cv` (Wold R), `hastie2009esl` §7.10 (one-standard-error rule), `haaland1988pls` (F-test), `vandervoet1994` and `mevik2007pls` (randomisation test); `ttest`: pengoo rule (Quan), no paper (N20).

<a id="grid-search"></a>
### Preprocessing grid search (`validate.grid_search`) · T2.10c
*DRAFT (T2.10c): new entry, Quan corrects and approves; choices N30, N31 in §0.*
- **Definition.** Every candidate preprocessing chain of the `search_space` parameter is cross-validated exactly as `validate.cv` would cross-validate a pipeline with that chain wired between the node feeding the model block's first input and the model block: the same model block and parameters, the same `Folds` for every candidate (shared folds), the same CV parameters and LV rule ([cross-validation](#cv)). The search reports one row per candidate and the best candidate.
- **`search_space`.** Ordered slots; each slot is a list of options; an option is `null` (skip the slot) or `{"block_id", "params"}` of either (a) a registered block whose first input is `Spectra`, whose other inputs are optional, and which has a `Spectra` output (preprocessing, scaling; fitted blocks are re-fitted per fold), or (b) *(T6.05a)* the wired model block itself to tune model hyperparameters (e.g. `{"block_id": "model.pls", "params": {"scale": true, "algorithm": "simpls"}}`; multiple model slots merge their overrides in slot order onto the wired model's parameters, are validated against `params_type`, and deduplicate canonically; works in both `validate.grid_search` and `validate.nested_cv`). Example: `[[null, {"block_id": "preprocess.snv"}], [null, {"block_id": "preprocess.savgol", "params": {"window": 15, "deriv": 1}}]]` gives four candidates. Default: the file `vibechem_core/blocks/validate/default_search_space.json` (scatter: none, SNV, MSC · baseline: none, detrend degree 1–3 · Savitzky–Golay: none, window 5/15/25 × derivative 1/2, polyorder 2 · scaling: none, autoscale, Pareto; 252 candidates; pengoo's fixed step order with the options our blocks have).
- **Steps.** 1 every option checked against the block registry, its parameters filled with defaults and validated · 2 candidates = the product of the slots in the order written, last slot fastest, `null` steps dropped, duplicates removed (N30); size caps N ≤ 1000, M ≤ 1000, N·M ≤ 50000 checked (N31) · 3 per candidate: the [CV](#cv) steps 1–6 on the shared `Folds` (the engine runs each candidate as a `validate.cv` branch of the pipeline) · 4 candidates table: one row per candidate in candidate order · 5 best candidate: smallest RMSECV at its n_lv (N30).
- **Parameters.** `search_space` (above); `n_jobs` (default −10 = all cores minus 10, at least 1; N31); the [`validate.cv` parameters](#cv), applied to every candidate.
- **Outputs.** `results: Results`, `kind = search`: `candidates` = `candidate` (0 …), `chain` (canonical JSON `[{"block_id", "params"}, …]`, sorted keys, all parameters), every CV metric name of the candidates (`validate.cv` names) including `n_lv`, and `rmsecv_at_n_lv` (the N30 criterion); `metrics`, `y_unit` and `predictions` = those of the best candidate; `details` = `best` (row), `best_chain`, `n_candidates`, `criterion` (`rmsecv_at_n_lv`), `lv_rule`, `aggregation`. Warnings of the candidates' CV nodes are reported once each on the search node. No `model` output: the best chain's fitted preprocessing states are not kept as a `Model`, and a PLS state alone cannot predict raw spectra; the user wires the blocks of `details.best_chain` on the canvas and runs `validate.cv` on them. Options: (a) none in v1, (b) a bundled chain + PLS `Model`, (c) the UI builds the chain as nodes; revisited with the UI (N30).
- **Edge cases.** Unknown `block_id`, a block that is not a Spectra step, or invalid option parameters → `BLOCK_PARAM_INVALID` on the search node (`param_id` = `search_space`, `reason` `unknown_block` / `not_a_spectra_step` / the option's own reason, `slot`, `option`, `value` = the block id or the option's parameter id). A candidate that fails (e.g. a step's run-time error) fails the run; the error is reported on its branch and on the search node. A search above the N31 caps → `BLOCK_PARAM_INVALID` (`too_many_candidates`, `too_many_lv`, `search_too_large`) before anything runs; above the serial limit (N·M > 1000) with one worker → `serial_too_large`, with several → warning `VALIDATION_SEARCH_PARALLEL_ONLY`. A structurally invalid `search_space` (not a non-empty list of non-empty slots of `null` or `{"block_id", "params"}`) → `BLOCK_PARAM_INVALID` reason `type`. The chain with every slot `null` is a candidate (the model on the unprocessed stream). The best candidate's metrics are optimistic (selection bias, N30); use nested CV (T2.10d) for an unbiased estimate.
- **Reference values.** Gasoline rows 1–50, 5-fold contiguous blocks, PLS (8 LV), `one_se`: every candidate's `details` and metrics equal a separate `validate.cv` run of a pipeline with that chain (`T-exact`: the same computation). Candidate order and deduplication by hand (SNV in two slots, Savitzky–Golay with defaults written out and left out). Best and the candidates table on hand-made `Results` (`T-exact`). Caps at and one above each limit; `n_jobs` clamp by hand (`T-exact`).
- **Implementation.** Core block `validate.grid_search` (`candidate_chains`, steps 1–2; `apply`, steps 4–5); engine `vibechem_engine.runners.search.expand_search` adds one branch per candidate to the pipeline document, which is compiled again (fold plans, leakage rules), and the runner hands the branches' `Results` to the search node (step 3). Ordering and deduplication follow pengoo `grid_search.py` (`generate_all_method_combinations_optimized`, `_step_identity`; logic only, TECH_STACK.md §11.2); the product is stdlib `itertools.product` (scikit-learn `ParameterGrid` sorts its keys as text and would reorder slots ≥ 10).
- **Library differences.** pengoo fits PLS once per pipeline and fold on X preprocessed by stateless functions; fitted steps (MSC, scaling) are re-fitted per fold here (D2). pengoo's Excel pipeline list and random subsample are not in v1 (TECH_STACK.md §11.2).
- **Reference.** `engel2013preprocessing`, `stone1974cv`.

<a id="nested-cv"></a>
### Nested cross-validation (`validate.nested_cv`) · T2.10d
*DRAFT (T2.10d): new entry, Quan corrects and approves; choices in N32 (§0).*
- **Definition.** An outer CV on the node's `folds` input; on each outer fold's training rows an inner [grid search](#grid-search) tunes the preprocessing chain (`search_space`) and the LV count (the LV rule) on inner folds made by the `inner_folds` block on those rows only. The chain and model chosen by the inner search are re-fitted on the outer training rows and predict the outer validation rows at the chosen LV count. The outer metrics estimate the error of the whole tuning procedure without selection bias (N32).
- **Steps.** 1 per outer fold f: the `inner_folds` block on the outer training rows of the fold source stream (DATA_MODEL.md §4.6) · 2 per outer fold: the grid search's steps 1-5 on those inner folds ([grid search](#grid-search); with the default `search_space` one empty chain, i.e. the [CV](#cv) LV choice); its best candidate c_f and LV count a_f · 3 per outer fold: chain c_f and the model re-fitted on the outer training rows predict the outer validation rows at a_f · 4 the [CV](#cv) steps 2-3 and 6 on these out-of-fold predictions (one per row and repeat, N23; per repeat, then the mean over repeats, N9); per outer fold its inner choice.
- **Parameters.** `inner_folds` (`block_ref`: `{block_id, params}` of a fold block, default `{"block_id": "validate.kfold"}` = shuffled 5-fold) · `search_space` (as the grid search; default `[[null]]` = LVs only) · `n_jobs` (as the grid search, N31; for the inner searches) · the [`validate.cv` parameters](#cv), used by the inner searches (LV rule, `aggregation`) and by the outer metrics (`aggregation`, PLS-DA and PLS2 options).
- **Outputs.** `results: Results`, `kind = nested_cv`: `metrics` = the `validate.cv` CV metric names (no `n_lv`: it differs per fold); `predictions` = the `validate.cv` columns at each fold's a_f plus `n_lv`; `details` = `outer` (one entry per outer fold: `fold`, `repeat`, `candidate`, `chain` (canonical JSON), `n_lv`, `inner_rmsecv` = the inner RMSECV at a_f), `inner_folds`, `lv_rule`, `aggregation`, PLS2 `per_column`, PLS-DA `per_class`. Warnings of the inner searches are reported once each on the nested node. No `model` output (N32, DATA_MODEL.md §4.7 point 5).
- **Edge cases.** `inner_folds` with an unknown block, a block that is not a fold block (exactly one `Spectra` input and a `Folds` output) or invalid params → `BLOCK_PARAM_INVALID` on the nested node (`param_id` = `inner_folds`, `reason` `unknown_block` / `not_a_fold_block` / the block's own reason, `value`) before anything runs. Search-space errors and the N31 caps as in the grid search (checked on the node, and again by each inner search). An inner run that fails (e.g. too few outer training rows for the inner folds) fails the nested node with that error. A hold-out outer `Folds` → `VALIDATION_FOLDS_INVALID` as in [CV](#cv). The outer folds' chains may differ, so the outer `predictions` mix chains (`details.outer` says which). Cost: (outer folds) × (inner folds + 1) × (candidates) model fits per LV sweep.
- **Reference values.** Gasoline rows 1-50, outer 5 contiguous blocks, inner 4 contiguous blocks, PLS 1-10 LV, `global_min`: the per-fold choices (chain, LV count), the out-of-fold predictions and the outer RMSECV equal a hand-written scikit-learn nested CV (`GridSearchCV` over `Pipeline(passthrough | SNV, PLSRegression(scale=False))` with `neg_mean_squared_error` on the inner splits, refit on the outer training rows; equal inner folds, so the mean fold MSE ranks like the pooled RMSECV), with and without SNV in the search space (`T-lib`). Each fold's predictions at its own LV count = scikit-learn `PLSRegression(n_components = a_f)` fitted on the fold's training rows (`T-lib`).
- **Implementation.** Core block `validate.nested_cv` (step 4, on `validate.cv` `cross_validate` with per-fold LV counts); engine `vibechem_engine.runners`: the node is expanded like a grid search (one `validate.cv` branch per candidate on the outer folds); after the top-level stage a sub-run of `runners.nested.inner_pipeline` per outer fold (the nodes upstream of the model, the `inner_folds` node on the fold source stream, a `validate.grid_search` node; sources = the outer training rows, so the compiler's fold plans and leakage rules apply to every inner run) gives the choice (steps 1-2); the sub-runs of all outer folds run in lockstep on one scheduler (ARCHITECTURE.md §3.4, decision by Quan 2026-11-28): each stage of all of them is one scheduler call, earlier outer folds first, each task with its own sub-run's seed, so idle cores take the next outer folds' inner tasks and the results equal running the outer folds one after another; then only the chosen branch's fold tasks run for that outer fold (step 3). scikit-learn's nested CV is used only as the test reference.
- **Reference.** `varma2006bias`, `filzmoser2009repeated`, `stone1974cv`.

<a id="test-set"></a>
### External test-set validation (`validate.test_set`) · T6.05a
- **Definition.** Evaluate an already-fitted regression (`model.pls`) or classification (`model.plsda`) model on held-out or external test spectra without refitting, reporting METHODS.md §8 prediction-set (`p`) metrics and per-sample predictions.
- **Steps.** 1 run-time leakage guard: if `model.fitted_rows` is present and shares any `row_index` with `spectra` of the same `source_id`, raise `PIPELINE_LEAKAGE` (DATA_MODEL.md §4.6) · 2 verify the input state is a predictive model (`PLS` or `PLS-DA`) and test labels (`y` or `classes`) are present and finite · 3 predict on `spectra` using the fitted state (in pipelines where `split.test` or an external `data.dataset` is wired directly into `validate.test_set.spectra`, the engine replays upstream preprocessing between the split/source boundary and the model using the already-fitted states, never refitting; blocks already on the test branch must be the first blocks of that chain and only the rest is replayed, any other test branch → `PIPELINE_TEST_BRANCH_MISMATCH`, bug #227) and compute set-`p` metrics (`rmsep`, `r2p`, `sep`, `bias_p`, `slope_p`, `intercept_p`, `rpd_p`, `rpiq_p`, `rss_p`; PLS2 `per_column`; PLS-DA `accuracy_p`, `sensitivity_p`, `specificity_p`, `auc_p`, `per_class`).
- **Parameters.** `micro_metrics` (bool, default false, advanced) · `severe_imbalance_ratio` (float ≥ 1, default 20, advanced).
- **Leakage safety.** Static compiler rule (`compiler/leakage.py`) rejects `validate.test_set` when `model` and `spectra` share a data source without passing opposite `(split, "train")` and `(split, "test")` halves of a common split. Run-time `FittedRows` (attached to `State` by `PLS.fit`, `PLSDA.fit`, and `runners.execute_task`, preserved by `PLS.truncate` and `ResultCache`) catches any remaining row overlap across distinct nodes.
- **Reference values.** 40-train / 25-test PLS1 RMSEP matches independent `sklearn.cross_decomposition.PLSRegression(n_components=3, scale=False)` (`T-lib`); hold-out pipeline with fitted `preprocess.msc` matches manual train-fitted `MSC.apply(test)` + `PLS.apply` to `1e-12`.
- **Implementation.** Core block `validate.test_set` + engine runner helper `vibechem_engine.runners.test_set`.
- **Reference.** `iso12099_2010`, `fearn2002sep`, `bellonmaurel2010rpiq`, `fawcett2006roc`.

<a id="permutation-test"></a>
### Permutation (Y-randomisation) test (`validate.permutation`) · T6.05b
- **Definition.** Test whether a regression (`model.pls`) or classification (`model.plsda`) model captures a genuine X–Y relationship rather than chance correlation by repeatedly shuffling the response across samples, refitting the preprocessing and model subgraph on every fold and on all training rows at the chosen latent-variable count, and comparing the original calibration and cross-validation scores against the permuted null distribution.
- **Formula.** Let $s_0$ be the unpermuted score and $s_1, \dots, s_B$ the scores of $B$ independent random permutations of the response rows (`y` for regression, `classes` for classification) drawn from a seeded `numpy.random.Generator`:
  - **Score $s$:** for regression, $R^2$ ($R^2_c$ on all rows, $R^2_{\text{cv}}$ / $Q^2$ on the input `Folds`, mean across Y columns for PLS2); for classification, macro one-vs-rest ROC-AUC (`auc_c`, `auc_cv`).
  - **Correlation $|r(Y, Y_{\text{perm}})| \in [0, 1]$:** for regression, absolute Spearman rank correlation $|r_S(y, y_{\text{perm}})|$ (mean across Y columns for PLS2); for classification, Frobenius cosine similarity $|\langle \tilde{Z}, \tilde{Z}_{\text{perm}} \rangle_F / (\|\tilde{Z}\|_F \|\tilde{Z}_{\text{perm}}\|_F)|$ of centred one-hot class indicator matrices (identical to Pearson and Spearman $|r|$ for binary classes, invariant to label order for multi-class).
  - **Exact Monte-Carlo p-value** (Phipson & Smyth 2010): $p = \bigl(1 + \#\{b \in \{1,\dots,B\} : s_b \ge s_0\}\bigr) / (B + 1)$, bounded below by $p_{\min} = 1 / (B + 1)$.
  - **Intercept line** (Lindgren et al. 1996; Orange3 `owpermutationplot`): line through $(1, s_0)$ and $(\bar{r}_{\text{perm}}, \bar{s}_{\text{perm}})$ with slope $(\bar{s}_{\text{perm}} - s_0) / (\bar{r}_{\text{perm}} - 1)$ and intercept $s_0 - \text{slope}$ at $|r| = 0$ (undefined / `NaN` when $\bar{r}_{\text{perm}} = 1$).
- **Steps.** 1 run original CV on the input `Folds` to validate folds/inputs, fix $n_{\text{LV}}$ (either the model's `n_components` when `n_components_mode = fixed`, or the LV count chosen by `lv_rule`), and compute original calibration and CV scores · 2 in parallel workers (one job per permutation, deterministic child seed from `SeedSequence([node_seed, seed])`), permute the response on the fold-source stream, compute $|r(Y, Y_{\text{perm}})|$, refit the preprocessing and model subgraph on all rows and on every fold's training rows at $n_{\text{LV}}$, and score calibration and CV · 3 compute exact Monte-Carlo p-values `p_value` (CV) and `p_value_train` (calibration) · 4 compute calibration and CV regression intercept lines.
- **Parameters.** `n_permutations` $B \in [1, 10000]$, default `100`; `seed` $\ge 0$, default `0`; `lv_rule` (advanced, default `global_min`); `aggregation` (advanced, default `pooled`).
- **Outputs.** `results: Results` (`kind = permutation`, `predictions = null`, `y_unit = null`): `metrics` holds `p_value`, `p_value_train`, `score_cv`, `score_train`, `intercept_cv`, `intercept_train`, `n_permutations`, `n_lv`; `details` holds `score_name` (`r2` | `auc`), `n_permutations`, `n_lv`, `seed`, `correlations`, `scores_train`, `scores_cv` (each length $B + 1$, index `0` = original), `intercept_train`, `slope_train`, `intercept_cv`, `slope_cv`, `p_value`, `p_value_train`, `n_greater_equal_cv`, `n_greater_equal_train`, `lv_rule`, `aggregation`.
- **Edge cases.** Non-predictive `model` state (e.g. `explore.pca`) → `BLOCK_INPUT_REQUIREMENT_MISSING` (`requirement = predictive_model`). Invalid/hold-out `Folds` → `VALIDATION_FOLDS_INVALID`. Group-aware `Folds` stay intact across permutations while response rows are permuted across samples; `Folds` with `groups_respected = false` logs `VALIDATION_GROUPS_IGNORED` once. Shuffled rounds that trigger `BLOCK_SELECTION_EMPTY` (0 variables selected by upstream variable selection, `R135` / Phase 7 `DC-01`) count inside $B$ as worse than $s_0$ and emit warning `BLOCK_SELECTION_EMPTY` (`count`, `n_permutations`); other non-finite permuted scores are excluded from the p-value count and intercept mean; if no valid or empty-selection rounds remain → `NaN`.
- **Reference values.** Hand-calculated exact p-values (`p = (1 + 2)/(9 + 1) = 0.3` including ties; `p_min = 1 / 5 = 0.2`) and exact 2-point intercept/slope (`intercept = -0.1, slope = 1.0`, cross-checked against `scipy.stats.linregress`), `T-exact`; Spearman correlation cross-checked against `scipy.stats.spearmanr` (`T-exact`); engine tests verify `p_value == 1 / (B + 1)` on `gasoline_nir` (strong real relation) and non-significant `p_value > 0.05` on random Y with fixed seed, identical results on 1 vs N cores, and cancellation within 5 s.
- **Implementation.** Core block `validate.permutation` (compute logic ported from Orange3 `owpermutationplot.py`, `THIRD_PARTY.md`, replacing global `np.random.seed(0)` with `numpy.random.Generator` and fixed 7-fold CV with VibeChem `Folds`); engine parallel runner `vibechem_engine.runners.permutation`.
- **Reference.** `lindgren1996permutation`, `phipson2010permutation`, `stone1974cv`.

<a id="model-comparison"></a>
### Model comparison (`validate.compare`) · T6.09b
- **Definition.** Compares two or more regression models' prediction tables sample by sample. For each model and `sample_id`, squared errors are averaged over repeated rows (repeated CV); models are paired on the common `sample_id`s. Every pair is tested with van der Voet's (1994) two-sided sign-swap randomisation test, a paired t-test and a Wilcoxon signed-rank test; Holm–Bonferroni adjusts all p-values across the $K = M(M-1)/2$ pairs.
- **Formula.** For pair $(i, j)$ and common samples $1 \dots n$: $e^2_a$, $e^2_b$, $d = e^2_a - e^2_b$, $\mathrm{RMSE}_a = \sqrt{\mathrm{mean}(e^2_a)}$, $\Delta\mathrm{RMSE} = \mathrm{RMSE}_a - \mathrm{RMSE}_b$.
  - **van der Voet two-sided sign-swap:** $t_{\mathrm{obs}} = |\mathrm{mean}(d)|$, $\varepsilon = 10^{-15}\max(1, t_{\mathrm{obs}})$; $p_{\mathrm{voet}} = \#\{s \in \{-1,+1\}^n : |\mathrm{mean}(s \odot d)| \ge t_{\mathrm{obs}} - \varepsilon\} / 2^n$ (exact enumeration when $n \le 12$ and $2^n \le n_{\mathrm{perm}}$), else Monte Carlo with $n_{\mathrm{perm}}$ seeded sign vectors: $p_{\mathrm{voet}} = (\#\{\cdot\} + 1) / (n_{\mathrm{perm}} + 1)$.
  - **Paired t-test:** `scipy.stats.ttest_rel(e2_a, e2_b)`; constant $d = 0$ gives $t = 0, p = 1$; constant non-zero $d$ gives $t = \pm\infty, p = 0$.
  - **Wilcoxon signed-rank:** `scipy.stats.wilcoxon(d, zero_method="wilcox", alternative="two-sided")`; all-zero $d$ gives $W = 0, p = 1$.
  - **Holm–Bonferroni step-down:** sort raw p ascending; adjusted p at rank $r$ is $\min(1, \max(\text{previous}, (K - r) p_{(r)}))$, monotone non-decreasing and capped at 1. Applied separately to `voet`, `ttest` and `wilcoxon` p-values.
- **Replicates.** In the comparison of the Validation node (Compare models), rows with `group_ids` are averaged once more: the tests get one mean squared error per replicate, because spectra of one replicate are not independent. Fewer than 3 replicates: no p-value. The RMSEs stay those of all rows *(audit F18, 2026-12-24)*. The separate `validate.compare` block does the same in a pipeline *(1.0.1)*: a `Results` names no replicates, so for each wired result the engine reads the `group_ids` of the rows that were judged (the `Spectra` the folds index, or the `spectra` of `validate.test_set`), by `sample_id`. Replicates are averaged only when every result puts every common `sample_id` in the same, non-empty group (`details.replicates = averaged`). When the results name none (`none`), or only some do or their groups differ (`mismatch`), nothing is merged: every `sample_id` counts, and for replicate spectra the p-values are then too small, so give all datasets the same groups or average the replicates first. A block called outside a pipeline knows no replicates (`none`). Fewer than 3 replicates → `BLOCK_STATS_INSUFFICIENT_SAMPLES` (`reason = too_few_samples`).
- **Steps.** 1 validate $\ge 2$ `Results`, resolve `y_column` (empty = first `y_true_*`), require finite `y_true_<col>` and `y_pred_<col>` per model · 2 group rows by `sample_id` (preserving first-seen order), verify constant `y_true`, average squared errors per sample, take common IDs across models ($n \ge 3$), warn `BLOCK_INPUT_ROWS_MISMATCH` if rows are dropped, verify matching `y_true` on common IDs · 3 average the squared errors per replicate when all results name the same ones (see Replicates) · 4 for every pair $(i, j)$, run the van der Voet sign-swap test, paired t-test and Wilcoxon signed-rank test · 5 apply Holm–Bonferroni across all $K$ pairs for each of the three p-value families · 6 return `table` and `Results(kind = statistics)`.
- **Parameters.** `y_column` (str, empty = first `y_true_*` column) · `alpha` $\in [10^{-6}, 0.5]$, default `0.05` · `n_perm` $\in [99, 100000]$, default `9999` (Q10) · `seed` $\ge 0$, default `0`; an optional `rng` generator overrides `seed`.
- **Outputs.** `table`: one row per pair with `model_a`, `model_b`, `n_samples`, `rmse_a`, `rmse_b`, `delta_rmse`, `mean_sq_err_diff`, `voet_p_value`, `voet_p_adj`, `ttest_stat`, `ttest_p_value`, `ttest_p_adj`, `wilcoxon_stat`, `wilcoxon_p_value`, `wilcoxon_p_adj`, `reject_voet` ($\text{voet\_p\_adj} < \alpha$). `results: Results` (`kind = statistics`, `predictions = null`, `y_unit = results[0].y_unit`): `metrics` holds `n_models`, `n_pairs`, `n_samples`, `min_voet_p`, `n_significant`; `details` holds `test = "model_comparison"`, `y_column`, `alpha`, `n_perm`, `randomisation_mode` (`exact` | `monte_carlo`), `n_samples`, `replicates` (`averaged` | `none` | `mismatch`), `n_replicates` (int, `null` unless `averaged`), `pairs`.
- **Edge cases.** Fewer than 2 `Results` → `BLOCK_STATS_INSUFFICIENT_SAMPLES` (`test = model_comparison`, `reason = too_few_models`, `minimum = 2`, `found`). Missing/non-regression predictions, missing `sample_id` or missing requested `y_column` → `BLOCK_INPUT_REQUIREMENT_MISSING` (`requirement = regression_predictions` or `y_column`). Non-finite values → `BLOCK_MISSING_VALUES`. Fewer than 3 common `sample_id`s, conflicting `y_true` on common IDs, or non-constant `y_true` across repeats of one sample → `BLOCK_INPUT_ROWS_MISMATCH`. Dropped non-common IDs emit warning `BLOCK_INPUT_ROWS_MISMATCH` (`port_id`, `n_common`, `n_dropped`).
- **Reference values.** Exact enumeration on $n = 5$ and $n = 6$ matches independent enumeration of all $2^n$ sign flips to $10^{-15}$; paired t-test statistic/p-value match `scipy.stats.ttest_rel`; Holm–Bonferroni hand-calculated step-down values; shuffled sample order gives identical statistics/p-values; repeated CV rows average squared errors per sample; Monte Carlo tests are deterministic for fixed seed/`rng`.
- **Implementation.** Core block `validate.compare`; own NumPy sign-swap enumeration/Monte Carlo (256-row chunks) + `scipy.stats.ttest_rel`, `scipy.stats.wilcoxon`.
- **Reference.** `vandervoet1994`, `virtanen2020scipy`.

<a id="iso12099"></a>
### ISO 12099 bias and slope tests (`validate.iso12099`) · T6.09b
- **Definition.** Tests an existing regression prediction table for a significant bias and a predictive slope different from 1, following ISO 12099:2010 §5.4.1–§5.4.2 with two-sided Student-t tests.
- **Formula.** Per unique `sample_id`, average repeated `y_pred` rows (verifying `y_true` is constant); let $n$ be the number of unique samples, $e = \hat{y} - y$ (Q7). **Bias (§5.4.2):** $\text{bias} = \mathrm{mean}(e)$, $\text{SEP} = \mathrm{std}(e, \text{ddof}=1)$, $se_{\text{bias}} = \text{SEP}/\sqrt{n}$, $df = n - 1$, $t = \text{bias}/se_{\text{bias}}$, two-sided $p = 2\,t_{n-1}.\text{sf}(|t|)$, confidence half-width (UCL) $t_{1-\alpha/2,\,n-1}\,se_{\text{bias}}$. **Slope (§5.4.1, N7):** $y = a + b\hat{y}$, $s_{pp} = \sum(\hat{y} - \bar{\hat{y}})^2$, $s_{py} = \sum(\hat{y} - \bar{\hat{y}})(y - \bar{y})$, $b = s_{py}/s_{pp}$, $a = \bar{y} - b\bar{\hat{y}}$, $\text{RSS} = \sum(y - (a + b\hat{y}))^2$, $s_{res} = \sqrt{\text{RSS}/(n-2)}$, $se_b = s_{res}/\sqrt{s_{pp}}$, $t = (b - 1)/se_b$ with $df = n - 2$, and CI $b \pm t_{1-\alpha/2,\,n-2} se_b$.
- **Steps.** 1 validate regression columns, finite values and $n \ge 3$ unique samples, averaging repeated predictions per `sample_id` · 2 bias t-test · 3 slope t-test · 4 return the two-row `table` and `Results(kind = statistics)`.
- **Parameters.** `y_column` (str, empty = first `y_true_*` column) · `alpha` $\in [10^{-6}, 0.5]$, default `0.05`.
- **Outputs.** `table` (2 rows: `bias`, `slope`): `test`, `estimate`, `null_value` (`0.0`, `1.0`), `se`, `t_statistic`, `df`, `p_value`, `ci_low`, `ci_high`, `reject_h0` ($p < \alpha$). `results: Results` (`kind = statistics`, `predictions = null`, `y_unit = results.y_unit`): `metrics` holds `n_samples`, `rmsep`, `sep`, `bias`, `bias_t`, `bias_p`, `bias_ucl`, `slope`, `intercept`, `slope_t`, `slope_p`; `details` holds `test = "iso12099"`, `y_column`, `alpha`, `n_samples`, `bias` and `slope` sub-objects.
- **Edge cases.** $n < 3$ → `BLOCK_STATS_INSUFFICIENT_SAMPLES` (`test = iso12099`, `reason = too_few_samples`, `minimum = 3`, `found`); `SEP = 0` with non-zero bias → `iso12099_bias` `zero_variance`; constant predictions ($s_{pp} = 0$) or zero slope SE with $b \ne 1$ → `iso12099_slope` `zero_variance`; exact perfect prediction ($e = 0$ or $se_b = 0, b = 1$) gives $t = 0, p = 1$. Missing/classification predictions or missing `y_column` → `BLOCK_INPUT_REQUIREMENT_MISSING`; non-finite values → `BLOCK_MISSING_VALUES`; conflicting `y_true` for repeats → `BLOCK_INPUT_ROWS_MISMATCH`.
- **Reference values.** Hand-calculated closed-form n = 4 example (bias, SEP, t, slope, intercept, slope SE, RMSEP) to $10^{-12}$; slope, intercept and slope SE cross-checked against `scipy.stats.linregress(y_pred, y_true)` and bias t/p against `scipy.stats.ttest_1samp(y_pred - y_true, 0.0)`.
- **Implementation.** Core block `validate.iso12099`; own NumPy formulas + `scipy.stats.t.ppf` / `t.sf`.
- **Reference.** `iso12099_2010`, `fearn2002sep`, `virtanen2020scipy`.

---

## 10. Exploration

<a id="pca"></a>
### PCA with T² and Q (`explore.pca`) · T6.04a
*DRAFT (T6.04a): new entry, Quan corrects and approves; choices in N33, N34 (§0); N33, N34 accepted by Quan 2026-12-12.*
- **Definition.** Principal component analysis of the centred training spectra: A orthogonal directions of largest variance (loadings), the coordinates of each spectrum on them (scores), and two distances that say how unusual a spectrum is: Hotelling's T² inside the model plane and Q (squared prediction error, SPE) off it.
- **Formula.** X₀ = X − x̄ (training means, no scaling, N33). SVD X₀ = U S Vᵀ; eigenvalues of the covariance λⱼ = sⱼ²/(n − 1), j = 1 … r, r = min(n, p); loadings P = V₍:,1..A₎ (p × A); explained variance ratio λⱼ / Σλ. For a row x (training or new): t = (x − x̄)P · T² = Σₐ tₐ²/λₐ · e = (x − x̄) − tPᵀ, Q = eeᵀ · leverage h = 1/n + T²/(n − 1).
  Limits at confidence 1 − α (n = training rows):
  T² calibration rows (Tracy, Young & Mason 1992): T²_α = (n − 1)²/n · B_{1−α}(A/2, (n − A − 1)/2), B the Beta quantile.
  T² new rows: T²_α = A(n − 1)(n + 1) / (n(n − A)) · F_{1−α}(A, n − A).
  Q (Jackson & Mudholkar 1979): θᵢ = Σ_{j>A} λⱼⁱ (i = 1, 2, 3, over **all** residual eigenvalues), h₀ = 1 − 2θ₁θ₃/(3θ₂²), Q_α = θ₁ [z_{1−α} √(2θ₂h₀²)/θ₁ + 1 + θ₂h₀(h₀ − 1)/θ₁²]^{1/h₀}; h₀ ≤ 0 → Box (1954) Q_α = g·χ²_{h,1−α}, g = θ₂/θ₁, h = θ₁²/θ₂ (N34).
- **Steps.** `fit`: 1 centre X with the training means · 2 full SVD (scikit-learn `PCA`), eigenvalues λ of all r components · 3 keep A loadings, sign rule: the largest-|p| element of each loading positive (as N16) · 4 T² limits (Beta, F) · 5 Q limit from the residual eigenvalues (Jackson–Mudholkar, or Box with a warning). `apply`: 6 scores t = (x − x̄)P · 7 T², Q, leverage per row.
- **Parameters.** `n_components` A ≥ 1, default 10 (N33); `confidence` 1 − α ∈ [0.5, 0.9999], default 0.95.
- **Outputs.** `scores: Table` with `row_index`, `sample_id`, `pc_1` … `pc_A`, `t2`, `q`, `leverage`; `model: Model` (`kind: projection`) whose state holds x̄ (`mean`), P (`loadings`, p × A), all eigenvalues (`eigenvalues`, length r) and their ratios (`explained_variance_ratio`), the axis, `n_train`, `confidence` and the limits `t2_limit_calibration`, `t2_limit_new`, `q_limit`.
- **Edge cases.** A > n_max = min(n − 2, p − 1) → A capped at n_max with warning `BLOCK_PCA_COMPONENTS_CAPPED` (`from`, `to`); n_max < 1 (fewer than 3 training rows, or one variable) → `BLOCK_PARAM_INVALID` (`constraint` = `n_train >= 3 and p >= 2`). A ≥ rank of X₀ (rank = singular values above ‖X‖_F·max(n, p)·ε; the raw X, because centring a large baseline offset leaves rounding noise of that size) → `BLOCK_PARAM_INVALID` (`constraint` = `n_components < <rank>`, N34). h₀ ≤ 0 → Box limit with `BLOCK_PCA_Q_LIMIT_APPROXIMATED` (`h0`). A new row on another axis → `BLOCK_INPUT_AXIS_MISMATCH`. NaN → removed at entry (N1); a direct call with NaN → `BLOCK_MISSING_VALUES`.
- **Reference values.** Scores and loadings against an independent eigen-decomposition (`numpy.linalg.eigh` of the covariance matrix) of `gasoline_nir`, up to sign (`T-lib`). T² limits by hand for n = 20, A = 2, 95 %: Beta(1, b) has the closed-form quantile 1 − α^{1/b}, so T²_cal = 19²/20 · (1 − 0.05^{1/8.5}) = 5.36137; F(2, m) has F_{1−α} = (m/2)(α^{−2/m} − 1), so T²_new = 2·19·21/(20·18) · 9(0.05^{−1/9} − 1) = 7.87927 (Snedecor table F₀.₉₅(2, 18) = 3.55) (`T-exact`). Q limit on data built with known residual eigenvalues: the formula by hand (`T-exact`, z₀.₉₅ = 1.644854 from the normal table; checks that θ covers every residual eigenvalue) and, independently of the formula, the 95 % quantile of Σⱼ λⱼzⱼ² (the Q of a new row) from 200 000 seeded normal draws: Jackson–Mudholkar within 5 % (it is an approximation: 17.85 vs 17.38 for λ = 4, 1, 0.5, 0.25), Box within 2 % on the h₀ ≤ 0 case. Leverage of the training rows equals the hat-matrix diagonal 1/n + diag(T(TᵀT)⁻¹Tᵀ) (`T-exact`). Limits scale with the data (Q limit × c², T² limits unchanged).
- **Tolerance.** `T-lib` against `eigh`; `T-exact` for the hand-calculated limits; rtol 0.05 (Jackson–Mudholkar) and 0.02 (Box) against the Monte Carlo quantile, the accuracy of the approximations.
- **Implementation.** Wrap scikit-learn `PCA(svd_solver="full")` (all components, so the Q limit sees every residual eigenvalue; `explained_variance_` uses n − 1); T², Q, leverage and limits ported from pengoo `_plot_outlier_diagnostics` with its two defects fixed (TECH_STACK.md §11.2): the calibration T² limit is the Beta limit, and the Q limit no longer falls back to a percentile silently. pengoo also summed θ over only the fitted 10 components, which underestimated θ; here θ covers all residual eigenvalues. Quantiles from SciPy `stats`.
- **Library differences.** pengoo autoscaled X inside the PCA and took T²/Q on the component count reaching 95 % cumulative variance (N33). scikit-learn's own sign rule (`svd_flip`) is replaced by the N16-style rule so signs do not depend on the solver.
- **Reference.** `wold1987pca`, `jackson1979q`, `tracy1992t2`, `box1954`, `nomikos1995`, `pedregosa2011sklearn`.

<a id="hierarchical"></a>
### Hierarchical clustering (`explore.hierarchical`) · T6.04b
*DRAFT (T6.04b): new entry, Quan corrects and approves.*
- **Definition.** Agglomerative hierarchical clustering of the spectra with a linkage matrix, dendrogram tree spans and flat cluster assignments cut by cluster count or merge height. Not fitted (operates on the input dataset as a whole).
- **Formula.** Pairwise distance $d(x_i, x_j)$ under the chosen `metric` (`euclidean`, `correlation`, `cosine`, `cityblock`); merges start from $n$ singletons and combine the closest cluster pair $(A, B)$ at each step using the chosen linkage: `single` ($\min d$), `complete` ($\max d$), `average` (UPGMA, $\frac{1}{|A||B|}\sum d$), `weighted` (WPGMA), or `ward` ($\sqrt{\frac{2|A||B|}{|A|+|B|}} \|\bar x_A - \bar x_B\|_2$, Euclidean only).
- **Steps.** 1 validate input (no NaN, $n \ge 2$, `ward` requires `euclidean`, `n_clusters` $\le n$) · 2 condensed pairwise distances (`scipy.spatial.distance.pdist`); reject constant/zero rows when `correlation`/`cosine` is undefined · 3 linkage matrix $Z$ (`scipy.cluster.hierarchy.linkage`, optional Bar-Joseph optimal leaf ordering) · 4 build binary tree from $Z$ (ported Orange3 `tree_from_linkage`) to extract leaf order and merge spans · 5 cut tree via `top_clusters(tree, k)` (`cut_mode = n_clusters`) or `prune(tree, height=h)` (`cut_mode = height`) and assign 1-based cluster labels left-to-right on the dendrogram · 6 return `clusters: Table` (`row_index`, `sample_id`, `cluster`, `leaf_order`) and `dendrogram: Table` (`merge_id`, `left`, `right`, `distance`, `count`, `range_start`, `range_end`).
- **Parameters.** `linkage` ∈ {`ward` (default), `average`, `complete`, `single`, `weighted`}; `metric` ∈ {`euclidean` (default), `correlation`, `cosine`, `cityblock`}; `cut_mode` ∈ {`n_clusters` (default), `height`}; `n_clusters` $\ge 1$, default 3; `height` $\ge 0$, default 0.0; `optimal_ordering` bool, default false.
- **Edge cases.** $n < 2$, `ward` with non-Euclidean metric, or `n_clusters` $> n$ → `BLOCK_PARAM_INVALID`. Constant row with `correlation` or zero-norm row with `cosine` → `BLOCK_CONSTANT_SPECTRA`. NaN → `BLOCK_MISSING_VALUES`. Height cut at 0 yields singletons unless identical spectra merge at distance 0; height $\ge$ root merge yields 1 cluster.
- **Reference values.** Hand-calculated 4-point 2D set $\{(0,0),(0,2),(10,0),(10,4)\}$: exact merge heights for `single` (2, 4, 10), `complete` (2, 4, $\sqrt{116}$), `average` (2, 4, $(10+\sqrt{116}+2\sqrt{104})/4$), `ward` (2, 4, $\sqrt{202}$) and `cityblock`/`single` (2, 4, 10).
- **Tolerance.** `T-exact`.
- **Implementation.** Wraps `scipy.spatial.distance.pdist` and `scipy.cluster.hierarchy.linkage`; ports `Tree`, `tree_from_linkage`, `prune`, `top_clusters` from Orange3 `Orange/clustering/hierarchical.py` (`THIRD_PARTY.md`).
- **Reference.** `ward1963hierarchical`, `virtanen2020scipy`.

<a id="kmeans"></a>
### k-Means clustering (`explore.kmeans`) · T6.04b
*DRAFT (T6.04b): new entry, Quan corrects and approves.*
- **Definition.** Partition $n$ spectra into $k$ clusters by minimising within-cluster squared Euclidean distance (inertia) via Lloyd's algorithm. Fitted: centroids are learned on training rows in `fit`, and `apply` assigns any matching spectra to their nearest centroid.
- **Formula.** Minimise $\sum_{c=0}^{k-1} \sum_{i \in C_c} \|x_i - \mu_c\|_2^2$ with $\mu_c = \frac{1}{|C_c|} \sum_{i \in C_c} x_i$. Assignment: $\hat c(x) = \arg\min_c \|x - \mu_c\|_2$ (exact ties → lowest cluster index).
- **Steps.** `fit`: 1 validate finite $X$ and $k \le n_{\text{train}}$ · 2 draw a 32-bit integer seed from `rng` (or `default_rng(seed)`) · 3 fit `sklearn.cluster.KMeans(algorithm="lloyd")` · 4 store `centers`, `axis`, `inertia`, `n_iter` and `seed` in `State` (no pickle). `apply`: 5 check axis compatibility and finite $X$ · 6 compute Euclidean distances to stored centroids and assign nearest cluster (`clusters: Table`: `row_index`, `sample_id`, `cluster`, `distance`).
- **Parameters.** `n_clusters` $k \ge 1$, default 3; `init` ∈ {`k-means++` (default), `random`}; `n_init` ∈ [1, 100], default 10 (advanced); `max_iter` ∈ [1, 10000], default 300 (advanced); `seed` $\ge 0$, default 0.
- **Edge cases.** $k > n_{\text{train}}$ → `BLOCK_PARAM_INVALID`. Axis mismatch in `apply` → `BLOCK_INPUT_AXIS_MISMATCH`. NaN → `BLOCK_MISSING_VALUES`. Workers cap BLAS/OpenMP at 1 thread, so 1 worker and $N$ workers give identical labels for the same seed.
- **Reference values.** Hand-calculated two separated pairs $\{(0,0),(2,0)\}$ and $\{(10,0),(12,0)\}$: exact centroids $(1,0)$ and $(11,0)$, distances 1.0, inertia 4.0, and exact distances for unseen points $(1.5,0)$ (0.5) and $(11,3)$ (3.0). Engine determinism test: 1 worker vs 4 workers on `gasoline_nir` produce bit-for-bit identical labels.
- **Tolerance.** `T-exact`.
- **Implementation.** Wraps `sklearn.cluster.KMeans` in `fit`; plain NumPy centroid distances in `apply`.
- **Reference.** `lloyd1982kmeans`, `arthur2007kmeanspp`, `pedregosa2011sklearn`.

<a id="correlation"></a>
### Correlation spectrum and matrix (`explore.correlation`) · T6.04b
*DRAFT (T6.04b): new entry, Quan corrects and approves.*
- **Definition.** Pearson or Spearman correlation between each spectral variable and each response column (`spectrum`), between pairs of spectra (`samples`), or between pairs of wavelengths (`variables`).
- **Formula.** Pearson $r(u, v) = \frac{\sum (u_i - \bar u)(v_i - \bar v)}{\sqrt{\sum (u_i - \bar u)^2}\sqrt{\sum (v_i - \bar v)^2}}$, clipped to $[-1, 1]$; zero denominator → `NaN`. Spearman applies average-tie ranks (`scipy.stats.rankdata`) before the Pearson formula.
- **Steps.** 1 validate finite $X$ (and $Y$ for `spectrum`), require $Y$ for `spectrum` and $\ge 2$ observations along the correlated axis · 2 (`spectrum`) optional rank transform, vectorised profile per Y column (`wavelength`, `r_<col>`) · 3 (`samples`) optional per-row rank transform, $n \times n$ sample correlation matrix (`row_index`, `sample_id`, one column per sample) · 4 (`variables`) optional per-column rank transform, $p \times p$ wavelength correlation matrix (`wavelength`, one column per axis value).
- **Parameters.** `mode` ∈ {`spectrum` (default), `samples`, `variables`}; `method` ∈ {`pearson` (default), `spearman`}.
- **Edge cases.** Missing `y` in `spectrum` mode → `BLOCK_INPUT_REQUIREMENT_MISSING`. Fewer than 2 samples (`spectrum`/`variables`) or fewer than 2 variables (`samples`) → `BLOCK_PARAM_INVALID`. NaN → `BLOCK_MISSING_VALUES`. Zero-variance spectrum, wavelength or response gives `NaN` with no divide warnings.
- **Reference values.** Hand-calculated 4-sample Pearson profile ($r = +1, -1, 1/\sqrt{5}, \text{NaN}$) and 4-point Spearman rank permutation ($\rho = 1 - \frac{6 \cdot 2}{4 \cdot 15} = 0.8$).
- **Tolerance.** `T-exact`.
- **Implementation.** Port of pengoo `_pearson_profile` (`pengoo/eda_spectra.py`) extended with multi-Y, correlation matrices and SciPy `rankdata`.
- **Library differences.** pengoo returned all-NaN for $n < 3$; here $n < 2$ raises `BLOCK_PARAM_INVALID` and $n = 2$ computes the defined $\pm 1$ / `NaN` correlation.
- **Reference.** `virtanen2020scipy`.

<a id="snr"></a>
### SNR per group (`explore.snr`) · T6.04b
*DRAFT (T6.04b): new entry, Quan corrects and approves.*
- **Definition.** Per-wavelength signal-to-noise ratio ($\bar x_g / s_g$), mean ($\bar x_g$), or standard deviation ($s_g$) across replicate spectra in each group.
- **Formula.** For group $g$ with $n_g$ spectra at wavelength $j$: $\bar x_{g,j} = \frac{1}{n_g}\sum_{i \in g} x_{i,j}$, $s_{g,j} = \sqrt{\frac{1}{n_g - \text{ddof}}\sum_{i \in g} (x_{i,j} - \bar x_{g,j})^2}$ (for $n_g > \text{ddof}$, else `NaN`), $\text{SNR}_{g,j} = \bar x_{g,j} / s_{g,j}$ when $s_{g,j} > 0$, else `NaN`.
- **Steps.** 1 reject NaN in $X$ and partition rows into groups in first-appearance order (`group_by`) · 2 compute mean, SD (`ddof`), or SNR per group (`NaN` where $n_g \le \text{ddof}$ or $s = 0$, never $\pm\infty$) · 3 return one `Spectra` row per group (`sample_id = group_id = label`, `row_index` = first member, `metadata.n_replicates`, `signal_unit = "arbitrary"` for `snr`).
- **Parameters.** `output` ∈ {`snr` (default), `mean`, `std`}; `group_by` ∈ {`group_ids` (default), `classes`, `metadata`, `all`}; `group_column` (visible when `group_by = metadata`); `ddof` ∈ {0, 1}, default 1 (§1).
- **Edge cases.** Missing `group_ids` / `classes` → `BLOCK_INPUT_REQUIREMENT_MISSING`; missing/empty/non-finite `group_column` → `BLOCK_PARAM_INVALID`; NaN in $X$ → `BLOCK_MISSING_VALUES`. Singleton group or identical replicates give `NaN` rather than `inf` (so output stays a valid `SpectralDataset`).
- **Reference values.** Hand-calculated 3-replicate group `[10, 12, 14]`: mean 12, SD(ddof=1) 2, SNR(ddof=1) 6.0, SNR(ddof=0) $12/\sqrt{8/3}$.
- **Tolerance.** `T-exact`.
- **Implementation.** Port of Orange-Spectroscopy `owsnr.calc_table_np` in plain NumPy (no `bottleneck`, no Qt; `THIRD_PARTY.md`).
- **Library differences.** `owsnr` used `bottleneck.nanstd` (`ddof = 0`) and could produce `inf`; here `ddof` defaults to 1 (§1; option `0` matches `owsnr`) and zero SD yields `NaN`.

<a id="integrate"></a>
### Band integration (`explore.integrate`) · T6.04b
*DRAFT (T6.04b): new entry, Quan corrects and approves.*
- **Definition.** Extract per-spectrum scalar features over one or more wavelength bands: trapezoidal area, peak height, peak position, or intensity at a target axis point.
- **Formula.** On the ascending-sorted slice $(x_s, y_s)$ with $lo \le x_s \le hi$: linear edge baseline $b(x) = y_s[0] + (y_s[-1] - y_s[0])\frac{x - x_s[0]}{x_s[-1] - x_s[0]}$ (or $y_s$ if one point). For `area_separate_baseline`, the straight baseline is anchored at two separate points $(a_0, y(a_0))$ and $(a_1, y(a_1))$ linearly interpolated from $(x, X)$ at `baseline_ranges` clamped to $[x[0], x[-1]]$, then evaluated on $x_s$. Signal $u = y_s - b$ for baseline-subtracted methods, else $u = y_s$. Area = $\int u\,dx$ via composite trapezoidal rule (`area_baseline_abs` integrates $|u|$); peak height = $\max u$; peak position = $x_s[\arg\max u]$; `value_at` = $X[:, \arg\min |x - (lo + hi)/2|]$.
- **Steps.** 1 reject NaN in $X$ and sort axis ascending (descending cm⁻¹ gives identical positive areas) · 2 slice inclusive $[lo, hi]$ per range (or nearest axis point for `value_at`); reject empty ranges, one-point ranges for an area, a `value_at` point outside the axis (and mismatched/empty `baseline_ranges` for `area_separate_baseline`) · 3 subtract edge or separate linear baseline when required · 4 compute trapezoid area, peak height, peak position or point value · 5 assemble `features: Table` (`row_index`, `sample_id`, uniquely named column per range).
- **Parameters.** `method` ∈ {`area_baseline` (default), `area_baseline_abs`, `area_separate_baseline`, `area_zero`, `peak_height_baseline`, `peak_height_zero`, `peak_position_baseline`, `peak_position_zero`, `value_at`}; `ranges` (`wavelength_ranges`, default `[[-1e9, 1e9]]`); `baseline_ranges` (`wavelength_ranges`, default `[[-1e9, 1e9]]`, visible when `method = area_separate_baseline`: either 1 shared pair for all bands or paired 1:1 with `ranges`).
- **Edge cases.** Range or baseline range containing no axis point, or `len(baseline_ranges) not in (1, len(ranges))` → `BLOCK_PARAM_INVALID`. NaN in $X$ → `BLOCK_MISSING_VALUES`. Single point inside a band: height = value (0 after baseline), position = $x$; the area methods need two points → `BLOCK_PARAM_INVALID` (`param_id` = `ranges`) *(audit F05; before, area 0)*. `value_at` with the midpoint of the range more than one axis step (the step at that end; 0 for a one-point axis) outside the axis → `BLOCK_PARAM_INVALID` (`param_id` = `ranges`) *(audit F04; before, the end point)*. A range that reaches the axis is cut to it first, as in `plot.spectral_map`, so the default range $[-10^9, 10^9]$ gives the middle of the axis. Duplicate ranges receive `_2`, `_3` column suffixes.
- **Reference values.** Hand-calculated 5-point spectra on $x = [100..104]$: symmetric peak `[2,4,8,4,2]` (`area_zero` 18, `area_baseline` 10, `area_separate_baseline` on shoulder `[101,103]` with baseline `[100,104]` = 8.0 and sub-grid `[100.5,103.5]` = 6.0, `peak_height_baseline` 6 at 102) and sloped/bipolar spectrum `[1,0,3,6,5]` (`area_baseline` 0, `area_baseline_abs` 4, `peak_height_baseline` 2 at 103); ascending and reversed wavenumber axes match to `1e-12`.
- **Tolerance.** `T-exact`.
- **Implementation.** Port of Orange-Spectroscopy `preprocess/integrate.py` (`Integrate`, `edge_baseline`, `linear_baseline`) on `scipy.integrate.trapezoid` and NumPy (`THIRD_PARTY.md`).
- **Library differences.** NaN edge interpolation (handled at pipeline entry by N1) is not ported; empty ranges raise `BLOCK_PARAM_INVALID` instead of returning `NaN`; baseline anchors outside the axis span are clamped to $[x[0], x[-1]]$ instead of extrapolating linearly.
- **Reference.** `virtanen2020scipy`.

---

## 11. Variable selection
*DRAFT (T6.06a): new entries, Quan corrects and approves.*

<a id="vip-selection"></a>
### VIP threshold selection (`select.vip`) · T6.06a
- **Definition.** Fitted block that ranks variables by [VIP](#vip) of the PLS model on the training rows and keeps those above a threshold.
- **Formula.** VIPⱼ as in [VIP](#vip) at the chosen LV count `n_lv`; selected = VIPⱼ > `threshold` (strict); `keep` = ascending column indices with selected true.
- **Steps.** `fit`: 1 LV count (`search_max`: `scorer.score(all columns)`; `fixed`: `n_components`) and PLS fit on all training rows at that count · 2 VIPⱼ from the state, selected = score > `threshold`, reject an empty selection · `apply`: 3 check axis, restrict X to `keep` (same axis points), build the table.
- **Parameters.** `n_components` A ≥ 1, default 10; `n_components_mode` ∈ {`search_max` (default), `fixed`}; `n_segments` M_seg ≥ 2, default 10 (see [subset scorer](#subset-scorer)); `threshold` ≥ 0, default 1.0; `algorithm` ∈ {`nipals`, `simpls` (default)}: the algorithm of the PLS fits of this block *(Quan 2026-12-24, audit F26)*. For one Y column the predictions are the same, but the scores are not: `nipals` gives the VIP of Wold et al. (1993), `simpls` the one of MATLAB `plsregress` (see [VIP](#vip)), so the two can keep different variables.
- **Outputs.** `spectra`: input columns restricted to `keep`, axis restricted to their points; `scores`: one row per input variable (`axis`, `score`, `selected`; no `row_index`/`sample_id`); `transform`: state with arrays `axis`, `keep` (int64, ascending), `score` (float64) and values `method` = `"vip"`, `axis_unit`, `n_lv`. `apply` uses the training `keep` (no refit).
- **Edge cases.** Empty selection (`keep` empty) → `BLOCK_SELECTION_EMPTY` (`port_id`, `method`). PLS2 allowed: VIP sums over all Y columns (Q9). `search_max` caps the LV search at min(min training size over segments − 1, p) with warning `BLOCK_PLS_COMPONENTS_CAPPED` once per fit; fixed above the bound fails with the PLS `BLOCK_PARAM_INVALID` (subsets of the iterative jackknife loop are capped instead, see [subset scorer](#subset-scorer)). Fewer than 2 units → `BLOCK_PARAM_INVALID` (`n_segments`, constraint `n_train >= 2`). Missing y → `BLOCK_INPUT_REQUIREMENT_MISSING`; NaN → `BLOCK_MISSING_VALUES`; axis mismatch → `BLOCK_INPUT_AXIS_MISMATCH`.
- **Reference values.** Property: Σⱼ scoreⱼ² = p (PLS1 and PLS2, `T-exact`); A = 1: scoreⱼ = √p·|w̃ⱼ| by hand (`T-exact`); threshold selection compared with hand-computed VIP on random PLS1; synthetic informative variables selected.
- **Tolerance.** `T-exact` for the properties and hand values; `T-lib` against scikit-learn in the shared scorer.
- **Implementation.** Own NumPy wrapper around `vibechem_core.blocks.model.pls` (`PLS`, `vip`, `predict_sweep`); no scikit-learn call in the block layer.
- **Reference.** `wold1993vip`, `chong2005vip`, `mehmood2012review`.

<a id="subset-scorer"></a>
### Fixed-segment subset scorer (shared by the selection blocks) · T6.06a
- **Definition.** Pooled-RMSECV scorer for a column subset on fixed venetian-blind segments, used to pick the LV count of a selection and to compare subsets in iterative jackknife. Port of pengoo `SubsetCV` with deterministic folds and the `model.pls` block.
- **Formula.** Units are groups when `spectra.group_ids` is set, else samples, numbered by first appearance. M = min(`n_segments`, number of units); unit i goes to segment i mod M (venetian blinds); segment m's validation rows are its units and its training rows are the rest. bound = min(min training size over segments − 1, number of selected columns). For K = min(`n_components`, bound) in `search_max` (else K = `n_components`, letting `model.pls` raise if above the bound), per segment fit `PLS(n_components=K, fixed)` on training rows and predict every LV count a = 1 … K with `predict_sweep`. RMSECV(a) = √( Σ_segments Σ_rows Σ_y-cols (ŷ_a − y)² / (n·k) ), pooled over all segments, rows and y columns. `search_max`: n_lv = smallest a ≥ 1 with minimal RMSECV; `fixed`: n_lv = K.
- **Parameters.** `n_components`, `n_components_mode`, `n_segments` as in [VIP selection](#vip-selection).
- **Edge cases.** Fewer than 2 units → `BLOCK_PARAM_INVALID` (`n_segments`, constraint `n_train >= 2`); bound < 1 → `BLOCK_PARAM_INVALID` (`n_components`, constraint `n_train >= 2`); `search_max` above the bound warns `BLOCK_PLS_COMPONENTS_CAPPED` (`from`, `to`) once per block fit; `fixed` on a column subset smaller than the input (iterative jackknife) caps K at the bound with the same warning, as pengoo does. Internal PLS fits suppress only `BLOCK_PLS_EQUIVALENT_MLR`; all other warnings are re-emitted. NaN → `BLOCK_MISSING_VALUES`.
- **Reference values.** RMSECV and chosen LV count match an independent scikit-learn `PLSRegression(scale=False)` loop on the same folds for sample segments, grouped segments (first-appearance order) and leave-one-group-out (`T-lib`).
- **Tolerance.** `T-lib`.
- **Implementation.** `SubsetScorer` in `vibechem_core.blocks.select._base`, reusing `model.pls` (`PLS`, `predict_sweep`). Differences from pengoo `SubsetCV`: fixed venetian blinds from `SpectralDataset.group_ids` (no CV object), pooled RMSECV only (pengoo `fold_mean` not ported; `global_min` LV rule only, no 1-SE/Wold/t-test), and no scikit-learn call outside the PLS block.
- **Reference.** `wold1984collinearity`, `mevik2007pls`.

<a id="selectivity-ratio"></a>
### Selectivity ratio (`select.selectivity_ratio`) · T6.06a
- **Definition.** Rajalahti et al. (2009) target-projection selectivity ratio of every variable from a one-column PLS model, with an F-test or fixed-SR threshold.
- **Formula.** X centred with training column means; b = PLS regression coefficient of the first y column; w = b / ‖b‖ (‖b‖ = 0 → all SR = 0); t = Xw; p = Xᵀt / (tᵀt); X̂ = tpᵀ; E = X − X̂. SRⱼ = Σᵢ X̂ᵢⱼ² / Σᵢ Eᵢⱼ². With totⱼ = Σᵢ Xᵢⱼ²: totⱼ = 0 → SRⱼ = 0; else Σᵢ Eᵢⱼ² ≤ 1e-12·totⱼ → SRⱼ = ∞. F test: threshold = f.ppf(1 − α, n − 2, n − 3); selected = SRⱼ > threshold (strict). Threshold criterion: selected = SRⱼ > `threshold`.
- **Steps.** 1 centre X with the training column means · 2 w = b / ‖b‖ from the PLS regression vector (`coefficients[:, 0]`); ‖b‖ = 0 → all scores 0 · 3 t = Xw, p = Xᵀt/(tᵀt) · 4 X̂ = tpᵀ, E = X − X̂ · 5 SRⱼ from column sums, constant column 0, perfectly explained ∞ · 6 threshold from f.ppf(1 − α, n − 2, n − 3) or `threshold`, selected = SR > threshold.
- **Parameters.** Common `n_components`, `n_components_mode`, `n_segments`; `criterion` ∈ {`f_test` (default), `threshold`}; `alpha` ∈ [1e-6, 0.5], default 0.05 (visible for `f_test`); `threshold` ≥ 0, default 1.0 (visible for `threshold`).
- **Edge cases.** Exactly one y column required; several or none → `BLOCK_INPUT_REQUIREMENT_MISSING` (`requirement = y`, `expected = one column`). `f_test` with n_train < 4 → `BLOCK_PARAM_INVALID` (`criterion`, constraint `n_train >= 4`). Empty selection → `BLOCK_SELECTION_EMPTY`. Constant column scores 0; perfectly explained variable scores ∞, never 0 (pengoo turned it into 0 through its `var_res != 0` mask and used a 1e-10 stabiliser in the norms). Missing y → requirement error; NaN → `BLOCK_MISSING_VALUES`; axis mismatch → `BLOCK_INPUT_AXIS_MISMATCH`.
- **Outputs.** As [VIP selection](#vip-selection), with `method` = `"selectivity_ratio"` and `scores` columns `axis`, `score`, `selected`.
- **Reference values.** Hand calculation on a small random matrix (1 LV) from the definitions using scikit-learn's PLS1 coefficient (`T-lib`); perfectly explained columns give ∞ and a constant column 0; F critical value for n = 8, α = 0.05, F(6, 5) = 4.9503 (F-table F₀.₉₅ = 4.95, `T-pub`); informative synthetic variables selected.
- **Tolerance.** `T-lib` against the hand definitions from scikit-learn's coefficient; `T-pub` against the F table.
- **Implementation.** Port of pengoo `calculate_selectivity_ratio` (`pengoo/model_metrics.py`), with sums of squares (the same ratio as pengoo's variances, since both parts have zero mean) and the ∞/constant-column edge cases; uses our `model.pls` block for b and SciPy `stats.f.ppf` for the F quantile.
- **Reference.** `rajalahti2009selectivity`, `geladi1986pls`, `wold2001pls`.

<a id="jackknife"></a>
### Jackknife uncertainty test (`select.jackknife`) · T6.06a
- **Definition.** Martens & Martens (2000) jackknife uncertainty test of PLS coefficients: variables whose coefficient |t| exceeds `t_threshold` are kept; optional iterative backward removal while cross-validated RMSECV does not increase.
- **Formula.** Full-data PLS on all training rows at n_lv (first y column) gives b (p,). For each segment m = 1 … M (same fixed segments as [subset scorer](#subset-scorer)) fit the same PLS on rows outside segment m with the same n_lv giving b_m. sⱼ = √( (M − 1)/M · Σₘ (bₘⱼ − bⱼ)² ) with deviations from the **full-model** b; tⱼ = |bⱼ| / sⱼ; if sⱼ = 0 then tⱼ = ∞ when bⱼ ≠ 0 and 0 otherwise. Selected = tⱼ > `t_threshold` (strict).
- **Steps.** 1 b = coefficients of full-data PLS with n_lv components (search_max: n_lv from `scorer.score(all columns)`; fixed: `n_components`) · 2 for each segment M (leave-one-segment-out; leave-one-sample-out or leave-one-group-out when M ≥ units) b_m on rows outside segment m · 3 sⱼ from the full-model b · 4 tⱼ and selection · 5 (`iterative`) start with all columns and `cur = scorer.score(all)`; each iteration runs steps 1-4 on the current columns recording score/coefficient/std_error (removed columns keep their last values), stops if all significant or none significant (the first test with none significant → `BLOCK_SELECTION_EMPTY`); new = significant columns; if `scorer.score(new).rmsecv ≤ best rmsecv` accept and continue, else stop. Selected is the best accepted set (all columns if nothing was accepted). At most 50 iterations; no `min_improvement` threshold. If the selected set holds variables with tⱼ ≤ `t_threshold`, the fit warns `BLOCK_SELECTION_INSIGNIFICANT_KEPT` (`count`).
- **Parameters.** Common `n_components`, `n_components_mode`, `n_segments`; `t_threshold` ≥ 0, default 2.0; `iterative` bool, default false.
- **Edge cases.** Exactly one y column required (error as in [selectivity ratio](#selectivity-ratio)). `n_lv` above a segment's bound: in `search_max` capped at the bound with `BLOCK_PLS_COMPONENTS_CAPPED` before the full fit (already capped when the scorer chose n_lv), in `fixed` the PLS `BLOCK_PARAM_INVALID` is raised. sⱼ = 0 gives t = ∞ for nonzero b and 0 otherwise; a column that is constant on the training rows scores 0. Empty selection → `BLOCK_SELECTION_EMPTY`. Missing y → requirement error; NaN → `BLOCK_MISSING_VALUES`; axis mismatch → `BLOCK_INPUT_AXIS_MISMATCH`. `apply` uses the training selection without refitting.
- **Outputs.** As [VIP selection](#vip-selection), with `method` = `"jackknife"` and `scores` columns `axis`, `score`, `selected`, `coefficient`, `std_error`; state arrays include `coefficient` and `std_error`.
- **Reference values.** Coefficients equal scikit-learn `PLSRegression(scale=False)` at fixed n_components (`T-lib`); jackknife SE and |t| match an independent scikit-learn leave-one-sample-out and leave-one-group-out loop, selection at `t_threshold` (`T-lib`); iterative final set is a subset whose RMSECV is ≤ the all-variables RMSECV; synthetic informative variables selected.
- **Tolerance.** `T-lib`.
- **Implementation.** Port of pengoo `jackknife_variable_selection` (`pengoo/variable_selection.py`) in `select.jackknife`, reusing `model.pls` and the shared `SubsetScorer`. Differences from pengoo: segment coefficients are compared with the full-model b, not the mean of segment coefficients; `s_j = 0` gives ∞/0 instead of clamping SE to 1e-10; fixed segments come from `SpectralDataset.group_ids`; the iterative loop has no model-unit `min_improvement`; no scikit-learn call outside the PLS block.
- **Reference.** `martens2000jackknife`, `wold2001pls`, `geladi1986pls`.

<a id="ipls"></a>
### Interval PLS, forward and backward (`select.ipls`) · T6.06b
- **Definition.** Nørgaard et al. (2000) interval PLS: the variables are cut into contiguous intervals, and intervals are added (forward) or removed (backward) by the RMSECV of a PLS model on their union (Leardi & Nørgaard 2004 for backward elimination).
- **Formula.** Intervals = `numpy.array_split(arange(p), n_intervals)` (column order; the first p mod n_intervals intervals hold one extra variable). Criterion = RMSECV of the [subset scorer](#subset-scorer) (LV count chosen per subset in `search_max`).
- **Steps.** 1 split the columns into intervals · 2 score every interval alone · 3 forward: start with the best single interval, then add the interval whose union gives the lowest RMSECV while that RMSECV is strictly lower than the current one; backward: start with all intervals, then remove the interval whose removal gives the lowest RMSECV while that RMSECV is not higher than the current one, never removing the last interval · 4 `keep` = ascending columns of the chosen intervals, `n_lv` = the LV count of that subset.
- **Parameters.** `n_components`, `n_components_mode`, `n_segments` as in [VIP selection](#vip-selection); `n_intervals` ≥ 2, default 20; `direction` ∈ {`forward` (default), `backward`}.
- **Edge cases.** `n_intervals` > p → `BLOCK_PARAM_INVALID` (`n_intervals`, reason `constraint`, constraint `n_intervals <= <p>`). Ties: the lowest interval index. At least one interval is always selected. In `search_max` `n_components` is a maximum, so a subset narrower than it lowers the LV range silently (`BLOCK_PLS_COMPONENTS_CAPPED` only when the training size limits it); in `fixed` a narrower subset warns as in the [subset scorer](#subset-scorer). PLS2 allowed (RMSECV pooled over y columns). Missing y, NaN and axis mismatch as in [VIP selection](#vip-selection).
- **Outputs.** As [VIP selection](#vip-selection), `method` = `"ipls"`. `scores`: `axis`, `score` (RMSECV of the variable's interval alone; lower is better), `selected`, `interval` (int64, 0-based).
- **Reference values.** Interval RMSECV against an independent scikit-learn `PLSRegression(scale=False)` loop on the same segments (`T-lib`); synthetic spectra with a known informative band are found in both directions.
- **Tolerance.** `T-lib`.
- **Implementation.** Own code on the shared `SubsetScorer` (pengoo has no iPLS). Reuse search (T6.06b): `auswahl` (MIT) has forward and backward iPLS but no release since 2022-09; no maintained GPL-compatible Python package with both directions was found.
- **Reference.** `norgaard2000ipls`, `leardi2004ipls`.

<a id="spa"></a>
### Successive projections algorithm (`select.spa`) · T6.06b
- **Definition.** Araújo et al. (2001): chains of minimally collinear variables are built by orthogonal projections from every start variable; the start variable and the chain length are chosen by the validation error of an MLR model.
- **Formula.** Xc = X − column means of the training rows. Chain from start k₀: v⁽⁰⁾ⱼ = Xcⱼ; after choosing k = k_t every column is deflated v⁽ᵗ⁺¹⁾ⱼ = v⁽ᵗ⁾ⱼ − (v⁽ᵗ⁾ⱼᵀv⁽ᵗ⁾_k / v⁽ᵗ⁾_kᵀv⁽ᵗ⁾_k) v⁽ᵗ⁾_k and k_{t+1} = argmax ‖v⁽ᵗ⁺¹⁾ⱼ‖ over columns not yet chosen (ties: lowest index). M = min(`max_variables`, p, smallest training segment size − 1). For every start and every length m ≤ M: MLR with intercept on the first m chain variables, RMSECV(k₀, m) pooled over the fixed venetian-blind segments of the [subset scorer](#subset-scorer).
- **Steps.** 1 centre X · 2 build one chain per start variable (skip a start with zero norm; a chain stops when the largest remaining norm ≤ 1e-10 · max ‖Xcⱼ‖) · 3 cross-validate every prefix of every chain by MLR (one QR per chain and segment; a rank-deficient prefix and everything longer is rejected) · 4 choose the smallest RMSECV, ties by fewer variables then lower start · 5 refit MLR on all training rows for the scores.
- **Parameters.** `max_variables` ≥ 1, default 20; `n_segments` ≥ 2, default 10.
- **Edge cases.** Exactly one y column (error as in [selectivity ratio](#selectivity-ratio)). Fewer than 2 units → `BLOCK_PARAM_INVALID` (`n_segments`, constraint `n_train >= 2`); M < 1 → `BLOCK_PARAM_INVALID` (`max_variables`, constraint `n_train >= 2`). Constant y → `BLOCK_CONSTANT_RESPONSE`; NaN in X or y → `BLOCK_MISSING_VALUES`. No usable chain (all columns constant) → `BLOCK_SELECTION_EMPTY`. The optional F-test elimination of the selected variables (Galvão et al. 2008) is not implemented. Missing y, NaN and axis mismatch as in [VIP selection](#vip-selection).
- **Outputs.** As [VIP selection](#vip-selection), `method` = `"spa"`; the state has no `n_lv`. `scores`: `axis`, `score` (|bⱼ|·sⱼ of the final MLR, sⱼ = column SD with ddof 1; 0 when not selected), `selected`, `order` (int64, 1-based position in the chain; 0 when not selected).
- **Reference values.** Projection steps worked by hand on a small matrix (`T-exact`); chosen (start, length) and its RMSECV against a brute-force `numpy.linalg.lstsq` loop over all chains and lengths (`T-lib`); each of two synthetic informative bands contributes a selected variable.
- **Tolerance.** `T-exact` for the hand values; `T-lib`.
- **Implementation.** The chains of many starts are built together, in blocks of at most 64 MB: per step one matrix product updates ‖v⁽ᵗ⁾ⱼ‖² ← ‖v⁽ᵗ⁾ⱼ‖² − (qᵀXcⱼ)² for all starts and columns, q being the newest chain variable made orthonormal to the earlier ones (Gram–Schmidt, twice). Columns within 1e-12 · max ‖Xcⱼ‖² of the largest are compared by directly computed norms, and a chain where these differ by less than 1e-13 · max ‖Xcⱼ‖ (such as equal columns), or lie that close to the stop limit, is built again by the deflation of the formula. The results equal those of that deflation for every start *(audit F22)*. Port of pengoo `successive_projections_algorithm`, aligned with the paper: pengoo started only from the variable with the largest |r|, did not centre, took the subset size from the user and had no validation.
- **Reference.** `araujo2001spa`.

<a id="cars"></a>
### Competitive adaptive reweighted sampling (`select.cars`) · T6.06b
- **Definition.** Li et al. (2009): N Monte-Carlo sampling runs in which an exponentially decreasing function forces variables out, adaptive reweighted sampling lets them compete by |PLS coefficient|, and the subset with the smallest RMSECV is kept.
- **Formula.** Exponentially decreasing function rᵢ = a·e^(−k·i), i = 1 … N, a = (p/2)^(1/(N−1)), k = ln(p/2)/(N−1), so r₁ = 1 and r_N = 2/p. Weight wⱼ = |bⱼ| / Σ|b|.
- **Steps.** Start with all columns V. Each run i: 1 draw max(2, ⌊`sample_ratio`·U + 0.5⌋) of the U units (groups, else samples) without replacement · 2 fit PLS on those rows and the columns V with min(`n_components`, |V|, rows − 1) LVs and compute w · 3 keep the Kᵢ = min(⌊rᵢ·p + 0.5⌋, number of wⱼ > 0) columns of largest w (ties: lower index) · 4 adaptive reweighted sampling: draw Kᵢ times with replacement with probability proportional to w among them; V = the distinct columns drawn · 5 RMSECV and LV count of V on all training rows ([subset scorer](#subset-scorer)). After N runs take the V with the smallest RMSECV (ties: fewer variables, then earlier run).
- **Parameters.** `n_components`, `n_components_mode`, `n_segments` as in [VIP selection](#vip-selection); `n_runs` N ∈ [2, 1000], default 50; `sample_ratio` ∈ [0.5, 1], default 0.8; `seed` ≥ 0, default 0. All randomness comes from one `numpy.random.Generator` (`rng` when the engine gives one, else `default_rng(seed)`), so the same seed gives the same selection.
- **Edge cases.** Exactly one y column. p < 2 → `BLOCK_PARAM_INVALID` (`n_runs`, reason `constraint`, constraint `n_variables >= 2`). Capping warnings as in [iPLS](#ipls). Σ|b| = 0 gives equal weights. V never becomes empty. Missing y, NaN and axis mismatch as in [VIP selection](#vip-selection).
- **Outputs.** As [VIP selection](#vip-selection), `method` = `"cars"`. `scores`: `axis`, `score` (w from the chosen run; 0 when not selected), `selected`. The state also holds `run_n_variables` (int64) and `run_rmsecv` (float64), one per run, and the `seed` used.
- **Reference values.** Decay values by hand: p = 8, N = 3 → 1, 0.5, 0.25 (`T-exact`); r₁ = 1 and r_N = 2/p for other sizes; synthetic informative band found; same seed, same selection.
- **Tolerance.** `T-exact` for the decay values.
- **Implementation.** Port of pengoo `competitive_adaptive_reweighted_sampling`, aligned with the paper: pengoo used the global RNG, no Monte-Carlo sample draw, a different decay (0.8·e^(−2i/N)), no resampling with replacement, and returned a fixed top 10 % of the best weights instead of the best subset.
- **Reference.** `li2009cars`.

<a id="selection-in-cv"></a>
### Variable selection inside cross-validation, and the stability map data · T6.06c
- **Definition.** A selection block (`select.*`) is a fitted block, so inside any validation block it is part of the re-fitted subgraph (DATA_MODEL.md §4.6): in every fold it is fitted on that fold's training rows only, and its fold state restricts both the training and the validation rows before the fold's model. This holds in [CV](#cv), the [grid search](#grid-search) (selection upstream of the model, or as a step of a candidate chain), [nested CV](#nested-cv) (inner folds and the chosen outer branch) and the [permutation test](#permutation-test). A selection fitted once on all rows before the folds is `PIPELINE_LEAKAGE` (fitted block upstream of the fold source). VibeChem offers no "select once on all rows" mode (pengoo's deliberate optimistic mode, TECH_STACK.md §11.2) unless Quan asks for one.
- **Steps.** 1 the compiler's fold plan re-fits every selection node per fold (no new mechanism) · 2 after the validation node's fold tasks, the engine runner reads each selection node's fold state (`axis`, `keep`) and adds `details.selections` to the node's `Results`: per fold (in `Folds` order) and selection node (topological order) `node_id`, `block_id`, `fold`, `repeat` and `selected` = `axis[keep]` (DATA_MODEL.md §2.8) · 3 the grid search copies the entries of its best candidate's branch; nested CV records the outer folds of the branch each outer fold chose (inner-fold selections are not kept).
- **Stability map.** For each variable: the number (or share) of fold entries of one selection node whose `selected` holds it. The map is drawn by the diagnostic plots (T6.10b); this step only records the data.
- **Edge cases.** No selection node in the re-fitted subgraph → no `selections` key. Two selection nodes in a chain → two entries per fold; the second's `selected` are axis values of its (already narrowed) input. A validation node loaded from the result cache keeps the `selections` stored with it; cache keys of stage-3 nodes of a pipeline with a selection block carry a marker so entries written before T6.06c (without `selections`) are not served.
- **Reference values.** Leakage: every fold state's `fitted_rows` equals the fold's training rows and shares no row with its validation rows (CV, grid search with a selection candidate, nested CV outer folds). Pure-noise X and y: RMSECV with selection inside CV is not below the null model (training-fold mean, `details.rmsecv[0]`), while the same selection fitted once on all rows and then cross-validated is (shown with scikit-learn, proving the test can see the leak). Each fold's `selected` equals the selection block fitted separately on that fold's training rows (`T-exact`: same computation).
- **Implementation.** Engine `vibechem_engine.runners` (stage 3 of `run_pipeline`); the selection blocks are unchanged.
- **Reference.** `varma2006bias`, `ambroise2002selection`.

## 12. Statistical testing
Common rule: a series with `target` = `wavelength` is the column of the nearest axis point. A wavelength more than one axis step outside the axis → `BLOCK_PARAM_INVALID` (`param_id` = `wavelength`, or `x_wavelength` / `y_wavelength`), as for [`value_at`](#integrate) *(audit F04, 2026-12-24; before, the end point)*.

*DRAFT (T6.09a): new entries, Quan corrects and approves. Two-way ANOVA uses pure NumPy OLS + `scipy.stats.f.sf` (Option A, no `statsmodels`, Quan 2026-12-16).*

<a id="stats-describe"></a>
### Descriptive statistics (`stats.describe`) · T6.09a
- **Definition.** Per-group summary statistics with Student-t confidence intervals on a selected numeric series (`y`, `metadata` column, or nearest `wavelength`).
- **Formula.** Sample mean x̄, sample SD s (`ddof=1`), standard error SE = s / √n, two-sided t CI x̄ ± t_{1−(1−c)/2, n−1}·SE, quartiles Q25 / median / Q75 (`numpy.percentile`), IQR = Q75 − Q25, min, max, and biased Fisher–Pearson skewness and excess kurtosis (`scipy.stats.skew(..., bias=True)`, `scipy.stats.kurtosis(..., fisher=True, bias=True)`).
- **Edge cases.** Fewer than 2 observations in any group → `BLOCK_STATS_INSUFFICIENT_SAMPLES` (`reason: too_few_samples`); constant group (s = 0) gives CI bounds equal to x̄ and zero skewness/kurtosis; non-finite input → `BLOCK_MISSING_VALUES`.
- **Implementation.** NumPy summaries + `scipy.stats.t.ppf`, `skew`, `kurtosis`.
- **Reference.** `virtanen2020scipy`.

<a id="stats-normality"></a>
### Normality and variance homogeneity (`stats.normality`) · T6.09a
- **Definition.** Per-group Shapiro–Wilk normality test (`test = shapiro`) or Levene / Brown–Forsythe homogeneity-of-variance test across ≥ 2 groups (`test = levene`, `center` ∈ {`median` (default, Brown–Forsythe), `mean`, `trimmed`}).
- **Edge cases.** `shapiro`: n < 3 → `too_few_samples`; constant group → `zero_variance`. `levene`: `group_by = all` → `BLOCK_PARAM_INVALID`; fewer than 2 groups → `too_few_groups`; any group with n < 2 → `too_few_samples`; all groups constant → `zero_variance`. Non-finite statistic/p-value → `BLOCK_STATS_INSUFFICIENT_SAMPLES` (never silent NaN).
- **Outputs.** `table` (`Table`) + `results` (`Results`, `kind = statistics`; for multi-group Shapiro, `metrics` records the worst-case minimum W and minimum p-value).
- **Implementation.** Wraps `scipy.stats.shapiro` and `scipy.stats.levene`.
- **Reference.** `virtanen2020scipy`.

<a id="stats-group-tests"></a>
### Parametric group tests (`stats.group_tests`) · T6.09a
- **Definition.** One-sample t-test (`ttest_1samp`), independent two-sample t-test (`ttest_ind`, Welch `equal_var = false` default or Student `equal_var = true`), paired t-test (`ttest_paired`), one-way ANOVA with optional Tukey HSD (`anova_oneway`), and two-way factorial ANOVA with Type I, II, or III sums of squares and optional marginal Tukey HSD (`anova_twoway`).
- **Two-way ANOVA formula.** Sum-to-zero (deviation) contrast coding `X_0` (intercept), `X_A` (a − 1 columns), `X_B` (b − 1 columns), `X_AB` ((a − 1)(b − 1) interaction columns). Residual SS from OLS (`numpy.linalg.lstsq`): `SS_resid = RSS(X_0, X_A, X_B, X_AB)`, `df_resid = N − ab`. Type I (sequential), Type II (hierarchical marginal), and Type III (partial marginal under sum-to-zero contrasts) SS are computed as differences of nested OLS residual sums of squares, clamped at 0 for floating-point rounding; F = (SS / df) / (SS_resid / df_resid), p = `scipy.stats.f.sf(F, df, df_resid)`.
- **Pairs.** `ttest_paired` pairs the rows of the two groups by `group_ids` when both groups hold the same replicate IDs, each once. Otherwise the *i*-th rows of the groups, in table order, are a pair. `results.details.paired_by` says which: `group_ids` or `row_order` *(audit F01, 2026-12-24; before, always the table order)*.
- **Edge cases.** Wrong group count (`wrong_group_count`), fewer than 2 groups/levels (`too_few_groups`), group n < 2 (`too_few_samples`), unequal paired sizes (`unequal_pair_lengths`), empty (A, B) cell (`empty_cell`), `df_resid < 1` (`zero_df`), or zero variance / zero residual SS (`zero_variance`) → `BLOCK_STATS_INSUFFICIENT_SAMPLES`. Only the ANOVA `residual` and `total` table rows carry blank (`NaN`) F/p cells by convention.
- **Outputs.** `table` (`Table`) + `results` (`Results`, `kind = statistics`; Tukey HSD pairwise rows stored in `details.tukey_hsd`, or `details.tukey_hsd_a` / `details.tukey_hsd_b` for two-way ANOVA).
- **Implementation.** Wraps `scipy.stats.ttest_1samp`, `ttest_ind`, `ttest_rel`, `f_oneway`, `tukey_hsd`; two-way ANOVA is own NumPy OLS + `scipy.stats.f.sf` (no `statsmodels`, Quan 2026-12-16).
- **Reference.** `virtanen2020scipy`.

<a id="stats-rank-tests"></a>
### Non-parametric rank tests (`stats.rank_tests`) · T6.09a
- **Definition.** Mann–Whitney U (`mann_whitney`), Wilcoxon signed-rank (`wilcoxon`), and Kruskal–Wallis H (`kruskal`) tests.
- **Pairs.** `wilcoxon` pairs the rows of the two groups by `group_ids` when both groups hold the same replicate IDs, each once. Otherwise the *i*-th rows of the groups, in table order, are a pair. `results.details.paired_by` says which: `group_ids` or `row_order` *(audit F01, 2026-12-24; before, always the table order)*.
- **Edge cases.** Exactly 2 groups for Mann–Whitney and Wilcoxon (`wrong_group_count`), ≥ 2 groups for Kruskal–Wallis (`too_few_groups`), each group n ≥ 2 (`too_few_samples`), equal group lengths for Wilcoxon (`unequal_pair_lengths`), all-zero differences in Wilcoxon or all-identical values in Kruskal–Wallis (`zero_variance`) → `BLOCK_STATS_INSUFFICIENT_SAMPLES`.
- **Outputs.** `table` (`Table`) + `results` (`Results`, `kind = statistics`).
- **Implementation.** Wraps `scipy.stats.mannwhitneyu`, `wilcoxon`, and `kruskal`.
- **Reference.** `virtanen2020scipy`.

<a id="stats-correlation"></a>
### Correlation tests (`stats.correlation`) · T6.09a
- **Definition.** Pearson (`pearson`) or Spearman (`spearman`) correlation test between two selected series (`y`, `metadata`, or nearest `wavelength`) with `alternative` ∈ {`two-sided`, `less`, `greater`}.
- **Edge cases.** Fewer than 3 paired samples (`df = n − 2 < 1` → `too_few_samples`) or constant x or y (`zero_variance`) → `BLOCK_STATS_INSUFFICIENT_SAMPLES`. Pearson confidence interval is stored in `results.details` (`ci_low`, `ci_high`).
- **Outputs.** `table` (`Table`, all cells finite) + `results` (`Results`, `kind = statistics`).
- **Implementation.** Wraps `scipy.stats.pearsonr` and `scipy.stats.spearmanr`.
- **Reference.** `virtanen2020scipy`.

---

<a id="diagnostics"></a>
### Diagnostics of PLS, PCR and MLR predictions (`pls_diagnostics`), confusion matrix and ROC curves · T6.10a
*DRAFT (T6.10a): new entry, Quan corrects and approves.*
- **Definition.** Per-row distance measures of a fitted PLS, PCR or MLR state (same state layout), computed for the validation rows of every CV fold (`validate.cv`) and for the test rows (`validate.test_set`); and the confusion matrix and one-vs-rest ROC curves of a classification `Results`.
- **Formula.** A = components kept, n = training rows, p = variables, x₀ = (x − x̄)/s (the state's centring and scaling), t = x₀R (R = `rotations`), λₐ = Σᵢ tᵢₐ²/(n − 1) over the training scores, P = `loadings`.
  - T² = Σₐ tₐ²/λₐ (a component with λₐ = 0 is skipped); leverage h = 1/n + T²/(n − 1).
  - Q (residual SSX) = ‖x₀ − tPᵀ‖².
  - Training residual SS: SS(X₀) = Σᵢ tᵢ₁² · ‖p₁‖² / (explained X variance of component 1); SS(E) = max(SS(X₀)(1 − Σₐ explained X variance), 0); s₀ = √(SS(E)/((n − A − 1)(p − A))).
  - DModX = √(Q/(p − A))/s₀ (Wold et al. 2001 normalisation without the n/(n − A − 1) factor, since the rows are not training rows); NaN for every row when p − A ≤ 0, n − A − 1 ≤ 0 or s₀ = 0.
  - Confusion matrix C[t, p] and ROC: METHODS.md §8 and scikit-learn `roc_curve(drop_intermediate=False)`, one curve per class against the rest of the samples; a class that is absent or the only class has an empty curve and AUC NaN.
- **Steps.** 1 `truncate` the fold's state to the chosen LV count (not for MLR) · 2 compute t, T², h, Q, DModX of the validation rows with the fold's model · 3 concatenate in the order of `predictions` and append the columns `t2`, `q`, `leverage`, `dmodx` · 4 nothing is added for classifiers, models without PLS-layout state, or `n_lv_per_fold` (nested CV).
- **Edge cases.** An MLR state has A = p, so Q ≈ 0 and DModX is NaN. Values from different folds come from different models and are not on one scale of T²; the columns are for plotting each row against its own fold's model.
- **Reference values.** On the training rows leverage equals 1/n + diag(T(TᵀT)⁻¹Tᵀ) and Q equals the row sums of (X₀ − TPᵀ)² from the training matrix (`T-lib`, independent matrix calculation); confusion matrix, fpr/tpr and AUC against a hand count (`T-lib`).
- **Tolerance.** `T-lib`.
- **Implementation.** Own NumPy for T², Q, leverage and DModX (formulas as in o3 `regression/pls.py` `dmodx`, `_residual_ssx`; no code copied); scikit-learn `roc_curve`, `roc_auc_score`, `confusion_matrix`.
- **Reference.** `wold2001pls`, `fawcett2006roc`.

