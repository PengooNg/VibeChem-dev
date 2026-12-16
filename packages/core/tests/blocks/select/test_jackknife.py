# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/select/test_jackknife.py
"""Tests for ``select.jackknife`` (docs/METHODS.md#jackknife)."""

from __future__ import annotations

import warnings
from typing import Any, cast

import numpy as np
import pytest
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    BLOCK_INPUT_REQUIREMENT_MISSING,
    parse_params,
)
from vibechem_core.blocks.select import BLOCK_SELECTION_EMPTY
from vibechem_core.blocks.select.jackknife import Jackknife, JackknifeParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, VibeChemWarning
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(
    X: Any, y: Any, group_ids: list[str] | None = None, unit: str = "nm"
) -> SpectralDataset:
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
        group_ids=group_ids,
        y=y2,
        y_columns=[f"c{j}" for j in range(k)],
        y_units=["%"] * k,
    )


def params(**values: Any) -> JackknifeParams:
    return parse_params(JackknifeParams, values)


def strong_data(n: int, p: int, seed: int) -> tuple[Any, Any]:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    y = 5.0 * X[:, 0] - 3.0 * X[:, 1] + 0.1 * rng.normal(size=n)
    return X, y[:, None]


def sk_coef(X: Any, y: Any, n_components: int) -> Any:
    sk: Any = PLSRegression(n_components=n_components, scale=False, max_iter=10_000, tol=1e-20)
    sk.fit(X, y)
    return np.asarray(sk.coef_, dtype=np.float64).ravel()


def sk_rmsecv(X: Any, y: Any, columns: list[int], K: int, folds: list[tuple[Any, Any]]) -> float:
    ppress = 0.0
    count = 0
    for train, val in folds:
        sk: Any = PLSRegression(n_components=K, scale=False, max_iter=10_000, tol=1e-20)
        sk.fit(X[train][:, columns], y[train])
        pred = np.asarray(sk.predict(X[val][:, columns]), dtype=np.float64).reshape(
            len(val), y.shape[1]
        )
        ppress += float(((pred - y[val]) ** 2).sum())
        count += int(y[val].size)
    return float(np.sqrt(ppress / count))


def test_coefficients_match_scikit_learn() -> None:
    X, y = strong_data(20, 6, seed=1)
    block = Jackknife()
    p = params(n_components=2, n_components_mode="fixed", n_segments=5, t_threshold=2.0)
    state = block.fit(make_dataset(X, y), p)
    expected = sk_coef(X, y, n_components=2)
    assert_close(state.arrays["coefficient"], expected, rtol=1e-10, atol=1e-12, name="coefficients")  # fmt: skip
    assert state.values["n_lv"] == 2


def test_loo_std_error_and_t_values_match_independent_loop() -> None:
    X, y = strong_data(12, 4, seed=2)
    block = Jackknife()
    p = params(n_components=2, n_components_mode="fixed", n_segments=20, t_threshold=2.0)
    state = block.fit(make_dataset(X, y), p)
    b_full = sk_coef(X, y, n_components=2)
    M = 12
    b_jk = np.array(
        [
            sk_coef(np.delete(X, i, axis=0), np.delete(y, i, axis=0), n_components=2)
            for i in range(M)
        ]
    )
    std_error = np.sqrt((M - 1) / M * ((b_jk - b_full) ** 2).sum(axis=0))
    t_values = np.abs(b_full) / std_error
    assert_close(state.arrays["coefficient"], b_full, rtol=1e-10, atol=1e-12, name="b")
    assert_close(state.arrays["std_error"], std_error, rtol=1e-10, atol=1e-12, name="SE")
    assert_close(state.arrays["score"], t_values, rtol=1e-10, atol=1e-12, name="t")
    assert_reference(
        method="Jackknife coefficient SE",
        dataset="random PLS1, variable 0, 2 LV, leave-one-sample-out",
        actual=float(state.arrays["std_error"][0]),
        expected=float(std_error[0]),
        rtol=1e-10,
        atol=1e-12,
        source="independent scikit-learn leave-one-sample-out loop",
    )
    assert_reference(
        method="Jackknife |t|",
        dataset="random PLS1, variable 0, 2 LV, leave-one-sample-out",
        actual=float(state.arrays["score"][0]),
        expected=float(t_values[0]),
        rtol=1e-10,
        atol=1e-12,
        source="independent scikit-learn leave-one-sample-out loop",
    )
    expected_keep = np.flatnonzero(t_values > 2.0)
    assert expected_keep.size > 0
    assert {0, 1}.issubset(set(expected_keep.tolist()))
    np.testing.assert_array_equal(state.arrays["keep"], expected_keep)


