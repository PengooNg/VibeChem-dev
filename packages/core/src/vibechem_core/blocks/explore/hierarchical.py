# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/explore/hierarchical.py
# Ported from biolab/orange3 Orange/clustering/hierarchical.py (Tree, ClusterData,
# SingletonData, tree_from_linkage, postorder, preorder, leaves, prune,
# cluster_depths, top_clusters) at commit 562b03c91319acd75282799edfd33bd01231bef6
# (GPL-3.0+).
# Original copyright: Copyright (c) 2016 Bioinformatics Laboratory, University of
# Ljubljana, Faculty of Computer and Information Science.
# Changes: Orange Table/Distance plumbing replaced by SpectralDataset and SciPy
# pdist/linkage; added typed dataclasses, merge-node id tracking for dendrogram
# tables, and deterministic left-to-right cluster labels.
"""
Block:          Hierarchical clustering with dendrogram data
Class:          explore
Ports:          in  -> spectra    : Spectra
                out -> clusters   : Table
                out -> dendrogram : Table
Reference:      Ward (1963), J. Am. Stat. Assoc. 58(301), 236-244;
                Virtanen et al. (2020), Nat. Methods 17, 261-272 (SciPy)
METHODS:        docs/METHODS.md#hierarchical
Implementation: wraps ``scipy.spatial.distance.pdist`` and
                ``scipy.cluster.hierarchy.linkage`` (with optional
                ``optimal_leaf_ordering``); ports ``Tree``, ``tree_from_linkage``,
                ``prune`` and ``top_clusters`` from Orange3 (THIRD_PARTY.md)
Fitted:         No (agglomerative clustering over the dataset rows)
Reviewer:       Quan

``clusters`` holds ``row_index``, ``sample_id``, 1-based ``cluster`` (ordered
left-to-right on the dendrogram) and 0-based ``leaf_order``. ``dendrogram`` holds
one row per merge step: ``merge_id`` (``n`` ... ``2n - 2``), ``left``, ``right``,
``distance``, ``count``, ``range_start`` and ``range_end``.
"""

from __future__ import annotations

import heapq
from collections import deque
from collections.abc import Callable, Iterator
from dataclasses import dataclass, replace
from typing import Any, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_PARAM_INVALID, Block, Param, port
from vibechem_core.blocks.preprocess import BLOCK_CONSTANT_SPECTRA
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import SpectralDataset
from vibechem_core.errors import BlockInputError, ErrorParam, ParamError

LINKAGES = ("ward", "average", "complete", "single", "weighted")
METRICS = ("euclidean", "correlation", "cosine", "cityblock")
CUT_MODES = ("n_clusters", "height")


@dataclass(frozen=True)
class ClusterData:
    """Internal merge node data on a hierarchical clustering tree."""

    range: tuple[int, int]
    height: float
    node_id: int = -1

    @property
    def first(self) -> int:
        return self.range[0]

    @property
    def last(self) -> int:
        return self.range[1]


@dataclass(frozen=True)
class SingletonData:
    """Leaf node data on a hierarchical clustering tree."""

    range: tuple[int, int]
    height: float
    index: int

    @property
    def first(self) -> int:
        return self.range[0]

    @property
    def last(self) -> int:
        return self.range[1]


@dataclass(frozen=True)
class Tree:
    """Immutable binary tree node representing a hierarchical clustering."""

    value: ClusterData | SingletonData
    branches: tuple[Tree, ...] = ()

    @property
    def is_leaf(self) -> bool:
        return not self.branches

    @property
    def left(self) -> Tree:
        return self.branches[0]

    @property
    def right(self) -> Tree:
        return self.branches[-1]

    def __lt__(self, other: object) -> bool:
        if not isinstance(other, Tree):
            return NotImplemented
        return (self.value.first, self.value.last, self.value.height) < (
            other.value.first,
            other.value.last,
            other.value.height,
        )


def postorder(tree: Tree) -> Iterator[Tree]:
    """Yield nodes of ``tree`` in post-order (children before parent)."""
    stack: deque[Tree] = deque([tree])
    visited: set[Tree] = set()
    while stack:
        current = stack.popleft()
        if current.branches:
            if current in visited:
                yield current
            else:
                stack.appendleft(current)
                stack.extendleft(reversed(current.branches))
                visited.add(current)
        else:
            yield current
            visited.add(current)


def preorder(tree: Tree) -> Iterator[Tree]:
    """Yield nodes of ``tree`` in pre-order (parent before children)."""
    stack: deque[Tree] = deque([tree])
    while stack:
        current = stack.popleft()
        yield current
        if current.branches:
            stack.extendleft(reversed(current.branches))


def leaves(tree: Tree) -> Iterator[Tree]:
    """Yield the leaf nodes of ``tree`` in left-to-right order."""
    return (node for node in postorder(tree) if node.is_leaf)


