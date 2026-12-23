# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/compiler/leakage.py
"""Leakage rules: no ``fit`` task may see validation or test rows (ARCHITECTURE.md §3.2,
DATA_MODEL.md §4.6). Static, on the user graph; every finding is ``PIPELINE_LEAKAGE``.

1. :func:`fitted_before`: a fitted block upstream of a fold source or of a block with a
   used ``train``/``test`` output was fitted once on rows that are some fold's
   validation rows or the test rows (issue on the node).
2. :func:`row_leaks`, by row provenance. Every node without input edges is a data
   source, identified by its ``block_id`` and ``params`` (two nodes loading the same
   dataset are one source). A stream carries *tags* ``(source, subsets)``: the sources
   its rows or information come from, and the row subsets on the way (a ``train`` or
   ``test`` output port, e.g. of a hold-out split, and inside a fold the fold's
   ``train`` rows). A node's outputs carry the union of its inputs' tags. The first
   declared input of a fitted block holds its training rows (``spectra``). A fit input
   is leaky (issue on the node and that input port) when one of its tags

   - passed a ``test`` output (fit on test rows), or
   - is not a subset of the training rows of the same source: its subsets do not start
     with those of the first input (e.g. MSC ``reference`` wired from the unsplit
     dataset while ``spectra`` are the training rows, R39), or the first input itself
     mixes rows of one source with different subsets, or
   - inside a fold scope, comes from the fold source's dataset without passing the
     fold's ``train`` rows (whichever input it is).

   A ``Model``/``Transform`` input is leaky when another input of the same node holds
   test rows of a split (``<split>.test``) and the state's tags from that source did
   not pass ``<split>.train`` (a model fitted on rows that include the test set,
   applied to it; DATA_MODEL.md §4.6 external test set).

   The ``y`` input of a model is matched by ``sample_id`` and only gives the targets of its
   ``spectra`` rows, so it leaks nothing, whatever other rows it holds, unless a fitted
   block before it (a scaler of Y) has seen those rows: leaky inside every fold scope.

   Checked once outside the folds and once per fold scope, where the fold source stream
   is narrowed to the fold's ``train`` rows and nodes outside the refit subgraph keep
   their full-row tags. Inputs from another data source are never leaky.

shortcut: provenance is by graph ancestry, so a same-source input that a block uses
only partly (or not at all) is still rejected; refine per port if a real block needs it.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from vibechem_core.block import BlockMeta
from vibechem_engine.graph import Y_PORT, GraphIssue, target_wire

__all__ = [
    "PIPELINE_LEAKAGE",
    "FoldScope",
    "ancestors",
    "edges_into",
    "fitted_before",
    "row_leaks",
    "split_nodes",
    "upstream",
]

PIPELINE_LEAKAGE = "PIPELINE_LEAKAGE"

type Edge = Mapping[str, Any]
type Stream = tuple[str, str]  # (node_id, output port_id)
type Tag = tuple[str, tuple[Stream, ...]]  # (data source node_id, row subsets on the path)

_SUBSET_PORTS = frozenset({"train", "test"})
_STATE_TYPES = frozenset({"Model", "Transform"})


@dataclass(frozen=True, slots=True)
class FoldScope:
    """One validation node's fold: ``source`` is narrowed, ``nodes`` are refitted."""

    node_id: str
    source: Stream
    nodes: frozenset[str]


def edges_into(edges: Iterable[Edge]) -> dict[str, list[Edge]]:
    """The edges by the node they enter, in edge order (nodes without inputs are absent)."""
    into: dict[str, list[Edge]] = {}
    for e in edges:
        into.setdefault(e["to_node"], []).append(e)
    return into


def upstream(into: Mapping[str, Sequence[Edge]], nodes: Iterable[str]) -> set[str]:
    """``nodes`` and every node upstream of them; ``into`` from :func:`edges_into`."""
    seen: set[str] = set()
    frontier = list(nodes)
    while frontier:
        n = frontier.pop()
        if n not in seen:
            seen.add(n)
            frontier += [e["from_node"] for e in into.get(n, ())]
    return seen


def ancestors(edges: Sequence[Edge], node_id: str) -> set[str]:
    """``node_id`` and every node upstream of it."""
    return upstream(edges_into(edges), [node_id])


