# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/runners/permutation.py
"""Parallel permutation-test execution (T6.05b, METHODS.md#permutation-test).

Each permutation ``b in 0..B-1`` runs as one scheduler :class:`~vibechem_engine.scheduler.Job`
in a worker process (:func:`execute_permutation`), with the fold-source ``Spectra`` shared
by reference via :class:`~vibechem_engine.runners.shared.Sharer` and a deterministic seed
derived from ``SeedSequence([node_seed, params.seed])``. Because every job carries its own
seed and depends on no mutable shared state, results are identical on 1 and on N workers.
"""

from __future__ import annotations

import hashlib
import inspect
import warnings
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, cast

import numpy as np

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, Block, State, parse_params
from vibechem_core.blocks.model._classify import single_class_state
from vibechem_core.blocks.model._external_y import attach_external_y
from vibechem_core.blocks.validate.cv import FoldRun
from vibechem_core.blocks.validate.permutation import (
    PermutationParams,
    PermutationScore,
    PermutationTest,
    permute_target,
    score_calibration,
    score_cv_runs,
    score_round,
    target_correlation,
)
from vibechem_core.data import FoldSet, SpectralDataset
from vibechem_core.errors import BlockInputError
from vibechem_core.registry import Registry
from vibechem_engine.compiler import STATE, FoldPlan, Task, fold_rows
from vibechem_engine.errors import WARNINGS_LOCK
from vibechem_engine.graph import Y_PORT, node_meta
from vibechem_engine.runners.cached import output_names
from vibechem_engine.runners.shared import Sharer, unpack

__all__ = [
    "PERMUTATION",
    "PermutationJob",
    "PermutationStep",
    "build_permutation_job",
    "execute_permutation",
    "fixed_model_lv",
    "full_model_input",
    "permutation_root_seed",
]

PERMUTATION = PermutationTest.block_id
_STATE_TYPES = frozenset({"Model", "Transform"})


@dataclass(frozen=True, slots=True)
class PermutationStep:
    """One node inside the refit subgraph, in topological order."""

    node_id: str
    block: type[Block]
    fitted: bool
    params: Mapping[str, Any]
    inputs: tuple[tuple[str, str, str], ...]  # (to_port, from_node, from_port)
    state_ports: tuple[str, ...]
    data_ports: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class PermutationJob:
    """Picklable worker payload for one permutation run (arrays shared via ``Sharer``)."""

    source_key: tuple[str, str]
    source_spectra: object
    folds: object
    steps: tuple[PermutationStep, ...]
    external: Mapping[tuple[str, str], object]
    model_node: str
    model_first_input: tuple[str, str]
    n_lv: int
    is_classification: bool
    params: PermutationParams


def permutation_root_seed(node_seed: int, param_seed: int) -> int:
    """Deterministic 53-bit root seed mixing the run's node seed and ``params.seed``."""
    seq = np.random.SeedSequence([node_seed, param_seed])
    return int(seq.generate_state(1, np.uint64)[0] >> 11)


def fixed_model_lv(
    plan: FoldPlan, nodes: Mapping[str, Mapping[str, Any]], model: State
) -> int | None:
    """Return ``n_components`` when the wired model uses ``n_components_mode = fixed``."""
    model_node = nodes[plan.refit_edge["from_node"]]
    raw_params: object = model_node.get("params", {})
    if isinstance(raw_params, Mapping):
        params_map = cast(Mapping[str, Any], raw_params)
        if params_map.get("n_components_mode") == "fixed":
            n_comp = model.values.get("n_components")
            if isinstance(n_comp, int):
                return n_comp
    return None


def full_model_input(
    plan: FoldPlan,
    tasks: tuple[Task, ...],
    done: Mapping[str, Any],
    registry: Registry,
    nodes: Mapping[str, Mapping[str, Any]],
) -> SpectralDataset:
    """Full-row ``Spectra`` feeding the model node's first input port (for calibration score)."""
    model_node_id = str(plan.refit_edge["from_node"])
    model_meta = registry.meta(nodes[model_node_id]["block_id"])
    fit_task = next((t for t in tasks if t.task_id == f"{model_node_id}:fit"), None)
    if fit_task is None or not model_meta.inputs:
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {"port_id": "model", "requirement": "predictive_model"},
        )
    first_port = model_meta.inputs[0].port_id
    wired = next(i for i in fit_task.inputs if i.port_id == first_port)
    val = done[wired.task_id].values[wired.output]
    if not isinstance(val, SpectralDataset):
        raise BlockInputError(
            BLOCK_INPUT_REQUIREMENT_MISSING,
            {"port_id": "model", "requirement": "predictive_model"},
        )
    return _with_target(plan, val, done)