def cluster_depths(cluster: Tree) -> dict[Tree, int]:
    """Depth of each node from ``cluster`` (root depth 0)."""
    depths: dict[Tree, int] = {cluster: 0}
    for node in preorder(cluster):
        depth = depths[node] + 1
        for child in node.branches:
            depths[child] = depth
    return depths


def tree_from_linkage(Z: NDArray[np.float64]) -> Tree:
    """Build a :class:`Tree` from a SciPy linkage matrix ``Z`` (shape ``(n - 1, 4)``)."""
    from scipy.cluster import hierarchy  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    hierarchy.is_valid_linkage(Z, throw=True, name="linkage")  # pyright: ignore[reportUnknownMemberType]
    n = int(Z.shape[0]) + 1
    nodes: dict[int, Tree] = {}
    for i, (c1, c2, dist, _) in enumerate(Z):
        left_id, right_id = int(c1), int(c2)
        left = (
            Tree(SingletonData(range=(0, 1), height=0.0, index=left_id))
            if left_id < n
            else nodes[left_id]
        )
        right = (
            Tree(SingletonData(range=(0, 1), height=0.0, index=right_id))
            if right_id < n
            else nodes[right_id]
        )
        nodes[n + i] = Tree(
            ClusterData(range=(0, 1), height=float(dist), node_id=n + i), (left, right)
        )

    root = nodes[2 * n - 2]
    rebuilt: dict[Tree, Tree] = {}
    leaf_pos = 0
    for node in postorder(root):
        if node.is_leaf:
            rebuilt[node] = Tree(replace(node.value, range=(leaf_pos, leaf_pos + 1)))
            leaf_pos += 1
        else:
            left_rebuilt = rebuilt[node.left]
            right_rebuilt = rebuilt[node.right]
            span = (left_rebuilt.value.first, right_rebuilt.value.last)
            rebuilt[node] = Tree(replace(node.value, range=span), (left_rebuilt, right_rebuilt))
    return rebuilt[root]


def prune(
    cluster: Tree,
    *,
    level: int | None = None,
    height: float | None = None,
    condition: Callable[[Tree], bool] | None = None,
) -> Tree:
    """Prune ``cluster`` by depth ``level``, merge ``height`` (<=), or predicate ``condition``."""
    if level is None and height is None and condition is None:
        raise ValueError("At least one pruning argument (level, height, condition) is required")
    depths = cluster_depths(cluster) if level is not None else {}

    def should_prune(node: Tree) -> bool:
        if level is not None and depths[node] >= level:
            return True
        if height is not None and node.value.height <= height:
            return True
        return condition is not None and condition(node)

    pruned: dict[Tree, Tree] = {}
    for node in postorder(cluster):
        if should_prune(node):
            pruned[node] = node if node.is_leaf else Tree(node.value, ())
        else:
            pruned[node] = Tree(node.value, tuple(pruned[ch] for ch in node.branches))
    return pruned[cluster]


def top_clusters(tree: Tree, k: int) -> list[Tree]:
    """Return the ``k`` topmost clusters of ``tree`` (splitting highest merge first)."""
    if k < 1:
        raise ValueError(f"k must be >= 1, got {k}")

    def item(node: Tree) -> tuple[bool, float, int, Tree]:
        # Negated height pops the tallest merge; first leaf index breaks height ties deterministically.
        return (node.is_leaf, -node.value.height, node.value.first, node)

    heap: list[tuple[bool, float, int, Tree]] = [item(tree)]
    while len(heap) < k:
        _, _, _, node = heap[0]
        if node.is_leaf:
            break
        heapq.heappop(heap)
        heapq.heappush(heap, item(node.left))
        heapq.heappush(heap, item(node.right))
    return [entry[3] for entry in heap]


@dataclass(frozen=True)
class HierarchicalParams:
    linkage: str = Param("ward", choices=LINKAGES, essential=True, control="segmented")
    metric: str = Param("euclidean", choices=METRICS, essential=True, control="segmented")
    cut_mode: str = Param("n_clusters", choices=CUT_MODES, essential=True, control="segmented")
    n_clusters: int = Param(
        3, min=1, visible_if=("cut_mode", ("n_clusters",)), essential=True, control="slider"
    )
    height: float = Param(
        0.0, min=0.0, visible_if=("cut_mode", ("height",)), essential=True, control="slider"
    )
    optimal_ordering: bool = Param(False, advanced=True)


def _param_invalid(param_id: str, constraint: str) -> ParamError:
    return ParamError(
        BLOCK_PARAM_INVALID,
        {"param_id": param_id, "reason": "constraint", "constraint": constraint},
    )