def fitted_before(
    metas: Mapping[str, BlockMeta],
    into: Mapping[str, Sequence[Edge]],
    rank: Mapping[str, int],
    nodes: Iterable[str],
) -> list[GraphIssue]:
    """Rule 1 for fold source or split ``nodes``; ``rank`` = topological position."""
    fitted = [n for n in upstream(into, nodes) if metas[n].fitted]
    return [GraphIssue(PIPELINE_LEAKAGE, n) for n in sorted(fitted, key=rank.__getitem__)]


def split_nodes(edges: Sequence[Edge]) -> set[str]:
    """Nodes whose ``train`` or ``test`` output is used."""
    return {e["from_node"] for e in edges if e["from_port"] in _SUBSET_PORTS}


def row_leaks(
    metas: Mapping[str, BlockMeta],
    into: Mapping[str, Sequence[Edge]],
    rank: Mapping[str, int],
    scopes: Sequence[FoldScope],
    sources: Mapping[str, str],
) -> list[GraphIssue]:
    """Rule 2 outside the folds and in every fold scope, in topological order (``rank``).

    ``sources`` maps every node to its dataset identity (used for nodes without inputs).
    """
    outer = _Tagger(metas, into, sorted(metas, key=rank.__getitem__), sources, None, None)
    found: set[tuple[str, str]] = set()
    for tagger, nodes in [
        (outer, frozenset(metas)),
        # only the scope's own nodes: the others keep their outer tags (R108: linear in scopes)
        *(
            (
                _Tagger(metas, into, sorted(s.nodes, key=rank.__getitem__), sources, s, outer),
                s.nodes,
            )
            for s in scopes
        ),
    ]:
        for n in nodes:
            tagged = tagger.inputs(n)
            if tagger.scope is not None and n in tagger.targets and not tagger.targets[n]:
                found.add((n, Y_PORT))
            fit_leaks = tagger.leaky_ports(n, tagged) if metas[n].fitted else []
            found |= {(n, p) for p in [*fit_leaks, *_stale_states(metas[n], tagged)]}
    return [
        GraphIssue(PIPELINE_LEAKAGE, n, p)
        for n, p in sorted(found, key=lambda f: (rank[f[0]], f[1]))
    ]


class _Tagger:
    """Tags of streams and node inputs in one context: outside the folds (``scope`` is
    ``None``) or one fold scope, where every same-source fit input must hold only the
    fold's ``train`` rows."""

    def __init__(
        self,
        metas: Mapping[str, BlockMeta],
        into: Mapping[str, Sequence[Edge]],
        order: Sequence[str],
        sources: Mapping[str, str],
        scope: FoldScope | None,
        outer: _Tagger | None,
    ) -> None:
        self.metas, self.into, self.sources = metas, into, sources
        self.scope, self.outer = scope, outer
        # models with a wired y -> whether nothing before that wire is fitted
        self.targets: Mapping[str, bool] = (
            outer.targets if outer is not None else {
                n: all(not metas[u].fitted for u in upstream(into, [wire[0]]))
                for n in metas
                if (wire := target_wire(metas, into.get(n, ()), n)) is not None
            }
        )  # fmt: skip
        self.memo: dict[str, frozenset[Tag]] = {}
        self.required: dict[str, Stream] = {}
        if scope is not None and outer is not None:
            marker = (scope.node_id, "train")
            self.required = {src: marker for src, _ in outer.stream(*scope.source)}
        for node in order:  # fill the memo in topological order: no deep recursion
            self.node_tags(node)

    def inputs(self, node: str) -> list[tuple[str, frozenset[Tag]]]:
        return [
            (e["to_port"], self.stream(e["from_node"], e["from_port"]))
            for e in self.into.get(node, ())
        ]

    def leaky_ports(self, node: str, inputs: Sequence[tuple[str, frozenset[Tag]]]) -> list[str]:
        leaky = _leaky_ports(self.metas[node], inputs, self.required)
        return [p for p in leaky if p != Y_PORT] if node in self.targets else leaky

    def node_tags(self, node: str) -> frozenset[Tag]:
        if node not in self.memo:
            if not self.into.get(node):
                self.memo[node] = frozenset({(self.sources[node], ())})
            else:
                tagged = self.inputs(node)
                meta = self.metas[node]
                leaky = set(self.leaky_ports(node, tagged)) if meta.fitted else set[str]()
                self.memo[node] = _output_tags(meta, tagged, leaky)
        return self.memo[node]

    def stream(self, node: str, port: str) -> frozenset[Tag]:
        if self.scope is not None and self.outer is not None:
            if (node, port) == self.scope.source:
                return _narrow(self.outer.stream(node, port), (self.scope.node_id, "train"))
            if node not in self.scope.nodes:
                return self.outer.stream(node, port)
        tags = self.node_tags(node)
        return _narrow(tags, (node, port)) if port in _SUBSET_PORTS else tags


