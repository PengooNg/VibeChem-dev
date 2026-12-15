# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/runners/test_set.py
"""Upstream preprocessing replay for ``validate.test_set`` (DATA_MODEL.md §4.6).

When a user wires ``split.test`` (or a separate external ``data.dataset``) directly into
``validate.test_set.spectra`` while the model's training branch has preprocessing blocks
(e.g. SNV, MSC, autoscale, impute), those blocks must be applied to the test spectra using
the states already fitted on the training branch (never refitted). If the user already
placed preprocessing blocks on the test branch itself, no replay is performed.
"""

from __future__ import annotations

import warnings
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, cast

from vibechem_core.block import Block, State, parse_params
from vibechem_core.blocks.validate.cv import CrossValidation
from vibechem_core.blocks.validate.test_set import TestSet
from vibechem_core.data import SpectralDataset
from vibechem_core.registry import Registry
from vibechem_engine.compiler import STATE
from vibechem_engine.runners.cached import output_names
from vibechem_engine.runners.shared import Sharer, unpack

__all__ = ["TEST_SET", "ReplayStep", "apply_replay", "replay_steps"]

TEST_SET = TestSet.block_id
_STATE_TYPES = frozenset({"Model", "Transform"})


@dataclass(frozen=True, slots=True)
class ReplayStep:
    """One upstream preprocessing step to apply to test spectra (using its fitted state)."""

    block: type[Block]
    params: Mapping[str, Any]
    state: State | None
    first_port: str
    extra: Mapping[str, object]
    out_port: str


def _lookup_output(
    node_id: str,
    port_id: str,
    nodes: Mapping[str, Mapping[str, Any]],
    registry: Registry,
    done: Mapping[str, Any],
) -> object:
    meta = registry.meta(nodes[node_id]["block_id"])
    if meta.fitted:
        port_type = next(p.port_type for p in meta.outputs if p.port_id == port_id)
        if port_type in _STATE_TYPES:
            return done[f"{node_id}:fit"].values[STATE]
        return done[f"{node_id}:apply"].values[port_id]
    return done[f"{node_id}:run"].values[port_id]


def replay_steps(
    node_id: str,
    pipeline: Mapping[str, Any],
    registry: Registry,
    done: Mapping[str, Any],
    sharer: Sharer,
) -> tuple[ReplayStep, ...]:
    """Ordered upstream preprocessing steps between the split/source boundary and the
    model's first input, or ``()`` when the test spectra need no replay."""
    nodes = {n["node_id"]: n for n in pipeline["nodes"]}
    edges = list(pipeline["edges"])

    def into(nid: str, port: str) -> dict[str, Any] | None:
        return next((e for e in edges if e["to_node"] == nid and e["to_port"] == port), None)

    model_edge = into(node_id, "model")
    spectra_edge = into(node_id, "spectra")
    if model_edge is None or spectra_edge is None:
        return ()

    # Follow through validate.cv.model -> underlying model node
    model_node = str(model_edge["from_node"])
    while nodes[model_node]["block_id"] == CrossValidation.block_id:
        inner = into(model_node, "model")
        if inner is None:
            return ()
        model_node = str(inner["from_node"])

    spec_src = str(spectra_edge["from_node"])
    spec_port = str(spectra_edge["from_port"])
    spec_block = str(nodes[spec_src]["block_id"])
    same_split = spec_block.startswith("split.") and spec_port == "test"
    external_ds = spec_block == "data.dataset"
    if not same_split and not external_ds:
        return ()

    model_meta = registry.meta(nodes[model_node]["block_id"])
    if not model_meta.inputs:
        return ()
    cur_edge = into(model_node, model_meta.inputs[0].port_id)
    chain: list[tuple[str, str]] = []
    seen: set[str] = set()
    reached_boundary = False

    while cur_edge is not None:
        src = str(cur_edge["from_node"])
        out_port = str(cur_edge["from_port"])
        if same_split and src == spec_src and out_port == "train":
            reached_boundary = True
            break
        block_id = str(nodes[src]["block_id"])
        if external_ds and block_id == "data.dataset":
            reached_boundary = True
            break
        if src in seen:
            return ()
        seen.add(src)
        meta = registry.meta(block_id)
        if block_id.startswith("split."):
            if not external_ds:
                return ()
            # External dataset: skip past split blocks on the calibration branch
            cur_edge = into(src, meta.inputs[0].port_id) if meta.inputs else None
            continue
        if not meta.inputs or meta.inputs[0].port_type != "Spectra":
            return ()
        chain.append((src, out_port))
        cur_edge = into(src, meta.inputs[0].port_id)

    if not reached_boundary or not chain:
        return ()

    chain.reverse()
    steps: list[ReplayStep] = []
    for nid, out_port in chain:
        block = registry.get(nodes[nid]["block_id"])
        meta = block.metadata()
        first_port = meta.inputs[0].port_id
        state = cast(State, done[f"{nid}:fit"].values[STATE]) if meta.fitted else None
        extra: dict[str, object] = {}
        for e in edges:
            if e["to_node"] == nid and e["to_port"] != first_port:
                val = _lookup_output(e["from_node"], e["from_port"], nodes, registry, done)
                extra[str(e["to_port"])] = sharer.pack(val)
        steps.append(
            ReplayStep(block, nodes[nid].get("params", {}), state, first_port, extra, out_port)
        )
    return tuple(steps)


def apply_replay(
    spectra: SpectralDataset,
    steps: tuple[ReplayStep, ...],
    memo: dict[int, object],
) -> tuple[SpectralDataset, list[Warning]]:
    """Apply ``steps`` in order to ``spectra`` using their already-fitted states."""
    current = spectra
    raised: list[Warning] = []
    for step in steps:
        block = step.block()
        params: object = parse_params(block.params_type, step.params)  # pyright: ignore[reportUnknownVariableType]
        kwargs: dict[str, Any] = {
            step.first_port: current,
            **{k: unpack(v, memo) for k, v in step.extra.items()},
        }
        if step.state is not None:
            kwargs["state"] = step.state
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            out: Any = block.apply(**kwargs, params=params)
        raised.extend(w.message for w in caught if isinstance(w.message, Warning))
        ports = output_names(
            cast(Any, type("_T", (), {"kind": "run"})()),
            step.block.metadata(),
        )
        if len(ports) > 1:
            current = cast(SpectralDataset, dict(out)[step.out_port])
        else:
            current = cast(SpectralDataset, out)
    return current, raised
