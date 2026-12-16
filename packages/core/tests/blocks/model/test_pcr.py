# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/model/test_pcr.py
"""Tests for ``model.pcr`` (docs/METHODS.md#pcr, choice N35)."""

from __future__ import annotations

import warnings
from typing import Any, cast

import numpy as np
import pytest
from sklearn.decomposition import PCA  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]
from sklearn.linear_model import LinearRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]
from sklearn.pipeline import make_pipeline  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.model.pcr import (
    BLOCK_PCR_COMPONENTS_CAPPED,
    PCR,
    PCRParams,
)
from vibechem_core.blocks.model.pls import predict_sweep, truncate
from vibechem_core.blocks.split import BLOCK_CONSTANT_RESPONSE
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError, VibeChemWarning
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_core.testing import assert_close, assert_reference

SOURCE = "scikit-learn PCA(svd_solver='full') + LinearRegression; numpy SVD + lstsq"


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


def params(**values: Any) -> PCRParams:
    return parse_params(PCRParams, values)


def predicted(table: dict[str, Any]) -> np.ndarray[Any, Any]:
    return np.column_stack([v for name, v in table.items() if name.startswith("y_pred_")])


def random_data(n: int, p: int, k: int, seed: int) -> tuple[Any, Any]:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    Y = X[:, :3] @ rng.normal(size=(3, k)) + 0.1 * rng.normal(size=(n, k))
    return X, Y


@pytest.fixture(scope="module")
def gasoline() -> tuple[SpectralDataset, SpectralDataset]:
    data = load_reference_dataset("gasoline_nir")
    full = SpectralDataset(
        data.spectra,
        Axis(data.axis, "nm"),
        signal_unit="absorbance",
        sample_ids=[str(s) for s in data.sample_ids],
        row_index=np.arange(60),
        source_id="gasoline_nir",
        y=data.target.astype(np.float64)[:, None],
        y_columns=["octane"],
        y_units=["octane number"],
    )
    return full.subset(np.arange(50)), full.subset(np.arange(50, 60))


def test_gasoline_matches_sklearn_and_numpy_pcr(
    gasoline: tuple[SpectralDataset, SpectralDataset],
) -> None:
    train, test = gasoline
    state = PCR().fit(train, params(n_components=10))
    sweep = predict_sweep(state, test)
    train_y = train.y
    test_y = test.y
    assert train_y is not None
    assert test_y is not None
    assert sweep.shape == (11, test.n_samples, 1)
    x_mean = train.X.mean(axis=0)
    x0 = train.X - x_mean
    _, _, vt = np.linalg.svd(x0, full_matrices=False)
    lib(sweep[0], np.broadcast_to(train_y.mean(axis=0), (test.n_samples, 1)), "a = 0")
    for a in range(1, 11):
        sk: Any = make_pipeline(PCA(n_components=a, svd_solver="full"), LinearRegression())
        expected_sk = np.asarray(sk.fit(train.X, train_y).predict(test.X)).reshape(-1, 1)
        lib(sweep[a], expected_sk, f"sklearn a = {a}")

        va = vt[:a].T
        design = np.column_stack([np.ones(train.n_samples), x0 @ va])
        beta = np.linalg.lstsq(design, train_y, rcond=None)[0]
        design_new = np.column_stack([np.ones(test.n_samples), (test.X - x_mean) @ va])
        lib(sweep[a], design_new @ beta, f"numpy a = {a}")

        separate = PCR().fit(train, params(n_components=a, n_components_mode="fixed"))
        lib(sweep[a], predicted(PCR().apply(test, params(), separate)), f"separate a = {a}")
        cut = truncate(state, a)
        lib(
            predicted(PCR().apply(test, params(), cut)),
            predicted(PCR().apply(test, params(), separate)),
            f"truncate {a}",
        )
        rmsep = float(np.sqrt(((sweep[a] - test_y) ** 2).mean()))
        expected_rmsep = float(np.sqrt(((expected_sk - test_y) ** 2).mean()))
        assert_reference(method="PCR RMSEP (test)", dataset=f"gasoline_nir, {a} PC",
                         actual=rmsep, expected=expected_rmsep, rtol=1e-10, atol=1e-12,
                         source=SOURCE)  # fmt: skip


