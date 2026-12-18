# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/explore/test_kmeans.py
"""Tests for ``explore.kmeans`` (docs/METHODS.md#kmeans)."""

from __future__ import annotations

from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import (
    BLOCK_INPUT_AXIS_MISMATCH,
    BLOCK_PARAM_INVALID,
    load_state,
    parse_params,
    save_state,
)
from vibechem_core.blocks.explore.kmeans import KMeans, KMeansParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(X: Any, axis: Any | None = None) -> SpectralDataset:
    arr = np.asarray(X, dtype=np.float64)
    n, p = int(arr.shape[0]), int(arr.shape[1])
    ax = np.arange(1.0, p + 1.0) if axis is None else np.asarray(axis, dtype=np.float64)
    return SpectralDataset(
        arr,
        Axis(ax, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def test_well_separated_clusters_match_hand_calculated_centroids_and_inertia() -> None:
    # Two clusters: { (0,0), (2,0) } -> centroid (1,0), dist=1 each;
    #               { (10,0), (12,0) } -> centroid (11,0), dist=1 each.
    # Total inertia = 1^2 + 1^2 + 1^2 + 1^2 = 4.0.
    train = make_dataset([[0.0, 0.0], [2.0, 0.0], [10.0, 0.0], [12.0, 0.0]])
    params = parse_params(KMeansParams, {"n_clusters": 2, "seed": 42})
    block = KMeans()
    state = block.fit(train, params)
    out = block.apply(train, params, state)

    assert_reference(
        method="k-Means inertia",
        dataset="hand calculation, 2 separated 2D pairs",
        actual=cast(float, state.values["inertia"]),
        expected=4.0,
        rtol=1e-10,
        atol=1e-12,
        source="exact within-cluster sum of squares, METHODS.md#kmeans",
    )
    assert_close(out["distance"], [1.0, 1.0, 1.0, 1.0], rtol=1e-10, atol=1e-12)
    labels = out["cluster"].tolist()
    assert labels[0] == labels[1]
    assert labels[2] == labels[3]
    assert set(labels) == {0, 1}

    # Unseen points assigned to nearest fitted centroid without refitting
    new_pts = make_dataset([[1.5, 0.0], [11.0, 3.0]])
    pred = block.apply(new_pts, params, state)
    assert pred["cluster"][0] == labels[0]
    assert pred["cluster"][1] == labels[2]
    assert_close(pred["distance"], [0.5, 3.0], rtol=1e-10, atol=1e-12)


def test_deterministic_with_same_seed_and_state_round_trips(tmp_path: Path) -> None:
    rng_data = np.random.default_rng(123)
    X = np.vstack(
        [
            rng_data.normal(0.0, 0.5, (12, 6)),
            rng_data.normal(3.0, 0.5, (12, 6)),
            rng_data.normal(-3.0, 0.5, (12, 6)),
        ]
    )
    ds = make_dataset(X)
    params = parse_params(KMeansParams, {"n_clusters": 3, "init": "random", "seed": 7})
    block = KMeans()

    s1 = block.fit(ds, params, rng=np.random.default_rng(99))
    s2 = block.fit(ds, params, rng=np.random.default_rng(99))
    out1 = block.apply(ds, params, s1)
    out2 = block.apply(ds, params, s2)
    np.testing.assert_array_equal(out1["cluster"], out2["cluster"])
    assert_close(out1["distance"], out2["distance"], rtol=1e-12, atol=1e-12)

    save_state(s1, tmp_path / "kmeans")
    loaded = load_state(tmp_path / "kmeans")
    out_loaded = block.apply(ds, params, loaded)
    np.testing.assert_array_equal(out_loaded["cluster"], out1["cluster"])
    assert_close(out_loaded["distance"], out1["distance"], rtol=1e-12, atol=1e-12)


def test_kmeans_edge_cases_and_errors() -> None:
    ds = make_dataset([[0.0, 1.0], [2.0, 3.0]])
    block = KMeans()

    # n_clusters > n_train
    with pytest.raises(ParamError) as exc_k:
        block.fit(ds, parse_params(KMeansParams, {"n_clusters": 3}))
    assert exc_k.value.code == BLOCK_PARAM_INVALID

    # NaN in fit and apply
    with pytest.raises(BlockInputError) as exc_fit:
        block.fit(
            make_dataset([[0.0, np.nan], [1.0, 2.0]]), parse_params(KMeansParams, {"n_clusters": 1})
        )
    assert exc_fit.value.code == BLOCK_MISSING_VALUES

    state = block.fit(ds, parse_params(KMeansParams, {"n_clusters": 1}))
    with pytest.raises(BlockInputError) as exc_apply:
        block.apply(
            make_dataset([[0.0, np.nan]]), parse_params(KMeansParams, {"n_clusters": 1}), state
        )
    assert exc_apply.value.code == BLOCK_MISSING_VALUES

    # Axis mismatch in apply
    with pytest.raises(BlockInputError) as exc_axis:
        block.apply(
            make_dataset([[0.0, 1.0]], axis=[10.0, 20.0]),
            parse_params(KMeansParams, {"n_clusters": 1}),
            state,
        )
    assert exc_axis.value.code == BLOCK_INPUT_AXIS_MISMATCH
