# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/runners/search.py
"""Grid-search candidates as pipeline branches (METHODS.md#grid-search step 3).

:func:`expand_search` adds one branch per candidate chain of a ``validate.grid_search``
node ``S`` to the pipeline document: the chain's steps between the node that feeds the
model block's first input and a copy of the model block (same params, same other
inputs), then a ``validate.cv`` node with the search's CV params on the search's
``folds``. The compiler then builds each branch's fold plan and checks it for leakage
like any other validation node, so a candidate's results are those of a separate
``validate.cv`` run of its chain. Generated node ids start with ``<S>.c<i>``.

A ``validate.nested_cv`` node is expanded the same way (its outer folds run on these
branches, METHODS.md#nested-cv).

A search node of a ``validate.validation`` sub-run has the key ``choices`` (:class:`Choices`)
instead of a ``search_space``: the combinations of the groups and values to try before the
model (ADR-013), each with a model of its own. Their branches hang on the validated rows
themselves, and :attr:`Search.shared` names the steps that several of them begin with, so that
the runner computes each of those once per fold.

:func:`expand_search` also sets the search's workers w = min(``effective_jobs(n_jobs)``, executor workers)
and checks the serial limit (METHODS.md N31, decision by Quan: option A).
"""

from __future__ import annotations

import dataclasses
import hashlib
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, cast

from vibechem_core.block import SearchOption, parse_params
from vibechem_core.blocks.validate.cv import CrossValidation, CVParams
from vibechem_core.blocks.validate.grid_search import (
    Chain,
    GridSearch,
    GridSearchParams,
    candidate_chains,
    check_search_size,
    check_serial,
    effective_jobs,
    spectra_output,
)
from vibechem_core.errors import VibeChemWarning
from vibechem_core.registry import Registry

__all__ = ["CHOICES", "GRID_SEARCH", "Choice", "Choices", "Search", "expand_search"]

GRID_SEARCH = GridSearch.block_id
CHOICES = "choices"  # key of a search node document
_CV_PARAMS = frozenset(f.name for f in dataclasses.fields(CVParams))

type Stream = tuple[str, str]  # (node, output port)


@dataclass(frozen=True, slots=True)
class Choice:
    """One combination: its steps as ``(node of the pipeline, block, params)``, the model last,
    and the block (with its own parameters) that cross-validates it."""

    steps: tuple[tuple[str, str, Mapping[str, Any]], ...]
    cv_block: str = CrossValidation.block_id
    cv_params: Mapping[str, Any] = dataclasses.field(default_factory=dict[str, Any])


@dataclass(frozen=True, slots=True)
class Choices:
    """The combinations of a search: ``rows`` feeds the first step of each, and ``sides`` has
    the other inputs ``(port, source)`` of the pipeline nodes the steps come from."""

    rows: Stream
    choices: tuple[Choice, ...]
    sides: Mapping[str, Sequence[tuple[str, Stream]]]


@dataclass(frozen=True, slots=True)
class Search:
    """One expanded search: per candidate its chain and its ``validate.cv`` node id, in
    candidate order; ``workers`` = the core budget of the stages with its branch tasks;
    ``warning`` = ``VALIDATION_SEARCH_PARALLEL_ONLY`` for the search node, if raised;
    ``generated`` = every added node by id, with the ``validate.cv`` node id of its candidate;
    ``shared`` = by added step, a name that is equal for steps that compute the same."""

    branches: list[tuple[Chain, str]]
    workers: int
    warning: VibeChemWarning | None
    generated: dict[str, str]
    shared: dict[str, str] = dataclasses.field(default_factory=dict[str, str])


