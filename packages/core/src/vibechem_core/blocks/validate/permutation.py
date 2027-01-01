# SPDX-License-Identifier: GPL-3.0-or-later
# Ported from biolab/orange3 Orange/widgets/evaluate/owpermutationplot.py at commit 562b03c91319acd75282799edfd33bd01231bef6 (GPL-3.0+).
# Original copyright: Copyright (c) 2016 Bioinformatics Laboratory, University of Ljubljana, Faculty of Computer and Information Science.
# Changes: Qt and Orange Table plumbing removed; global np.random.seed(0) replaced by numpy.random.Generator; fixed 7-fold CV replaced by VibeChem Folds and parallel engine runner; |r(Y, Y_perm)| reported in [0, 1]; exact Monte-Carlo p-value (Phipson & Smyth 2010) added.
# packages/core/src/vibechem_core/blocks/validate/permutation.py
"""
Block:          Permutation (Y-randomisation) validation test
Class:          validate
Ports:          in  -> model   : Model (refit_per_fold)
                in  -> folds   : Folds
                out -> results : Results (kind = permutation)
Reference:      Lindgren, Hansen, Karcher & Wold (1996), J. Chemometrics 10(5-6), 521-532;
                Phipson & Smyth (2010), Stat. Appl. Genet. Mol. Biol. 9(1), Article 39;
                Stone (1974), J. R. Stat. Soc. B 36, 111-147
METHODS:        docs/METHODS.md#permutation-test
Implementation: ported compute logic of Orange3 ``owpermutationplot.permutation()`` on top
                of ``validate.cv`` (``cross_validate``), ``predict_sweep``,
                ``vibechem_core.metrics`` and ``scipy.stats.rankdata``; the engine runs
                permutations in parallel across workers with progress and cancel
Fitted:         No (the engine re-fits the model subgraph per fold and per permutation)
Reviewer:       Quan

Tests whether a regression (``model.pls``) or classification (``model.plsda``) model
outperforms chance by repeatedly permuting the response ``y`` (or ``classes``) across the
samples (replicates, the rows of one ``group_ids`` value, stay together), refitting
the preprocessing and model subgraph on every fold and on all training rows at the chosen
latent-variable count, and comparing the original calibration and cross-validation scores
(R² for regression, macro ROC-AUC for classification) against the permuted distribution.
"""

from __future__ import annotations

import math
import warnings
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, Block, Param, State, port
from vibechem_core.blocks.model.pls import original_y, predict_sweep
from vibechem_core.blocks.select import BLOCK_SELECTION_EMPTY
from vibechem_core.blocks.validate.cv import CVParams, FoldRun, cross_validate
from vibechem_core.data import FoldSet, Results, SpectralDataset
from vibechem_core.errors import BlockInputError, VibeChemWarning
from vibechem_core.lv_rules import LV_RULES
from vibechem_core.metrics import classification_metrics, regression_metrics


@dataclass(frozen=True)
class PermutationParams:
    n_permutations: int = Param(100, min=1, max=10000)
    seed: int = Param(0, min=0, advanced=True)
    lv_rule: str = Param("global_min", choices=LV_RULES, advanced=True)
    aggregation: str = Param("pooled", choices=("pooled", "fold_mean"), advanced=True)


@dataclass(frozen=True)
class PermutationScore:
    """One permutation's correlation with original Y and its train / CV scores (both NaN
    when ``empty_selection``: a variable selection kept nothing on the shuffled Y)."""

    correlation: float
    score_train: float
    score_cv: float
    empty_selection: bool = False


@dataclass(frozen=True)
class PermutationBaseline:
    """Original (unpermuted) evaluation fixing the LV count and reference scores."""

    n_lv: int
    score_train: float
    score_cv: float
    score_name: str
    is_classification: bool


_MAX_DRAWS = 1000  # shuffles tried until one keeps every class


