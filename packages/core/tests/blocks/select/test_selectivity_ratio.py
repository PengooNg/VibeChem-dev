# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/select/test_selectivity_ratio.py
"""Tests for ``select.selectivity_ratio`` (docs/METHODS.md#selectivity-ratio)."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest
from scipy import stats  # pyright: ignore[reportMissingTypeStubs]
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BLOCK_PARAM_INVALID,
    parse_params,
)
from vibechem_core.blocks.select import BLOCK_SELECTION_EMPTY
from vibechem_core.blocks.select.selectivity_ratio import (
    SelectivityRatio,
    SelectivityRatioParams,
)
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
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


def params(**values: Any) -> SelectivityRatioParams:
    return parse_params(SelectivityRatioParams, values)


def random_data(n: int, p: int, seed: int) -> tuple[np.ndarray[Any, Any], ...]:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    y = X[:, :3] @ rng.normal(size=3) + 0.1 * rng.normal(size=n)
    return X, y[:, None]


def hand_sr(X: Any, y: Any) -> np.ndarray[Any, Any]:
    """Selectivity ratio from the definitions, using scikit-learn's PLS1 coefficient."""
    x = np.asarray(X, dtype=np.float64)
    y2 = np.asarray(y, dtype=np.float64).reshape(len(x), -1)
    sk: Any = PLSRegression(n_components=1, scale=False, max_iter=10_000, tol=1e-20)
    sk.fit(x, y2)
    b = np.asarray(sk.coef_, dtype=np.float64).ravel()
    X0 = x - x.mean(axis=0)
    w = b / np.linalg.norm(b)  # type: ignore[no-any-return]
    t = X0 @ w
    p = X0.T @ t / (t @ t)
    X_hat = np.outer(t, p)
    E = X0 - X_hat
    explained = (X_hat**2).sum(axis=0)
    residual = (E**2).sum(axis=0)
    total = (X0**2).sum(axis=0)
    scores = np.zeros_like(explained)
    nonzero = total != 0
    perfect = nonzero & (residual <= 1e-12 * total)
    regular = nonzero & ~perfect
    scores[regular] = explained[regular] / residual[regular]
    scores[perfect] = np.inf
    return scores  # type: ignore[no-any-return]


def test_selectivity_ratio_matches_hand_calculation() -> None:
    X, y = random_data(8, 4, seed=1)
    data = make_dataset(X, y)
    block = SelectivityRatio()
    p = params(n_components=1, n_components_mode="fixed", criterion="threshold", threshold=1.0)
    state = block.fit(data, p)
    expected = hand_sr(X, y)
    assert_close(state.arrays["score"], expected, rtol=1e-10, atol=1e-12, name="SR")
    assert_reference(
        method="Selectivity ratio score",
        dataset="random PLS1, variable 0, 1 LV",
        actual=float(state.arrays["score"][0]),
        expected=float(expected[0]),
        rtol=1e-10,
        atol=1e-12,
        source="hand calculation from the target-projection definitions "
        "(scikit-learn PLS1 coefficient)",
    )
    assert state.values["method"] == "selectivity_ratio"
    assert state.values["axis_unit"] == "nm"
    assert state.values["n_lv"] == 1

    expected_keep = np.flatnonzero(expected > 1.0)
    np.testing.assert_array_equal(state.arrays["keep"], expected_keep)
    out = block.apply(data, p, state)
    spectra = out["spectra"]
    scores = out["scores"]
    assert isinstance(spectra, SpectralDataset)
    assert list(scores) == ["axis", "score", "selected"]
    np.testing.assert_array_equal(scores["axis"], np.arange(1.0, 5.0))
    np.testing.assert_array_equal(scores["selected"], expected > 1.0)
    if expected_keep.size:
        assert_close(spectra.X, X[:, expected_keep], rtol=1e-10, atol=1e-12, name="keep")
        np.testing.assert_array_equal(spectra.axis.values, np.arange(1.0, 5.0)[expected_keep])


