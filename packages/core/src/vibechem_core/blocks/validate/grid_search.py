# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/validate/grid_search.py
"""
Block:          Preprocessing grid search (cross-validation of every candidate chain)
Class:          validate
Ports:          in  -> model : Model (refit_per_fold)
                in  -> folds : Folds
                out -> results : Results (kind = search)
Reference:      Engel et al. (2013), TrAC 50, 96-106 (preprocessing chain search);
                Stone (1974), J. R. Stat. Soc. B 36, 111-147
METHODS:        docs/METHODS.md#grid-search, #cv
Implementation: own code; ordering and deduplication after pengoo ``grid_search.py``
                (fixed-order product, ``_step_identity``; TECH_STACK.md §11.2, logic only)
Fitted:         No (the engine runs every candidate as a ``validate.cv`` branch)
Reviewer:       Quan

:func:`candidate_chains` turns the ``search_space`` parameter into the candidate chains
(steps 1-2). The engine runner builds each chain between the node feeding the model
block's first input and a copy of the model block, cross-validates it with
``validate.cv`` on the search's ``folds`` (step 3) and calls ``apply`` with the
candidates and their ``Results`` (steps 4-5). The other parameters are those of
``validate.cv`` and apply to every candidate.
"""

from __future__ import annotations

import dataclasses
import itertools
import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from importlib import resources
from typing import Any, NoReturn, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import (
    BLOCK_PARAM_INVALID,
    Block,
    BlockMeta,
    JSONValue,
    Param,
    SearchOption,
    SearchSpace,
    State,
    parse_params,
    port,
    search_space_value,
)
from vibechem_core.blocks.validate.cv import CVParams
from vibechem_core.data import FoldSet, Results
from vibechem_core.errors import ErrorParam, ParamError, VibeChemWarning
from vibechem_core.registry import Registry

type Chain = tuple[SearchOption, ...]


def _default_space() -> SearchSpace:
    text = resources.files(__package__).joinpath("default_search_space.json").read_text("utf-8")
    space = search_space_value(json.loads(text))
    if space is None:
        raise ValueError("default_search_space.json is not a valid search space")
    return space


DEFAULT_SEARCH_SPACE = _default_space()

# Search size caps (METHODS.md N31, Quan 2026-11-28): N candidates, M LV counts swept
MAX_CANDIDATES = 1000
MAX_LV = 1000
MAX_ITERATIONS = 50_000  # N * M
MAX_SERIAL_ITERATIONS = 1000  # N * M one worker may run (N31, option A)

# Warning: N * M is above the serial limit; the search runs only on several workers
# (``n_iterations``, ``workers``).
VALIDATION_SEARCH_PARALLEL_ONLY = "VALIDATION_SEARCH_PARALLEL_ONLY"


@dataclass(frozen=True)
class GridSearchParams(CVParams):
    search_space: SearchSpace = Param(DEFAULT_SEARCH_SPACE)  # noqa: RUF009 (frozen value)
    n_jobs: int = Param(-10, constraint="n_jobs != 0")


def effective_jobs(n_jobs: int, cpu_count: int) -> int:
    """Workers for ``n_jobs``: positive = that many, negative = all cores minus ``|n_jobs|``;
    at least 1 (METHODS.md N31)."""
    return max(1, n_jobs if n_jobs > 0 else cpu_count + n_jobs)


def check_search_size(n_candidates: int, n_lv: int) -> None:
    """Hard caps of N31, checked before any candidate is built or run: ``ParamError``
    ``BLOCK_PARAM_INVALID`` (``param_id`` ``search_space``) with ``reason``
    ``too_many_candidates`` (N > 1000), ``too_many_lv`` (M > 1000) or
    ``search_too_large`` (N * M > 50000), and ``n_candidates``, ``n_lv``,
    ``n_iterations``, ``limit``."""
    for reason, value, limit in (
        ("too_many_candidates", n_candidates, MAX_CANDIDATES),
        ("too_many_lv", n_lv, MAX_LV),
        ("search_too_large", n_candidates * n_lv, MAX_ITERATIONS),
    ):
        if value > limit:
            raise ParamError(
                BLOCK_PARAM_INVALID,
                {
                    "param_id": "search_space",
                    "reason": reason,
                    "n_candidates": n_candidates,
                    "n_lv": n_lv,
                    "n_iterations": n_candidates * n_lv,
                    "limit": limit,
                },
            )