def _groups(group_ids: Sequence[str]) -> list[list[int]]:
    """The rows of each group; a row with an empty label is a group of its own."""
    members: dict[str | int, list[int]] = {}
    for i, group in enumerate(group_ids):
        members.setdefault(group or i, []).append(i)
    return list(members.values())


def _shuffled_rows(
    group_ids: Sequence[str] | None, n_samples: int, rng: np.random.Generator
) -> NDArray[np.intp]:
    """The row whose response each row gets. Without groups: a shuffle of the rows. With
    groups the replicates of a sample stay together: one shuffle of the groups, and each group
    takes the rows of the group it drew, in random order, repeated or cut to its own size."""
    if group_ids is None:
        return np.asarray(rng.permutation(n_samples), dtype=np.intp)
    rows = _groups(group_ids)
    order = np.empty(n_samples, dtype=np.intp)
    for own, drawn in zip(rows, rng.permutation(len(rows)), strict=True):
        order[own] = np.resize(rng.permutation(rows[int(drawn)]), len(own))
    return order


def _rows_shuffled_in_place(group_ids: Sequence[str], rng: np.random.Generator) -> NDArray[np.intp]:
    """The draw of :func:`_shuffled_rows` in which every group drew itself: no row is lost."""
    order = np.empty(len(group_ids), dtype=np.intp)
    for own in _groups(group_ids):
        order[own] = rng.permutation(own)
    return order


def permute_target(
    spectra: SpectralDataset, rng: np.random.Generator
) -> tuple[SpectralDataset, NDArray[np.intp]]:
    """Return a copy of ``spectra`` with ``y`` and/or ``classes`` permuted across its groups
    (across its rows without ``group_ids``), and the row each response came from.

    A shuffle that loses a class is drawn again. When ``_MAX_DRAWS`` of them do (large groups of
    mixed classes among small ones), every group keeps its place and only the rows inside it are
    shuffled: one of the possible draws, nearer to the original order, so the p-value errs on
    the large side."""
    order = _shuffled_rows(spectra.group_ids, spectra.n_samples, rng)
    if spectra.classes is not None:  # a cut group can lose a class: draw again
        labels = np.asarray(spectra.classes, dtype=np.str_)
        n_classes, draws = np.unique(labels).size, 1
        while np.unique(labels[order]).size < n_classes:
            if draws == _MAX_DRAWS and spectra.group_ids is not None:
                order = _rows_shuffled_in_place(spectra.group_ids, rng)
                break
            order = _shuffled_rows(spectra.group_ids, spectra.n_samples, rng)
            draws += 1
    y_perm = None if spectra.y is None else spectra.y[order].copy()
    classes_perm = (
        None if spectra.classes is None else tuple(spectra.classes[int(i)] for i in order)
    )
    permuted = SpectralDataset(
        spectra.X,
        spectra.axis,
        signal_unit=spectra.signal_unit,
        sample_ids=spectra.sample_ids,
        row_index=spectra.row_index,
        source_id=spectra.source_id,
        group_ids=spectra.group_ids,
        y=y_perm,
        y_columns=spectra.y_columns,
        y_units=spectra.y_units,
        classes=classes_perm,
        class_column=spectra.class_column,
        metadata=spectra.metadata,
        spatial=spectra.spatial,
        history=spectra.history,
    )
    return permuted, order


def _spearman_abs(a: NDArray[np.float64], b: NDArray[np.float64]) -> float:
    from scipy.stats import rankdata  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

    ra = np.asarray(rankdata(a), dtype=np.float64)
    rb = np.asarray(rankdata(b), dtype=np.float64)
    da = ra - ra.mean()
    db = rb - rb.mean()
    denom = float(np.linalg.norm(da) * np.linalg.norm(db))
    if denom == 0.0:
        return 0.0
    return float(min(1.0, abs(float(np.dot(da, db)) / denom)))