def test_target_projection_edge_cases_inf_and_constant_column() -> None:
    # All non-constant centred columns are proportional to one vector z: target
    # projection explains them perfectly -> SR = inf. The constant column has
    # tot_j = 0 -> SR = 0, and is not selected with threshold 0 (strict >).
    rng = np.random.default_rng(2)
    z = rng.normal(size=8)
    X = np.column_stack([z, 2.0 * z + 3.0, np.full(8, 5.0)])
    y = (z + 0.1 * rng.normal(size=8))[:, None]
    block = SelectivityRatio()
    p = params(n_components=1, n_components_mode="fixed", criterion="threshold", threshold=0.0)
    state = block.fit(make_dataset(X, y), p)
    expected = hand_sr(X, y)
    assert np.isinf(expected[0])
    assert np.isinf(expected[1])
    assert expected[2] == 0.0
    assert np.isinf(state.arrays["score"][0])
    assert np.isinf(state.arrays["score"][1])
    assert state.arrays["score"][2] == 0.0
    np.testing.assert_array_equal(state.arrays["keep"], np.array([0, 1], dtype=np.int64))
    out = block.apply(make_dataset(X, y), p, state)
    np.testing.assert_array_equal(out["scores"]["selected"], [True, True, False])


def test_f_test_threshold_and_selection() -> None:
    rng = np.random.default_rng(3)
    X = rng.normal(size=(8, 4))
    y = (4.0 * X[:, 0] - 2.0 * X[:, 1] + 0.1 * rng.normal(size=8))[:, None]
    data = make_dataset(X, y)
    block = SelectivityRatio()
    p = params(n_components=1, n_components_mode="fixed", criterion="f_test", alpha=0.05)
    state = block.fit(data, p)
    expected_scores = hand_sr(X, y)
    expected_cutoff = float(
        stats.f.ppf(1.0 - 0.05, 8 - 2, 8 - 3)  # pyright: ignore[reportUnknownMemberType, reportUnknownArgumentType]
    )
    assert_reference(
        method="Selectivity ratio F critical value",
        dataset="n_train = 8, alpha = 0.05, F(6, 5)",
        actual=expected_cutoff,
        expected=4.95,
        rtol=0.0,
        atol=0.005,
        source="F distribution table F_0.95(6, 5) = 4.95",
    )
    assert_close(state.arrays["score"], expected_scores, rtol=1e-10, atol=1e-12, name="SR")
    expected_keep = np.flatnonzero(expected_scores > expected_cutoff)
    assert expected_keep.size > 0
    assert 1 in expected_keep
    np.testing.assert_array_equal(state.arrays["keep"], expected_keep)


def test_f_test_needs_four_training_rows_but_threshold_does_not() -> None:
    rng = np.random.default_rng(4)
    X = rng.normal(size=(3, 3))
    y = (X[:, 0] + 0.1 * rng.normal(size=3))[:, None]
    block = SelectivityRatio()
    with pytest.raises(ParamError) as error:
        block.fit(
            make_dataset(X, y),
            params(n_components=1, n_components_mode="fixed", criterion="f_test"),
        )
    assert error.value.code == BLOCK_PARAM_INVALID
    assert error.value.params == {
        "param_id": "criterion",
        "reason": "constraint",
        "constraint": "n_train >= 4",
    }
    state = block.fit(
        make_dataset(X, y),
        params(
            n_components=1,
            n_components_mode="fixed",
            criterion="threshold",
            threshold=0.0,
        ),
    )
    assert state.arrays["keep"].size > 0


