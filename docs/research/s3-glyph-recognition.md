# Study S3 — glyph recognition

> Read this when you run or evaluate the S3 study (UI_GUIDE.md §4.1, §4.2; TASKS.md T4.04g). Owner: Quan. Draft protocol written in T4.04g.

## Goal
Check that the draft block glyphs say what the method does without a label, before UI_GUIDE §4 loses its *draft* mark.

## Material
- Sheet: start the renderer dev server (`pnpm --dir app exec vite --config e2e/vite.renderer.config.ts --port 5181`), open `http://localhost:5181/contact-sheet.html?s3` (add `&stroke=2` if the 2 px stroke is chosen). Print it or show it on screen. 20 glyphs, numbered, neutral colour (no class tint, so the glyph alone is tested), no labels.
- The order on the sheet is fixed in `S3_GLYPHS` (`app/renderer/src/canvas/glyphs/glyphs.ts`) and mixed so neighbours give no hint.

## Participants and procedure
1. 5–8 people who know vibrational spectroscopy or chemometrics (students and colleagues); note their level (student / user / expert).
2. Instruction (say it, do not show the answer key): "Each symbol is one step in a spectral-data pipeline. Write what you think each step does. Guessing is fine; leave it blank if you have no idea." No time limit; about 10 minutes.
3. Score each answer: **2** = the method or an equivalent (e.g. "scatter correction per spectrum" for SNV), **1** = right family (e.g. "some normalisation" for SNV, "a split" for Kennard–Stone), **0** = wrong or blank.
4. Afterwards, show the answer key and ask which symbols felt wrong and why (one line each).

## Answer key
| # | Glyph key | Method | Family (score 1) |
|---|---|---|---|
| 1 | `preprocess.savgol` | Savitzky–Golay smoothing / derivative | smoothing |
| 2 | `validate.kfold` | k-fold cross-validation | cross-validation / folds |
| 3 | `model.pls` | PLS regression | regression model / latent variables |
| 4 | `data.dataset` | Dataset (import spectra) | data / spectra |
| 5 | `preprocess.detrend` | Detrend (remove a linear trend) | baseline correction |
| 6 | `split.kennard_stone` | Kennard–Stone sample selection | train/test split |
| 7 | `explore.pca` | PCA | projection / exploration |
| 8 | `preprocess.snv` | SNV | scatter correction / normalisation |
| 9 | `validate.loo` | Leave-one-out CV | cross-validation |
| 10 | `preprocess.cut` | Range cut (keep a spectral range) | select variables / range |
| 11 | `model.plsda` | PLS-DA (classification) | classification model |
| 12 | `preprocess.baseline` | Baseline correction | baseline / background |
| 13 | `validate.permutation` | Permutation / Y-randomisation test | validation test |
| 14 | `preprocess.autoscale` | Autoscaling (centre + unit variance) | scaling |
| 15 | `split.random` | Random split | train/test split |
| 16 | `explore.pred_vs_ref` | Predicted vs reference plot | diagnostic plot |
| 17 | `preprocess.msc` | MSC | scatter correction |
| 18 | `select.vip` | VIP variable selection | variable selection / importance |
| 19 | `validate.nested_cv` | Nested cross-validation | cross-validation |
| 20 | `preprocess.mean_centre` | Mean-centring | scaling / centring |

## Decision rule
- Per glyph: mean score < 1.0 (fewer than half reach at least the family) → redraw.
- Pairs often confused with each other (e.g. 8 ↔ 17, 2 ↔ 9) → redraw one of the pair so they differ.
- Overall: if at least 15 of 20 glyphs pass, the construction rules of UI_GUIDE §4.1 stand and only the failed glyphs are redrawn; otherwise Quan revises §4.0/§4.1 first.

## Results
<!-- Quan fills this in. One row per participant, then the per-glyph means. -->
| Participant | Level | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| P1 | | | | | | | | | | | | | | | | | | | | | |

Per-glyph mean, glyphs to redraw, comments: —
