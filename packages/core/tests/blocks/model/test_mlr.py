# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/model/test_mlr.py
"""Tests for ``model.mlr`` (docs/METHODS.md#mlr, choice N35)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest
from sklearn.linear_model import LinearRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import NoParams
from vibechem_core.blocks.model.mlr import BLOCK_MLR_UNDERDETERMINED, MLR
from vibechem_core.blocks.model.pls import predict_sweep, truncate
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError
from vibechem_core.testing import assert_close, assert_reference

SOURCE = "numpy.linalg.lstsq on [1, X] and scikit-learn LinearRegression"


def lib(actual: Any, expected: Any, name: str) -> None:
    assert_close(actual, expected, rtol=1e-10, atol=1e-12, name=name)  # T-lib (METHODS §1)


def make_dataset(X: Any, y: Any, unit: str = "nm") -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    y2 = np.asarray(y, dtype=np.float64).reshape(len(x), -1)
    n, p = int(x.shape[0]), int(x.shape[1])
    k = y2.shape[1]
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), unit),  # type: ignore[arg-type]
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y2,
        y_columns=[f"c{j}" for j in range(k)],
        y_units=["%"] * k,
    )


def predicted(table: dict[str, Any]) -> np.ndarray[Any, Any]:
    return np.column_stack([v for name, v in table.items() if name.startswith("y_pred_")])


def synthetic(
    n: int, p: int, k: int, seed: int
) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    Y = X @ rng.normal(size=(p, k)) + 0.1 * rng.normal(size=(n, k))
    return X, Y


@pytest.mark.parametrize("k", [1, 2])
def test_matches_least_squares_and_scikit_learn(k: int) -> None:
    X, Y = synthetic(40, 5, k, seed=21)
    state = MLR().fit(make_dataset(X, Y), NoParams())
    assert state.values["n_components"] == 5
    assert state.values["tuning_param"] is None
    assert state.arrays["coefficients"].shape == (5, k)

    design = np.column_stack([np.ones(40), X])
    beta = np.linalg.lstsq(design, Y, rcond=None)[0]
    lin: Any = LinearRegression()
    lin.fit(X, Y)
    lr_intercept = np.asarray(lin.intercept_, dtype=np.float64).reshape(k)
    lr_coef = np.asarray(lin.coef_, dtype=np.float64).reshape(k, 5).T
    intercept = state.arrays["y_mean"] - state.arrays["x_mean"] @ state.arrays["coefficients"]
    lib(state.arrays["coefficients"], beta[1:], "coefficients = lstsq slopes")
    lib(state.arrays["coefficients"], lr_coef, "coefficients = LinearRegression")
    lib(intercept, beta[0], "intercept = lstsq")
    lib(intercept, lr_intercept, "intercept = LinearRegression")

    X_new = X[:3] + 0.5
    table = MLR().apply(make_dataset(X_new, Y[:3]), NoParams(), state)
    expected = np.column_stack([np.ones(3), X_new]) @ beta
    lib(predicted(table), expected, "predictions = lstsq")
    lib(
        predicted(table),
        np.asarray(lin.predict(X_new)).reshape(3, k),
        "predictions = LinearRegression",
    )
    assert list(table) == ["row_index", "sample_id", *(f"y_pred_c{j}" for j in range(k))]
    for i in range(3):
        for j in range(k):
            assert_reference(
                method="MLR prediction",
                dataset=f"synthetic n=40 p=5 k={k}, row {i}, column {j}",
                actual=float(predicted(table)[i, j]),
                expected=float(expected[i, j]),
                rtol=1e-10,
                atol=1e-12,
                source=SOURCE,
            )  # fmt: skip


def test_predict_sweep_has_mean_and_full_levels() -> None:
    X, Y = synthetic(40, 5, 2, seed=22)
    state = MLR().fit(make_dataset(X, Y), NoParams())
    X_new = X[:6] + 0.3
    new = make_dataset(X_new, Y[:6])
    sweep = predict_sweep(state, new)
    assert sweep.shape == (2, 6, 2)
    lib(sweep[0], np.broadcast_to(state.arrays["y_mean"], (6, 2)), "level 0 = training mean")
    lib(sweep[1], predicted(MLR().apply(new, NoParams(), state)), "level 1 = full prediction")
    assert truncate(state, 1) is state
    with pytest.raises(ValueError, match="n_lv"):
        truncate(state, 2)


def test_underdetermined_data_and_duplicated_column_raise() -> None:
    X, Y = synthetic(5, 6, 1, seed=23)
    with pytest.raises(BlockInputError) as under:
        MLR().fit(make_dataset(X, Y), NoParams())
    assert under.value.code == BLOCK_MLR_UNDERDETERMINED
    assert under.value.params == {"n_train": 5, "n_variables": 6, "rank": 4}

    with pytest.raises(BlockInputError) as one_row:
        MLR().fit(make_dataset(X[:1], Y[:1]), NoParams())
    assert one_row.value.code == BLOCK_MLR_UNDERDETERMINED
    assert one_row.value.params == {"n_train": 1, "n_variables": 6, "rank": 0}

    rng = np.random.default_rng(24)
    base = rng.normal(size=(20, 4))
    X_dup = np.column_stack([base, base[:, 0]])
    y_dup = base @ rng.normal(size=(4, 1)) + 0.1 * rng.normal(size=(20, 1))
    with pytest.raises(BlockInputError) as dup:
        MLR().fit(make_dataset(X_dup, y_dup), NoParams())
    assert dup.value.code == BLOCK_MLR_UNDERDETERMINED
    assert dup.value.params == {"n_train": 20, "n_variables": 5, "rank": 4}


def test_constant_response_raises() -> None:
    X, _ = synthetic(20, 5, 1, seed=25)
    with pytest.raises(BlockInputError) as constant:
        MLR().fit(make_dataset(X, np.ones((20, 1))), NoParams())
    assert constant.value.code == BLOCK_CONSTANT_RESPONSE
    assert constant.value.params == {"port_id": "spectra"}
