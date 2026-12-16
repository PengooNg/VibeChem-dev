# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/model/test_ridge.py
"""Tests for ``model.ridge`` (docs/METHODS.md#ridge, choice N36)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import parse_params
from vibechem_core.blocks.model.pls import predict_sweep, truncate
from vibechem_core.blocks.model.ridge import Ridge, RidgeParams
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError
from vibechem_core.testing import assert_close, assert_reference

SOURCE = "numpy.linalg.solve of (X0'X0 + alpha I) B = X0'Y0 (METHODS.md#ridge)"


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


def params(**values: Any) -> RidgeParams:
    return parse_params(RidgeParams, values)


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
def test_matches_closed_form_and_predictions(k: int) -> None:
    X, Y = synthetic(40, 5, k, seed=21)
    alpha = 0.7
    state = Ridge().fit(make_dataset(X, Y), params(alpha=alpha))
    assert state.values["n_components"] == 1
    assert state.values["tuning_param"] is None
    assert state.values["y_transform"] is False
    assert state.values["y_columns"] == [f"c{j}" for j in range(k)]
    assert state.arrays["coefficients"].shape == (5, k)
    assert state.arrays["x_std"].tolist() == [1.0] * 5
    assert state.arrays["y_std"].tolist() == [1.0] * k

    x_mean, y_mean = X.mean(axis=0), Y.mean(axis=0)
    X0, Y0 = X - x_mean, Y - y_mean
    expected = np.linalg.solve(X0.T @ X0 + alpha * np.eye(5), X0.T @ Y0)
    lib(state.arrays["x_mean"], x_mean, "x_mean")
    lib(state.arrays["y_mean"], y_mean, "y_mean")
    lib(state.arrays["coefficients"], expected, "coefficients = closed form")
    for i in range(5):
        for j in range(k):
            assert_reference(
                method="Ridge coefficient",
                dataset=f"synthetic n=40 p=5 k={k}, alpha={alpha}, row {i}, column {j}",
                actual=float(state.arrays["coefficients"][i, j]),
                expected=float(expected[i, j]),
                rtol=1e-10,
                atol=1e-12,
                source=SOURCE,
            )  # fmt: skip

    X_new = X[:3] + 0.5
    table = Ridge().apply(make_dataset(X_new, Y[:3]), params(alpha=alpha), state)
    y_expected = y_mean + (X_new - x_mean) @ expected
    lib(predicted(table), y_expected, "predictions = closed form")
    assert list(table) == ["row_index", "sample_id", *(f"y_pred_c{j}" for j in range(k))]
    for i in range(3):
        for j in range(k):
            assert_reference(
                method="Ridge prediction",
                dataset=f"synthetic n=40 p=5 k={k}, alpha={alpha}, row {i}, column {j}",
                actual=float(predicted(table)[i, j]),
                expected=float(y_expected[i, j]),
                rtol=1e-10,
                atol=1e-12,
                source=SOURCE,
            )  # fmt: skip


def test_more_variables_than_rows_is_allowed() -> None:
    X, Y = synthetic(8, 20, 1, seed=23)
    alpha = 0.001
    state = Ridge().fit(make_dataset(X, Y), params(alpha=alpha))
    X0, Y0 = X - X.mean(axis=0), Y - Y.mean(axis=0)
    # SVD form of the closed form: with p > n the p x p solve loses digits (cond ~ s1^2 / alpha)
    U, s, Vt = np.linalg.svd(X0, full_matrices=False)
    expected = Vt.T @ ((s / (s**2 + alpha))[:, None] * (U.T @ Y0))
    lib(state.arrays["coefficients"], expected, "p > n coefficients = closed form")
    assert_reference(
        method="Ridge coefficient",
        dataset="synthetic n=8 p=20 k=1, alpha=0.001, row 0, column 0",
        actual=float(state.arrays["coefficients"][0, 0]),
        expected=float(expected[0, 0]),
        rtol=1e-10,
        atol=1e-12,
        source="numpy.linalg.svd form of the ridge closed form (METHODS.md#ridge)",
    )  # fmt: skip
    X_new = X[:2] + 0.1
    table = Ridge().apply(make_dataset(X_new, Y[:2]), params(alpha=alpha), state)
    y_expected = Y.mean(axis=0) + (X_new - X.mean(axis=0)) @ expected
    lib(predicted(table), y_expected, "p > n predictions = closed form")


def test_predict_sweep_has_mean_and_full_levels() -> None:
    X, Y = synthetic(40, 5, 2, seed=22)
    state = Ridge().fit(make_dataset(X, Y), params(alpha=0.5))
    X_new = X[:6] + 0.3
    new = make_dataset(X_new, Y[:6])
    sweep = predict_sweep(state, new)
    assert sweep.shape == (2, 6, 2)
    lib(sweep[0], np.broadcast_to(state.arrays["y_mean"], (6, 2)), "level 0 = training mean")
    lib(sweep[1], predicted(Ridge().apply(new, params(alpha=0.5), state)), "level 1 = full")
    assert truncate(state, 1) is state
    with pytest.raises(ValueError, match="n_lv"):
        truncate(state, 2)


def test_constant_response_raises() -> None:
    X, _ = synthetic(20, 5, 1, seed=25)
    for rows, y in ((20, np.ones((20, 1))), (1, np.array([[3.0]]))):
        with pytest.raises(BlockInputError) as constant:
            Ridge().fit(make_dataset(X[:rows], y), params())
        assert constant.value.code == BLOCK_CONSTANT_RESPONSE
        assert constant.value.params == {"port_id": "spectra"}
