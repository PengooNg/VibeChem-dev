# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/estimates.py
"""Per-node compute-time estimates (``est_s``) from dataset shapes (DATA_MODEL.md §2.6, §8.2)
and the fixed limits that say whether a node may run by itself (plan_phase7.md §6.6).

Reads only dataset metadata (``state.json``, never ``.npy`` arrays) and propagates
``(n_samples, n_variables)`` along the DAG in topological order; a named output of a
dataset has its own ``n_variables``, and a node with several inputs takes the largest.
Disconnected nodes,
unknown datasets, unknown blocks and cyclic subgraphs yield ``None`` (never an error).
A ``light`` block whose estimate exceeds :data:`AUTO_RUN_HEAVY_THRESHOLD_S` (2 s) is
treated as heavy by the auto-run lane.

:func:`pipeline_limits` answers the same question without a clock: it counts fits and values
with the table of :mod:`.limits` and says why a node waits. A ``validate.validation`` node
counts every test, times the combinations of the executable groups and ``try`` values on the
way to each model (ADR-013).
"""

from __future__ import annotations

import logging
import math
from collections import deque
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, cast

import psutil

from vibechem_core.blocks.data.dataset import DATASET_PORT
from vibechem_core.blocks.validate import ValidationTest, parse_tests
from vibechem_core.blocks.validate.permutation import PermutationParams
from vibechem_core.blocks.validate.validation import DEFAULT_TESTS, FOLD_BLOCKS
from vibechem_core.errors import ParamError
from vibechem_core.registry import Registry
from vibechem_engine.api.limits import (
    LIMITS,
    MEDIUM_VALUES_LIMIT,
    PRESETS,
    Preset,
    block_fits,
    block_weight,
    fold_count,
    int_param,
    needed_memory,
)
from vibechem_engine.compiler.combinations import CandidateChain, expand_path
from vibechem_engine.formats import PipelineFile, ProjectFile
from vibechem_engine.graph import MAX_COMBINATIONS, SearchGraph, known_metas
from vibechem_engine.graph.groups import VALIDATION_BLOCK
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.project.datasets import dataset_info

__all__ = [
    "AUTO_RUN_HEAVY_THRESHOLD_S",
    "NodeLimits",
    "WaitReason",
    "estimate_pipeline",
    "fold_count",
    "pipeline_limits",
]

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


_fold_count = fold_count  # the name runs.py imports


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


type _Shape = tuple[int, int]


def _dataset_shapes(path: Path, project: ProjectFile, dataset_id: object) -> dict[str, _Shape]:
    """Shape of each output by port id, ``spectra`` being the first; empty when not known."""
    if not isinstance(dataset_id, str) or dataset_id not in project.datasets:
        return {}
    try:
        info = dataset_info(path, dataset_id)
        n = int(info["n_samples"])
        shapes = {str(o["port_id"]): (n, int(o["n_variables"])) for o in info["outputs"]}
        return {DATASET_PORT: (n, int(info["n_variables"])), **shapes}
    except (OSError, KeyError, TypeError, ValueError):
        _log.warning("estimates: cannot read dataset %s metadata", dataset_id, exc_info=True)
        return {}


def _largest(shapes: Iterable[_Shape | None]) -> _Shape | None:
    """The shape with the most variables (the first of equals)."""
    return max((s for s in shapes if s is not None), key=lambda s: s[1], default=None)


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
        or fold_count(block_id, params, n) is not None
    ):
        return round(n * _SPLIT_LINEAR, 4)
    if block_id == "validate.test_set":
        return round(n * p * _PREPROCESS_FAST, 4)
    if block_id in ("model.pls", "model.plsda", "model.pcr"):
        n_comp = min(int_param(params, "n_components", 20), max(1, min(n - 1, p)))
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
            inner = fold_count(str(ref_map.get("block_id", "")), inner_params, n) or 5
        candidates = _search_candidates(params)
        base = upstream_model_s if upstream_model_s is not None else n * p * 10 * _PLS_COEFF
        return round(outer * inner * candidates * base, 4)
    return None


@dataclass(frozen=True, slots=True)
class _Visit:
    """One node of a known block with what its parents pass on."""

    node_id: str
    block_id: str
    params: Mapping[str, Any]
    in_edges: list[dict[str, Any]]
    shape: tuple[int, int] | None
    upstream_folds: int | None

    def source(self, port_id: str) -> str | None:
        """Node wired to input ``port_id``."""
        return next((e["from_node"] for e in self.in_edges if e["to_port"] == port_id), None)


