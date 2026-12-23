# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/compiler/resolve.py
"""A pipeline with groups and values to try as a plain one, once the steps are chosen (ADR-013).

A *unit* is an outermost executable group, or a node with ``try`` values. :class:`Resolver`
puts given steps in the place of every unit and wires them as a user would, so the compiler
and the runners only ever see plain pipelines: every combination a ``validate.validation``
node tests is checked for leakage and run like one that was built by hand.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from vibechem_core.blocks.validate.grid_search import spectra_output
from vibechem_engine.compiler.combinations import CandidateChain, Step, first_steps
from vibechem_engine.graph.groups import SearchGraph

__all__ = ["Resolver", "downstream", "is_open", "without"]

type Edge = Mapping[str, Any]
type Stream = tuple[str, str]  # (node, output port)


def is_open(chains: Sequence[CandidateChain]) -> bool:
    """Whether something is left to choose: several chains, or LV counts with gaps (a plain
    model sweeps every count up to its largest)."""
    if len(chains) != 1:
        return True
    values = chains[0].tuning_values
    return values is not None and sorted(values) != list(range(1, max(values) + 1))


def downstream(edges: Iterable[Edge], nodes: Iterable[str]) -> set[str]:
    """``nodes`` and every node after them."""
    after: dict[str, list[str]] = {}
    for e in edges:
        after.setdefault(e["from_node"], []).append(e["to_node"])
    seen: set[str] = set()
    todo = list(nodes)
    while todo:
        node = todo.pop()
        if node not in seen:
            seen.add(node)
            todo += after.get(node, ())
    return seen


def without(pipeline: Mapping[str, Any], nodes: set[str]) -> dict[str, Any]:
    """``pipeline`` without ``nodes`` and their edges."""
    return {
        **pipeline,
        "nodes": [n for n in pipeline["nodes"] if n["node_id"] not in nodes],
        "edges": [e for e in pipeline["edges"] if not {e["from_node"], e["to_node"]} & nodes],
    }


class Resolver:
    """The units of ``pipeline`` (which passed ``validate_graph``) and what can replace them."""

    def __init__(self, pipeline: Mapping[str, Any], search: SearchGraph) -> None:
        self.pipeline = pipeline
        self.search = search
        tops = dict.fromkeys(search.top(n) for n in [*search.nodes, *search.groups])
        self.units = [u for u in tops if u in search.groups or search.nodes[u].try_params]
        self.first: dict[str, tuple[Step, ...]] = {u: first_steps(search, u) for u in self.units}
        """The first option of every unit: the only one of a unit with nothing to choose."""

    def split(self, steps: Iterable[Step]) -> dict[str, tuple[Step, ...]]:
        """The steps of a chain by unit; a unit left out by the chain is not in the result."""
        found: dict[str, tuple[Step, ...]] = {}
        for step in steps:
            unit = self.search.top(step.node_id)
            if unit in self.first:
                found[unit] = (*found.get(unit, ()), step)
        return found

    def chosen(self, path: Iterable[str], steps: Iterable[Step]) -> dict[str, tuple[Step, ...]]:
        """What the chain ``steps`` puts in the place of every unit on ``path``."""
        found = self.split(steps)
        return {u: found.get(u, ()) for u in path if u in self.first}

    def document(self, chosen: Mapping[str, tuple[Step, ...]] | None = None) -> dict[str, Any]:
        """The plain pipeline with ``chosen[unit]`` in the place of each unit; a unit that is
        not in ``chosen`` gets its first option."""
        s, place = self.search, {**self.first, **(chosen or {})}
        steps = {step.node_id: step for unit in place.values() for step in unit}
        dropped = {n for u in place for n in s.leaves(u)} - steps.keys()

        def source(edge: Edge) -> Stream | None:
            """Where the data of ``edge`` comes from now."""
            src, port = edge["from_node"], edge["from_port"]
            unit = s.top(src)
            if unit not in place or unit == src:
                return src, port
            if place[unit]:
                last = place[unit][-1]
                meta = s.metas[last.node_id]
                same = last.node_id == src or meta.block_class == "model"
                return last.node_id, port if same else str(spectra_output(meta))
            feed = next(iter(s.feeds(unit)), None)
            return None if feed is None else source(feed)

        nodes: list[dict[str, Any]] = []
        for raw in self.pipeline["nodes"]:
            node = {k: v for k, v in raw.items() if k != "try"}
            if (step := steps.get(node["node_id"])) is not None:
                node["params"] = dict(step.params)
            if node["node_id"] not in dropped:
                nodes.append(node)

        edges: dict[tuple[str, str, str, str], dict[str, Any]] = {}

        def wire(edge: Edge, src: Stream | None, node_id: str, port_id: str) -> None:
            if src is not None:
                new = {**edge, "from_node": src[0], "from_port": src[1], "to_node": node_id, "to_port": port_id}  # fmt: skip
                edges.setdefault((*src, node_id, port_id), new)

        for e in s.edges:
            dst, port = e["to_node"], e["to_port"]
            unit = s.top(dst)
            if dst in dropped or (unit in s.groups and port == s.first_port(dst)):
                continue  # what feeds a group and its steps is wired below
            same_unit = unit == s.top(e["from_node"])
            wire(e, (e["from_node"], e["from_port"]) if same_unit else source(e), dst, port)
        for unit, members in place.items():
            feed = next(iter(s.feeds(unit)), None) if unit in s.groups else None
            if feed is None:
                continue
            before = source(feed)
            for k, step in enumerate(members):
                name = "".join(c for c in unit if c.isalnum())
                edge = {**feed, "edge_id": f"eg_{name}x{k}"}  # an id a pipeline file accepts
                wire(edge, before, step.node_id, str(s.first_port(step.node_id)))
                before = (step.node_id, str(spectra_output(s.metas[step.node_id])))
        plain = {k: v for k, v in self.pipeline.items() if k != "groups"}
        return {**plain, "nodes": nodes, "edges": list(edges.values())}

    def supersets(
        self,
        path: Sequence[str] | None = None,
        chosen: Mapping[str, tuple[Step, ...]] | None = None,
    ) -> list[dict[str, Any]]:
        """Plain pipelines that together hold every step and model of the units on ``path``
        (default: of every unit), the other units as in :meth:`document`: the steps of a group
        in a row, and one model of a group of models in each."""
        s = self.search
        units = self.units if path is None else [u for u in path if u in self.first]
        models = {
            u: leaves
            for u in units
            if (leaves := s.leaves(u)) and all(s.metas[n].block_class == "model" for n in leaves)
        }
        count = max((len(leaves) for leaves in models.values()), default=1)

        def members(unit: str, i: int) -> tuple[Step, ...]:
            leaves = models.get(unit)
            picked = s.leaves(unit) if leaves is None else [leaves[min(i, len(leaves) - 1)]]
            return tuple(Step(n, s.nodes[n].block_id, next(s.settings(n))) for n in picked)

        return [
            self.document({**(chosen or {}), **{u: members(u, i) for u in units}})
            for i in range(count)
        ]
