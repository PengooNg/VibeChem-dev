# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/runners/test_set.py
"""Upstream preprocessing replay for ``validate.test_set`` (DATA_MODEL.md §4.6).

When a user wires ``split.test`` (or a separate external ``data.dataset``) directly into
``validate.test_set.spectra`` while the model's training branch has preprocessing blocks
(e.g. SNV, MSC, autoscale, impute), those blocks must be applied to the test spectra using
the states already fitted on the training branch (never refitted). Blocks the user already
placed on the test branch must be the first blocks of the training chain; only the rest is
replayed, and any other test branch is an error (RISKS R142). A ``data.select`` that is replayed
does not choose rows: its row choice was made for the training data (:func:`for_new_rows`).

A model that learned a wired ``y`` (Stage 7.4) is scored against that wire too, when it has the
test samples; an external test set brings its own Y.
"""

from __future__ import annotations

import warnings
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, cast

from vibechem_core.block import BLOCK_INPUT_ROWS_MISMATCH, Block, State, parse_params, port
from vibechem_core.blocks.data.select import Select
from vibechem_core.blocks.model._external_y import attach_external_y
from vibechem_core.blocks.validate import ValidationBlock, parse_tests
from vibechem_core.blocks.validate.cv import CrossValidation
from vibechem_core.blocks.validate.test_set import TestSet
from vibechem_core.data import Results, SpectralDataset
from vibechem_core.errors import BlockInputError
from vibechem_core.registry import Registry
from vibechem_engine.compiler import STATE, Task
from vibechem_engine.errors import WARNINGS_LOCK
from vibechem_engine.graph import known_metas, target_wire
from vibechem_engine.runners.cached import output_names
from vibechem_engine.runners.shared import Sharer, unpack

__all__ = [
    "TEST_BRANCH_MISMATCH",
    "TEST_SET",
    "ReplayStep",
    "apply_replay",
    "for_new_rows",
    "replay_steps",
]

TEST_SET = TestSet.block_id
TEST_BRANCH_MISMATCH = "PIPELINE_TEST_BRANCH_MISMATCH"
_STATE_TYPES = frozenset({"Model", "Transform"})


def for_new_rows(
    block_id: str, params: Mapping[str, Any], *, needs_y: bool = False
) -> dict[str, Any]:
    """``params`` of a step before a model, for data the model was not fitted on: without the
    choice of rows of ``data.select``, which was made for the training data, so every new row is
    used. ``needs_y`` keeps ``drop_missing_y``: a test row without a Y value cannot be judged."""
    if block_id != Select.block_id:
        return dict(params)
    every_row: dict[str, Any] = {"row_sample_ids": "", "filter_column": "", "filter_values": ""}
    if not needs_y:
        every_row["drop_missing_y"] = False
    return {**params, **every_row}