def test_two_y_columns_each_equal_their_own_pcr1(
    gasoline: tuple[SpectralDataset, SpectralDataset],
) -> None:
    train, test = gasoline
    y_train, y_test = train.y, test.y
    assert y_train is not None
    assert y_test is not None
    Y_train = np.column_stack([y_train[:, 0], 0.5 * y_train[:, 0] - 2.0])
    Y_test = np.column_stack([y_test[:, 0], 0.5 * y_test[:, 0] - 2.0])
    train_two, test_two = make_dataset(train.X, Y_train), make_dataset(test.X, Y_test)
    state = PCR().fit(train_two, params(n_components=3))
    two = predicted(PCR().apply(test_two, params(), state))
    for j in range(2):
        single = PCR().fit(make_dataset(train.X, Y_train[:, j]), params(n_components=3))
        expected = predicted(PCR().apply(make_dataset(test.X, Y_test[:, j]), params(), single))
        lib(two[:, j], expected[:, 0], f"column {j}")


def test_rank_deficient_x_caps_at_the_rank() -> None:
    rng = np.random.default_rng(31)
    base = rng.normal(size=(10, 3))
    X = np.column_stack([base, base[:, 0], base.sum(axis=1)])  # p = 5, rank 3
    y = base @ np.array([1.0, -2.0, 0.5]) + 0.1 * rng.normal(size=10)
    with pytest.warns(VibeChemWarning) as caught:
        state = PCR().fit(make_dataset(X, y), params(n_components=20))
    found = [(cast(Any, w.message).code, cast(Any, w.message).params) for w in caught]
    assert found == [(BLOCK_PCR_COMPONENTS_CAPPED, {"from": 20, "to": 3})]
    assert state.values["n_components"] == 3
    assert predict_sweep(state, make_dataset(X, y)).shape == (4, 10, 1)

    rows = rng.normal(size=(3, 4))
    X_rows = np.vstack([rows, rows, rows])  # n = 9, p = 4, 3 unique rows: rank 2
    y_rows = np.vstack([rows @ rng.normal(size=(4, 1))] * 3)
    y_rows += 0.1 * rng.normal(size=(9, 1))
    with pytest.warns(VibeChemWarning) as caught_rows:
        state_rows = PCR().fit(make_dataset(X_rows, y_rows), params(n_components=20))
    found_rows = [(cast(Any, w.message).code, cast(Any, w.message).params) for w in caught_rows]
    assert found_rows == [(BLOCK_PCR_COMPONENTS_CAPPED, {"from": 20, "to": 2})]
    assert state_rows.values["n_components"] == 2


def test_bounds_and_constant_response_errors() -> None:
    X, y = random_data(6, 4, 1, seed=8)
    data = make_dataset(X, y)
    with pytest.raises(ParamError) as too_many:  # n_min = 4
        PCR().fit(data, params(n_components=5, n_components_mode="fixed"))
    assert too_many.value.code == BLOCK_PARAM_INVALID
    assert too_many.value.params == {
        "param_id": "n_components",
        "reason": "constraint",
        "constraint": "1 <= n_components <= 4",
    }

    with pytest.raises(ParamError) as one_row:
        PCR().fit(make_dataset(X[:1], y[:1]), params(n_components=2))
    assert one_row.value.params["constraint"] == "n_train >= 2 and rank(X) >= 1"

    with warnings.catch_warnings():
        warnings.simplefilter("error")  # no NumPy/sklearn warning before the typed error
        with pytest.raises(ParamError) as constant_x:
            PCR().fit(make_dataset(np.ones((6, 4)), y), params(n_components=2))
    assert constant_x.value.params["constraint"] == "n_train >= 2 and rank(X) >= 1"

    with pytest.raises(BlockInputError) as constant:
        PCR().fit(make_dataset(X, np.ones(6)), params(n_components=2))
    assert constant.value.code == BLOCK_CONSTANT_RESPONSE
    assert constant.value.params == {"port_id": "spectra"}