def _visits(
    path: Path, project: ProjectFile, doc: Mapping[str, Any], registry: Registry
) -> Iterator[_Visit]:
    """Nodes of known blocks in topological order, with shapes and fold counts passed down."""
    incoming: dict[str, list[dict[str, Any]]] = {n["node_id"]: [] for n in doc["nodes"]}
    for edge in doc["edges"]:
        if edge["to_node"] in incoming:
            incoming[edge["to_node"]].append(edge)
    shapes: dict[str, _Shape | None] = {}
    output_shapes: dict[tuple[str, str], _Shape] = {}  # of data nodes, by port
    folds_of: dict[str, int | None] = {}
    for node in _topo_order(doc):
        nid, bid = str(node["node_id"]), str(node["block_id"])
        if bid not in registry:
            continue
        raw_params = node.get("params")
        params: Mapping[str, Any] = (
            cast(Mapping[str, Any], raw_params) if isinstance(raw_params, Mapping) else {}
        )
        in_edges = incoming[nid]
        if bid == DATASET_BLOCK:
            found = _dataset_shapes(path, project, params.get("dataset_id"))
            output_shapes |= {(nid, port_id): s for port_id, s in found.items()}
            shape = _largest(found.values())
        else:
            shape = _largest(
                output_shapes.get((e["from_node"], e["from_port"]), shapes.get(e["from_node"]))
                for e in in_edges
            )
        shapes[nid] = shape
        if shape is not None:
            folds_of[nid] = fold_count(bid, params, shape[0])
        folds = next((folds_of.get(e["from_node"]) for e in in_edges if e["to_port"] == "folds"), None)  # fmt: skip
        yield _Visit(nid, bid, params, in_edges, shape, folds)


def _document(
    pipeline: PipelineFile | Mapping[str, Any], registry: Registry
) -> tuple[Mapping[str, Any], SearchGraph | None]:
    """The pipeline with every member of an executable group wired to what feeds the group,
    and its groups; ``None`` for a malformed document (``validate`` reports it)."""
    doc = pipeline.model_dump(mode="json") if isinstance(pipeline, PipelineFile) else pipeline
    try:
        search = SearchGraph(doc, known_metas(doc, registry), registry)
    except ValueError:
        return doc, None
    return {**doc, "edges": search.fed_edges()}, search


# ---- Validation: tests x combinations ----------------------------------------------------


def _test_folds(test: ValidationTest, n: int) -> int | None:
    """Folds of a fold test; ``None`` when only the data tells (``from_column``)."""
    block = FOLD_BLOCKS.get(test.type)
    return None if block is None else fold_count(block.block_id, test.params, n)


def _test_fits(test: ValidationTest, n: int, combinations: int) -> tuple[int, str] | None:
    """Fits of one test on one model, and the block whose fit limit applies to such a test."""
    single = "validate.cv" if combinations == 1 else "validate.grid_search"
    if test.type == "permutation":
        folds = _test_folds(test.folds, n)
        rounds = int_param(test.params, "n_permutations", PermutationParams().n_permutations)
        return None if folds is None else (folds * rounds * combinations + 1, "validate.permutation")  # fmt: skip
    inner = None if test.inner is None else _test_folds(test.inner, n)
    if test.type == "test_set":  # one training part: only the inner test repeats fits on it
        folds = 1 if test.inner is None else inner
        return None if folds is None else (folds * combinations + 1, single)
    folds = _test_folds(test, n)
    if folds is None or (test.inner is not None and inner is None):
        return None
    if inner is None:
        return folds * combinations + 1, single
    return (folds + 1) * (inner * combinations + 1), "validate.nested_cv"


@dataclass(frozen=True, slots=True)
class _ValidationWork:
    fits: int
    weighted_fits: float
    limited_by: str  # the block whose fit limit applies: that of the test with the most fits


def _validation_work(
    search: SearchGraph, node_id: str, shape: _Shape, registry: Registry
) -> _ValidationWork | None:
    """Fits of a Validation node: the sum over its tests and its models. ``None`` when they
    cannot be counted; ``ParamError`` for invalid tests or parameters."""
    n, p = shape
    node = search.nodes[node_id]
    in_params = node.values.get("tests", DEFAULT_TESTS)
    tests = parse_tests(in_params if node.tests is None else node.tests)

    def weight(chain: CandidateChain) -> float:
        return sum(block_weight(registry, s.block_id, s.params, n, p) for s in chain.steps)

    total, weighted, largest = 0, 0.0, (0, "")
    for target in search.targets(node_id):
        path = search.path(target)
        if path is None:
            return None
        count, mean_weight = search.path_size(path), 1.0
        if count <= MAX_COMBINATIONS:  # above it the pipeline is refused: the count is enough
            chains = expand_path(search, path)
            count, mean_weight = len(chains), sum(map(weight, chains)) / len(chains)
        for test in tests:
            found = _test_fits(test, n, count)
            if found is None:
                return None
            total += found[0]
            weighted += found[0] * mean_weight
            largest = max(largest, found)
    return _ValidationWork(total, weighted, largest[1]) if total else None


