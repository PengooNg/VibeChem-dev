# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/graph/__init__.py
"""Static validation of a pipeline graph (DATA_MODEL.md §2.6 shape, §4.4 graph rules).

:func:`validate_graph` checks every edge and input against the blocks' port
declarations and returns all problems as :class:`GraphIssue` items, the ``issues`` of
``POST …/validate``. Checks that need the data itself (rows, axes) run when a block runs.

Two checks return the run-time code ``BLOCK_INPUT_REQUIREMENT_MISSING`` before the run:
:func:`unsupervised_model_issues` (PCA or k-means model into a validation block) and
:func:`target_issues` (dataset without the Y or classes a block ``requires``). They are not
part of :func:`validate_graph`: the graph is well formed, so it still compiles and the
leakage rules still run.

An unknown ``block_id`` is ``PIPELINE_BLOCK_UNKNOWN`` and an edge port the block does
not have is ``PIPELINE_PORT_UNKNOWN`` (R50); edges touching an unknown block are skipped.
A ``data.dataset`` node has the output ports its ``output_ports`` parameter names
(:func:`node_meta`); a bad value is ``BLOCK_PARAM_INVALID`` and skips the node's edges too.
A repeated ``node_id`` or an edge to a missing node is a malformed document, which the
pipeline file rejects at load (T2.03), so it raises ``ValueError``. A missing key raises
``KeyError``.

Executable groups and ``try`` values (ADR-013) have their own rules in :mod:`.groups`, which
:func:`validate_graph` applies too. The members of such a group are fed by the group, so
their first input needs no wire, and a cycle may run through the group as a whole.

``graphlib`` finds one cycle per call, so a graph with two cycles reports one
``PIPELINE_CYCLE`` until it is fixed.
"""

from __future__ import annotations

import contextlib
import graphlib
from collections.abc import Collection, Mapping, Sequence
from dataclasses import replace
from typing import Any, Literal

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, BlockMeta, port
from vibechem_core.blocks.data.dataset import DATASET_PORT, Dataset, dataset_output_ports
from vibechem_core.errors import ErrorParam, ParamError
from vibechem_core.registry import Registry
from vibechem_engine.graph.groups import (
    MAX_COMBINATIONS,
    PIPELINE_GROUP_MEMBER_INVALID,
    PIPELINE_GROUP_TIES_INVALID,
    PIPELINE_GROUP_TOO_DEEP,
    PIPELINE_GROUP_TOO_SMALL,
    PIPELINE_GROUP_UNRESOLVED,
    PIPELINE_TOO_MANY_COMBINATIONS,
    PIPELINE_VALIDATION_REQUIRED,
    GraphGroup,
    GraphNode,
    SearchGraph,
    search_issues,
)
from vibechem_engine.graph.issues import GraphIssue
from vibechem_engine.ports import is_compatible, refuses_unsupervised_model

__all__ = [
    "MAX_COMBINATIONS",
    "PIPELINE_BLOCK_UNKNOWN",
    "PIPELINE_CYCLE",
    "PIPELINE_GROUP_MEMBER_INVALID",
    "PIPELINE_GROUP_TIES_INVALID",
    "PIPELINE_GROUP_TOO_DEEP",
    "PIPELINE_GROUP_TOO_SMALL",
    "PIPELINE_GROUP_UNRESOLVED",
    "PIPELINE_INPUT_MULTIPLE_EDGES",
    "PIPELINE_PORT_TYPE_MISMATCH",
    "PIPELINE_PORT_UNKNOWN",
    "PIPELINE_REQUIRED_INPUT_MISSING",
    "PIPELINE_TOO_MANY_COMBINATIONS",
    "PIPELINE_VALIDATION_REQUIRED",
    "GraphGroup",
    "GraphIssue",
    "GraphNode",
    "SearchGraph",
    "known_metas",
    "node_meta",
    "target_issues",
    "unsupervised_model_issues",
    "validate_graph",
]