def _undefined_metric_rows(X: NDArray[np.float64], metric: str) -> list[ErrorParam]:
    """Rows that make ``correlation`` (constant) or ``cosine`` (zero-norm) distances NaN."""
    if metric == "correlation":
        bad = np.flatnonzero(np.ptp(X, axis=1) == 0.0)  # a rounded mean leaves an SD > 0
    elif metric == "cosine":
        bad = np.flatnonzero(np.linalg.norm(X, axis=1) == 0.0)
    else:
        bad = np.array([], dtype=np.intp)
    return [int(i) for i in bad]


class HierarchicalClustering(Block):
    block_id = "explore.hierarchical"
    version = "1.0.1"  # refuses constant spectra whatever the rounding
    icon = "glyph-hierarchical"
    references = ("ward1963hierarchical", "virtanen2020scipy")
    fitted = False
    cost = "heavy"
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("clusters", "Table"), port("dendrogram", "Table"))
    params_type = HierarchicalParams
    implementation = ("scipy", "scipy.cluster.hierarchy.linkage")

    def apply(
        self, spectra: SpectralDataset, params: HierarchicalParams
    ) -> dict[str, dict[str, NDArray[Any]]]:
        from scipy.cluster import hierarchy  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]
        from scipy.spatial.distance import pdist  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

        X = spectra.X
        if np.isnan(X).any():
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
        n = spectra.n_samples

        # Step 1: Check sample count, linkage/metric compatibility and cluster count
        if n < 2:
            raise _param_invalid("n_clusters", "n_samples >= 2")
        if params.linkage == "ward" and params.metric != "euclidean":
            raise _param_invalid("metric", "ward linkage requires euclidean metric")
        if params.cut_mode == "n_clusters" and params.n_clusters > n:
            raise _param_invalid("n_clusters", f"n_clusters <= {n}")

        # Step 2: Condensed pairwise distances; reject constant/zero spectra when metric is undefined
        bad_rows = _undefined_metric_rows(X, params.metric)
        if bad_rows:
            raise BlockInputError(BLOCK_CONSTANT_SPECTRA, {"rows": bad_rows})
        distances: NDArray[np.float64] = np.asarray(
            cast(Any, pdist)(X, metric=params.metric), dtype=np.float64
        )
        if not np.all(np.isfinite(distances)):
            raise BlockInputError(BLOCK_CONSTANT_SPECTRA, {"rows": list(range(n))})

        # Step 3: Agglomerative linkage matrix Z (with optional Bar-Joseph optimal leaf ordering)
        Z: NDArray[np.float64] = np.asarray(
            cast(Any, hierarchy).linkage(
                distances,
                method=params.linkage,
                optimal_ordering=params.optimal_ordering,
            ),
            dtype=np.float64,
        )

        # Step 4: Build the dendrogram tree (Orange3) to extract leaf order and merge spans
        tree = tree_from_linkage(Z)
        ordered_samples = [
            node.value.index for node in leaves(tree) if isinstance(node.value, SingletonData)
        ]
        leaf_order = np.empty(n, dtype=np.int64)
        for pos, sample_idx in enumerate(ordered_samples):
            leaf_order[sample_idx] = pos

        node_ranges: dict[int, tuple[int, int]] = {}
        for node in preorder(tree):
            if isinstance(node.value, ClusterData):
                node_ranges[node.value.node_id] = node.value.range

        # Step 5: Cut the tree via top_clusters or height pruning; label 1..k left-to-right
        if params.cut_mode == "n_clusters":
            cut_nodes = sorted(top_clusters(tree, params.n_clusters), key=lambda c: c.value.first)
        else:
            cut_nodes = list(leaves(prune(tree, height=params.height)))

        cluster_labels = np.empty(n, dtype=np.int64)
        for label, node in enumerate(cut_nodes, start=1):
            for sample_idx in ordered_samples[node.value.first : node.value.last]:
                cluster_labels[sample_idx] = label

        # Step 6: Assemble clusters Table and dendrogram Table
        n_merges = int(Z.shape[0])
        merge_ids = np.arange(n, n + n_merges, dtype=np.int64)
        range_start = np.array([node_ranges[int(mid)][0] for mid in merge_ids], dtype=np.int64)
        range_end = np.array([node_ranges[int(mid)][1] for mid in merge_ids], dtype=np.int64)

        clusters_table: dict[str, NDArray[Any]] = {
            "row_index": spectra.row_index,
            "sample_id": np.array(spectra.sample_ids, dtype=np.str_),
            "cluster": cluster_labels,
            "leaf_order": leaf_order,
        }
        dendrogram_table: dict[str, NDArray[Any]] = {
            "merge_id": merge_ids,
            "left": Z[:, 0].astype(np.int64),
            "right": Z[:, 1].astype(np.int64),
            "distance": Z[:, 2].astype(np.float64),
            "count": Z[:, 3].astype(np.int64),
            "range_start": range_start,
            "range_end": range_end,
        }
        return {"clusters": clusters_table, "dendrogram": dendrogram_table}