class _WiredTarget(Block):
    """Test spectra with the targets of the model's ``y`` wire (engine-internal)."""

    block_id = "validate.wired_target"
    version = "1.0.0"
    icon = "glyph-test-set"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)

    def apply(self, spectra: SpectralDataset, params: object, **wired: Any) -> SpectralDataset:  # noqa: ARG002
        [(target, given)] = wired.items()
        try:
            return attach_external_y(spectra, given, target=cast(Any, target))
        except BlockInputError as exc:
            if exc.code != BLOCK_INPUT_ROWS_MISMATCH:
                raise
            return spectra  # samples from elsewhere: their own targets are the reference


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
    """The training-branch preprocessing steps the test spectra have not been through yet.

    The test branch (from ``split.*:test`` or a ``data.dataset`` to the ``spectra`` input)
    must hold the first steps of the training chain (same blocks and parameters, none
    fitted); the rest of the chain is returned, ``()`` when the branch holds all of it.
    Any other test branch raises ``PIPELINE_TEST_BRANCH_MISMATCH`` (RISKS R142): the test
    rows would reach the model processed otherwise than the training rows.
    """
    nodes = {n["node_id"]: n for n in pipeline["nodes"]}
    edges = list(pipeline["edges"])

    def into(nid: str, port: str) -> dict[str, Any] | None:
        return next((e for e in edges if e["to_node"] == nid and e["to_port"] == port), None)

    def chain_ids(chain: list[tuple[str, str]]) -> str:
        return " > ".join(str(nodes[n]["block_id"]) for n, _ in chain) or "none"

    def mismatch(train: list[tuple[str, str]], test: list[tuple[str, str]]) -> BlockInputError:
        return BlockInputError(
            TEST_BRANCH_MISMATCH,
            {"port_id": "spectra", "expected": chain_ids(train), "found": chain_ids(test)},
        )

    model_edge = into(node_id, "model")
    spectra_edge = into(node_id, "spectra")
    if model_edge is None or spectra_edge is None:
        return ()

    # Follow through validate.cv.model and validate.validation.model -> underlying model node
    model_node = str(model_edge["from_node"])
    combination: list[Mapping[str, Any]] = []  # the steps the validation node chose, and its model
    own_split = False  # the model was fitted without the test rows of its validation node
    while nodes[model_node]["block_id"] in (CrossValidation.block_id, ValidationBlock.block_id):
        if nodes[model_node]["block_id"] == ValidationBlock.block_id:
            results = cast(Results, done[f"{model_node}:run"].values["results"])
            tests = parse_tests(results.details["tests"])
            own_split = own_split or any(t.type == "test_set" for t in tests)
            model_node = str(results.details["shown"]["node_id"])
            shown = next(m for m in results.details["models"] if m["node_id"] == model_node)
            combination = shown.get("steps", [])
            continue
        inner = into(model_node, "model")
        if inner is None:
            raise mismatch([], [])
        model_node = str(inner["from_node"])
    model_meta = registry.meta(nodes[model_node]["block_id"])
    if not model_meta.inputs or model_meta.inputs[0].port_type != "Spectra":
        # e.g. a grid search's model: the training chain it chose is not in the graph
        found = str(nodes[model_node]["block_id"])
        raise BlockInputError(
            TEST_BRANCH_MISMATCH, {"port_id": "model", "expected": "model.*", "found": found}
        )

    # Step 1: the test branch, upstream from the test_set input to its row source
    test: list[tuple[str, str]] = []
    edge: dict[str, Any] | None = spectra_edge
    boundary: tuple[str, str] | None = (
        None  # (node_id, "test") of a split, or (node_id, "") of a dataset
    )
    while edge is not None:
        src, out_port = str(edge["from_node"]), str(edge["from_port"])
        block_id = str(nodes[src]["block_id"])
        if block_id.startswith("split.") and out_port == "test":
            boundary = (src, "test")
            break
        if block_id == "data.dataset":
            boundary = (src, "")
            break
        meta = registry.meta(block_id)
        if any(src == n for n, _ in test) or not meta.inputs or meta.inputs[0].port_type != "Spectra":  # fmt: skip
            break
        test.append((src, out_port))
        edge = into(src, meta.inputs[0].port_id)

    if boundary is None:  # the test rows come from no split test output or dataset
        raise BlockInputError(
            TEST_BRANCH_MISMATCH,
            {
                "port_id": "spectra",
                "expected": "split.*:test or data.dataset",
                "found": chain_ids(test),
            },
        )

    # Step 2: the training chain, upstream from the model's first input to the same split's
    # train output (or to a data.dataset for an external test set); splits on the way are skipped
    train: list[tuple[str, str]] = []
    seen: set[str] = set()
    reached = False
    edge = into(model_node, model_meta.inputs[0].port_id)
    while edge is not None:
        src, out_port = str(edge["from_node"]), str(edge["from_port"])
        block_id = str(nodes[src]["block_id"])
        if boundary[1] == "test" and src == boundary[0] and out_port == "train":
            reached = True
            break
        if boundary[1] == "" and block_id == "data.dataset":
            reached = True
            break
        if src in seen:
            break
        seen.add(src)
        meta = registry.meta(block_id)
        if not meta.inputs:
            break
        if not block_id.startswith("split."):
            if meta.inputs[0].port_type != "Spectra":
                break
            train.append((src, out_port))
        edge = into(src, meta.inputs[0].port_id)

    train.reverse()
    test.reverse()
    # with two validation nodes behind one group, the graph has the choice of the first
    if any(
        s["node_id"] not in nodes or nodes[s["node_id"]].get("params", {}) != s["params"]
        for s in combination
    ) or not {s["node_id"] for s in combination[:-1]} <= {n for n, _ in train}:
        raise mismatch(train, test)
    if not reached or len(test) > len(train):
        raise mismatch(train, test)

    # Step 3: the test branch must be the start of the training chain, with no fitted block
    def params_of(nid: str) -> object:
        block = registry.get(nodes[nid]["block_id"])
        return parse_params(block.params_type, nodes[nid].get("params", {}))  # pyright: ignore[reportUnknownVariableType]

    def side_inputs(nid: str) -> dict[str, tuple[str, str]]:  # e.g. a reference spectrum
        first = registry.meta(nodes[nid]["block_id"]).inputs[0].port_id
        return {
            str(e["to_port"]): (str(e["from_node"]), str(e["from_port"]))
            for e in edges
            if e["to_node"] == nid and e["to_port"] != first
        }

    for (t_id, t_port), (c_id, c_port) in zip(test, train, strict=False):
        t_block = str(nodes[t_id]["block_id"])
        if (
            t_block != nodes[c_id]["block_id"]
            or t_port != c_port
            or registry.meta(t_block).fitted
            or params_of(t_id) != params_of(c_id)
            or side_inputs(t_id) != side_inputs(c_id)
        ):
            raise mismatch(train, test)

    # The graph's states of these steps saw the rows the model was fitted without
    if own_split and any(registry.meta(nodes[n]["block_id"]).fitted for n, _ in train):
        raise BlockInputError(
            TEST_BRANCH_MISMATCH,
            {
                "port_id": "model",
                "expected": f"{ValidationBlock.block_id} without test_set",
                "found": chain_ids(train),
            },
        )

    steps: list[ReplayStep] = []
    for nid, out_port in train[len(test) :]:
        block = registry.get(nodes[nid]["block_id"])
        meta = block.metadata()
        first_port = meta.inputs[0].port_id
        state = cast(State, done[f"{nid}:fit"].values[STATE]) if meta.fitted else None
        extra: dict[str, object] = {}
        for e in edges:
            if e["to_node"] == nid and e["to_port"] != first_port:
                val = _lookup_output(e["from_node"], e["from_port"], nodes, registry, done)
                extra[str(e["to_port"])] = sharer.pack(val)
        params = for_new_rows(nodes[nid]["block_id"], nodes[nid].get("params", {}), needs_y=True)
        steps.append(ReplayStep(block, params, state, first_port, extra, out_port))
    wire = target_wire(known_metas(pipeline, registry), edges, model_node)
    if wire is not None:
        given = _lookup_output(wire[0], wire[1], nodes, registry, done)
        steps.append(ReplayStep(_WiredTarget, {}, None, "spectra", {wire[2]: sharer.pack(given)}, "spectra"))  # fmt: skip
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
        with WARNINGS_LOCK, warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            out: Any = block.apply(**kwargs, params=params)
        raised.extend(w.message for w in caught if isinstance(w.message, Warning))
        ports = output_names(Task("", "", "run", ()), step.block.metadata())
        if len(ports) > 1:
            current = cast(SpectralDataset, dict(out)[step.out_port])
        else:
            current = cast(SpectralDataset, out)
    return current, raised
