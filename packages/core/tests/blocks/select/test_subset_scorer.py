# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/select/test_subset_scorer.py
"""Tests for the shared fixed-segment scorer (docs/METHODS.md#subset-scorer)."""

from __future__ import annotations

import warnings
from typing import Any

import numpy as np
import pytest
from sklearn.cross_decomposition import PLSRegression  # pyright: ignore[reportMissingTypeStubs, reportUnknownVariableType]

from vibechem_core.block import BLOCK_PARAM_INVALID
from vibechem_core.blocks.model.pls import BLOCK_PLS_COMPONENTS_CAPPED
from vibechem_core.blocks.select._base import SubsetScorer
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import ParamError, VibeChemWarning
from vibechem_core.testing import assert_close


def make_dataset(X: Any, y: Any, group_ids: list[str] | None = None) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    y2 = np.asarray(y, dtype=np.float64).reshape(len(x), -1)
    n, p = int(x.shape[0]), int(x.shape[1])
    k = y2.shape[1]
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        group_ids=group_ids,
        y=y2,
        y_columns=[f"c{j}" for j in range(k)],
        y_units=["%"] * k,
    )


def random_data(n: int, p: int, k: int, seed: int) -> tuple[Any, Any]:
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, p))
    Y = X[:, :3] @ rng.normal(size=(3, k)) + 0.1 * rng.normal(size=(n, k))
    return X, Y


def fold_segments(units: Any, n_segments: int) -> list[tuple[list[int], list[int]]]:
    unique = list(dict.fromkeys(np.asarray(units).tolist()))
    unit_number = {u: i for i, u in enumerate(unique)}
    unit_segment = np.array([unit_number[u] for u in np.asarray(units).tolist()]) % min(
        n_segments, len(unique)
    )
    return [
        (
            np.flatnonzero(unit_segment != m).tolist(),
            np.flatnonzero(unit_segment == m).tolist(),
        )
        for m in range(min(n_segments, len(unique)))
    ]


def independent_rmsecv(
    X: Any,
    Y: Any,
    segments: list[tuple[list[int], list[int]]],
    columns: list[int],
    K: int,
) -> Any:
    total = np.zeros(K)
    count = 0
    for train, val in segments:
        for a in range(1, K + 1):
            sk: Any = PLSRegression(n_components=a, scale=False, max_iter=10_000, tol=1e-20)
            sk.fit(X[train][:, columns], Y[train])
            pred = np.asarray(sk.predict(X[val][:, columns]), dtype=np.float64).reshape(
                len(val), Y.shape[1]
            )
            total[a - 1] += float(((pred - Y[val]) ** 2).sum())
        count += int(Y[val].size)
    return np.sqrt(total / count)


def test_fixed_segments_match_independent_scikit_learn_folds() -> None:
    X, Y = random_data(12, 4, 1, seed=1)
    data = make_dataset(X, Y)
    scorer = SubsetScorer(data, 3, 2, "search_max")
    rmsecv, n_lv = scorer.score([0, 1, 2, 3])
    segments = fold_segments(np.arange(12), 3)
    expected = independent_rmsecv(X, Y, segments, [0, 1, 2, 3], 2)
    assert_close(rmsecv, expected[n_lv - 1], rtol=1e-10, atol=1e-12, name="search_max")
    assert n_lv == int(np.argmin(expected)) + 1


def test_fixed_mode_uses_n_components_directly() -> None:
    X, Y = random_data(12, 4, 1, seed=2)
    data = make_dataset(X, Y)
    scorer = SubsetScorer(data, 3, 2, "fixed")
    rmsecv, n_lv = scorer.score([0, 2])
    segments = fold_segments(np.arange(12), 3)
    expected = independent_rmsecv(X, Y, segments, [0, 2], 2)
    assert n_lv == 2
    assert_close(rmsecv, expected[1], rtol=1e-10, atol=1e-12, name="fixed")


def test_grouped_units_go_to_segments_in_first_appearance_order() -> None:
    X, Y = random_data(12, 3, 1, seed=3)
    # First-appearance order of the groups is g3, g1, g2, g4, g5, g7 (not sorted labels).
    groups = ["g3", "g1", "g2", "g3", "g1", "g2", "g4", "g4", "g5", "g5", "g7", "g7"]
    data = make_dataset(X, Y, group_ids=groups)
    for n_segments, label in ((3, "3 segments"), (10, "leave-one-group-out")):
        scorer = SubsetScorer(data, n_segments, 2, "search_max")
        rmsecv, n_lv = scorer.score([0, 1, 2])
        segments = fold_segments(groups, n_segments)
        curve = independent_rmsecv(X, Y, segments, [0, 1, 2], 2)
        assert n_lv == int(np.argmin(curve)) + 1
        assert_close(rmsecv, curve[n_lv - 1], rtol=1e-10, atol=1e-12, name=label)


