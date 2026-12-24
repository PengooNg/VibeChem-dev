# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/select/test_vip.py
"""Tests for ``select.vip`` (docs/METHODS.md#vip-selection)."""

from __future__ import annotations

import warnings
from typing import Any

import numpy as np
import pytest
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs]

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    BLOCK_INPUT_REQUIREMENT_MISSING,
    parse_params,
)
from vibechem_core.blocks.model.pls import BLOCK_PLS_COMPONENTS_CAPPED
from vibechem_core.blocks.select import BLOCK_SELECTION_EMPTY
from vibechem_core.blocks.select.vip import VIP, VIPParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, VibeChemWarning
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(X: Any, y: Any, unit: str = "nm") -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    y2 = None if y is None else np.asarray(y, dtype=np.float64).reshape(len(x), -1)
    n, p = int(x.shape[0]), int(x.shape[1])
    k = 0 if y2 is None else y2.shape[1]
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


def params(**values: Any) -> VIPParams:
    return parse_params(VIPParams, values)


def random_data(n: int, p: int, k: int, seed: int) -> tuple[np.ndarray[Any, Any], ...]:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    Y = X[:, :3] @ rng.normal(size=(3, k)) + 0.1 * rng.normal(size=(n, k))
    return X, Y


def test_vip_one_component_matches_hand_calculation_and_squares_sum_to_p() -> None:
    X, y = random_data(15, 6, 1, seed=13)
    data = make_dataset(X, y)
    block = VIP()
    p = params(n_components=1, n_components_mode="fixed", threshold=1.0)
    state = block.fit(data, p)

    # PLS1, A = 1: w = X0'y0 / |X0'y0| and VIP_j = sqrt(p) |w_j| (METHODS.md#vip).
    X0 = X - X.mean(axis=0)
    y0 = y[:, 0] - y[:, 0].mean()
    w = X0.T @ y0 / np.linalg.norm(X0.T @ y0)
    expected = np.sqrt(6.0) * np.abs(w)
    assert_close(state.arrays["score"], expected, rtol=1e-10, atol=1e-12, name="VIP A = 1")
    assert_reference(
        method="VIP selection score (A = 1)",
        dataset="random PLS1, variable 0, 1 LV",
        actual=float(state.arrays["score"][0]),
        expected=float(expected[0]),
        rtol=1e-10,
        atol=1e-12,
        source="hand calculation (w = X0'y0 / |X0'y0|, VIP_j = sqrt(p) |w_j|)",
    )
    assert_close((state.arrays["score"] ** 2).sum(), 6.0, rtol=1e-10, atol=1e-12, name="sum")
    assert state.values["method"] == "vip"
    assert state.values["axis_unit"] == "nm"
    assert state.values["n_lv"] == 1


def test_threshold_selection_and_scores_table_match_keep() -> None:
    X, y = random_data(15, 6, 1, seed=13)
    data = make_dataset(X, y)
    block = VIP()
    p = params(n_components=1, n_components_mode="fixed", threshold=1.2)
    state = block.fit(data, p)
    out = block.apply(data, p, state)

    X0 = X - X.mean(axis=0)
    y0 = y[:, 0] - y[:, 0].mean()
    w = X0.T @ y0 / np.linalg.norm(X0.T @ y0)
    expected_scores = np.sqrt(6.0) * np.abs(w)
    expected_keep = np.flatnonzero(expected_scores > 1.2)
    np.testing.assert_array_equal(state.arrays["keep"], expected_keep)
    assert state.arrays["keep"].dtype == np.int64
    assert list(state.arrays["keep"]) == sorted(state.arrays["keep"].tolist())

    spectra = out["spectra"]
    scores = out["scores"]
    assert isinstance(spectra, SpectralDataset)
    assert list(scores) == ["axis", "score", "selected"]
    np.testing.assert_array_equal(scores["axis"], np.arange(1.0, 7.0))
    np.testing.assert_array_equal(scores["selected"], expected_scores > 1.2)
    if expected_keep.size:
        assert_close(spectra.X, X[:, expected_keep], rtol=1e-10, atol=1e-12, name="kept columns")
        np.testing.assert_array_equal(spectra.axis.values, np.arange(1.0, 7.0)[expected_keep])


def test_informative_synthetic_variables_are_selected() -> None:
    rng = np.random.default_rng(42)
    X = rng.normal(size=(40, 8))
    y = (3.0 * X[:, 0] - 2.0 * X[:, 1] + 0.05 * rng.normal(size=40))[:, None]
    data = make_dataset(X, y)
    block = VIP()
    p = params(n_components=1, n_components_mode="fixed", threshold=1.0)
    state = block.fit(data, p)
    keep = state.arrays["keep"]
    assert {0, 1}.issubset(set(keep.tolist()))
    assert set(keep.tolist()) == {0, 1}

    X0 = X - X.mean(axis=0)
    y0 = y[:, 0] - y[:, 0].mean()
    w = X0.T @ y0 / np.linalg.norm(X0.T @ y0)
    expected = np.sqrt(8.0) * np.abs(w)
    np.testing.assert_array_equal(keep, np.flatnonzero(expected > 1.0))


