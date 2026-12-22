# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/test_stage1_2_classifiers.py
"""Regression tests for the Phase 7 classifier faults T2 (LDA AUC), B15 (svd + shrinkage)
and T9 (QDA on more variables than rows)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.model._classify import BLOCK_CLASS_TOO_SMALL
from vibechem_core.blocks.model.lda import LDA, LDAParams
from vibechem_core.blocks.model.pca_lda import PCALDA, PCALDAParams
from vibechem_core.blocks.model.qda import QDA, QDAParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.metrics import roc_auc
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_core.testing import assert_close


def make_dataset(X: Any, classes: Any) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    n, p = int(x.shape[0]), int(x.shape[1])
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        classes=[str(c) for c in classes],
        class_column="class",
    )


def olive_oil(step: int = 1) -> tuple[SpectralDataset, NDArray[np.int64]]:
    """Olive oil spectra (every ``step``-th variable) and a fold number that keeps the
    replicate spectra of one oil together."""
    data = load_reference_dataset("olive_oil_ftir")
    assert data.groups is not None
    oil = np.unique(np.asarray(data.groups), return_inverse=True)[1]
    return make_dataset(data.spectra[:, ::step], data.target), oil % 10


def lda_cv(data: SpectralDataset, fold: NDArray[np.int64], **values: Any) -> tuple[float, Any]:
    """Pooled out-of-fold AUC and scores of ``model.lda``."""
    classes = sorted(set(data.classes or ()))
    params = parse_params(LDAParams, values)
    scores = np.empty((data.n_samples, len(classes)))
    for f in np.unique(fold):
        state = LDA().fit(data.subset(np.flatnonzero(fold != f)), params)
        held_out = np.flatnonzero(fold == f)
        table = LDA().apply(data.subset(held_out), params, state)
        scores[held_out] = np.column_stack([table[f"score_{c}"] for c in classes])
    return roc_auc(list(data.classes or ()), scores, classes), scores


@pytest.mark.parametrize("solver", ["lsqr", "eigen"])
def test_t2_full_spectra_auc_agrees_with_svd(solver: str) -> None:
    data, fold = olive_oil()  # 570 variables, 120 rows: lsqr and eigen need shrinkage
    reference, _ = lda_cv(data, fold, solver="svd")
    auc, _ = lda_cv(data, fold, solver=solver, shrinkage="auto")
    assert reference > 0.95
    assert_close(auc, reference, rtol=0, atol=0.01, name=f"AUC {solver} vs svd")


@pytest.mark.parametrize("solver", ["lsqr", "eigen"])
def test_t2_scores_equal_svd_when_the_covariance_has_full_rank(solver: str) -> None:
    data, fold = olive_oil(step=57)  # 10 variables: the three solvers solve one problem
    reference, svd_scores = lda_cv(data, fold, solver="svd")
    auc, scores = lda_cv(data, fold, solver=solver)
    assert_close(scores, svd_scores, rtol=1e-6, atol=1e-6, name=f"{solver} scores")
    assert_close(auc, reference, rtol=0, atol=1e-3, name=f"AUC {solver} vs svd")


@pytest.mark.parametrize("solver", ["svd", "lsqr", "eigen"])
def test_t2_binary_scores_stay_symmetric(solver: str) -> None:
    rng = np.random.default_rng(5)
    X = rng.normal(size=(30, 4)) + 100.0
    X[15:] += 1.0
    data = make_dataset(X, ["a"] * 15 + ["b"] * 15)
    params = parse_params(LDAParams, {"solver": solver})
    table = LDA().apply(data, params, LDA().fit(data, params))
    assert_close(table["score_a"], -table["score_b"], rtol=1e-12, atol=1e-12, name="symmetry")


def test_b15_svd_with_shrinkage_is_refused() -> None:
    rng = np.random.default_rng(2)
    data = make_dataset(rng.normal(size=(12, 3)), ["a", "b"] * 6)
    values = {"solver": "svd", "shrinkage": "auto"}
    expected = {
        "param_id": "shrinkage",
        "reason": "constraint",
        "value": "auto",
        "constraint": 'shrinkage == "none" or solver in ("lsqr", "eigen")',
    }
    with pytest.raises(ParamError) as lda:
        LDA().fit(data, parse_params(LDAParams, values))
    with pytest.raises(ParamError) as pca_lda:
        PCALDA().fit(data, parse_params(PCALDAParams, {**values, "n_components": 2}))
    for caught in (lda, pca_lda):
        assert caught.value.code == BLOCK_PARAM_INVALID
        assert caught.value.params == expected


@pytest.mark.parametrize("reg_param", [0.0, 0.1, 1.0])
def test_t9_qda_on_raw_spectra_says_reduce_variables_first(reg_param: float) -> None:
    data, _ = olive_oil()  # smallest class: Portugal, 16 rows; 570 variables
    with pytest.raises(BlockInputError) as caught:
        QDA().fit(data, parse_params(QDAParams, {"reg_param": reg_param}))
    assert caught.value.code == BLOCK_CLASS_TOO_SMALL
    assert caught.value.params == {
        "reason": "singular_covariance",
        "class_name": "Portugal",
        "minimum": 571 if reg_param == 0.0 else 570,
        "found": 16,
    }
    assert "reduce variables first" in " ".join(caught.value.__notes__)


def test_t9_reported_minimum_is_the_smallest_class_that_fits() -> None:
    rng = np.random.default_rng(8)
    p = 4
    for reg_param, minimum in ((0.0, p + 1), (0.1, p)):
        params = parse_params(QDAParams, {"reg_param": reg_param})
        X = rng.normal(size=(minimum + 10, p))
        labels = ["a"] * minimum + ["b"] * 10
        QDA().fit(make_dataset(X, labels), params)
        with pytest.raises(BlockInputError) as caught:
            QDA().fit(make_dataset(X[1:], labels[1:]), params)
        assert caught.value.params["minimum"] == minimum
        assert caught.value.params["found"] == minimum - 1