def check_serial(n_iterations: int, workers: int) -> VibeChemWarning | None:
    """Serial limit of N31 (Quan, option A) for a search of ``n_iterations`` (N * M) on
    ``workers`` workers: above 1000 with one worker ``ParamError`` ``BLOCK_PARAM_INVALID``
    (``param_id`` ``n_jobs``, ``reason`` ``serial_too_large``, ``n_iterations``,
    ``workers``, ``limit``); above 1000 with several the warning to raise on the search
    node; else ``None``."""
    if n_iterations <= MAX_SERIAL_ITERATIONS:
        return None
    params: dict[str, ErrorParam] = {"n_iterations": n_iterations, "workers": workers}
    if workers <= 1:
        reason: dict[str, ErrorParam] = {"param_id": "n_jobs", "reason": "serial_too_large"}
        raise ParamError(BLOCK_PARAM_INVALID, {**reason, **params, "limit": MAX_SERIAL_ITERATIONS})
    return VibeChemWarning(VALIDATION_SEARCH_PARALLEL_ONLY, params)


def spectra_output(meta: BlockMeta) -> str | None:
    """Output port a chain step passes on, or ``None`` if the block is not a step: its
    first input is ``Spectra``, every other input is optional, and it has a ``Spectra``
    output."""
    if not meta.inputs or meta.inputs[0].port_type != "Spectra":
        return None
    if any(p.required for p in meta.inputs[1:]):
        return None
    return next((p.port_id for p in meta.outputs if p.port_type == "Spectra"), None)


def is_model_block(meta: BlockMeta) -> bool:
    """True when ``meta`` is a predictive/model block (first input ``Spectra``, ``Model`` output)."""
    if not meta.inputs or meta.inputs[0].port_type != "Spectra":
        return False
    return any(p.port_type == "Model" for p in meta.outputs)


@dataclass(frozen=True)
class _ModelOverride:
    """One model hyperparameter override from a ``search_space`` slot."""

    slot: int
    option: int
    params: Mapping[str, JSONValue]


def candidate_chains(
    space: SearchSpace,
    registry: Registry,
    *,
    model_block_id: str | None = None,
    model_params: Mapping[str, object] | None = None,
) -> list[Chain]:
    """Steps 1-2: the candidate chains of ``space``, deduplicated, in product order.

    When ``model_block_id`` is given (the wired model block of ``validate.grid_search`` or
    ``validate.nested_cv``), slots may also include options for that model block to tune
    model hyperparameters alongside preprocessing steps. Multiple model slots merge their
    explicit parameter overrides onto ``model_params`` in slot order and are validated
    against the model's ``params_type``, appearing as one canonical trailing entry in the
    returned chain. When no slot carries a model option, chains contain only preprocessing
    steps (identical to earlier versions).

    Raises ``ParamError`` ``BLOCK_PARAM_INVALID`` (``param_id`` = ``search_space``,
    ``slot``, ``option``) for an unknown block (``reason`` ``unknown_block``), a block
    that is not a Spectra step or matching model block (``not_a_spectra_step``) or bad
    option params (the option's own ``reason``, its ``param_id`` as ``value``).
    """
    # Step 1: every option checked against the registry, params filled with defaults
    slots: list[list[SearchOption | _ModelOverride | None]] = []
    has_model_options = False
    base_model_params: dict[str, object] = dict(model_params or {})
    for s, slot in enumerate(space.slots):
        slots.append([])
        for o, option in enumerate(slot):
            if option is None:
                slots[-1].append(None)
                continue
            where: dict[str, int] = {"slot": s, "option": o}
            if option.block_id not in registry:
                _invalid("unknown_block", option.block_id, where)
            block = registry.get(option.block_id)
            meta = block.metadata()
            if (
                model_block_id is not None
                and option.block_id == model_block_id
                and is_model_block(meta)
            ):
                try:
                    parse_params(block.params_type, {**base_model_params, **option.params})
                except ParamError as exc:
                    _invalid(str(exc.params.get("reason")), exc.params.get("param_id"), where)
                has_model_options = True
                slots[-1].append(_ModelOverride(s, o, option.params))
                continue
            if spectra_output(meta) is None:
                _invalid("not_a_spectra_step", option.block_id, where)
            try:
                parsed: object = parse_params(block.params_type, option.params)  # pyright: ignore[reportUnknownVariableType]
            except ParamError as exc:
                _invalid(str(exc.params.get("reason")), exc.params.get("param_id"), where)
            full = json.loads(json.dumps(dataclasses.asdict(cast(Any, parsed))))  # tuples -> lists
            slots[-1].append(SearchOption(option.block_id, cast(dict[str, JSONValue], full)))

    # Step 2: fixed-order product (last slot fastest), null steps dropped; model overrides
    # merged onto base_model_params; equal chains kept once, the first one
    model_block = registry.get(model_block_id) if has_model_options and model_block_id else None
    chains: dict[str, Chain] = {}
    for combo in itertools.product(*slots):
        prep: list[SearchOption] = []
        overrides: list[_ModelOverride] = []
        for item in combo:
            if isinstance(item, _ModelOverride):
                overrides.append(item)
            elif item is not None:
                prep.append(item)
        if model_block is not None and model_block_id is not None:
            merged: dict[str, object] = dict(base_model_params)
            for ov in overrides:
                merged.update(ov.params)
            try:
                parsed_model: object = parse_params(model_block.params_type, merged)  # pyright: ignore[reportUnknownVariableType]
            except ParamError as exc:
                last = overrides[-1] if overrides else _ModelOverride(0, 0, {})
                _invalid(
                    str(exc.params.get("reason")),
                    exc.params.get("param_id"),
                    {"slot": last.slot, "option": last.option},
                )
            full_model = json.loads(json.dumps(dataclasses.asdict(cast(Any, parsed_model))))
            prep.append(SearchOption(model_block_id, cast(dict[str, JSONValue], full_model)))
        chain = tuple(prep)
        chains.setdefault(chain_label(chain), chain)
    return list(chains.values())