PIPELINE_PORT_TYPE_MISMATCH = "PIPELINE_PORT_TYPE_MISMATCH"
PIPELINE_REQUIRED_INPUT_MISSING = "PIPELINE_REQUIRED_INPUT_MISSING"
PIPELINE_CYCLE = "PIPELINE_CYCLE"
PIPELINE_INPUT_MULTIPLE_EDGES = "PIPELINE_INPUT_MULTIPLE_EDGES"
PIPELINE_BLOCK_UNKNOWN = "PIPELINE_BLOCK_UNKNOWN"
PIPELINE_PORT_UNKNOWN = "PIPELINE_PORT_UNKNOWN"

_TARGETS = frozenset({"y", "classes"})


def node_meta(node: Mapping[str, Any], registry: Registry) -> BlockMeta:
    """The block metadata of ``node``, with the output ports this node has.

    Only ``data.dataset`` nodes choose theirs (§4.3); ``ParamError`` if ``output_ports`` is bad.
    """
    meta = registry.meta(node["block_id"])
    if meta.block_id != Dataset.block_id:
        return meta
    ports = dataset_output_ports(node.get("params", {}))
    if ports == (DATASET_PORT,):
        return meta
    return replace(meta, outputs=tuple(port(p, "Spectra") for p in ports))


def _port_types(meta: BlockMeta, direction: Literal["inputs", "outputs"]) -> dict[str, str]:
    return {p.port_id: p.port_type for p in getattr(meta, direction)}


def validate_graph(pipeline: Mapping[str, Any], registry: Registry) -> list[GraphIssue]:
    """All static graph problems of ``pipeline``, in edge order, then node order.

    Raises ``ValueError`` for a malformed pipeline (see the module docstring).
    """
    nodes: Sequence[Mapping[str, Any]] = pipeline["nodes"]
    metas: dict[str, BlockMeta] = {}
    issues: list[GraphIssue] = []
    unknown: set[str] = set()
    for node in nodes:
        node_id = node["node_id"]
        if node_id in metas or node_id in unknown:
            raise ValueError(f"duplicate node_id {node_id!r}")
        if node["block_id"] not in registry:
            unknown.add(node_id)
            issues.append(
                GraphIssue(PIPELINE_BLOCK_UNKNOWN, node_id, params={"block_id": node["block_id"]})
            )
            continue
        try:
            metas[node_id] = node_meta(node, registry)
        except ParamError as error:
            unknown.add(node_id)
            issues.append(GraphIssue(error.code, node_id, params=error.params))

    search = SearchGraph(pipeline, metas, registry)

    def in_group(node_id: str, port_id: str) -> bool:
        return node_id in search.parent and port_id == search.first_port(node_id)

    connected: set[tuple[str, str]] = set()
    predecessors: dict[str, set[str]] = {node_id: set() for node_id in metas}
    for edge in search.edges:
        src, dst = edge["from_node"], edge["to_node"]
        for node_id in (src, dst):
            if node_id not in metas and node_id not in unknown:
                raise ValueError(f"edge {edge.get('edge_id')!r}: unknown node {node_id!r}")
        if src in unknown or dst in unknown:
            continue
        from_port, to_port = edge["from_port"], edge["to_port"]
        from_type = _port_types(metas[src], "outputs").get(from_port)
        to_type = _port_types(metas[dst], "inputs").get(to_port)
        if from_type is None or to_type is None:
            node_id, port_id, direction = (
                (src, from_port, "output") if from_type is None else (dst, to_port, "input")
            )
            params: dict[str, ErrorParam] = {"direction": direction, "edge_id": edge.get("edge_id")}
            issues.append(GraphIssue(PIPELINE_PORT_UNKNOWN, node_id, port_id, params))
            continue
        if not is_compatible(from_type, to_type):
            issues.append(
                GraphIssue(
                    PIPELINE_PORT_TYPE_MISMATCH,
                    dst,
                    to_port,
                    {
                        "from_port": from_port,
                        "to_port": to_port,
                        "from_type": from_type,
                        "to_type": to_type,
                    },
                )
            )
        multiple = next(p.multiple for p in metas[dst].inputs if p.port_id == to_port)
        if (dst, to_port) in connected and not multiple and not in_group(dst, to_port):
            issues.append(GraphIssue(PIPELINE_INPUT_MULTIPLE_EDGES, dst, to_port))
        connected.add((dst, to_port))
        # a group is one step: a wire into or out of it is a wire of the whole group
        above, below = search.top(src), search.top(dst)
        if above == below:
            above, below = src, dst
        predecessors.setdefault(below, set()).add(above)

    for node_id, meta in metas.items():
        issues.extend(
            GraphIssue(PIPELINE_REQUIRED_INPUT_MISSING, node_id, p.port_id)
            for p in meta.inputs
            if p.required
            and (node_id, p.port_id) not in connected
            and not in_group(node_id, p.port_id)
        )

    try:
        graphlib.TopologicalSorter(predecessors).prepare()
    except graphlib.CycleError as err:
        cycle: list[str] = err.args[1]
        issues.append(GraphIssue(PIPELINE_CYCLE, search.leaves(cycle[0])[0]))
    return issues + search_issues(search)