def expand_search(
    pipeline: Mapping[str, Any],
    node_id: str,
    registry: Registry,
    *,
    max_workers: int,
    cpu_count: int,
) -> tuple[dict[str, Any], Search]:
    """``pipeline`` with the candidate branches of search node ``node_id`` (any block with
    ``GridSearchParams``), and the :class:`Search` (``max_workers`` = the executor's workers).

    Raises ``ParamError`` (``BLOCK_PARAM_INVALID``) for bad search params, a search
    above the N31 caps or above the serial limit with one worker (checked before any
    branch is built); ``ValueError``
    when ``validate.cv`` is not registered. ``pipeline`` must have passed the graph checks.
    """
    if CrossValidation.block_id not in registry:
        raise ValueError(f"{GRID_SEARCH} needs {CrossValidation.block_id} in the registry")
    nodes = [dict(n) for n in pipeline["nodes"]]
    edges = [dict(e) for e in pipeline["edges"]]
    by_id = {n["node_id"]: n for n in nodes}
    search = by_id[node_id]
    raw: Mapping[str, Any] = search.get("params", {})
    params = cast(GridSearchParams, parse_params(registry.get(search["block_id"]).params_type, raw))

    workers = min(effective_jobs(params.n_jobs, cpu_count), max_workers)
    cv_params = {k: v for k, v in raw.items() if k in _CV_PARAMS}
    if CHOICES in search:
        folds = next((e["from_node"], e["from_port"]) for e in edges if e["to_node"] == node_id and e["to_port"] == "folds")  # fmt: skip
        more, wires, found = _expand_choices(node_id, folds, search[CHOICES], cv_params, registry, workers)  # fmt: skip
        return {**pipeline, "nodes": nodes + more, "edges": edges + wires}, found

    def into(node: str, port: str) -> dict[str, Any]:
        return next(e for e in edges if e["to_node"] == node and e["to_port"] == port)

    model_edge, folds_edge = into(node_id, "model"), into(node_id, "folds")
    model = by_id[model_edge["from_node"]]
    chains = candidate_chains(
        params.search_space,
        registry,
        model_block_id=model["block_id"],
        model_params=model.get("params", {}),
    )
    # M = largest maximum LV count across candidates (N31); a bad value fails on the model node
    tuning = getattr(registry.get(model["block_id"]), "tuning_param", None)
    m = 1
    if tuning is not None:
        default_lv = getattr(registry.get(model["block_id"]).params_type(), tuning, 1)
        base_lv = model.get("params", {}).get(tuning, default_lv)
        m = base_lv if type(base_lv) is int else 1
        for chain in chains:
            for step in chain:
                if step.block_id == model["block_id"]:
                    cand_lv = step.params.get(tuning, m)
                    if type(cand_lv) is int and cand_lv > m:
                        m = cand_lv
    check_search_size(len(chains), m)
    warning = check_serial(len(chains) * m, workers)
    first = registry.meta(model["block_id"]).inputs[0].port_id
    feed = into(model["node_id"], first)
    others = [e for e in edges if e["to_node"] == model["node_id"] and e["to_port"] != first]

    branches: list[tuple[Chain, str]] = []
    generated: dict[str, str] = {}
    for i, chain in enumerate(chains):
        cand, start = f"{node_id}.c{i}", len(nodes)
        added: list[tuple[str, str, str, str]] = []
        prev: tuple[str, str] = (feed["from_node"], feed["from_port"])
        prep_steps = [s for s in chain if s.block_id != model["block_id"]]
        model_step = next((s for s in chain if s.block_id == model["block_id"]), None)
        for j, step in enumerate(prep_steps):
            step_id, meta = f"{cand}.s{j}", registry.meta(step.block_id)
            nodes.append(
                {"node_id": step_id, "block_id": step.block_id, "params": dict(step.params)}
            )
            added.append((prev[0], prev[1], step_id, meta.inputs[0].port_id))
            prev = (step_id, str(spectra_output(meta)))
        model_id = f"{cand}.model"
        model_node = (
            {**model, "node_id": model_id, "params": dict(model_step.params)}
            if model_step is not None
            else {**model, "node_id": model_id}
        )
        nodes.append(model_node)
        added.append((prev[0], prev[1], model_id, first))
        added += [(e["from_node"], e["from_port"], model_id, e["to_port"]) for e in others]
        nodes.append({"node_id": cand, "block_id": CrossValidation.block_id, "params": cv_params})
        added.append((model_id, model_edge["from_port"], cand, "model"))
        added.append((folds_edge["from_node"], folds_edge["from_port"], cand, "folds"))
        edges += [
            {
                "edge_id": f"{cand}.e{k}",
                "from_node": a,
                "from_port": ap,
                "to_node": b,
                "to_port": bp,
            }
            for k, (a, ap, b, bp) in enumerate(added)
        ]
        branches.append((chain, cand))
        generated.update((n["node_id"], cand) for n in nodes[start:])
    expanded = {**pipeline, "nodes": nodes, "edges": edges}
    return expanded, Search(branches, workers, warning, generated)


def _expand_choices(
    node_id: str,
    folds: Stream,
    found: Choices,
    cv_params: Mapping[str, Any],
    registry: Registry,
    workers: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], Search]:
    """The branch nodes and edges of a search over ``found``, and the :class:`Search`."""
    m = 1  # largest LV count, for the size caps of N31
    for choice in found.choices:
        _, block_id, params = choice.steps[-1]
        tuning = getattr(registry.get(block_id), "tuning_param", None)
        if tuning is not None:
            m = max(m, getattr(parse_params(registry.get(block_id).params_type, params), tuning))  # pyright: ignore[reportUnknownArgumentType, reportUnknownVariableType]
    check_search_size(len(found.choices), m)
    warning = check_serial(len(found.choices) * m, workers)

    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []
    branches: list[tuple[Chain, str]] = []
    generated: dict[str, str] = {}
    shared: dict[str, str] = {}

    def wire(cv: str, source: Stream, node: str, port: str) -> None:
        edges.append(
            {"edge_id": f"{cv}.e{len(edges)}", "from_node": source[0], "from_port": source[1],
             "to_node": node, "to_port": port}
        )  # fmt: skip

    for i, choice in enumerate(found.choices):
        cv, before, name = f"{node_id}.c{i}", found.rows, ""
        chain: list[SearchOption] = []
        for j, (origin, block_id, params) in enumerate(choice.steps):
            meta = registry.meta(block_id)
            is_model = j == len(choice.steps) - 1
            step_id = f"{cv}.model" if is_model else f"{cv}.s{j}"
            parsed = cast(Any, parse_params(registry.get(block_id).params_type, params))  # pyright: ignore[reportUnknownVariableType]
            full = json.loads(json.dumps(dataclasses.asdict(parsed)))  # tuples -> lists
            sides = found.sides.get(origin, ())
            text = json.dumps([name, block_id, full, sides], sort_keys=True)
            name = hashlib.sha256(text.encode()).hexdigest()
            chain.append(SearchOption(block_id, full))
            nodes.append({"node_id": step_id, "block_id": block_id, "params": dict(params)})
            generated[step_id], shared[step_id] = cv, name
            wire(cv, before, step_id, meta.inputs[0].port_id)
            for port_id, source in sides:
                wire(cv, source, step_id, port_id)
            port = next(p.port_id for p in meta.outputs if p.port_type == "Model") if is_model else spectra_output(meta)  # fmt: skip
            before = (step_id, str(port))
        own = {**cv_params, **choice.cv_params}
        nodes.append({"node_id": cv, "block_id": choice.cv_block, "params": own})
        generated[cv] = cv
        wire(cv, before, cv, "model")
        wire(cv, folds, cv, "folds")
        branches.append((tuple(chain), cv))
    return nodes, edges, Search(branches, workers, warning, generated, shared)
