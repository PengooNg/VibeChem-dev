# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/explore/test_hierarchical.py
"""Tests for ``explore.hierarchical`` (docs/METHODS.md#hierarchical)."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import BLOCK_PARAM_INVALID, parse_params
from vibechem_core.blocks.explore.hierarchical import (
    HierarchicalClustering,
    HierarchicalParams,
    leaves,
    prune,
    top_clusters,
    tree_from_linkage,
)
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import BlockInputError, ParamError
from vibechem_core.testing import assert_close, assert_reference


def make_dataset(X: Any) -> SpectralDataset:
    arr = np.asarray(X, dtype=np.float64)
    n, p = int(arr.shape[0]), int(arr.shape[1])
    return SpectralDataset(
        arr,
        Axis(np.arange(1.0, p + 1.0), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
    )


def run(X: Any, **values: Any) -> dict[str, dict[str, Any]]:
    return HierarchicalClustering().apply(make_dataset(X), parse_params(HierarchicalParams, values))


# Hand-worked 4-point dataset:
# s0=(0,0), s1=(0,2), s2=(10,0), s3=(10,4)
# Pairwise Euclidean: d(0,1)=2, d(2,3)=4, d(0,2)=10, d(0,3)=sqrt(116), d(1,2)=d(1,3)=sqrt(104).
FOUR_POINTS = [[0.0, 0.0], [0.0, 2.0], [10.0, 0.0], [10.0, 4.0]]


@pytest.mark.parametrize(
    ("linkage", "expected_top"),
    [
        ("single", 10.0),
        ("complete", math.sqrt(116.0)),
        ("average", (10.0 + math.sqrt(116.0) + 2.0 * math.sqrt(104.0)) / 4.0),
        # Ward between centroids (0,1) and (10,2), sizes 2 and 2: sqrt(2*2*2/4) * sqrt(10^2 + 1^2)
        ("ward", math.sqrt(202.0)),
    ],
)
def test_linkage_distances_match_hand_calculation(linkage: str, expected_top: float) -> None:
    out = run(FOUR_POINTS, linkage=linkage, metric="euclidean", n_clusters=2)
    dendro = out["dendrogram"]
    clusters = out["clusters"]

    assert_close(dendro["distance"], [2.0, 4.0, expected_top], rtol=1e-10, atol=1e-12)
    assert_reference(
        method=f"Hierarchical clustering ({linkage} merge distance)",
        dataset="hand calculation, 4 points in 2D",
        actual=float(dendro["distance"][-1]),
        expected=expected_top,
        rtol=1e-10,
        atol=1e-12,
        source="hand-calculated Euclidean merge distance, METHODS.md#hierarchical",
    )
    assert list(dendro["merge_id"]) == [4, 5, 6]
    assert list(dendro["count"]) == [2, 2, 4]
    assert list(dendro["range_start"]) == [0, 2, 0]
    assert list(dendro["range_end"]) == [2, 4, 4]

    # {s0, s1} and {s2, s3} form the two clusters, labelled 1 and 2 left-to-right
    labels = clusters["cluster"].tolist()
    assert labels[0] == labels[1]
    assert labels[2] == labels[3]
    assert set(labels) == {1, 2}
    assert sorted(clusters["leaf_order"].tolist()) == [0, 1, 2, 3]


def test_height_cut_and_cityblock_metric() -> None:
    out = run(
        FOUR_POINTS,
        linkage="single",
        metric="cityblock",
        cut_mode="height",
        height=5.0,
    )
    assert_close(out["dendrogram"]["distance"], [2.0, 4.0, 10.0], rtol=1e-10, atol=1e-12)
    labels = out["clusters"]["cluster"].tolist()
    assert labels[0] == labels[1]
    assert labels[2] == labels[3]
    assert set(labels) == {1, 2}

    # Height >= root merges everything into 1 cluster; height = 0 keeps 4 singletons
    one = run(FOUR_POINTS, linkage="single", cut_mode="height", height=20.0)
    assert set(one["clusters"]["cluster"].tolist()) == {1}
    four = run(FOUR_POINTS, linkage="single", cut_mode="height", height=0.0)
    assert len(set(four["clusters"]["cluster"].tolist())) == 4


def test_optimal_leaf_ordering_preserves_valid_linkage_and_clusters() -> None:
    rng = np.random.default_rng(7)
    X = np.vstack([rng.normal(0.0, 0.2, (5, 4)), rng.normal(5.0, 0.2, (5, 4))])
    out = run(X, linkage="average", metric="euclidean", n_clusters=2, optimal_ordering=True)
    labels = out["clusters"]["cluster"].tolist()
    assert len(set(labels[:5])) == 1
    assert len(set(labels[5:])) == 1
    assert labels[0] != labels[5]
    assert sorted(out["clusters"]["leaf_order"].tolist()) == list(range(10))


def test_orange_tree_helpers_prune_and_top_clusters() -> None:
    Z = np.array([[0, 1, 2.0, 2], [2, 3, 4.0, 2], [4, 5, 10.0, 4]], dtype=np.float64)
    tree = tree_from_linkage(Z)
    assert len(top_clusters(tree, 1)) == 1
    assert len(top_clusters(tree, 2)) == 2
    assert len(top_clusters(tree, 4)) == 4
    assert len(top_clusters(tree, 10)) == 4  # stops when all nodes are leaves

    pruned_level = prune(tree, level=1)
    assert len(list(leaves(pruned_level))) == 2
    pruned_cond = prune(tree, condition=lambda n: n.value.height < 5.0)
    assert len(list(leaves(pruned_cond))) == 2

    with pytest.raises(ValueError, match="At least one pruning argument"):
        prune(tree)
    with pytest.raises(ValueError, match="k must be >= 1"):
        top_clusters(tree, 0)


def test_edge_cases_and_errors() -> None:
    # n < 2
    with pytest.raises(ParamError) as exc_small:
        run([[1.0, 2.0]], n_clusters=1)
    assert exc_small.value.code == BLOCK_PARAM_INVALID

    # ward + non-euclidean
    with pytest.raises(ParamError) as exc_ward:
        run(FOUR_POINTS, linkage="ward", metric="cosine")
    assert exc_ward.value.code == BLOCK_PARAM_INVALID
    assert exc_ward.value.params["param_id"] == "metric"

    # n_clusters > n_samples
    with pytest.raises(ParamError) as exc_k:
        run(FOUR_POINTS, n_clusters=5)
    assert exc_k.value.code == BLOCK_PARAM_INVALID

    # NaN in X
    with pytest.raises(BlockInputError) as exc_nan:
        run([[1.0, np.nan], [2.0, 3.0]])
    assert exc_nan.value.code == BLOCK_MISSING_VALUES

    # Constant spectrum with correlation distance; zero spectrum with cosine distance
    with pytest.raises(BlockInputError) as exc_corr:
        run(
            [[1.0, 2.0, 3.0], [0.1, 0.1, 0.1], [1.0, 1.0, 1.0]],
            linkage="average",
            metric="correlation",
            n_clusters=2,
        )
    assert exc_corr.value.code == BLOCK_CONSTANT_SPECTRA
    assert exc_corr.value.params["rows"] == [1, 2]

    with pytest.raises(BlockInputError) as exc_cos:
        run([[0.0, 0.0], [1.0, 2.0]], linkage="average", metric="cosine", n_clusters=2)
    assert exc_cos.value.code == BLOCK_CONSTANT_SPECTRA
    assert exc_cos.value.params["rows"] == [0]
