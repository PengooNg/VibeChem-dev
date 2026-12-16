# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/estimates.py
"""Per-node compute-time estimates (``est_s``) from dataset shapes (DATA_MODEL.md §2.6, §8.2).

Reads only dataset metadata (``state.json``, never ``.npy`` arrays) and propagates
``(n_samples, n_variables)`` along the DAG in topological order. Disconnected nodes,
unknown datasets, unknown blocks and cyclic subgraphs yield ``None`` (never an error).
A ``light`` block whose estimate exceeds :data:`AUTO_RUN_HEAVY_THRESHOLD_S` (2 s) is
treated as heavy by the auto-run lane.
"""

from __future__ import annotations

import logging
import math
from collections import deque
from collections.abc import Mapping
from pathlib import Path
from typing import Any, cast

from vibechem_core.registry import Registry
from vibechem_engine.formats import PipelineFile, ProjectFile
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.project.datasets import dataset_info

__all__ = ["AUTO_RUN_HEAVY_THRESHOLD_S", "estimate_pipeline"]

_log = logging.getLogger(__name__)

AUTO_RUN_HEAVY_THRESHOLD_S = 2.0
"""Light blocks estimated above this duration count as heavy for auto-run (§2.6)."""

# Empirical single-core seconds-per-unit coefficients; coarse by design (shortcut: refine
# from T2.12 benchmarks when real timing telemetry exists).
_PREPROCESS_FAST = 5e-9  # s / (n * p): SNV, cut, scaling, MSC
_PREPROCESS_MED = 2e-8  # s / (n * p): Savitzky-Golay, polynomial detrend
_SPLIT_LINEAR = 1e-6  # s / n: random split, fold generators
_SPLIT_QUADRATIC = 2e-10  # s / (n^2 * p): Kennard-Stone, SPXY
_PLS_COEFF = 5e-8  # s / (n * p * n_components)


def _int_param(params: Mapping[str, Any], key: str, default: int) -> int:
    value = params.get(key, default)
    if type(value) is int and value > 0:
        return value
    return default


def _search_candidates(params: Mapping[str, Any]) -> int:
    raw = params.get("search_space")
    if not isinstance(raw, list) or not raw:
        return 1
    total = 1
    for slot in cast(list[object], raw):
        if not isinstance(slot, list) or not slot:
            return 1
        total *= len(cast(list[object], slot))
        if total > 1000:
            return 1000
    return total


def _fold_count(block_id: str, params: Mapping[str, Any], n_samples: int) -> int | None:
    if block_id in (
        "validate.kfold",
        "validate.venetian_blinds",
        "validate.contiguous_blocks",
        "validate.group_kfold",
    ):
        return _int_param(params, "k", 5)
    if block_id == "validate.repeated_kfold":
        return _int_param(params, "k", 5) * _int_param(params, "n_repeats", 3)
    if block_id == "validate.monte_carlo":
        return _int_param(params, "n_splits", 20)
    if block_id == "validate.loo":
        return max(1, n_samples)
    return None


