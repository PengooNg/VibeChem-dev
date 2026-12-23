# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/compiler/combinations.py
"""The combinations a ``validate.validation`` node chooses among (ADR-013, plan §6.7).

:func:`expand_combinations` turns the executable groups and ``try`` values on the way to one
model into fixed chains, each a list of steps with one value per parameter, ending with
the model. The order is always the same (members and values in the order of the document,
shorter orders of a ``best_of`` first) and equal chains are kept once, the first one. What
the kinds of group mean, and how combinations are counted without listing them, is in
:mod:`vibechem_engine.graph.groups`.

The values of a model's ``tuning_param`` (the LV counts of PLS and PCR) make no chains of
their own: one fit gives them all. The model step then has the largest value and
:attr:`CandidateChain.tuning_values` says which ones may be chosen.
"""

from __future__ import annotations

import dataclasses
import itertools
import json
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, NamedTuple, cast

from vibechem_core.block import parse_params
from vibechem_core.errors import VibeChemError
from vibechem_core.registry import Registry
from vibechem_engine.graph import PIPELINE_TOO_MANY_COMBINATIONS, SearchGraph, known_metas
from vibechem_engine.graph.groups import SCALING_BLOCKS, GraphGroup

__all__ = [
    "CandidateChain",
    "Step",
    "expand_combinations",
    "expand_path",
    "first_steps",
    "sequential_candidates",
    "validation_targets",
]


class Step(NamedTuple):
    """A node of the pipeline with one value per parameter."""

    node_id: str
    block_id: str
    params: Mapping[str, Any]


@dataclass(frozen=True, slots=True)
class CandidateChain:
    """One combination: its steps in order, the model last."""

    steps: tuple[Step, ...]
    tuning_values: tuple[Any, ...] | None = None
    """The values of the model's ``tuning_param`` to choose from; ``None`` = the model's own."""


class _Option(NamedTuple):
    step: Step
    key: str  # equal for steps that compute the same


type _Options = tuple[_Option, ...]  # one way through a part of the path; () = left out


def validation_targets(
    pipeline: Mapping[str, Any], registry: Registry, validation_id: str
) -> list[str]:
    """What is wired into Validation node ``validation_id``: a model node or a ``one_of``
    group of models each, for :func:`expand_combinations`."""
    return _search(pipeline, registry).targets(validation_id)


def expand_combinations(
    pipeline: Mapping[str, Any], registry: Registry, target: str
) -> list[CandidateChain]:
    """Every combination on the way to ``target`` (from :func:`validation_targets`).

    The first step reads the rows that Validation folds. Raises ``VibeChemError``
    ``PIPELINE_TOO_MANY_COMBINATIONS`` above the limit, before anything is listed,
    ``ParamError`` for a ``try`` value a block refuses, and ``ValueError`` when ``target`` is
    not wired to any data.
    """
    search = _search(pipeline, registry)
    return expand_path(search, _path(search, target))


def expand_path(search: SearchGraph, path: Sequence[str]) -> list[CandidateChain]:
    """:func:`expand_combinations` for a ``path`` of ``search``."""
    if (params := search.too_many(path)) is not None:
        raise VibeChemError(PIPELINE_TOO_MANY_COMBINATIONS, params)
    chains: list[CandidateChain] = []
    for options in _in_order(search, path):
        steps = tuple(o.step for o in options)
        tuning = search.tuning_values(steps[-1].node_id) if steps else None
        chains.append(CandidateChain(steps, None if tuning is None else tuple(tuning)))
    return chains


def first_steps(search: SearchGraph, unit: str) -> tuple[Step, ...]:
    """The first way through ``unit``, a node or a group; for one with nothing to choose, the
    only one."""
    return tuple(o.step for o in _ways(search, unit)[0])


def sequential_candidates(pipeline: Mapping[str, Any], registry: Registry, target: str) -> int:
    """How many combinations are left when the groups are chosen one after another: the
    sum of their sizes, not the product (hint above the limit)."""
    search = _search(pipeline, registry)
    return search.sequential_size(_path(search, target))


def _search(pipeline: Mapping[str, Any], registry: Registry) -> SearchGraph:
    return SearchGraph(pipeline, known_metas(pipeline, registry), registry)


def _path(search: SearchGraph, target: str) -> tuple[str, ...]:
    path = search.path(target)
    if path is None:
        raise ValueError(f"{target!r} is not wired to any data")
    return path


def _once(ways: Iterable[_Options]) -> list[_Options]:
    """``ways`` without repeats, in order."""
    found: dict[tuple[str, ...], _Options] = {}
    for way in ways:
        found.setdefault(tuple(o.key for o in way), way)
    return list(found.values())


def _in_order(search: SearchGraph, units: Sequence[str]) -> list[_Options]:
    """Every way through ``units``, one after another (the last one varies fastest)."""
    each = [_ways(search, unit) for unit in units]
    return _once(tuple(itertools.chain(*way)) for way in itertools.product(*each))


def _ways(search: SearchGraph, unit: str) -> list[_Options]:
    group = search.groups.get(unit)
    if group is None:
        return _once((o,) for o in _settings(search, unit))
    if group.kind == "all_of":
        return _in_order(search, group.members)
    if group.kind == "one_of":
        ways = [w for m in group.members for w in _ways(search, m)]
        return _once([*ways, ()] if group.allow_none else ways)
    sequences = [_in_order(search, s) for s in search.sequences(group)[0]]
    return sequences[0] if len(sequences) == 1 else _once(_any_order(sequences, group))


def _any_order(parts: Sequence[list[_Options]], group: GraphGroup) -> Iterator[_Options]:
    """A ``best_of``: ``parts`` in every order, with every subset if some may be left out."""
    for n in range(0 if group.allow_skip else len(parts), len(parts) + 1):
        for order in itertools.permutations(parts, n):
            for way in itertools.product(*order):
                used = [part for part in way if part]
                scaling = [part[-1].step.block_id in SCALING_BLOCKS for part in used]
                if not group.scaling_last or scaling == sorted(scaling):
                    yield tuple(itertools.chain(*used))


def _settings(search: SearchGraph, node_id: str) -> Iterator[_Option]:
    """One option per setting of a node. Its key has the block and all its parameters, defaults
    included, and its other inputs: two MSC steps with different references are not equal."""
    block_id = search.nodes[node_id].block_id
    params_type: type[object] = search.registry.get(block_id).params_type
    tuning = search.tuning_values(node_id)
    for params in search.settings(node_id):
        full = dataclasses.asdict(cast(Any, parse_params(params_type, params)))
        key = json.dumps([block_id, full, tuning, search.side_inputs(node_id)], sort_keys=True)
        yield _Option(Step(node_id, block_id, params), key)