def estimate_pipeline(
    path: Path,
    project: ProjectFile,
    pipeline: PipelineFile | Mapping[str, Any],
    registry: Registry,
) -> dict[str, float | None]:
    """Return ``{node_id: est_s | None}`` for every node in ``pipeline``."""
    doc, search = _document(pipeline, registry)
    estimates: dict[str, float | None] = {n["node_id"]: None for n in doc["nodes"]}
    for v in _visits(path, project, doc, registry):
        model = v.source("model")
        upstream_model_s = None if model is None else estimates.get(model)
        if v.block_id != VALIDATION_BLOCK:
            est = _estimate_node(v.block_id, v.params, v.shape, upstream_model_s, v.upstream_folds)
        elif search is None or v.shape is None or upstream_model_s is None:
            est = None
        else:
            try:
                work = _validation_work(search, v.node_id, v.shape, registry)
            except ParamError:
                work = None
            est = None if work is None else round(work.fits * upstream_model_s, 4)
        estimates[v.node_id] = est if est is not None and math.isfinite(est) else None
    return estimates


type WaitReason = Literal["fits", "values", "memory", "unknown"]


@dataclass(frozen=True, slots=True)
class NodeLimits:
    """What a node would compute, the limits in force, and why it waits for Run, if it does.

    ``fits``, ``values`` and ``memory_bytes`` are ``None`` when they cannot be counted (no
    dataset size or folds upstream, unknown block, invalid parameters). The two limits are
    ``math.inf`` where none applies; JSON has no such number.
    """

    fits: int | None
    values: float | None
    fits_limit: float
    values_limit: float
    memory_bytes: int | None
    free_memory: int
    wait_reason: WaitReason | None

    @property
    def auto_run_eligible(self) -> bool:
        return self.wait_reason is None


def pipeline_limits(
    path: Path,
    project: ProjectFile,
    pipeline: PipelineFile | Mapping[str, Any],
    registry: Registry,
    *,
    preset: Preset = "medium",
    free_memory: int | None = None,
) -> dict[str, NodeLimits]:
    """Return ``{node_id: NodeLimits}`` for every node in ``pipeline``.

    ``free_memory`` defaults to the memory available now; everything else depends only on the
    pipeline and the size of its datasets. Shapes are those of the dataset (steps that drop
    rows or variables are not followed), so the counts are upper bounds after such a step.
    """
    doc, search = _document(pipeline, registry)
    free = psutil.virtual_memory().available if free_memory is None else free_memory
    factor = PRESETS[preset]
    unknown = NodeLimits(None, None, math.inf, math.inf, None, free, "unknown")
    limits: dict[str, NodeLimits] = {n["node_id"]: unknown for n in doc["nodes"]}
    # Weight of re-fitting a node and everything before it, as validation does in each fold
    chain_weights: dict[str, float | None] = {}
    for v in _visits(path, project, doc, registry):
        row = LIMITS.get(v.block_id)
        validation = v.block_id == VALIDATION_BLOCK
        automatic = not validation and (row is None or row.automatic)
        base_limit = None if row is None else row.fits_limit
        values_limit = math.inf if automatic else factor * MEDIUM_VALUES_LIMIT
        chain_weights[v.node_id] = None
        fits: int | None = None
        values: float | None = None
        memory: int | None = None
        if v.shape is not None:
            n, p = v.shape
            memory = needed_memory(v.block_id, n, p)
            model = v.source("model")
            refits = row is not None and row.weight is None
            try:
                if validation:
                    work = None if search is None else _validation_work(search, v.node_id, v.shape, registry)  # fmt: skip
                    if work is not None:
                        fits, values = work.fits, work.weighted_fits * n * p
                        base_limit = LIMITS[work.limited_by].fits_limit
                else:
                    own = block_weight(registry, v.block_id, v.params, n, p)
                    before = [chain_weights.get(e["from_node"]) for e in v.in_edges]
                    if None not in before:
                        chain_weights[v.node_id] = own + max((w for w in before if w), default=0.0)
                    weight = chain_weights.get(model or "") if refits else own or 1.0
                    if weight is not None and not (refits and v.upstream_folds is None):
                        fits = block_fits(registry, v.block_id, v.params, v.upstream_folds or 1, n)
                        values = fits * n * p * weight
            except ParamError:
                pass  # validation reports it; here the node waits as "unknown"
        fits_limit = math.inf if base_limit is None else factor * base_limit
        reason: WaitReason | None = None
        if fits is None or values is None:
            reason = None if automatic else "unknown"
        elif fits > fits_limit:
            reason = "fits"
        elif values > values_limit:
            reason = "values"
        if reason is None and memory is not None and memory > free / 2:
            reason = "memory"
        limits[v.node_id] = NodeLimits(fits, values, fits_limit, values_limit, memory, free, reason)
    return limits