def known_metas(pipeline: Mapping[str, Any], registry: Registry) -> dict[str, BlockMeta]:
    """:func:`node_meta` by ``node_id``, without the nodes ``validate_graph`` cannot read."""
    metas: dict[str, BlockMeta] = {}
    for n in pipeline["nodes"]:
        if n["block_id"] in registry:
            with contextlib.suppress(ParamError):
                metas[n["node_id"]] = node_meta(n, registry)
    return metas


def unsupervised_model_issues(pipeline: Mapping[str, Any], registry: Registry) -> list[GraphIssue]:
    """Edges that feed an unsupervised model to a validation block, in edge order."""
    metas = known_metas(pipeline, registry)
    return [
        GraphIssue(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            e["to_node"],
            e["to_port"],
            {"port_id": e["to_port"], "requirement": "predictive_model"},
        )
        for e in pipeline["edges"]
        if e["from_node"] in metas
        and e["to_node"] in metas
        and refuses_unsupervised_model(
            metas[e["from_node"]], e["from_port"], metas[e["to_node"]], e["to_port"]
        )
    ]


def target_issues(
    pipeline: Mapping[str, Any], registry: Registry, sources: Mapping[str, Collection[str]]
) -> list[GraphIssue]:
    """Inputs that ``requires`` ``y`` or ``classes`` no upstream dataset has, in node order.

    ``sources`` gives, by ``node_id``, what a data node's dataset has (``"y"``,
    ``"classes"``). Blocks may drop these but never create them, so a stream has at most
    what its ``Spectra`` inputs have together. A stream from a node with no such input and
    no entry in ``sources`` is unknown and never reported. ``groups`` is not checked:
    ``explore.snr`` creates it.
    """
    metas = known_metas(pipeline, registry)
    feeds: dict[tuple[str, str], set[str]] = {}
    before: dict[str, set[str]] = {node_id: set() for node_id in metas}
    for e in pipeline["edges"]:
        src, dst = e["from_node"], e["to_node"]
        if src not in metas or dst not in metas:
            continue
        from_type = _port_types(metas[src], "outputs").get(e["from_port"])
        to_type = _port_types(metas[dst], "inputs").get(e["to_port"])
        if from_type == to_type == "Spectra":
            feeds.setdefault((dst, e["to_port"]), set()).add(src)
            before[dst].add(src)
    try:
        order = tuple(graphlib.TopologicalSorter(before).static_order())
    except graphlib.CycleError:
        return []  # PIPELINE_CYCLE comes from validate_graph
    has: dict[str, frozenset[str]] = {}
    for node_id in order:
        if node_id in sources:
            has[node_id] = frozenset(sources[node_id])
        else:
            streams = [has[src] for src in before[node_id]]
            has[node_id] = frozenset().union(*streams) if streams else _TARGETS
    return [
        GraphIssue(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            node_id,
            p.port_id,
            {"port_id": p.port_id, "requirement": requirement},
        )
        for node_id, meta in metas.items()
        for p in meta.inputs
        if (node_id, p.port_id) in feeds
        for requirement in p.requires
        if requirement in _TARGETS
        and not any(requirement in has[src] for src in feeds[node_id, p.port_id])
    ]
