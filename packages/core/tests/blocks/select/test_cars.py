# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/select/test_cars.py
"""Tests for ``select.cars`` (docs/METHODS.md#cars)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.select.cars import CARS, CARSParams, decay_ratios
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(X: Any, y: Any) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    y2 = None if y is None else np.asarray(y, dtype=np.float64).reshape(len(x), -1)
    n, p = int(x.shape[0]), int(x.shape[1])
    k = 0 if y2 is None else y2.shape[1]
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), "nm"),  # type: ignore[arg-type]
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y2,
        y_columns=[f"c{j}" for j in range(k)],
        y_units=["%"] * k,
    )


def params(**values: Any) -> CARSParams:
    return parse_params(CARSParams, values)


def synthetic_spectra(
    n: int = 44, p: int = 64, seed: int = 9
) -> tuple[np.ndarray[Any, Any], np.ndarray[Any, Any], np.ndarray[Any, Any]]:
    rng = np.random.default_rng(seed)
    grid = np.linspace(0.0, 1.0, p)
    c1 = rng.uniform(0.0, 1.0, n)
    c2 = rng.uniform(0.0, 1.0, n)
    c3 = rng.uniform(0.0, 1.0, n)
    band1 = np.exp(-0.5 * ((grid - 0.24) / 0.04) ** 2)
    band2 = np.exp(-0.5 * ((grid - 0.72) / 0.04) ** 2)
    band3 = np.exp(-0.5 * ((grid - 0.50) / 0.05) ** 2)
    X = (
        c1[:, None] * band1
        + c2[:, None] * band2
        + 1.2 * c3[:, None] * band3
        + 0.02 * rng.normal(size=(n, p))
    )
    y = (2.0 * c1 + 2.0 * c2 + 0.02 * rng.normal(size=n))[:, None]
    return X, y, grid


def fit_params(**overrides: Any) -> CARSParams:
    values: dict[str, Any] = {
        "n_components": 2,
        "n_components_mode": "search_max",
        "n_segments": 4,
        "n_runs": 10,
        "sample_ratio": 0.8,
        "seed": 5,
    }
    values.update(overrides)
    return params(**values)


def test_decay_ratios_by_hand() -> None:
    values = decay_ratios(8, 3)
    assert values.dtype == np.float64
    assert_close(values, [1.0, 0.5, 0.25], rtol=1e-12, atol=1e-14, name="decay p=8 N=3")
    assert_reference(
        method="CARS decay ratio r_2",
        dataset="p = 8 variables, N = 3 runs",
        actual=float(values[1]),
        expected=0.5,
        rtol=1e-12,
        atol=1e-14,
        source="hand calculation (r = 1, 0.5, 0.25)",
    )
    other = decay_ratios(100, 50)
    assert_close(other[0], 1.0, rtol=1e-12, atol=1e-14, name="r_1")
    assert_close(other[-1], 2.0 / 100.0, rtol=1e-12, atol=1e-14, name="r_N")


def test_informative_band_is_found_and_state_contract_holds() -> None:
    X, y, grid = synthetic_spectra(seed=4)
    data = make_dataset(X, y)
    block = CARS()
    p = fit_params()
    state = block.fit(data, p)
    keep = state.arrays["keep"]
    assert state.values["method"] == "cars"
    assert isinstance(state.values["n_lv"], int)
    assert state.values["seed"] == 5
    assert keep.dtype == np.int64
    assert keep.tolist() == sorted(keep.tolist())
    assert keep.size > 0
    band1 = np.flatnonzero(np.abs(grid - 0.24) <= 0.08)
    band2 = np.flatnonzero(np.abs(grid - 0.72) <= 0.08)
    assert set(band1.tolist()).intersection(keep.tolist())
    assert set(band2.tolist()).intersection(keep.tolist())
    assert state.arrays["run_n_variables"].shape == (10,)
    assert state.arrays["run_n_variables"].dtype == np.int64
    assert state.arrays["run_rmsecv"].shape == (10,)
    assert state.arrays["run_rmsecv"].dtype == np.float64
    assert np.all(state.arrays["run_n_variables"] >= 1)
    assert np.all(state.arrays["run_n_variables"] <= 64)
    assert np.all(np.isfinite(state.arrays["run_rmsecv"]))
    assert float(state.arrays["score"].max()) > 0.0
    assert np.all(state.arrays["score"][keep] > 0.0)
    unselected = np.setdiff1d(np.arange(64), keep)
    assert np.all(state.arrays["score"][unselected] == 0.0)

    out = block.apply(data, p, state)
    scores = out["scores"]
    assert list(scores) == ["axis", "score", "selected"]
    assert np.count_nonzero(scores["selected"]) == keep.size
    assert out["spectra"].X.shape == (44, keep.size)
    assert out["spectra"].history[-1].startswith("CARS(")


def test_same_seed_gives_identical_selection_and_state_arrays() -> None:
    X, y, _ = synthetic_spectra(seed=6)
    data = make_dataset(X, y)
    block = CARS()
    p = fit_params(n_runs=8, seed=11)
    first = block.fit(data, p)
    second = block.fit(data, p)
    for name in ("keep", "score", "run_n_variables", "run_rmsecv"):
        np.testing.assert_array_equal(first.arrays[name], second.arrays[name], err_msg=name)
    assert dict(first.values) == dict(second.values)


def test_explicit_rng_with_same_seed_is_reproducible() -> None:
    X, y, _ = synthetic_spectra(seed=8)
    data = make_dataset(X, y)
    block = CARS()
    first = block.fit(data, fit_params(n_runs=8, seed=123), rng=np.random.default_rng(42))
    second = block.fit(data, fit_params(n_runs=8, seed=999), rng=np.random.default_rng(42))
    for name in ("keep", "score", "run_n_variables", "run_rmsecv"):
        np.testing.assert_array_equal(first.arrays[name], second.arrays[name], err_msg=name)
    assert first.values["seed"] == second.values["seed"]
    replay = block.fit(data, fit_params(n_runs=8, seed=first.values["seed"]))
    np.testing.assert_array_equal(replay.arrays["keep"], first.arrays["keep"])


def test_cars_edge_errors() -> None:
    X, y, _ = synthetic_spectra(n=12, p=4, seed=3)
    block = CARS()
    with pytest.raises(BlockInputError) as multi_y:
        block.fit(
            make_dataset(X, np.column_stack([y[:12, 0], y[:12, 0]])),
            fit_params(n_runs=2, n_segments=3),
        )
    assert multi_y.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert dict(multi_y.value.params) == {
        "port_id": "spectra",
        "requirement": "y",
        "expected": "one column",
    }

    with pytest.raises(ParamError) as one_variable:
        block.fit(
            make_dataset(X[:12, :1], y[:12]),
            fit_params(n_runs=2, n_segments=3, n_components=1),
        )
    assert one_variable.value.code == BLOCK_PARAM_INVALID
    assert dict(one_variable.value.params) == {
        "param_id": "n_runs",
        "reason": "constraint",
        "constraint": "n_variables >= 2",
    }


def test_block_metadata() -> None:
    meta = CARS.metadata()
    assert meta.block_id == "select.cars"
    assert meta.block_class == "select"
    assert meta.version == "1.0.0"
    assert meta.icon == "glyph-cars"
    assert meta.fitted
    assert meta.cost == "heavy"
    assert [(p.port_id, p.port_type) for p in meta.inputs] == [("spectra", "Spectra")]
    assert meta.inputs[0].requires == ("y",)
    assert [(p.port_id, p.port_type) for p in meta.outputs] == [
        ("spectra", "Spectra"),
        ("scores", "Table"),
        ("transform", "Transform"),
    ]
    assert [name for name, _ in meta.params] == [
        "n_components",
        "n_components_mode",
        "n_segments",
        "n_runs",
        "sample_ratio",
        "seed",
    ]