def _with_target(plan: FoldPlan, data: SpectralDataset, done: Mapping[str, Any]) -> SpectralDataset:
    """``data`` with the targets of the model's wired ``y``, if it has one."""
    if plan.target is None:
        return data
    given = done[plan.target.task_id].values[plan.target.output]
    target: Any = plan.target.port_id
    return attach_external_y(data, given, target=target)


def build_permutation_job(
    plan: FoldPlan,
    pipeline: Mapping[str, Any],
    registry: Registry,
    done: Mapping[str, Any],
    sharer: Sharer,
    *,
    n_lv: int,
    is_classification: bool,
    params: PermutationParams,
) -> PermutationJob:
    """Build the shared, picklable :class:`PermutationJob` for ``plan``."""
    nodes = {n["node_id"]: n for n in pipeline["nodes"]}
    edges = list(pipeline["edges"])
    inside = set(plan.nodes)
    source_key = (plan.source.task_id.split(":", 1)[0], plan.source.output)
    model_node_id = str(plan.refit_edge["from_node"])

    external: dict[tuple[str, str], object] = {}
    steps: list[PermutationStep] = []
    model_first_input: tuple[str, str] | None = None

    for nid in plan.nodes:
        node = nodes[nid]
        block = registry.get(node["block_id"])
        meta = block.metadata()
        raw_params = dict(node.get("params", {}))
        if nid == model_node_id and getattr(block, "tuning_param", None) == "n_components":
            # Fit only up to the fixed n_lv; search_max safely caps if a fold has fewer rank dims
            raw_params["n_components"] = n_lv
            raw_params["n_components_mode"] = "search_max"
        incoming = [e for e in edges if e["to_node"] == nid]
        if nid == model_node_id and plan.target is not None:  # the shuffled rows have it
            incoming = [e for e in incoming if e["to_port"] != Y_PORT]
        inputs = tuple(
            (str(e["to_port"]), str(e["from_node"]), str(e["from_port"])) for e in incoming
        )
        for to_port, fn, fp in inputs:
            if nid == model_node_id and to_port == meta.inputs[0].port_id:
                model_first_input = (fn, fp)
            if fn not in inside and (fn, fp) != source_key and (fn, fp) not in external:
                src_meta = node_meta(nodes[fn], registry)
                out_type = next(p.port_type for p in src_meta.outputs if p.port_id == fp)
                if src_meta.fitted and out_type in _STATE_TYPES:
                    val = done[f"{fn}:fit"].values[STATE]
                else:
                    tid = f"{fn}:apply" if src_meta.fitted else f"{fn}:run"
                    val = done[tid].values[fp]
                external[(fn, fp)] = sharer.pack(val)
        state_ports = tuple(
            p.port_id for p in meta.outputs if meta.fitted and p.port_type in _STATE_TYPES
        )
        data_ports = output_names(Task("", nid, "run", ()), meta)
        steps.append(
            PermutationStep(
                node_id=nid,
                block=block,
                fitted=meta.fitted,
                params=raw_params,
                inputs=inputs,
                state_ports=state_ports,
                data_ports=data_ports,
            )
        )

    assert model_first_input is not None
    source_spectra = _with_target(plan, done[plan.source.task_id].values[plan.source.output], done)
    folds = done[plan.folds.task_id].values[plan.folds.output]
    return PermutationJob(
        source_key=source_key,
        source_spectra=sharer.pack(source_spectra),
        folds=sharer.pack(folds),
        steps=tuple(steps),
        external=external,
        model_node=model_node_id,
        model_first_input=model_first_input,
        n_lv=n_lv,
        is_classification=is_classification,
        params=params,
    )


def _step_rng(root_seed: int, tag: str, parsed_params: object) -> np.random.Generator:
    word = int.from_bytes(hashlib.sha256(tag.encode()).digest()[:8], "little")
    own: object = getattr(parsed_params, "seed", None)
    entropy: Any = [root_seed, word] if own is None else [root_seed, word, cast(int, own)]
    return np.random.default_rng(np.random.SeedSequence(entropy))


def _call_block(
    method: Any,
    kwargs: dict[str, object],
    parsed: object,
    seed: int,
    tag: str,
) -> Any:
    if "rng" in inspect.signature(method).parameters:
        kwargs = {**kwargs, "rng": _step_rng(seed, tag, parsed)}
    return method(**kwargs, params=parsed)


def _store_outputs(
    target: dict[tuple[str, str], object], node_id: str, data_ports: tuple[str, ...], result: Any
) -> None:
    if len(data_ports) > 1:
        for port_id, val in cast(Mapping[str, object], result).items():
            target[(node_id, port_id)] = val
    elif data_ports:
        target[(node_id, data_ports[0])] = result


