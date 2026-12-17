# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/validate/test_test_set.py
"""Tests for ``validate.test_set`` (docs/METHODS.md#test-set, DATA_MODEL.md §4.6)."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import numpy as np
import pytest
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    FittedRows,
    NoParams,
    State,
    parse_params,
)
from vibechem_core.blocks.explore.pca import PCA, PCAParams
from vibechem_core.blocks.model.mlr import MLR
from vibechem_core.blocks.model.pls import PLS, PLSParams, pls_diagnostics, truncate
from vibechem_core.blocks.model.plsda import PLSDA, PLSDAParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.validate.test_set import TestSet, TestSetParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError
from vibechem_core.testing import assert_reference


def _regression_split(
    n_train: int = 40, n_test: int = 25, k: int = 1
) -> tuple[SpectralDataset, SpectralDataset]:
    rng = np.random.default_rng(19)
    n = n_train + n_test
    X = rng.normal(size=(n, 8))
    beta = rng.normal(size=(8, k))
    y = X @ beta + 0.15 * rng.normal(size=(n, k))
    axis = Axis(np.arange(1000.0, 1008.0), "nm")
    ds = SpectralDataset(
        X,
        axis,
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n, dtype=np.int64) + 100,
        source_id="ds_cal",
        y=y,
        y_columns=[f"y{j}" for j in range(k)],
        y_units=["%"] * k,
    )
    return ds.subset(np.arange(n_train)), ds.subset(np.arange(n_train, n))


def test_test_set_pls1_matches_independent_sklearn_reference() -> None:
    train, test = _regression_split(n_train=40, n_test=25, k=1)
    state = PLS().fit(
        train, parse_params(PLSParams, {"n_components": 3, "n_components_mode": "fixed"})
    )
    assert state.fitted_rows is not None
    assert state.fitted_rows.source_id == "ds_cal"
    assert state.fitted_rows.n == 40

    res = TestSet().apply(state, test, parse_params(TestSetParams, {}))
    assert res.kind == "test_set"
    assert res.y_unit == "%"
    assert res.predictions is not None
    assert res.predictions["row_index"].tolist() == test.row_index.tolist()

    # Independent scikit-learn reference
    sk: Any = PLSRegression(n_components=3, scale=False, max_iter=10_000, tol=1e-20)
    sk.fit(train.X, train.y)
    pred = np.asarray(sk.predict(test.X), dtype=np.float64).ravel()
    assert test.y is not None
    expected_rmsep = float(np.sqrt(np.mean((pred - test.y[:, 0]) ** 2)))
    assert_reference(
        method="External test-set RMSEP (PLS1)",
        dataset="synthetic regression split (40 train / 25 test)",
        actual=res.metrics["rmsep"],
        expected=expected_rmsep,
        rtol=1e-10,
        atol=1e-12,
        source="Independent sklearn PLSRegression(n_components=3, scale=False)",
    )
    assert res.metrics["n_lv"] == 3.0
    assert res.details["fitted_rows"] == state.fitted_rows.to_dict()


def test_test_set_regression_predictions_include_pls_diagnostics() -> None:
    train, test = _regression_split(n_train=40, n_test=25, k=1)
    state = PLS().fit(
        train, parse_params(PLSParams, {"n_components": 3, "n_components_mode": "fixed"})
    )
    res = TestSet().apply(state, test, parse_params(TestSetParams, {}))
    expected = pls_diagnostics(state, test)
    assert res.predictions is not None
    for name in ("t2", "q", "leverage", "dmodx"):
        assert name in res.predictions
        np.testing.assert_array_equal(res.predictions[name], expected[name])


def test_test_set_pls2_and_plsda() -> None:
    train, test = _regression_split(n_train=40, n_test=25, k=2)
    state = PLS().fit(
        train, parse_params(PLSParams, {"n_components": 3, "n_components_mode": "fixed"})
    )
    res = TestSet().apply(state, test, parse_params(TestSetParams, {}))
    assert res.kind == "test_set"
    assert set(res.details["per_column"]) == {"y0", "y1"}
    assert "rmsep" in res.metrics
    assert "rss_p" in res.metrics

    # PLS-DA
    rng = np.random.default_rng(23)
    X_a = rng.normal(loc=-2.0, size=(30, 5))
    X_b = rng.normal(loc=2.0, size=(30, 5))
    X = np.vstack([X_a, X_b])
    cls = ["a"] * 30 + ["b"] * 30
    ds = SpectralDataset(
        X,
        Axis(np.arange(5.0), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"c{i}" for i in range(60)],
        row_index=np.arange(60, dtype=np.int64),
        source_id="ds_cls",
        classes=cls,
        class_column="cls",
    )
    tr_idx = np.r_[np.arange(20), np.arange(30, 50)]
    te_idx = np.r_[np.arange(20, 30), np.arange(50, 60)]
    tr, te = ds.subset(tr_idx), ds.subset(te_idx)
    cstate = PLSDA().fit(
        tr, parse_params(PLSDAParams, {"n_components": 2, "n_components_mode": "fixed"})
    )
    cres = TestSet().apply(cstate, te, parse_params(TestSetParams, {"micro_metrics": True}))
    assert cres.kind == "test_set"
    assert cres.metrics["accuracy_p"] == pytest.approx(1.0)
    assert "sensitivity_micro_p" in cres.metrics
    assert set(cres.details["per_class"]) == {"a", "b"}
    assert cres.predictions is not None
    assert "t2" not in cres.predictions


def test_test_set_rejects_overlapping_fitted_rows_with_pipeline_leakage() -> None:
    train, test = _regression_split(n_train=40, n_test=25, k=1)
    state = PLS().fit(
        train, parse_params(PLSParams, {"n_components": 3, "n_components_mode": "fixed"})
    )
    # Truncating preserves fitted_rows (e.g. model output of validate.cv)
    trunc = truncate(state, 2)
    assert trunc.fitted_rows == state.fitted_rows

    # Full overlap (training set passed as test set)
    with pytest.raises(BlockInputError) as err:
        TestSet().apply(trunc, train, parse_params(TestSetParams, {}))
    assert err.value.code == "PIPELINE_LEAKAGE"
    assert err.value.params["n_overlap"] == 40

    # Partial overlap (1 training row sneaks into test set)
    mixed = replace(
        test,
        row_index=np.concatenate([train.row_index[:1], test.row_index[1:]]),
    )
    with pytest.raises(BlockInputError) as err2:
        TestSet().apply(state, mixed, parse_params(TestSetParams, {}))
    assert err2.value.code == "PIPELINE_LEAKAGE"
    assert err2.value.params["n_overlap"] == 1

    # Same row_index numbers from a DIFFERENT external source_id are allowed
    external = replace(test, source_id="ds_external", row_index=train.row_index[: test.n_samples])
    res_ext = TestSet().apply(state, external, parse_params(TestSetParams, {}))
    assert res_ext.kind == "test_set"


def test_test_set_input_validation_errors() -> None:
    train, test = _regression_split(n_train=30, n_test=25, k=1)
    # Non-predictive PCA state rejected
    pca_state = PCA().fit(train, parse_params(PCAParams, {"n_components": 2}))
    with pytest.raises(BlockInputError) as err:
        TestSet().apply(pca_state, test, parse_params(TestSetParams, {}))
    assert err.value.code == BLOCK_INPUT_REQUIREMENT_MISSING

    # Missing y on test spectra for regression model
    pls_state = PLS().fit(
        train, parse_params(PLSParams, {"n_components": 2, "n_components_mode": "fixed"})
    )
    no_y = replace(test, y=None, y_columns=(), y_units=())
    with pytest.raises(BlockInputError) as err2:
        TestSet().apply(pls_state, no_y, parse_params(TestSetParams, {}))
    assert err2.value.code == BLOCK_INPUT_REQUIREMENT_MISSING

    # NaN in y rejected
    assert test.y is not None
    bad_y = test.y.copy()
    bad_y[0, 0] = np.nan
    with pytest.raises(BlockInputError) as err3:
        TestSet().apply(pls_state, replace(test, y=bad_y), parse_params(TestSetParams, {}))
    assert err3.value.code == BLOCK_MISSING_VALUES

    # FittedRows validation
    with pytest.raises(ValueError, match="source_id"):
        FittedRows("", [0, 1])
    with pytest.raises(ValueError, match="row_index_sha256"):
        FittedRows("ds", [0, 1], "deadbeef")
    assert State().with_fitted_rows(pls_state.fitted_rows).fitted_rows is pls_state.fitted_rows


def test_test_set_mlr_matches_least_squares_and_reports_one_lv_like_cv() -> None:
    train, test = _regression_split(n_train=40, n_test=25, k=1)
    res = TestSet().apply(MLR().fit(train, NoParams()), test, parse_params(TestSetParams, {}))
    design = np.column_stack([np.ones(train.n_samples), train.X])
    assert train.y is not None
    assert test.y is not None
    beta = np.linalg.lstsq(design, train.y, rcond=None)[0]
    pred = (np.column_stack([np.ones(test.n_samples), test.X]) @ beta)[:, 0]
    expected_rmsep = float(np.sqrt(np.mean((pred - test.y[:, 0]) ** 2)))
    assert_reference(
        method="External test-set RMSEP (MLR)",
        dataset="synthetic regression split (40 train / 25 test)",
        actual=res.metrics["rmsep"],
        expected=expected_rmsep,
        rtol=1e-10,
        atol=1e-12,
        source="Independent numpy lstsq on [1, X]",
    )
    assert res.metrics["n_lv"] == 1.0  # no tuning parameter: same n_lv as validate.cv