def test_apply_to_new_rows_uses_training_selection_without_refit() -> None:
    X, y = random_data(20, 6, 1, seed=3)
    block = VIP()
    p = params(n_components=2, n_components_mode="fixed", threshold=1.0)
    train_state = block.fit(make_dataset(X, y), p)
    train_out = block.apply(make_dataset(X, y), p, train_state)
    keep = train_state.arrays["keep"]

    rng = np.random.default_rng(99)
    X_new = rng.normal(loc=5.0, size=(4, 6))
    new_data = make_dataset(X_new, np.ones((4, 1)))
    new_out = block.apply(new_data, p, train_state)
    new_spectra = new_out["spectra"]
    assert isinstance(new_spectra, SpectralDataset)
    assert_close(new_spectra.X, X_new[:, keep], rtol=1e-12, atol=1e-12, name="new rows")
    np.testing.assert_array_equal(new_out["scores"]["selected"], train_out["scores"]["selected"])
    assert_close(
        new_out["scores"]["score"], train_out["scores"]["score"], rtol=0, atol=0, name="scores"
    )
    assert new_spectra.history[-1].startswith("VIP(")


def test_empty_selection_is_a_node_error() -> None:
    X, y = random_data(15, 6, 1, seed=4)
    block = VIP()
    p = params(n_components=1, n_components_mode="fixed", threshold=1e6)
    with pytest.raises(BlockInputError) as error:
        block.fit(make_dataset(X, y), p)
    assert error.value.code == BLOCK_SELECTION_EMPTY
    assert dict(error.value.params) == {"port_id": "spectra", "method": "vip"}


def test_pls2_is_allowed_and_vip_squares_sum_to_p() -> None:
    X, Y = random_data(25, 6, 2, seed=5)
    block = VIP()
    p = params(n_components=2, n_components_mode="fixed", threshold=1.0)
    state = block.fit(make_dataset(X, Y), p)
    assert state.arrays["score"].shape == (6,)
    assert_close((state.arrays["score"] ** 2).sum(), 6.0, rtol=1e-10, atol=1e-12, name="sum")


def test_search_max_caps_n_components_with_one_warning() -> None:
    X, y = random_data(12, 4, 1, seed=6)
    block = VIP()
    p = params(n_components=10, n_segments=3)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        state = block.fit(make_dataset(X, y), p)
    warnings_found = [
        (w.message.code, w.message.params) for w in caught if isinstance(w.message, VibeChemWarning)
    ]
    assert warnings_found == [(BLOCK_PLS_COMPONENTS_CAPPED, {"from": 10, "to": 4})]
    n_lv = state.values["n_lv"]
    assert isinstance(n_lv, int)
    assert 1 <= n_lv <= 4


def test_missing_y_nan_and_axis_errors() -> None:
    X, y = random_data(15, 6, 1, seed=7)
    block = VIP()
    p = params(n_components=1, n_components_mode="fixed")
    with pytest.raises(BlockInputError) as missing:
        block.fit(make_dataset(X, None), p)
    assert missing.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert missing.value.params["requirement"] == "y"

    X_nan = X.copy()
    X_nan[0, 0] = np.nan
    y_nan = y.copy()
    y_nan[0, 0] = np.nan
    state = block.fit(make_dataset(X, y), p)
    for call in (
        lambda: block.fit(make_dataset(X_nan, y), p),
        lambda: block.fit(make_dataset(X, y_nan), p),
        lambda: block.apply(make_dataset(X_nan, y), p, state),
    ):
        with pytest.raises(BlockInputError) as nan:
            call()
        assert nan.value.code == BLOCK_MISSING_VALUES

    with pytest.raises(BlockInputError) as axis:
        block.apply(make_dataset(X, y, unit="cm-1"), p, state)
    assert axis.value.code == BLOCK_INPUT_AXIS_MISMATCH


def test_block_metadata() -> None:
    meta = VIP.metadata()
    assert meta.block_id == "select.vip"
    assert meta.block_class == "select"
    assert meta.version == "1.1.0"
    assert meta.icon == "glyph-vip"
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
        "threshold",
        "algorithm",
    ]


@pytest.mark.parametrize("algorithm", ["nipals", "simpls"])
def test_the_user_chooses_the_algorithm_of_the_scores(algorithm: str) -> None:
    """Audit F26: Wold's VIP from the NIPALS weights, or that of the SIMPLS weights R."""
    raw = load_reference_dataset("gasoline_nir")
    X, y = raw.spectra[:, ::4], raw.target.astype(np.float64)
    data = SpectralDataset(
        X, Axis(raw.axis[::4], "nm"), signal_unit="absorbance",
        sample_ids=[f"g{i}" for i in range(60)], row_index=np.arange(60), source_id="gas",
        y=y[:, None], y_columns=["octane"], y_units=["RON"],
    )  # fmt: skip
    chosen = {"n_components": 3, "n_components_mode": "fixed", "algorithm": algorithm}
    state = VIP().fit(data, parse_params(VIPParams, chosen))
    pls: Any = PLSRegression(3, scale=False, tol=1e-14, max_iter=9999)
    pls.fit(X, y)
    # for one y the SIMPLS weights are the NIPALS rotations, up to the length of each column
    weights = pls.x_weights_ if algorithm == "nipals" else pls.x_rotations_
    share = pls.y_loadings_[0] ** 2 * (pls.x_scores_**2).sum(axis=0)
    squared = weights**2 / (weights**2).sum(axis=0)
    expected = np.sqrt(X.shape[1] * (squared @ share) / share.sum())
    np.testing.assert_allclose(state.arrays["score"], expected, rtol=1e-6)
    np.testing.assert_array_equal(state.arrays["keep"], np.flatnonzero(expected > 1.0))


def test_the_default_algorithm_is_still_simpls() -> None:
    assert VIPParams().algorithm == "simpls"