def _run_subgraph(
    train_ds: SpectralDataset,
    val_ds: SpectralDataset | None,
    job: PermutationJob,
    external: Mapping[tuple[str, str], object],
    run_seed: int,
    scope_tag: str,
) -> tuple[State, SpectralDataset]:
    """Fit the refit subgraph on ``train_ds`` and apply to ``train_ds`` (and ``val_ds`` if given)."""
    train_vals: dict[tuple[str, str], object] = {**external, job.source_key: train_ds}
    val_vals: dict[tuple[str, str], object] | None = (
        None if val_ds is None else {**external, job.source_key: val_ds}
    )
    model_state: State | None = None

    for step in job.steps:
        block = step.block()
        parsed = cast(object, parse_params(block.params_type, step.params))  # pyright: ignore[reportUnknownArgumentType]
        train_kwargs = {to_p: train_vals[(fn, fp)] for to_p, fn, fp in step.inputs}

        if step.fitted:
            tag = f"{scope_tag}:{step.node_id}:fit"
            try:
                state = cast(State, _call_block(block.fit, train_kwargs, parsed, run_seed, tag))
            except BlockInputError as exc:
                # a fold (``val_ds``) of the shuffled rows that trains on one class (N29)
                data = train_kwargs.get("spectra")
                one = single_class_state(block.block_id, data, exc) if val_ds is not None and isinstance(data, SpectralDataset) else None  # fmt: skip
                if one is None:
                    raise
                state = one
            for sp in step.state_ports:
                train_vals[(step.node_id, sp)] = state
                if val_vals is not None:
                    val_vals[(step.node_id, sp)] = state
            if step.node_id == job.model_node:
                model_state = state
                continue  # predictions come from predict_sweep(state, spectra)
            if step.data_ports:
                tr_out = _call_block(
                    block.apply,
                    {**train_kwargs, "state": state},
                    parsed,
                    run_seed,
                    f"{scope_tag}:{step.node_id}:apply:train",
                )
                _store_outputs(train_vals, step.node_id, step.data_ports, tr_out)
                if val_vals is not None:
                    val_kwargs = {to_p: val_vals[(fn, fp)] for to_p, fn, fp in step.inputs}
                    va_out = _call_block(
                        block.apply,
                        {**val_kwargs, "state": state},
                        parsed,
                        run_seed,
                        f"{scope_tag}:{step.node_id}:apply:val",
                    )
                    _store_outputs(val_vals, step.node_id, step.data_ports, va_out)
        else:
            tr_out = _call_block(
                block.apply,
                train_kwargs,
                parsed,
                run_seed,
                f"{scope_tag}:{step.node_id}:run:train",
            )
            _store_outputs(train_vals, step.node_id, step.data_ports, tr_out)
            if val_vals is not None:
                val_kwargs = {to_p: val_vals[(fn, fp)] for to_p, fn, fp in step.inputs}
                va_out = _call_block(
                    block.apply,
                    val_kwargs,
                    parsed,
                    run_seed,
                    f"{scope_tag}:{step.node_id}:run:val",
                )
                _store_outputs(val_vals, step.node_id, step.data_ports, va_out)

    assert model_state is not None
    eval_spectra = cast(
        SpectralDataset,
        train_vals[job.model_first_input] if val_vals is None else val_vals[job.model_first_input],
    )
    return model_state, eval_spectra


def execute_permutation(perm_seed: int, job: PermutationJob) -> PermutationScore:
    """Worker entry point (module-level, picklable by loky): run one Y-permutation."""
    memo: dict[int, object] = {}
    source = cast(SpectralDataset, unpack(job.source_spectra, memo))
    folds = cast(FoldSet, unpack(job.folds, memo))
    external = {k: unpack(v, memo) for k, v in job.external.items()}

    perm_rng = np.random.default_rng(np.random.SeedSequence([perm_seed, 0]))
    perm_source, _ = permute_target(source, perm_rng)
    corr = target_correlation(source, perm_source, is_classification=job.is_classification)

    def _score() -> tuple[float, float]:
        full_state, full_input = _run_subgraph(perm_source, None, job, external, perm_seed, "full")
        score_tr, _ = score_calibration(full_state, full_input, job.n_lv)

        fold_runs: list[FoldRun] = []
        for fold in folds.folds:
            tr = fold_rows(perm_source, fold, "train")
            va = fold_rows(perm_source, fold, "validation")
            f_state, f_val = _run_subgraph(
                tr, va, job, external, perm_seed, f"f{fold.fold}r{fold.repeat}"
            )
            fold_runs.append(FoldRun(fold, f_state, f_val))
        score_cv, _ = score_cv_runs(full_state, folds, fold_runs, job.n_lv, job.params)
        return score_tr, score_cv

    # Original unpermuted run already logged node-level warnings (e.g. VALIDATION_GROUPS_IGNORED).
    with WARNINGS_LOCK, warnings.catch_warnings():
        warnings.simplefilter("ignore")
        return score_round(corr, _score)
