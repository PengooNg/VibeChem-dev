# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/records.py
"""What this engine session's runs produced (T4.02c; in memory, Quan 2026-12-03).

Per pipeline node a :class:`NodeRecord`: the fingerprint of the node and its ancestors at
the run, its final state, the result key of each output port and its ancestors' outputs
then; per result key the :class:`Producer` the results routes name. A run that did not
compute a node (cancelled, an upstream node failed, or not a target) keeps the node's
earlier results; they count as current only while the ancestors' outputs are the same.
Not thread-safe: the run routes' lock guards it.
"""

from __future__ import annotations

import hashlib
import inspect
import json
from collections.abc import Collection, Mapping
from dataclasses import dataclass, field, replace
from typing import Any

from vibechem_core.registry import Registry
from vibechem_engine.api.projects import invalid
from vibechem_engine.compiler import STATE
from vibechem_engine.pipeline import DATASET_BLOCK
from vibechem_engine.runners import PipelineRun
from vibechem_engine.runners.nested import NESTED_CV
from vibechem_engine.runners.search import GRID_SEARCH
from vibechem_engine.runners.validation import VALIDATION

__all__ = ["NodeRecord", "Port", "Producer", "Records", "cut", "fingerprint"]

_STATE_TYPES = ("Model", "Transform")


def _group_mates(doc: dict[str, Any]) -> dict[str, list[str]]:
    """By node, all nodes of the outermost executable group around it (ADR-013): the group is
    fed and chosen as a whole."""
    members = {g["group_id"]: g["members"] for g in _choices(doc)}

    def leaves(unit: str) -> list[str]:
        return [n for m in members[unit] for n in leaves(m)] if unit in members else [unit]

    inner = {m for group in members.values() for m in group}
    outermost = [leaves(g) for g in members if g not in inner]
    return {n: mates for mates in outermost for n in mates}


def _choices(doc: dict[str, Any]) -> list[dict[str, Any]]:
    """The executable groups of ``doc``."""
    return [g for g in doc.get("groups") or () if g.get("kind", "visual") != "visual"]


def cut(doc: dict[str, Any], targets: list[str]) -> dict[str, Any]:
    """``doc`` with only ``targets`` and their ancestors (all of it when ``targets`` is empty).
    An executable group is kept or left out as a whole."""
    if not targets:
        return doc
    ids = {n["node_id"] for n in doc["nodes"]}
    if unknown := sorted(set(targets) - ids):
        raise invalid(("body", "targets"), f"Unknown node ids {unknown}")
    parents: dict[str, list[str]] = {}
    for e in doc["edges"]:
        parents.setdefault(e["to_node"], []).append(e["from_node"])
    mates = _group_mates(doc)
    keep, todo = set(targets), list(targets)
    while todo:
        node_id = todo.pop()
        for parent in (*parents.get(node_id, ()), *mates.get(node_id, ())):
            if parent not in keep:
                keep.add(parent)
                todo.append(parent)
    part = {
        **doc,
        "nodes": [n for n in doc["nodes"] if n["node_id"] in keep],
        "edges": [e for e in doc["edges"] if e["to_node"] in keep],
    }
    if choices := _choices(doc):
        # a group holds nodes, or groups of its own outermost one: all of them are kept or none
        gone = {n for n in mates if n not in keep}
        for _ in choices:  # inner groups first or last: each round finds one level more
            gone |= {g["group_id"] for g in choices if set(g["members"]) & gone}
        part["groups"] = [g for g in doc["groups"] if g.get("group_id") not in gone]
    return part


def fingerprint(doc: dict[str, Any], node_id: str, registry: Registry, seed: int) -> str:
    """Hash of what decides ``node_id``'s results in ``doc``: the blocks, versions and
    params of the node and its ancestors, the edges between them in file order (the
    order of a ``multiple`` input), the values to try, tests and executable groups (ADR-013),
    and the run ``seed`` when one of them takes ``rng`` or
    is a search, nested CV or validation node (R105 c; the cache key's rule). Positions, labels and edge ids do not count."""
    part = cut(doc, [node_id])
    nodes = sorted(
        [n["node_id"], n["block_id"], n.get("block_version"), n.get("params", {}), n.get("try"), n.get("tests")]
        for n in part["nodes"]
    )  # fmt: skip
    wires = [[e["from_node"], e["from_port"], e["to_node"], e["to_port"]] for e in part["edges"]]
    random = any(_takes_rng(n["block_id"], registry) for n in part["nodes"])
    choices = [{k: v for k, v in g.items() if k != "folded"} for g in _choices(part)]
    mark = [nodes, wires, choices, seed if random else None]
    return hashlib.sha256(json.dumps(mark, sort_keys=True).encode()).hexdigest()


def _takes_rng(block_id: str, registry: Registry) -> bool:
    if block_id in (
        GRID_SEARCH,
        NESTED_CV,
        VALIDATION,
    ):  # seeded through params too (the cache's always_seed)
        return True
    if block_id not in registry:
        return False
    block = registry.get(block_id)
    return any("rng" in inspect.signature(m).parameters for m in (block.fit, block.apply))


@dataclass(frozen=True, slots=True)
class Port:
    """One output a node returned; ``result_key`` is ``None`` when the run had no cache."""

    port_id: str
    port_type: str
    result_key: str | None