def target_correlation(
    original: SpectralDataset, permuted: SpectralDataset, *, is_classification: bool
) -> float:
    """Absolute correlation ``|r(Y, Y_perm)|`` in ``[0, 1]`` (METHODS.md#permutation-test)."""
    if is_classification:
        if original.classes is None or permuted.classes is None:
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING,
                {"port_id": "model", "requirement": "classes"},
            )
        labels = np.unique(np.asarray(original.classes, dtype=np.str_))
        z_orig: NDArray[np.float64] = (
            np.asarray(original.classes, dtype=np.str_)[:, None] == labels[None, :]
        ).astype(np.float64)
        z_perm: NDArray[np.float64] = (
            np.asarray(permuted.classes, dtype=np.str_)[:, None] == labels[None, :]
        ).astype(np.float64)
        dz_orig: NDArray[np.float64] = z_orig - z_orig.mean(axis=0, keepdims=True)
        dz_perm: NDArray[np.float64] = z_perm - z_perm.mean(axis=0, keepdims=True)
        denom = math.sqrt(float((dz_orig * dz_orig).sum())) * math.sqrt(
            float((dz_perm * dz_perm).sum())
        )
        if denom == 0.0:
            return 0.0
        return float(min(1.0, abs(float((dz_orig * dz_perm).sum()) / denom)))

    if original.y is None or permuted.y is None:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "model", "requirement": "y"}
        )
    corrs = [_spearman_abs(original.y[:, j], permuted.y[:, j]) for j in range(original.y.shape[1])]
    return float(np.mean(corrs))


def permutation_p_value(
    original_score: float,
    permuted_scores: Sequence[float] | NDArray[np.float64],
    n_failed: int = 0,
) -> float:
    """Exact Monte-Carlo permutation p-value ``(1 + count(s_b >= s_0)) / (B + 1)``
    (Phipson & Smyth 2010) for a higher-is-better statistic. Non-finite scores are left out
    of B, except the ``n_failed`` rounds with an empty selection: they found no model at
    all, so they count as rounds below ``s_0``."""
    if not math.isfinite(original_score):
        return float("nan")
    arr = np.asarray(permuted_scores, dtype=np.float64)
    valid = arr[np.isfinite(arr)]
    if valid.size + n_failed == 0:
        return float("nan")
    greater_eq = int(np.sum(valid >= original_score))
    return float((1 + greater_eq) / (valid.size + n_failed + 1))


def intercept_line(
    correlations: NDArray[np.float64], scores: NDArray[np.float64]
) -> tuple[float, float]:
    """Return ``(intercept, slope)`` of the line through ``(r_0, s_0)`` and
    ``(mean(r_perm), mean(s_perm))`` (ported from Orange3 ``owpermutationplot.py``)."""
    if correlations.size < 2 or scores.size != correlations.size:
        return float("nan"), float("nan")
    x0, y0 = float(correlations[0]), float(scores[0])
    perm_x = correlations[1:]
    perm_y = scores[1:]
    mask = np.isfinite(perm_x) & np.isfinite(perm_y)
    if not (math.isfinite(x0) and math.isfinite(y0) and np.any(mask)):
        return float("nan"), float("nan")
    x_mean = float(np.mean(perm_x[mask]))
    y_mean = float(np.mean(perm_y[mask]))
    if math.isclose(x_mean, x0, rel_tol=0.0, abs_tol=1e-15):
        return float("nan"), float("nan")
    slope = (y_mean - y0) / (x_mean - x0)
    intercept = y0 - slope * x0
    return float(intercept), float(slope)


def _check_predictive_model(model: State) -> None:
    if "coefficients" not in model.arrays or "y_columns" not in model.values:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {"port_id": "model", "requirement": "predictive_model"},
        )


def _cv_score_from_results(cv_results: Results, is_classification: bool) -> tuple[float, str]:
    if is_classification:
        return float(cv_results.metrics["auc_cv"]), "auc"
    per_col = cast(dict[str, dict[str, float]] | None, cv_results.details.get("per_column"))
    if per_col is not None:
        return float(np.mean([m["r2cv"] for m in per_col.values()])), "r2"
    return float(cv_results.metrics["r2cv"]), "r2"