def chain_label(chain: Chain) -> str:
    """Canonical JSON of a chain: ``[{"block_id", "params"}, ...]`` with sorted keys."""
    steps = [{"block_id": o.block_id, "params": dict(o.params)} for o in chain]
    return json.dumps(steps, sort_keys=True, separators=(",", ":"))


def _invalid(reason: str, value: ErrorParam, where: dict[str, int]) -> NoReturn:
    params: dict[str, Any] = {"param_id": "search_space", "reason": reason, **where}
    if isinstance(value, str):
        params["value"] = value
    raise ParamError(BLOCK_PARAM_INVALID, params)


class GridSearch(Block):
    block_id = "validate.grid_search"
    version = "1.0.0"
    icon = "glyph-grid-search"
    references = ("engel2013preprocessing", "stone1974cv")
    fitted = False
    cost = "heavy"
    inputs = (port("model", "Model", refit_per_fold=True), port("folds", "Folds"))
    outputs = (port("results", "Results"),)
    params_type = GridSearchParams

    def apply(
        self,
        model: State,  # noqa: ARG002  (the graph's model; candidates are copies of its block)
        folds: FoldSet,  # noqa: ARG002  (shared by every candidate; already used there)
        params: GridSearchParams,  # noqa: ARG002
        candidates: Sequence[tuple[Chain, Results]],
    ) -> Results:
        if not candidates:
            raise ValueError("a grid search needs at least one candidate")
        # Step 4: one row per candidate, in candidate order: its chain, its chosen LV count
        # and its CV metrics (validate.cv names)
        names = list(candidates[0][1].metrics)
        table: dict[str, NDArray[Any]] = {
            "candidate": np.arange(len(candidates)),
            "chain": np.array([chain_label(c) for c, _ in candidates], dtype=np.str_),
            **{m: np.array([r.metrics[m] for _, r in candidates]) for m in names},
        }

        # Step 5: best = smallest RMSECV at the candidate's own n_lv on its CV curve (the
        # value its LV rule chose on); ties -> the first candidate
        criterion = np.array([r.details["rmsecv"][int(r.metrics["n_lv"])] for _, r in candidates])
        table["rmsecv_at_n_lv"] = criterion
        best = int(np.argmin(criterion))
        chosen = candidates[best][1]
        return Results(
            kind="search",
            metrics=dict(chosen.metrics),
            y_unit=chosen.y_unit,
            predictions=chosen.predictions,
            candidates=table,
            details={
                "best": best,
                "best_chain": chain_label(candidates[best][0]),
                "n_candidates": len(candidates),
                "criterion": "rmsecv_at_n_lv",
                "lv_rule": chosen.details["lv_rule"],
                "aggregation": chosen.details["aggregation"],
            },
        )
