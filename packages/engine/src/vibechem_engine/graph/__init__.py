# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/graph/__init__.py
"""Static validation of a pipeline graph (DATA_MODEL.md §2.6 shape, §4.4 graph rules).

:func:`validate_graph` checks every edge and input against the blocks' port
declarations and returns all problems as :class:`GraphIssue` items, the ``issues`` of
``POST …/validate``. Checks that need the data itself (rows, axes) run when a block runs.

Three checks return the run-time code ``BLOCK_INPUT_REQUIREMENT_MISSING`` before the run:
:func:`unsupervised_model_issues` (PCA or k-means model into a validation block),
:func:`unchosen_lv_issues` (PLS that searches its LV count without a validation block, a
warning) and :func:`target_issues` (dataset without the Y or classes a block ``requires``). They are not
part of :func:`validate_graph`: the graph is well formed, so it still compiles and the
leakage rules still run.

An unknown ``block_id`` is ``PIPELINE_BLOCK_UNKNOWN`` and an edge port the block does
not have is ``PIPELINE_PORT_UNKNOWN`` (R50); edges touching an unknown block are skipped.
A ``data.dataset`` node has the output ports its ``output_ports`` parameter names
(:func:`node_meta`); a bad value is ``BLOCK_PARAM_INVALID`` and skips the node's edges too.
The ``y`` input of a model takes a dataset or a table as it is, so :func:`known_metas` gives
that port the type of what is wired into it: no conversion (Stage 7.4). A plot hands its
rows on as they came in, so its ``selected`` output is ``Spectra`` or ``Table`` by what is
wired into the plot (:func:`_with_plot_types`): a table into a block that needs spectra is
``PIPELINE_PORT_TYPE_MISMATCH`` before anything runs.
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
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import replace
from typing import Any, Literal, cast

from vibechem_core.block import (
    BLOCK_INPUT_REQUIREMENT_MISSING,
    BlockMeta,
    Port,
    parse_params,
    port,
)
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
    "Y_PORT",
    "GraphGroup",
    "GraphIssue",
    "GraphNode",
    "SearchGraph",
    "known_metas",
    "node_meta",
    "target_issues",
    "target_wire",
    "unchosen_lv_issues",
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
_PLS = "model.pls"
_TEST_SET = "validate.test_set"
Y_PORT = "y"  # the input of a model that takes its targets by a wire of their own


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


def _retyped(ports: Iterable[Port], port_id: str, port_type: str) -> tuple[Port, ...]:
    return tuple(replace(p, port_type=port_type) if p.port_id == port_id else p for p in ports)


def _with_plot_types(
    metas: Mapping[str, BlockMeta], edges: Iterable[Mapping[str, Any]]
) -> dict[str, BlockMeta]:
    """``metas`` with the port types the plots that take several kinds of input have here.

    Such a plot declares its ``selected`` output as ``Spectra``. It is a ``Table`` when the plot
    is fed by a table, results or a model. The ``table`` input takes ``Spectra`` as they are.
    """
    found = dict(metas)
    plots = {
        n
        for n, m in metas.items()
        if m.block_class == "plot" and "table" in _port_types(m, "inputs")
    }
    feeds = [e for e in edges if e["to_node"] in plots and e["from_node"] in metas]
    for node_id in {e["to_node"] for e in feeds} - {
        e["to_node"] for e in feeds if e["to_port"] == "spectra"
    }:
        meta = metas[node_id]
        found[node_id] = replace(meta, outputs=_retyped(meta.outputs, "selected", "Table"))
    into_tables = [e for e in feeds if e["to_port"] == "table"]
    for _ in plots:  # each round follows a chain of plots one plot further
        before = dict(found)
        for e in into_tables:
            if _port_types(found[e["from_node"]], "outputs").get(e["from_port"]) == "Spectra":
                node_id, meta = e["to_node"], metas[e["to_node"]]
                inputs = _retyped(meta.inputs, "table", "Spectra")
                found[node_id] = replace(meta, inputs=inputs)
        if found == before:
            break
    return found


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

    metas = _with_plot_types(metas, pipeline["edges"])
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
    metas = _with_plot_types(metas, pipeline["edges"])
    for e in pipeline["edges"]:
        src, meta = metas.get(e["from_node"]), metas.get(e["to_node"])
        if src is None or meta is None or meta.block_class != "model" or e["to_port"] != Y_PORT:
            continue
        if _port_types(src, "outputs").get(e["from_port"]) == "Spectra":
            inputs = (replace(p, port_type="Spectra") if p.port_id == Y_PORT else p for p in meta.inputs)  # fmt: skip
            metas[e["to_node"]] = replace(meta, inputs=tuple(inputs))
    return metas


def target_wire(
    metas: Mapping[str, BlockMeta], edges: Iterable[Mapping[str, Any]], node_id: str
) -> tuple[str, str, Literal["y", "classes"]] | None:
    """What feeds the ``y`` input of model ``node_id``: node, port and the target it gives."""
    meta = metas[node_id]
    if meta.block_class != "model":
        return None
    wire = next((e for e in edges if e["to_node"] == node_id and e["to_port"] == Y_PORT), None)
    if wire is None:
        return None
    return wire["from_node"], wire["from_port"], "classes" if "classes" in meta.inputs[0].requires else "y"  # fmt: skip


def _wires(
    pipeline: Mapping[str, Any], metas: Mapping[str, BlockMeta], registry: Registry
) -> Sequence[Mapping[str, Any]]:
    """The edges between nodes, every member of an executable group wired to its feed."""
    if all(g.get("kind", "visual") == "visual" for g in pipeline.get("groups") or ()):
        return pipeline["edges"]
    return SearchGraph(pipeline, metas, registry).fed_edges()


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
        for e in _wires(pipeline, metas, registry)
        if e["from_node"] in metas
        and e["to_node"] in metas
        and refuses_unsupervised_model(
            metas[e["from_node"]], e["from_port"], metas[e["to_node"]], e["to_port"]
        )
    ]


def unchosen_lv_issues(pipeline: Mapping[str, Any], registry: Registry) -> list[GraphIssue]:
    """A warning for every ``model.pls`` that searches its LV count (``search_max``) while no
    validation block chooses one (DC-18): its results are those of the largest count.

    A ``validate.test_set`` judges but does not choose. The members of an executable group are
    left out: a group needs a validation of its own (``PIPELINE_VALIDATION_REQUIRED``).
    """
    metas = known_metas(pipeline, registry)
    chosen = {
        e["from_node"]
        for e in pipeline["edges"]
        if (meta := metas.get(e["to_node"])) is not None
        and meta.block_class == "validate"
        and meta.block_id != _TEST_SET
    }
    for group in pipeline.get("groups") or ():
        if group.get("kind", "visual") != "visual":
            chosen.update(group.get("members", ()))
    issues: list[GraphIssue] = []
    for node in pipeline["nodes"]:
        if node["block_id"] != _PLS or _PLS not in registry or node["node_id"] in chosen:
            continue
        params_type: type[object] = registry.get(_PLS).params_type
        try:
            params = cast(Any, parse_params(params_type, node.get("params", {})))
        except ParamError:
            continue  # an issue of the parameter check
        if params.n_components_mode == "search_max":
            why: dict[str, ErrorParam] = {
                "port_id": "model",
                "requirement": "validated_n_components",
                "n_components": params.n_components,
            }
            issues.append(
                GraphIssue(
                    BLOCK_INPUT_REQUIREMENT_MISSING,
                    node["node_id"],
                    params=why,
                    severity="warning",
                )
            )
    return issues


def target_issues(
    pipeline: Mapping[str, Any], registry: Registry, sources: Mapping[str, Collection[str]]
) -> list[GraphIssue]:
    """Inputs that ``requires`` ``y`` or ``classes`` no upstream dataset has, in node order.

    ``sources`` gives, by ``node_id``, what a data node's dataset has (``"y"``,
    ``"classes"``). Blocks may drop these but never create them, so a stream has at most
    what its ``Spectra`` inputs have together. A stream from a node with no such input and
    no entry in ``sources`` is unknown and never reported. ``groups`` is not checked:
    ``explore.snr`` creates it. A model whose ``y`` input is wired takes its targets there, so
    that wire is judged instead; a table can hold any column and is never reported.
    """
    metas = known_metas(pipeline, registry)
    edges = _wires(pipeline, metas, registry)
    own_target = {n: w for n in metas if (w := target_wire(metas, edges, n)) is not None}
    feeds: dict[tuple[str, str], set[str]] = {}
    before: dict[str, set[str]] = {node_id: set() for node_id in metas}
    for e in edges:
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
    issues: list[GraphIssue] = []
    has: dict[str, frozenset[str]] = {}
    for node_id in order:
        if node_id in sources:
            has[node_id] = frozenset(sources[node_id])
        else:
            streams = [has[src] for src in before[node_id]]
            has[node_id] = frozenset().union(*streams) if streams else _TARGETS
    for node_id, (src, _, target) in own_target.items():
        if (node_id, Y_PORT) in feeds and target not in has[src]:
            params: dict[str, ErrorParam] = {"port_id": Y_PORT, "requirement": target}
            issues.append(GraphIssue(BLOCK_INPUT_REQUIREMENT_MISSING, node_id, Y_PORT, params))
    issues += [
        GraphIssue(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            node_id,
            p.port_id,
            {"port_id": p.port_id, "requirement": requirement},
        )
        for node_id, meta in metas.items()
        for p in meta.inputs
        if (node_id, p.port_id) in feeds and node_id not in own_target
        for requirement in p.requires
        if requirement in _TARGETS
        and not any(requirement in has[src] for src in feeds[node_id, p.port_id])
    ]
    return issues