def _topo_order(doc: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Nodes in topological order; nodes inside or downstream of a cycle are omitted."""
    nodes = {n["node_id"]: n for n in doc["nodes"]}
    indeg: dict[str, int] = dict.fromkeys(nodes, 0)
    children: dict[str, list[str]] = {nid: [] for nid in nodes}
    for edge in doc["edges"]:
        src, dst = edge["from_node"], edge["to_node"]
        if src in nodes and dst in nodes:
            children[src].append(dst)
            indeg[dst] += 1
    ready = deque(nid for nid, deg in indeg.items() if deg == 0)
    order: list[dict[str, Any]] = []
    while ready:
        nid = ready.popleft()
        order.append(nodes[nid])
        for child in children[nid]:
            indeg[child] -= 1
            if indeg[child] == 0:
                ready.append(child)
    return order


def _dataset_shape(path: Path, project: ProjectFile, dataset_id: object) -> tuple[int, int] | None:
    if not isinstance(dataset_id, str) or dataset_id not in project.datasets:
        return None
    try:
        info = dataset_info(path, dataset_id)
        return int(info["n_samples"]), int(info["n_variables"])
    except (OSError, KeyError, TypeError, ValueError):
        _log.warning("estimates: cannot read dataset %s metadata", dataset_id, exc_info=True)
        return None


def _estimate_node(
    block_id: str,
    params: Mapping[str, Any],
    shape: tuple[int, int] | None,
    upstream_model_s: float | None,
    upstream_folds: int | None,
) -> float | None:
    if shape is None:
        return None
    n, p = shape
    if n <= 0 or p <= 0:
        return 0.0
    if block_id == DATASET_BLOCK:
        return 0.0
    if block_id in ("preprocess.savgol", "preprocess.detrend"):
        return round(n * p * _PREPROCESS_MED, 4)
    if block_id.startswith("preprocess."):
        return round(n * p * _PREPROCESS_FAST, 4)
    if block_id in ("split.kennard_stone", "split.spxy", "split.duplex"):
        return round(n * n * p * _SPLIT_QUADRATIC, 4)
    if (
        block_id in ("split.random", "split.by_group", "split.by_column")
        or _fold_count(block_id, params, n) is not None
    ):
        return round(n * _SPLIT_LINEAR, 4)
    if block_id == "validate.test_set":
        return round(n * p * _PREPROCESS_FAST, 4)
    if block_id in ("model.pls", "model.plsda", "model.pcr"):
        n_comp = min(_int_param(params, "n_components", 20), max(1, min(n - 1, p)))
        return round(n * p * n_comp * _PLS_COEFF, 4)
    if block_id in ("model.mlr", "model.ridge", "model.lasso", "model.elastic_net"):
        n_comp = min(n - 1, p)
        return round(n * p * n_comp * _PLS_COEFF, 4)
    if block_id == "validate.cv":
        folds = upstream_folds or 5
        base = upstream_model_s if upstream_model_s is not None else n * p * 10 * _PLS_COEFF
        return round(folds * base, 4)
    if block_id == "validate.grid_search":
        folds = upstream_folds or 5
        candidates = _search_candidates(params)
        base = upstream_model_s if upstream_model_s is not None else n * p * 10 * _PLS_COEFF
        return round(candidates * folds * base, 4)
    if block_id == "validate.nested_cv":
        outer = upstream_folds or 5
        inner_ref = params.get("inner_folds")
        inner = 5
        if isinstance(inner_ref, Mapping):
            ref_map = cast(Mapping[str, Any], inner_ref)
            raw_inner_params = ref_map.get("params")
            inner_params: Mapping[str, Any] = (
                cast(Mapping[str, Any], raw_inner_params)
                if isinstance(raw_inner_params, Mapping)
                else {}
            )
            inner = _fold_count(str(ref_map.get("block_id", "")), inner_params, n) or 5
        candidates = _search_candidates(params)
        base = upstream_model_s if upstream_model_s is not None else n * p * 10 * _PLS_COEFF
        return round(outer * inner * candidates * base, 4)
    return None


def estimate_pipeline(
    path: Path,
    project: ProjectFile,
    pipeline: PipelineFile | Mapping[str, Any],
    registry: Registry,
) -> dict[str, float | None]:
    """Return ``{node_id: est_s | None}`` for every node in ``pipeline``."""
    doc = pipeline.model_dump(mode="json") if isinstance(pipeline, PipelineFile) else pipeline
    estimates: dict[str, float | None] = {n["node_id"]: None for n in doc["nodes"]}
    incoming: dict[str, list[dict[str, Any]]] = {n["node_id"]: [] for n in doc["nodes"]}
    for edge in doc["edges"]:
        if edge["to_node"] in incoming:
            incoming[edge["to_node"]].append(edge)

    shapes: dict[str, tuple[int, int] | None] = {}
    folds_of: dict[str, int | None] = {}

    for node in _topo_order(doc):
        nid = str(node["node_id"])
        bid = str(node["block_id"])
        raw_params = node.get("params")
        params: Mapping[str, Any] = (
            cast(Mapping[str, Any], raw_params) if isinstance(raw_params, Mapping) else {}
        )
        if bid not in registry:
            shapes[nid] = None
            continue
        if bid == DATASET_BLOCK:
            shape = _dataset_shape(path, project, params.get("dataset_id"))
            shapes[nid] = shape
            estimates[nid] = 0.0 if shape is not None else None
            continue

        # Propagate shape, model estimate, and fold count from upstream edges.
        in_edges = incoming[nid]
        shape = next(
            (shapes.get(e["from_node"]) for e in in_edges if shapes.get(e["from_node"])), None
        )
        upstream_model_s = next(
            (estimates.get(e["from_node"]) for e in in_edges if e["to_port"] == "model"),
            None,
        )
        upstream_folds = next(
            (folds_of.get(e["from_node"]) for e in in_edges if e["to_port"] == "folds"),
            None,
        )
        shapes[nid] = shape
        if shape is not None:
            folds_of[nid] = _fold_count(bid, params, shape[0])
        est = _estimate_node(bid, params, shape, upstream_model_s, upstream_folds)
        estimates[nid] = est if est is not None and math.isfinite(est) else None

    return estimates