@dataclass(frozen=True, slots=True)
class Producer:
    """The node that produced a result key; ``dataset_id`` for a data source node, whose
    result is read from ``data/<dataset_id>/`` instead of the cache."""

    node_id: str
    block_id: str
    block_version: str
    port_type: str
    params: Mapping[str, Any]
    dataset_id: str | None = None


@dataclass(frozen=True, slots=True)
class NodeRecord:
    fingerprint: str
    state: str
    ports: tuple[Port, ...]
    dataset_id: str | None = None
    upstream: Mapping[str, tuple[Port, ...]] = field(default_factory=dict[str, tuple[Port, ...]])
    """Each ancestor's outputs when this record was made."""


@dataclass
class Records:
    """The node records (by ``(pipeline_id, node_id)``) and producers (by ``(project_id, result_key)``)."""

    nodes: dict[tuple[str, str], NodeRecord] = field(
        default_factory=dict[tuple[str, str], NodeRecord]
    )
    producers: dict[tuple[str, str], Producer] = field(
        default_factory=dict[tuple[str, str], Producer]
    )

    def add(
        self,
        pipeline_id: str,
        doc: dict[str, Any],
        registry: Registry,
        states: Mapping[str, str],
        run: PipelineRun | None,
        datasets: Mapping[str, tuple[str, str]],
        seed: int,
        project_id: str = "",
    ) -> None:
        """Record a finished run of ``doc`` with root ``seed``: ``states`` are its final node
        states, ``run`` is ``None`` if it died outside its nodes, ``datasets[node_id]`` is
        ``(dataset_id, result_key)``."""
        made: list[str] = []
        for node in doc["nodes"]:
            node_id, state = node["node_id"], states.get(node["node_id"])
            if state is None:
                continue  # the run ended before it started its nodes
            dataset_id: str | None = None
            version = str(node.get("block_version"))
            ports: tuple[Port, ...] = ()
            if node["block_id"] == DATASET_BLOCK:
                if node_id in datasets:
                    dataset_id, key = datasets[node_id]
                    ports = (Port("spectra", "Spectra", key),)
            elif run is None:
                state = "stale" if state == "done" else state  # its outputs are lost
            elif node["block_id"] in registry:
                meta = registry.meta(node["block_id"])
                version = meta.version
                ports = _ports(node_id, node["block_id"], registry, run)
                if state == "done" and run.status != "succeeded" and len(ports) < len(meta.outputs):
                    state = "stale"  # e.g. fit loaded from the cache, apply never ran
            old = self.nodes.get((pipeline_id, node_id))
            if state not in ("done", "error") and old is not None and old.ports:
                continue  # not computed this time: the earlier results stay
            mark = fingerprint(doc, node_id, registry, seed)
            self.nodes[pipeline_id, node_id] = NodeRecord(mark, state, ports, dataset_id)
            made.append(node_id)
            for port in ports:
                if port.result_key is not None:
                    self.producers[project_id, port.result_key] = Producer(
                        node_id, node["block_id"], version, port.port_type,
                        node.get("params", {}), dataset_id,
                    )  # fmt: skip
        for node_id in made:  # after every node of this run has its record
            upstream = {
                n["node_id"]: self.outputs(pipeline_id, n["node_id"])
                for n in cut(doc, [node_id])["nodes"]
                if n["node_id"] != node_id
            }
            record = self.nodes[pipeline_id, node_id]
            self.nodes[pipeline_id, node_id] = replace(record, upstream=upstream)

    def outputs(self, pipeline_id: str, node_id: str) -> tuple[Port, ...]:
        record = self.nodes.get((pipeline_id, node_id))
        return () if record is None else record.ports

    def current(self, pipeline_id: str, record: NodeRecord, datasets: Collection[str]) -> bool:
        """Whether ``record``'s ancestors still have the outputs it was made from, and
        their datasets are among ``datasets``."""
        for node_id, ports in record.upstream.items():
            found = self.nodes.get((pipeline_id, node_id))
            if self.outputs(pipeline_id, node_id) != ports:
                return False
            if found is not None and found.dataset_id not in (None, *datasets):
                return False
        return True

    def drop(self, pipeline_id: str) -> None:
        """Forget ``pipeline_id``'s node records (its nodes read ``idle``)."""
        for key in [k for k in self.nodes if k[0] == pipeline_id]:
            del self.nodes[key]

    def clear(self) -> None:
        self.nodes.clear()
        self.producers.clear()


def _ports(node_id: str, block_id: str, registry: Registry, run: PipelineRun) -> tuple[Port, ...]:
    """The outputs the node's tasks returned, in the block's port order."""
    declared = registry.meta(block_id).outputs
    state_port = next((p.port_id for p in declared if p.port_type in _STATE_TYPES), None)
    found: dict[str, str | None] = {}
    for task_id in (f"{node_id}:run", f"{node_id}:fit", f"{node_id}:apply"):
        out = run.outputs.get(task_id)
        for name in () if out is None else out.values:
            port_id = state_port if name == STATE else name
            if port_id is not None:
                found[port_id] = run.keys.get(task_id, {}).get(name)
    return tuple(
        Port(p.port_id, p.port_type, found[p.port_id]) for p in declared if p.port_id in found
    )