def score_calibration(model: State, spectra: SpectralDataset, n_lv: int) -> tuple[float, str]:
    """Calibration score at ``n_lv``: R² (mean over Y columns for PLS2) or macro AUC."""
    _check_predictive_model(model)
    classes = cast(list[str] | None, model.values.get("classes"))
    sweep = predict_sweep(model, spectra)
    lv = min(n_lv, len(sweep) - 1)
    pred = sweep[lv]
    if classes is not None:
        if spectra.classes is None:
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "model", "requirement": "classes"}
            )
        labels = np.asarray(classes, dtype=np.str_)
        truth = np.asarray(spectra.classes, dtype=np.str_)
        metrics, _ = classification_metrics(truth, labels[pred.argmax(axis=1)], pred, labels, "c")
        return float(metrics["auc_c"]), "auc"
    if spectra.y is None:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "model", "requirement": "y"}
        )
    y_true = original_y(model, spectra)
    r2_values = [
        regression_metrics(y_true[:, j], pred[:, j], "c")["r2c"] for j in range(y_true.shape[1])
    ]
    return float(np.mean(r2_values)), "r2"


def score_cv_runs(
    model: State,
    folds: FoldSet,
    fold_runs: Sequence[FoldRun],
    n_lv: int,
    params: PermutationParams,
) -> tuple[float, str]:
    """Cross-validation score at fixed ``n_lv`` using ``validate.cv``; a fold model with
    fewer LVs (its selection kept fewer variables) is scored at its largest count."""
    _check_predictive_model(model)
    is_cls = model.values.get("classes") is not None
    cv_params = CVParams(aggregation=params.aggregation, lv_rule=params.lv_rule)
    cv_res = cross_validate(
        model,
        folds,
        cv_params,
        fold_runs,
        n_lv_per_fold=[min(n_lv, len(predict_sweep(r.state, r.validation)) - 1) for r in fold_runs],
    )
    return _cv_score_from_results(cv_res, is_cls)


def score_round(correlation: float, score: Callable[[], tuple[float, float]]) -> PermutationScore:
    """Step 2: one shuffled round. ``score`` refits the subgraph on the shuffled Y and returns
    its calibration and CV scores; an empty variable selection there is a normal outcome
    on random Y and gives a failed round (R135). Every other error is raised."""
    try:
        return PermutationScore(correlation, *score())
    except BlockInputError as exc:
        if exc.code != BLOCK_SELECTION_EMPTY:
            raise
        return PermutationScore(correlation, math.nan, math.nan, empty_selection=True)


def prepare_permutation(
    model: State,
    folds: FoldSet,
    params: PermutationParams,
    fold_runs: Sequence[FoldRun],
    full_spectra: SpectralDataset,
    rng: np.random.Generator | None = None,
    *,
    fixed_n_lv: int | None = None,
) -> PermutationBaseline:
    """Step 1: validate inputs, determine ``n_lv`` on original CV, and score original data."""
    _check_predictive_model(model)
    is_cls = model.values.get("classes") is not None
    cv_params = CVParams(aggregation=params.aggregation, lv_rule=params.lv_rule)
    if fixed_n_lv is not None:
        cv_res = cross_validate(
            model,
            folds,
            cv_params,
            fold_runs,
            rng=rng,
            n_lv_per_fold=[fixed_n_lv] * len(fold_runs),
        )
        n_lv = fixed_n_lv
    else:
        cv_res = cross_validate(model, folds, cv_params, fold_runs, rng=rng)
        n_lv = int(cv_res.metrics["n_lv"])
    score_cv, score_name = _cv_score_from_results(cv_res, is_cls)
    score_train, _ = score_calibration(model, full_spectra, n_lv)
    return PermutationBaseline(
        n_lv=n_lv,
        score_train=score_train,
        score_cv=score_cv,
        score_name=score_name,
        is_classification=is_cls,
    )