def test_grouped_segments_leave_one_group_out_matches_independent_loop() -> None:
    X, y = strong_data(12, 4, seed=3)
    groups = ["g3", "g1", "g2", "g3", "g1", "g2", "g4", "g5", "g6", "g4", "g5", "g6"]
    block = Jackknife()
    p = params(n_components=2, n_components_mode="fixed", n_segments=10, t_threshold=2.0)
    state = block.fit(make_dataset(X, y, group_ids=groups), p)
    b_full = sk_coef(X, y, n_components=2)
    first_order = list(dict.fromkeys(groups))
    b_jk = np.array(
        [
            sk_coef(
                np.asarray(X)[np.asarray(groups) != g],
                np.asarray(y)[np.asarray(groups) != g],
                n_components=2,
            )
            for g in first_order
        ]
    )
    M = len(first_order)
    std_error = np.sqrt((M - 1) / M * ((b_jk - b_full) ** 2).sum(axis=0))
    t_values = np.abs(b_full) / std_error
    assert_close(state.arrays["std_error"], std_error, rtol=1e-10, atol=1e-12, name="SE")
    assert_close(state.arrays["score"], t_values, rtol=1e-10, atol=1e-12, name="t")
    expected_keep = np.flatnonzero(t_values > 2.0)
    assert expected_keep.size > 0
    np.testing.assert_array_equal(state.arrays["keep"], expected_keep)


def test_scores_table_spectra_output_and_apply_without_refit() -> None:
    X, y = strong_data(12, 4, seed=2)
    block = Jackknife()
    p = params(n_components=2, n_components_mode="fixed", n_segments=20, t_threshold=2.0)
    train = make_dataset(X, y)
    state = block.fit(train, p)
    keep = state.arrays["keep"]
    out = block.apply(train, p, state)
    spectra = out["spectra"]
    scores = out["scores"]
    assert isinstance(spectra, SpectralDataset)
    assert list(scores) == ["axis", "score", "selected", "coefficient", "std_error"]
    np.testing.assert_array_equal(scores["axis"], np.arange(1.0, 5.0))
    selected = np.zeros(4, dtype=bool)
    selected[keep] = True
    np.testing.assert_array_equal(scores["selected"], selected)
    assert_close(spectra.X, X[:, keep], rtol=1e-10, atol=1e-12, name="kept columns")
    np.testing.assert_array_equal(spectra.axis.values, np.arange(1.0, 5.0)[keep])
    assert spectra.history[-1].startswith("Jackknife(")

    rng = np.random.default_rng(99)
    X_new = rng.normal(loc=5.0, size=(4, 4))
    new_out = block.apply(make_dataset(X_new, np.ones((4, 1))), p, state)
    new_spectra = new_out["spectra"]
    assert isinstance(new_spectra, SpectralDataset)
    assert_close(new_spectra.X, X_new[:, keep], rtol=1e-12, atol=1e-12, name="new rows")
    np.testing.assert_array_equal(new_out["scores"]["selected"], scores["selected"])
    assert_close(new_out["scores"]["score"], scores["score"], rtol=0, atol=0, name="scores")


def test_iterative_final_set_is_subset_with_no_worse_rmsecv() -> None:
    rng = np.random.default_rng(4)
    X = rng.normal(size=(30, 6))
    y = (3.0 * X[:, 0] - 2.0 * X[:, 1] + 0.05 * rng.normal(size=30))[:, None]
    block = Jackknife()
    p = params(
        n_components=1,
        n_components_mode="fixed",
        n_segments=5,
        t_threshold=2.0,
        iterative=True,
    )
    data = make_dataset(X, y)
    state = block.fit(data, p)
    keep = state.arrays["keep"]
    assert 0 < keep.size < 6
    assert {0, 1}.issubset(set(keep.tolist()))
    folds = [
        (
            np.flatnonzero(np.arange(30) % 5 != m),
            np.flatnonzero(np.arange(30) % 5 == m),
        )
        for m in range(5)
    ]
    all_columns = list(range(6))
    final_columns = [int(j) for j in keep]
    all_rmsecv = sk_rmsecv(X, y, all_columns, 1, folds)
    final_rmsecv = sk_rmsecv(X, y, final_columns, 1, folds)
    assert final_rmsecv <= all_rmsecv + 1e-12
    out = block.apply(data, p, state)
    expected_selected = np.zeros(6, dtype=bool)
    expected_selected[keep] = True
    np.testing.assert_array_equal(out["scores"]["selected"], expected_selected)


