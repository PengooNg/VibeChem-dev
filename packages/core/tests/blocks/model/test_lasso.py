# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/model/test_lasso.py
"""Tests for ``model.lasso`` (docs/METHODS.md#lasso, choice N36)."""

from __future__ import annotations

import warnings
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import parse_params
from vibechem_core.blocks.model.elastic_net import ElasticNet, ElasticNetParams
from vibechem_core.blocks.model.lasso import BLOCK_SOLVER_NOT_CONVERGED, Lasso, LassoParams
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, VibeChemWarning
from vibechem_core.testing import assert_close, assert_reference

SOURCE = "soft threshold S(z, alpha) on an orthogonal design (METHODS.md#lasso)"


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


def params(**values: Any) -> LassoParams:
    return parse_params(LassoParams, values)


def synthetic(
    n: int, p: int, k: int, seed: int
) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    Y = X @ rng.normal(size=(p, k)) + 0.1 * rng.normal(size=(n, k))
    return X, Y


def orthogonal_design(
    n: int, p: int, k: int, seed: int
) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    rng = np.random.default_rng(seed)
    raw = rng.normal(size=(n, p))
    centered = raw - raw.mean(axis=0)
    Q, _ = np.linalg.qr(centered)
    X0 = Q * np.sqrt(n)
    offset = rng.normal(scale=3.0, size=p)
    X = X0 + offset
    beta = np.zeros((p, k))
    beta[0, 0] = 3.0
    if k > 1:
        beta[1, -1] = -2.5
    Y = X0 @ beta + 0.01 * rng.normal(size=(n, k))
    return X, Y


def soft(z: np.ndarray[Any, Any], threshold: float) -> np.ndarray[Any, Any]:
    return np.sign(z) * np.maximum(np.abs(z) - threshold, 0.0)


@pytest.mark.parametrize("k", [1, 2])
def test_orthogonal_design_matches_soft_threshold(k: int) -> None:
    X, Y = orthogonal_design(40, 5, k, seed=31 + k)
    alpha = 1.0
    state = Lasso().fit(make_dataset(X, Y), params(alpha=alpha))
    assert state.values["n_components"] == 1
    assert state.values["tuning_param"] is None
    assert state.values["y_transform"] is False
    assert state.arrays["coefficients"].shape == (5, k)
    assert state.arrays["x_std"].tolist() == [1.0] * 5
    assert state.arrays["y_std"].tolist() == [1.0] * k

    X0, Y0 = X - X.mean(axis=0), Y - Y.mean(axis=0)
    z = X0.T @ Y0 / len(X)
    expected = soft(z, alpha)
    lib(state.arrays["coefficients"], expected, "coefficients = soft threshold")
    coefficients = state.arrays["coefficients"]
    assert (coefficients == 0).any()
    assert (coefficients != 0).any()
    for i in range(5):
        for j in range(k):
            assert_reference(
                method="Lasso coefficient",
                dataset=f"orthogonal n=40 p=5 k={k}, alpha={alpha}, row {i}, column {j}",
                actual=float(coefficients[i, j]),
                expected=float(expected[i, j]),
                rtol=1e-10,
                atol=1e-12,
                source=SOURCE,
            )  # fmt: skip


@pytest.mark.parametrize("model", ["lasso", "elastic_net"])
def test_max_iter_warns_and_converged_has_no_warning(model: str) -> None:
    rng = np.random.default_rng(41)
    X = rng.normal(size=(40, 5))
    X[:, 1] = X[:, 0] + 0.01 * rng.normal(size=40)
    y = X @ rng.normal(size=5)
    data = make_dataset(X, y)
    block: Any
    fit_bad: Any
    fit_ok: Any
    if model == "lasso":
        block = Lasso()
        fit_bad = params(alpha=1e-4, max_iter=1)
        fit_ok = params(alpha=1e-4)
    else:
        block = ElasticNet()
        fit_bad = parse_params(ElasticNetParams, {"alpha": 1e-4, "l1_ratio": 0.5, "max_iter": 1})
        fit_ok = parse_params(ElasticNetParams, {"alpha": 1e-4, "l1_ratio": 0.5})

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        block.fit(data, fit_bad)
    codes: list[tuple[str, dict[str, Any]]] = []
    for record in caught:
        if isinstance(record.message, VibeChemWarning):
            codes.append((record.message.code, dict(record.message.params)))
    assert codes == [(BLOCK_SOLVER_NOT_CONVERGED, {"max_iter": 1})]

    X_ok, Y_ok = synthetic(40, 5, 1, seed=42)
    with warnings.catch_warnings(record=True) as caught_ok:
        warnings.simplefilter("always")
        block.fit(make_dataset(X_ok, Y_ok), fit_ok)
    assert [w for w in caught_ok if isinstance(w.message, VibeChemWarning)] == []


def test_constant_response_raises() -> None:
    X, _ = synthetic(20, 5, 1, seed=25)
    for rows, y in ((20, np.ones((20, 1))), (1, np.array([[3.0]]))):
        with pytest.raises(BlockInputError) as constant:
            Lasso().fit(make_dataset(X[:rows], y), params())
        assert constant.value.code == BLOCK_CONSTANT_RESPONSE
        assert constant.value.params == {"port_id": "spectra"}