def test_fewer_than_two_units_and_too_few_training_rows() -> None:
    X, Y = random_data(1, 3, 1, seed=4)
    with pytest.raises(ParamError) as one_unit:
        SubsetScorer(make_dataset(X, Y), 2, 1, "search_max")
    assert one_unit.value.code == BLOCK_PARAM_INVALID
    assert one_unit.value.params == {
        "param_id": "n_segments",
        "reason": "constraint",
        "constraint": "n_train >= 2",
    }

    X3, Y3 = random_data(3, 3, 1, seed=5)
    with pytest.raises(ParamError) as one_group:
        SubsetScorer(make_dataset(X3, Y3, group_ids=["g", "g", "g"]), 2, 1, "search_max")
    assert one_group.value.params["param_id"] == "n_segments"

    X2, Y2 = random_data(2, 3, 1, seed=6)
    scorer = SubsetScorer(make_dataset(X2, Y2), 2, 1, "search_max")
    with pytest.raises(ParamError) as bound:
        scorer.score([0, 1])
    assert bound.value.code == BLOCK_PARAM_INVALID
    assert bound.value.params == {
        "param_id": "n_components",
        "reason": "constraint",
        "constraint": "n_train >= 2",
    }


def test_fixed_mode_above_bound_raises_pls_error() -> None:
    X, Y = random_data(12, 4, 1, seed=7)
    scorer = SubsetScorer(make_dataset(X, Y), 3, 5, "fixed")
    with pytest.raises(ParamError) as error:
        scorer.score([0, 1, 2, 3])
    assert error.value.code == BLOCK_PARAM_INVALID
    assert error.value.params["param_id"] == "n_components"
    assert error.value.params["constraint"] == "1 <= n_components <= 4"


def test_search_max_caps_once_and_suppresses_mlr_only() -> None:
    X, Y = random_data(12, 4, 1, seed=8)
    scorer = SubsetScorer(make_dataset(X, Y), 3, 10, "search_max")
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        rmsecv, n_lv = scorer.score([0, 1, 2, 3])
        scorer.score([0, 1, 2, 3])
    codes = [
        (w.message.code, w.message.params) for w in caught if isinstance(w.message, VibeChemWarning)
    ]
    assert codes == [(BLOCK_PLS_COMPONENTS_CAPPED, {"from": 10, "to": 4})]
    assert n_lv <= 4
    assert np.isfinite(rmsecv)

    # K = bound would warn BLOCK_PLS_EQUIVALENT_MLR in its internal fits; it is dropped.
    at_bound = SubsetScorer(make_dataset(X, Y), 3, 4, "search_max")
    with warnings.catch_warnings(record=True) as none:
        warnings.simplefilter("always")
        _, chosen = at_bound.score([0, 1, 2, 3])
    assert not [w for w in none if isinstance(w.message, VibeChemWarning)]
    assert chosen <= 4


def test_warn_narrow_false_warns_only_when_training_size_limits_the_lv_count() -> None:
    X, Y = random_data(12, 8, 1, seed=9)
    data = make_dataset(X, Y)
    # n_segments = 3 leaves 8 training rows per fold, so min_train_size - 1 = 7.
    narrow = SubsetScorer(data, 3, 4, "search_max", warn_narrow=False)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        rmsecv, n_lv = narrow.score([0, 2])
    assert not [w for w in caught if isinstance(w.message, VibeChemWarning)]
    assert n_lv <= 2
    assert np.isfinite(rmsecv)

    limited = SubsetScorer(data, 3, 10, "search_max", warn_narrow=False)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        _, n_lv = limited.score([0, 1, 2, 3, 4, 5, 6, 7])
    codes = [
        (w.message.code, w.message.params) for w in caught if isinstance(w.message, VibeChemWarning)
    ]
    assert codes == [(BLOCK_PLS_COMPONENTS_CAPPED, {"from": 10, "to": 7})]
    assert n_lv <= 7

    default = SubsetScorer(data, 3, 4, "search_max")
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        _, n_lv = default.score([0, 2])
    codes = [
        (w.message.code, w.message.params) for w in caught if isinstance(w.message, VibeChemWarning)
    ]
    assert codes == [(BLOCK_PLS_COMPONENTS_CAPPED, {"from": 4, "to": 2})]
    assert n_lv <= 2