class PermutationTest(Block):
    block_id = "validate.permutation"
    version = "1.0.2"  # shuffles whole groups: older p-values must not be served
    icon = "glyph-permutation"
    references = ("lindgren1996permutation", "phipson2010permutation", "stone1974cv")
    fitted = False
    cost = "heavy"
    inputs = (port("model", "Model", refit_per_fold=True), port("folds", "Folds"))
    outputs = (port("results", "Results"),)
    params_type = PermutationParams

    def apply(
        self,
        model: State,
        folds: FoldSet,
        params: PermutationParams,
        fold_runs: Sequence[FoldRun],
        full_spectra: SpectralDataset,
        permutation_scores: Sequence[PermutationScore],
        rng: np.random.Generator | None = None,
        *,
        baseline: PermutationBaseline | None = None,
        effective_seed: int | None = None,
    ) -> Results:
        # Step 1: Original (unpermuted) calibration and CV scores at chosen/fixed n_lv
        base = (
            prepare_permutation(model, folds, params, fold_runs, full_spectra, rng=rng)
            if baseline is None
            else baseline
        )

        # Step 2: Assemble original (index 0) and permuted (indices 1..B) arrays
        correlations = np.array(
            [1.0, *(s.correlation for s in permutation_scores)], dtype=np.float64
        )
        scores_train = np.array(
            [base.score_train, *(s.score_train for s in permutation_scores)], dtype=np.float64
        )
        scores_cv = np.array(
            [base.score_cv, *(s.score_cv for s in permutation_scores)], dtype=np.float64
        )

        # Step 3: Exact Monte-Carlo permutation p-values (Phipson & Smyth 2010); rounds with
        # an empty selection count as rounds below the original score
        n_failed = sum(s.empty_selection for s in permutation_scores)
        if n_failed:
            warnings.warn(
                VibeChemWarning(
                    BLOCK_SELECTION_EMPTY,
                    {"count": n_failed, "n_permutations": len(permutation_scores)},
                ),
                stacklevel=2,
            )
        perm_train = scores_train[1:]
        perm_cv = scores_cv[1:]
        p_cv = permutation_p_value(base.score_cv, perm_cv, n_failed)
        p_train = permutation_p_value(base.score_train, perm_train, n_failed)
        n_ge_cv = (
            int(np.sum(perm_cv[np.isfinite(perm_cv)] >= base.score_cv))
            if math.isfinite(base.score_cv)
            else 0
        )
        n_ge_train = (
            int(np.sum(perm_train[np.isfinite(perm_train)] >= base.score_train))
            if math.isfinite(base.score_train)
            else 0
        )

        # Step 4: Regression intercept lines through (1, s_0) and (mean(|r|), mean(s_perm))
        intercept_tr, slope_tr = intercept_line(correlations, scores_train)
        intercept_cv, slope_cv = intercept_line(correlations, scores_cv)

        return Results(
            kind="permutation",
            metrics={
                "p_value": p_cv,
                "p_value_train": p_train,
                "score_cv": base.score_cv,
                "score_train": base.score_train,
                "intercept_cv": intercept_cv,
                "intercept_train": intercept_tr,
                "n_permutations": float(len(permutation_scores)),
                "n_lv": float(base.n_lv),
            },
            y_unit=None,
            predictions=None,
            details={
                "score_name": base.score_name,
                "n_permutations": len(permutation_scores),
                "n_lv": base.n_lv,
                "seed": params.seed if effective_seed is None else effective_seed,
                "correlations": correlations.tolist(),
                "scores_train": scores_train.tolist(),
                "scores_cv": scores_cv.tolist(),
                "intercept_train": intercept_tr,
                "slope_train": slope_tr,
                "intercept_cv": intercept_cv,
                "slope_cv": slope_cv,
                "p_value": p_cv,
                "p_value_train": p_train,
                "n_greater_equal_cv": n_ge_cv,
                "n_greater_equal_train": n_ge_train,
                "lv_rule": params.lv_rule,
                "aggregation": params.aggregation,
            },
        )