def _narrow(tags: frozenset[Tag], subset: Stream) -> frozenset[Tag]:
    return frozenset((src, (*path, subset)) for src, path in tags)


def _output_tags(
    meta: BlockMeta, inputs: Sequence[tuple[str, frozenset[Tag]]], leaky: set[str]
) -> frozenset[Tag]:
    """Union of the input tags. For a fitted block, leaky inputs are left out (a leak is
    reported once, at the fit that sees it) and so are same-source inputs of the first
    input's sources: they passed the check, so they hold a subset of its rows."""
    if not meta.fitted:
        return frozenset(t for _, tags in inputs for t in tags)
    primary = meta.inputs[0].port_id
    first = frozenset(t for p, tags in inputs if p == primary and p not in leaky for t in tags)
    trained = {src for src, _ in first}
    others = (t for p, tags in inputs if p not in leaky | {primary} for t in tags)
    return first | {t for t in others if t[0] not in trained}


def _leaky_ports(
    meta: BlockMeta,
    inputs: Sequence[tuple[str, frozenset[Tag]]],
    required: Mapping[str, Stream],
) -> list[str]:
    """Ports of one fit task whose tags break rule 2; ``required``: source -> the subset
    every tag of that source must have passed (a fold's ``train`` rows)."""
    primary = meta.inputs[0].port_id
    train: dict[str, set[tuple[Stream, ...]]] = {}
    for port_id, tags in inputs:
        if port_id == primary:
            for src, path in tags:
                train.setdefault(src, set()).add(path)

    def leaky(port_id: str, src: str, path: tuple[Stream, ...]) -> bool:
        if any(part == "test" for _, part in path):
            return True
        if src in required and required[src] not in path:
            return True
        rows = train.get(src, set())
        if port_id == primary:
            return len(rows) > 1
        return any(path[: len(p)] != p for p in rows)

    return [p for p, tags in inputs if any(leaky(p, src, path) for src, path in tags)]


def _stale_states(meta: BlockMeta, inputs: Sequence[tuple[str, frozenset[Tag]]]) -> list[str]:
    """State input ports of one node that may have seen the test rows it is applied to.

    For ``validate.test_set`` (external test-set validation, DATA_MODEL.md §4.6), a model
    and test spectra sharing a data source are also leaky unless they passed opposite
    ``(split, "train")`` / ``(split, "test")`` halves of a common split (catching
    unsplit-dataset or train-on-train evaluation statically).
    """
    states = {p.port_id for p in meta.inputs if p.port_type in _STATE_TYPES}
    tests = {
        (src, split)
        for port_id, tags in inputs
        if port_id not in states
        for src, path in tags
        for split, part in path
        if part == "test"
    }
    leaky = [
        port_id
        for port_id, tags in inputs
        if port_id in states
        and any(
            (split, "train") not in path
            for src, path in tags
            for other, split in tests
            if other == src
        )
    ]
    if meta.block_id != "validate.test_set":
        return leaky
    data_tags = [tag for port_id, tags in inputs if port_id not in states for tag in tags]
    for port_id, tags in inputs:
        if port_id not in states or port_id in leaky:
            continue
        for src, model_path in tags:
            train_splits = {split for split, part in model_path if part == "train"}
            for other, spec_path in data_tags:
                if other != src:
                    continue
                test_splits = {split for split, part in spec_path if part == "test"}
                if not (train_splits & test_splits):
                    leaky.append(port_id)
                    break
            if port_id in leaky:
                break
    return leaky