def test_iterative_search_max_smoke_and_empty_first_test() -> None:
    rng = np.random.default_rng(5)
    X = rng.normal(size=(30, 6))
    y = (3.0 * X[:, 0] - 2.0 * X[:, 1] + 0.05 * rng.normal(size=30))[:, None]
    block = Jackknife()
    state = block.fit(
        make_dataset(X, y),
        params(n_components=2, n_segments=5, t_threshold=2.0, iterative=True),
    )
    keep = state.arrays["keep"]
    assert 0 < keep.size <= 6
    assert isinstance(state.values["n_lv"], int)
    assert 1 <= state.values["n_lv"] <= 2

    with pytest.raises(BlockInputError) as empty:
        block.fit(
            make_dataset(X, y),
            params(
                n_components=1,
                n_components_mode="fixed",
                n_segments=5,
                t_threshold=1e9,
                iterative=True,
            ),
        )
    assert empty.value.code == BLOCK_SELECTION_EMPTY
    assert dict(empty.value.params) == {"port_id": "spectra", "method": "jackknife"}


def test_empty_selection_multi_y_nan_and_axis_errors() -> None:
    X, y = strong_data(15, 6, seed=6)
    block = Jackknife()
    fit_fixed = params(n_components=1, n_components_mode="fixed", n_segments=5, t_threshold=0.0)
    with pytest.raises(BlockInputError) as empty:
        block.fit(
            make_dataset(X, y),
            params(n_components=1, n_components_mode="fixed", n_segments=5, t_threshold=1e9),
        )
    assert empty.value.code == BLOCK_SELECTION_EMPTY
    assert dict(empty.value.params) == {"port_id": "spectra", "method": "jackknife"}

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


def test_no_nan_warnings_on_clean_data() -> None:
    X, y = strong_data(15, 6, seed=7)
    block = Jackknife()
    p = params(n_components=1, n_components_mode="fixed", n_segments=5, t_threshold=2.0)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        state = block.fit(make_dataset(X, y), p)
        block.apply(make_dataset(X, y), p, state)
    assert not [w for w in caught if isinstance(w.message, VibeChemWarning) or "nan" in str(w.message).lower()]  # fmt: skip


def test_block_metadata() -> None:
    meta = Jackknife.metadata()
    assert meta.block_id == "select.jackknife"
    assert meta.block_class == "select"
    assert meta.version == "1.0.0"
    assert meta.icon == "glyph-jackknife"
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
        "t_threshold",
        "iterative",
    ]


def test_iterative_fixed_mode_caps_lv_count_on_small_subsets() -> None:
    X, y = strong_data(30, 12, seed=0)
    p = params(n_components=8, n_components_mode="fixed", iterative=True, t_threshold=3.0)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        state = Jackknife().fit(make_dataset(X, y), p)
    assert state.arrays["keep"].size < 8
    assert cast(int, state.values["n_lv"]) <= state.arrays["keep"].size
    assert any(getattr(w.message, "code", None) == "BLOCK_PLS_COMPONENTS_CAPPED" for w in caught)


def test_iterative_warns_when_kept_variables_fail_the_test() -> None:
    rng = np.random.default_rng(0)
    X = np.cumsum(rng.normal(size=(30, 20)), axis=1)
    y = (X[:, 3] - X[:, 11] + rng.normal(size=30))[:, None]
    p = params(n_components=3, n_components_mode="fixed", iterative=True)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        state = Jackknife().fit(make_dataset(X, y), p)
    failing = int((state.arrays["score"][state.arrays["keep"]] <= 2.0).sum())
    assert failing > 0
    assert [
        cast(VibeChemWarning, w.message).params["count"]
        for w in caught
        if getattr(w.message, "code", None) == "BLOCK_SELECTION_INSIGNIFICANT_KEPT"
    ] == [failing]


def test_constant_column_scores_zero() -> None:
    X, y = strong_data(30, 8, seed=4)
    X[:, 5] = 0.1
    p = params(n_components=2, n_components_mode="fixed", t_threshold=0.0)
    state = Jackknife().fit(make_dataset(X, y), p)
    assert state.arrays["score"][5] == 0.0
    assert 5 not in state.arrays["keep"]