def test_informative_synthetic_variables_are_selected() -> None:
    rng = np.random.default_rng(42)
    X = rng.normal(size=(40, 8))
    y = (3.0 * X[:, 0] - 2.0 * X[:, 1] + 0.05 * rng.normal(size=40))[:, None]
    data = make_dataset(X, y)
    block = SelectivityRatio()
    p = params(n_components=1, n_components_mode="fixed", criterion="threshold", threshold=0.2)
    state = block.fit(data, p)
    expected = hand_sr(X, y)
    np.testing.assert_array_equal(state.arrays["keep"], np.flatnonzero(expected > 0.2))
    assert set(state.arrays["keep"].tolist()) == {0, 1}


def test_apply_to_new_rows_uses_training_selection_without_refit() -> None:
    X, y = random_data(20, 6, seed=5)
    block = SelectivityRatio()
    p = params(n_components=2, n_components_mode="fixed", criterion="threshold", threshold=1.0)
    state = block.fit(make_dataset(X, y), p)
    train_out = block.apply(make_dataset(X, y), p, state)
    keep = state.arrays["keep"]
    assert keep.size > 0

    rng = np.random.default_rng(99)
    X_new = rng.normal(loc=5.0, size=(4, 6))
    new_out = block.apply(make_dataset(X_new, np.ones((4, 1))), p, state)
    new_spectra = new_out["spectra"]
    assert isinstance(new_spectra, SpectralDataset)
    assert_close(new_spectra.X, X_new[:, keep], rtol=1e-12, atol=1e-12, name="new rows")
    np.testing.assert_array_equal(new_out["scores"]["selected"], train_out["scores"]["selected"])
    assert_close(new_out["scores"]["score"], train_out["scores"]["score"], rtol=0, atol=0, name="scores")  # fmt: skip
    assert new_spectra.history[-1].startswith("SelectivityRatio(")


def test_empty_selection_multi_y_nan_and_axis_errors() -> None:
    X, y = random_data(15, 6, seed=6)
    block = SelectivityRatio()
    fit_fixed = params(
        n_components=1, n_components_mode="fixed", criterion="threshold", threshold=1.0
    )
    with pytest.raises(BlockInputError) as empty:
        block.fit(
            make_dataset(X, y),
            params(n_components=1, n_components_mode="fixed", criterion="threshold", threshold=1e9),
        )
    assert empty.value.code == BLOCK_SELECTION_EMPTY
    assert dict(empty.value.params) == {"port_id": "spectra", "method": "selectivity_ratio"}

    Y2 = np.column_stack([y, y + 1.0])
    with pytest.raises(BlockInputError) as multi:
        block.fit(make_dataset(X, Y2), fit_fixed)
    assert multi.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert multi.value.params == {
        "port_id": "spectra",
        "requirement": "y",
        "expected": "one column",
    }
    with pytest.raises(BlockInputError) as missing:
        block.fit(make_dataset(X, None), fit_fixed)
    assert missing.value.code == BLOCK_INPUT_REQUIREMENT_MISSING
    assert missing.value.params["expected"] == "one column"

    X_nan = X.copy()
    X_nan[0, 0] = np.nan
    y_nan = y.copy()
    y_nan[0, 0] = np.nan
    state = block.fit(make_dataset(X, y), fit_fixed)
    for call in (
        lambda: block.fit(make_dataset(X_nan, y), fit_fixed),
        lambda: block.fit(make_dataset(X, y_nan), fit_fixed),
        lambda: block.apply(make_dataset(X_nan, y), fit_fixed, state),
    ):
        with pytest.raises(BlockInputError) as nan:
            call()
        assert nan.value.code == BLOCK_MISSING_VALUES

    with pytest.raises(BlockInputError) as axis:
        block.apply(make_dataset(X, y, unit="cm-1"), fit_fixed, state)
    assert axis.value.code == BLOCK_INPUT_AXIS_MISMATCH


def test_block_metadata() -> None:
    meta = SelectivityRatio.metadata()
    assert meta.block_id == "select.selectivity_ratio"
    assert meta.block_class == "select"
    assert meta.version == "1.0.0"
    assert meta.icon == "glyph-selectivity-ratio"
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
        "criterion",
        "alpha",
        "threshold",
    ]
