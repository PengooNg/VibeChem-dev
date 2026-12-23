# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/runners/__init__.py
"""Runners: execute a compiled pipeline on the scheduler (ARCHITECTURE.md §2.2 steps 3-5).

:func:`run_pipeline` runs the tasks of a :class:`~vibechem_engine.compiler.CompiledPipeline`
in stages, because a validation node's fold tasks exist only once its ``Folds`` are known:

1. every top-level task that does not need a validation node (source nodes take their
   outputs from ``sources``);
2. per validation node, :meth:`FoldPlan.expand` for each fold of its ``Folds``; ``select``
   tasks take the fold's rows by ``row_index`` (:func:`~vibechem_engine.compiler.fold_rows`,
   R40);
3. each validation node in this process, with the keyword ``fold_runs``: per fold, the
   state feeding its ``refit_per_fold`` port and that model's first input on the fold's
   validation rows (METHODS.md#cv); when a ``select.*`` node is re-fitted per fold, the
   node's ``Results.details`` gets ``selections``: per fold, the variables each selection
   node kept (a search gets its best branch's; METHODS.md#selection-in-cv);
4. the tasks downstream of validation nodes.

A ``validate.grid_search`` node (T2.10c) is first expanded into one ``validate.cv``
branch per candidate chain (:func:`~vibechem_engine.runners.search.expand_search`) and
the expanded pipeline is compiled again; in stage 3 the search node gets ``candidates``
(each chain with its branch's ``Results``) instead of ``fold_runs``, and the warnings of
its branches. An error in a branch is also reported on the search node. A stage that
holds branch tasks runs on the search's workers as its core budget (the smallest, with
several searches; METHODS.md N31, decision by Quan: option A).

A ``validate.nested_cv`` node (T2.10d) is expanded the same way, one branch per
candidate on the outer folds. After stage 1, a sub-run of
:func:`~vibechem_engine.runners.nested.inner_pipeline` on each outer fold's training rows
tunes the chain and LV count (an inner grid search on the ``inner_folds``); stage 2
expands, per outer fold, only the chosen branch, for that fold; stage 3 gives the node
``fold_runs`` and ``choices``. Its branches' other tasks never run.

A ``validate.validation`` node (ADR-013) runs after stage 1 as one sub-run per wired model
(:mod:`~vibechem_engine.runners.validation`), in which the blocks above run its tests. A model
that fails, there or already on all rows in stage 1, is recorded in the node's ``Results``
beside its siblings; the node fails when every model does.

Sub-runs (nested runs) share the scheduler: a run is a generator of scheduler stages
(:func:`_steps`), and :func:`_together` runs several of them in lockstep, so each stage
of all sub-runs goes to one :func:`~vibechem_engine.scheduler.run_jobs` call, earlier
sub-runs first in the job list. Cores that one outer fold's inner tasks leave idle take
the next outer folds' tasks (decision by Quan, 2026-11-28). Each job keeps the seed its
own sub-run gives it, so the results equal the sub-runs run one after another.

A task runs in a worker as :func:`execute_task`; it returns a :class:`TaskOutput` with its
outputs by port id and the warnings the block raised (ADR-010 node log). The tasks of one
fold run as one job (:func:`execute_fold`), so the fold's intermediate datasets go from
task to task inside the worker, not through this process (they still come back as
outputs). The candidates of a search go further (T7.02, R108): a candidate's full-row
tasks are one job, small fold jobs of one candidate are merged, and only what scoring
needs comes back (the other tasks keep their warnings, with empty ``values``).
Datasets and folds from earlier stages go to workers by reference (:mod:`~vibechem_engine.runners.shared`, D-027): saved once per run
and released when :func:`run_pipeline` returns. Every stage gets
its own root seed from ``root_seed``; a top-level task's seed comes from that root and its
task id, a stage-3 node's seed and fold root from the root and its node id
(``SeedSequence(root, spawn_key=(hash of the id,))``, R105 b). A block's Generator comes from
its task seed and, when the block has a ``seed`` parameter (fold and split blocks), that seed
too (``SeedSequence([task_seed, seed])``), so changing ``seed`` changes the draw (issue #93).
A stage with a failure ends the run. The fold tasks of a validation node draw their seeds from
that node's fold root and their task ids. So no seed depends on the other nodes:
a full run, run-from-block and the auto lane give a node the same draw, and so does a run
whose other tasks came from the cache.

With a :class:`~vibechem_engine.cache.ResultCache` (T4.02a, :mod:`.cached`), every
top-level task is keyed before its stage and loaded instead of run when all its outputs
are stored; a validation, search or nested node that is loaded skips its fold tasks and
inner searches. Tasks that ran are stored, except the candidates of a search: they stay in
memory, and the search node's entry covers them (when it is loaded they count as cached).
Every job carries the memory estimate of the run's source data (:func:`~vibechem_engine.scheduler.estimate_memory`) against
``memory_budget_bytes``.

With ``emit`` (T4.02b), the run sends the node and progress events of its pipeline's
nodes (:class:`~vibechem_engine.runners.events.RunEvents`); setting ``cancel`` stops the
run at the next job, stage, stage-3 node or candidate being prepared, and no further
result is written to the cache (status ``cancelled``). A node's computation in this process is not interrupted.
A search or nested node is ``running`` from the start of its candidates' tasks.
"""

from __future__ import annotations

import contextlib
import hashlib
import inspect
import logging
import os
import threading
import warnings
from collections.abc import Collection, Generator, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any, cast

import numpy as np

from vibechem_core.block import Block, FittedRows, State, parse_params
from vibechem_core.blocks.model.lasso import BLOCK_SOLVER_NOT_CONVERGED
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.blocks.validate import ModelRun
from vibechem_core.blocks.validate.cv import FoldRun
from vibechem_core.blocks.validate.grid_search import Chain, chain_label
from vibechem_core.blocks.validate.nested_cv import InnerChoice
from vibechem_core.blocks.validate.permutation import (
    PermutationBaseline,
    PermutationParams,
    PermutationScore,
    prepare_permutation,
)
from vibechem_core.data import Fold, FoldSet, Results, SpectralDataset
from vibechem_core.errors import (
    BlockInputError,
    ErrorParam,
    ParamError,
    VibeChemError,
    VibeChemWarning,
)
from vibechem_core.registry import Registry
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import (
    STATE,
    CompiledPipeline,
    FoldTasks,
    Task,
    TaskInput,
    ValidationPlan,
    compile_pipeline,
    fold_rows,
)
from vibechem_engine.errors import WARNINGS_LOCK
from vibechem_engine.executor import Executor, task_seeds
from vibechem_engine.runners.cached import RunCache, output_names
from vibechem_engine.runners.events import RunEvents, log_node
from vibechem_engine.runners.nested import (
    NESTED_CV,
    check_nested,
    inner_choice,
    inner_pipeline,
    inner_search_id,
)
from vibechem_engine.runners.permutation import (
    PERMUTATION,
    build_permutation_job,
    execute_permutation,
    fixed_model_lv,
    full_model_input,
    permutation_root_seed,
)
from vibechem_engine.runners.search import GRID_SEARCH, Search, expand_search
from vibechem_engine.runners.shared import Sharer, unpack
from vibechem_engine.runners.test_set import TEST_SET, ReplayStep, apply_replay, replay_steps
from vibechem_engine.runners.validation import (
    VALIDATION,
    check_model,
    check_validation,
    model_pipeline,
    model_run,
    validation_registry,
    with_test_text,
)
from vibechem_engine.scheduler import (
    Emit,
    Job,
    RunResult,
    RunStatus,
    error_state,
    estimate_memory,
    run_jobs,
)

__all__ = [
    "DATA_MISSING_VALUES_REMOVED",
    "PipelineRun",
    "TaskOutput",
    "execute_fold",
    "execute_task",
    "run_pipeline",
]

DATA_MISSING_VALUES_REMOVED = "DATA_MISSING_VALUES_REMOVED"
_NAN_HANDLING_BLOCKS = frozenset({"data.impute", "data.interpolate"})
_SELECT = "select."  # block-id prefix of the variable-selection blocks

_log = logging.getLogger(__name__)
_MULTI = "#"  # "<port_id>#<edge index>": one edge into a ``multiple=True`` input (R140)
_FAILED_TASK = "vibechem_task_id"  # set on an exception from a fold job: the task that raised

_JOBS_PER_WORKER = 16  # a search's fold jobs are merged down to about this many

type _Batch = tuple[list[Job], int, int | None]  # one stage: jobs, root seed, core budget
type _Chain = tuple[tuple[str, int, _Spec, tuple[str, ...]], ...]
type _Steps[T] = Generator[_Batch, RunResult, T]


@dataclass(frozen=True, slots=True)
class TaskOutput:
    """Outputs of one task by output name, and the warnings its block raised."""

    values: Mapping[str, object]
    warnings: tuple[Warning, ...] = ()


@dataclass(frozen=True, slots=True)
class _Spec:
    """What a worker needs to run one task; ``inputs`` maps a port to a dependency
    position and output name, ``values`` holds inputs computed in an earlier stage."""

    block: type[Block] | None  # None for select tasks, which run no block
    kind: str
    params: Mapping[str, Any]
    inputs: tuple[tuple[str, int, str], ...]
    values: Mapping[str, object]
    fold: tuple[int, int] | None
    part: str | None
    replay: (
        tuple[ReplayStep, ...] | VibeChemError
    ) = ()  # an error: the test branch cannot be replayed


@dataclass(frozen=True, slots=True)
class PipelineRun:
    """Result of :func:`run_pipeline`: task outputs by task id, errors by task id, the
    task ids loaded from the cache (or covered by a loaded search), and per keyed task in
    ``outputs`` its result keys by output name (the entry may be missing if the output could not be stored)."""

    status: RunStatus
    outputs: Mapping[str, TaskOutput]
    errors: Mapping[str, BaseException]
    cached: frozenset[str] = frozenset()
    keys: Mapping[str, Mapping[str, str]] = field(default_factory=dict[str, Mapping[str, str]])

    def output(self, node_id: str, port_id: str) -> object:
        """Top-level data output ``port_id`` of node ``node_id``; ``KeyError`` if absent."""
        for task_id in (f"{node_id}:run", f"{node_id}:apply"):
            values = self.outputs.get(task_id)
            if values is not None and port_id in values.values:
                return values.values[port_id]
        raise KeyError(f"{node_id}.{port_id}")

    def state(self, node_id: str) -> State:
        """State (``Model``/``Transform`` output) of fitted node ``node_id``."""
        return cast(State, self.outputs[f"{node_id}:fit"].values[STATE])


def execute_task(
    seed: int, spec: _Spec, *deps: TaskOutput, memo: dict[int, object] | None = None
) -> TaskOutput:
    """Run one task (module-level, so loky workers can import it); shared values are
    rebuilt first (``memo``: once per job)."""
    memo = {} if memo is None else memo
    kwargs: dict[str, Any] = {k: unpack(v, memo) for k, v in spec.values.items()}
    for port_id, position, output in spec.inputs:
        kwargs[port_id] = deps[position].values[output]
    for key in sorted(
        (k for k in kwargs if _MULTI in k), key=lambda k: int(k.rpartition(_MULTI)[2])
    ):
        kwargs.setdefault(key.rpartition(_MULTI)[0], []).append(kwargs.pop(key))
    if spec.kind == "select":
        assert spec.part in ("train", "validation")
        fold: Fold = kwargs["fold"]  # _one_fold put the task's own fold here
        return TaskOutput({"rows": fold_rows(kwargs["data"], fold, spec.part)})

    assert spec.block is not None
    block = spec.block()
    params: object = parse_params(block.params_type, spec.params)  # pyright: ignore[reportUnknownVariableType]
    replay_warnings: list[Warning] = []
    if isinstance(spec.replay, VibeChemError):
        raise spec.replay
    if spec.replay and isinstance(kwargs.get("spectra"), SpectralDataset):
        with WARNINGS_LOCK:  # it records warnings too
            kwargs["spectra"], replay_warnings = apply_replay(kwargs["spectra"], spec.replay, memo)
    method = block.fit if spec.kind == "fit" else block.apply
    if "rng" in inspect.signature(method).parameters:
        # a block's own ``seed`` parameter (fold and split blocks) must still change the draw
        own: object = getattr(cast(object, params), "seed", None)
        entropy = seed if own is None else [seed, cast(int, own)]
        kwargs["rng"] = np.random.default_rng(np.random.SeedSequence(entropy))
    with WARNINGS_LOCK, warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        result: Any = method(**kwargs, params=params)
    raised = (
        *replay_warnings,
        *(w.message for w in caught if isinstance(w.message, Warning)),
    )
    if spec.kind == "fit":
        if isinstance(result, State) and result.fitted_rows is None:
            meta = spec.block.metadata()
            if meta.inputs:
                first_val = kwargs.get(meta.inputs[0].port_id)
                if isinstance(first_val, SpectralDataset):
                    result = result.with_fitted_rows(FittedRows.from_spectra(first_val))
        return TaskOutput({STATE: result}, raised)
    data_ports = output_names(Task("", "", "run", ()), spec.block.metadata())
    if len(data_ports) > 1:  # a block with several data outputs returns a dict by port_id
        values: dict[str, object] = dict(result)
    else:
        values = {data_ports[0]: result} if data_ports else {}
    return TaskOutput(values, raised)


def execute_fold(
    _seed: int,
    chains: tuple[_Chain, ...],
    keep: frozenset[str] | None = None,
    outside: tuple[str, ...] = (),
    *deps: TaskOutput,
) -> dict[str, TaskOutput]:
    """Run chains of tasks (one per fold) in one worker (module-level): each ``(task id, seed,
    spec, dependency ids)`` in order, its dependencies from its chain or from ``deps``, the
    outputs of the tasks ``outside``. Returns every task's output; with ``keep``, the tasks
    not in it return only their warnings. An exception gets the id of the task that raised
    (attribute ``vibechem_task_id``)."""
    memo: dict[int, object] = {}
    given = dict(zip(outside, deps, strict=True))
    found: dict[str, TaskOutput] = {}
    for chain in chains:
        local = dict(given)  # per chain: a fold's datasets are freed before the next fold
        for task_id, seed, spec, needs in chain:
            try:
                out = execute_task(seed, spec, *(local[d] for d in needs), memo=memo)
            except Exception as exc:
                with contextlib.suppress(Exception):  # an odd exception class keeps its own error
                    setattr(exc, _FAILED_TASK, task_id)
                raise
            local[task_id] = out
            kept = keep is None or task_id in keep
            found[task_id] = out if kept else TaskOutput({}, out.warnings)
    return found


def _apply_n1_missing_guard(
    pipeline: Mapping[str, Any],
    sources: Mapping[str, Mapping[str, object]],
    source_keys: Mapping[str, Mapping[str, str]] | None,
) -> tuple[
    dict[str, dict[str, object]],
    dict[str, dict[str, str]] | None,
    dict[str, tuple[Warning, ...]],
    dict[str, BaseException],
]:
    """METHODS.md N1: drop rows with NaN in X at pipeline entry unless every direct consumer
    handles NaNs (``data.impute`` or ``data.interpolate``).

    Each ``Spectra`` output of a data node (§4.3) is judged on its own; one that nothing reads
    is left alone when the node has another output in use.
    """
    node_blocks = {n["node_id"]: n["block_id"] for n in pipeline["nodes"]}
    effective: dict[str, dict[str, object]] = {n: dict(v) for n, v in sources.items()}
    keys = None if source_keys is None else {n: dict(v) for n, v in source_keys.items()}
    warns: dict[str, tuple[Warning, ...]] = {}
    errors: dict[str, BaseException] = {}
    for node_id, ports in effective.items():
        consumers: dict[str, list[str]] = {port_id: [] for port_id in ports}
        for e in pipeline["edges"]:
            if e["from_node"] == node_id and e["to_node"] in node_blocks:
                consumers.setdefault(e["from_port"], []).append(node_blocks[e["to_node"]])
        wired = any(consumers.values())
        for port_id, spectra in list(ports.items()):
            if not isinstance(spectra, SpectralDataset) or not np.isnan(spectra.X).any():
                continue
            if wired and all(bid in _NAN_HANDLING_BLOCKS for bid in consumers[port_id]):
                continue
            has_nan = np.isnan(spectra.X).any(axis=1)
            keep = np.flatnonzero(~has_nan)
            if keep.size == 0:
                errors[f"{node_id}:run"] = BlockInputError(
                    BLOCK_MISSING_VALUES, {"port_id": port_id}
                )
                break
            removed_ids: list[ErrorParam] = [
                spectra.sample_ids[int(i)] for i in np.flatnonzero(has_nan)
            ]
            step = f"RemoveMissing(removed={len(removed_ids)})"
            ports[port_id] = replace(spectra.subset(keep), history=(*spectra.history, step))
            warns[node_id] = (
                *warns.get(node_id, ()),
                VibeChemWarning(
                    DATA_MISSING_VALUES_REMOVED,
                    {"count": len(removed_ids), "sample_ids": removed_ids},
                ),
            )
            if keys is not None and port_id in keys.get(node_id, {}):
                orig = keys[node_id][port_id]
                keys[node_id][port_id] = "res_" + hashlib.sha256(f"{orig}:n1".encode()).hexdigest()
    return effective, keys, warns, errors


def run_pipeline(
    compiled: CompiledPipeline,
    pipeline: Mapping[str, Any],
    registry: Registry,
    sources: Mapping[str, Mapping[str, object]],
    executor: Executor,
    *,
    root_seed: int,
    cache: ResultCache | None = None,
    source_keys: Mapping[str, Mapping[str, str]] | None = None,
    memory_budget_bytes: int | None = None,
    reuse: bool = True,
    emit: Emit | None = None,
    cancel: threading.Event | None = None,
) -> PipelineRun:
    """Run ``compiled`` (from ``pipeline``); ``sources`` gives the outputs of data nodes.

    With ``cache``, ``source_keys[node_id][port]`` is the result key of each source output
    (it must name the data content, R55 b); ``reuse=False`` stores results but loads none
    (a full run). ``memory_budget_bytes=None``: no memory limit. ``emit`` gets the run's
    node and progress events (not ``run.started``/``run.finished``: the caller owns them).

    Raises ``ValueError`` when ``compiled`` (or the pipeline with its grid-search
    candidates) has error issues (it has no tasks then), or when ``source_keys`` does not
    key exactly the outputs in ``sources``.
    """
    effective_sources, effective_keys, source_warnings, source_errors = _apply_n1_missing_guard(
        pipeline, sources, source_keys
    )
    rc = None
    if cache is not None:
        keys = effective_keys or {}
        if {n: set(p) for n, p in keys.items()} != {
            n: set(p) for n, p in effective_sources.items()
        }:
            raise ValueError("source_keys must key exactly the outputs in sources")
        rc = RunCache(cache, keys)
    events = None if emit is None else RunEvents(emit, list(pipeline["nodes"]))
    if events is not None:
        events.start(list(effective_sources))
    if source_errors:
        failed_run = PipelineRun("failed", {}, source_errors)
        if events is not None:
            events.finish(failed_run)
        return failed_run
    sharer = Sharer(executor)
    steps = _steps(compiled, pipeline, registry, effective_sources, executor, sharer, root_seed=root_seed, rc=rc, reuse=reuse, events=events, cancel=cancel, source_warnings=source_warnings)  # fmt: skip
    result: RunResult | None = None
    try:
        while True:
            try:
                jobs, seed, cores = steps.send(cast(RunResult, result))
            except StopIteration as stop:
                run = cast(PipelineRun, stop.value)
                if events is not None:
                    events.finish(run)
                return run
            result = run_jobs(
                jobs,
                executor,
                root_seed=seed,
                cores=cores,
                memory_budget_bytes=memory_budget_bytes,
                emit=_quiet if events is None else events.stage(len(jobs)),
                cancel=cancel,
            )
    finally:
        steps.close()
        sharer.release()  # no job runs any more: run_jobs waits for them, also on an error


def _steps(
    compiled: CompiledPipeline,
    pipeline: Mapping[str, Any],
    registry: Registry,
    sources: Mapping[str, Mapping[str, object]],
    executor: Executor,
    sharer: Sharer,
    *,
    root_seed: int,
    rc: RunCache | None = None,
    reuse: bool = True,
    events: RunEvents | None = None,
    cancel: threading.Event | None = None,
    source_warnings: Mapping[str, tuple[Warning, ...]] | None = None,
) -> _Steps[PipelineRun]:
    """:func:`run_pipeline` as a generator: yields each scheduler stage, gets its result."""
    if any(i.severity == "error" for i in compiled.issues):
        raise ValueError(f"pipeline has errors: {sorted({i.code for i in compiled.issues})}")
    pipeline = with_test_text(pipeline)
    searches: dict[str, Search] = {}
    nested: list[str] = []
    owner: dict[str, str] = {}  # generated node -> its search
    for node in [n for n in pipeline["nodes"] if n["block_id"] in (GRID_SEARCH, NESTED_CV)]:
        search_id = str(node["node_id"])
        try:
            if node["block_id"] == NESTED_CV:
                check_nested(node.get("params", {}), registry)
                nested.append(search_id)
            pipeline, searches[search_id] = expand_search(
                pipeline,
                search_id,
                registry,
                max_workers=executor.max_workers,
                cpu_count=os.cpu_count() or 1,
            )
        except ParamError as exc:  # a node error of the search (bad params, too large)
            return PipelineRun("failed", {}, {f"{search_id}:run": exc})
        owner |= dict.fromkeys(searches[search_id].generated, search_id)
    if searches:
        compiled = compile_pipeline(pipeline, registry)
        if any(i.severity == "error" for i in compiled.issues):
            raise ValueError(f"candidates have errors: {sorted({i.code for i in compiled.issues})}")
    nodes = {n["node_id"]: n for n in pipeline["nodes"]}
    data = [v.X for out in sources.values() for v in out.values() if isinstance(v, SpectralDataset)]
    job_bytes = estimate_memory(*data)  # a task holds at most the source data plus one copy
    warns_by_node = source_warnings or {}
    done: dict[str, TaskOutput] = {
        f"{node_id}:run": TaskOutput(dict(values), warns_by_node.get(node_id, ()))
        for node_id, values in sources.items()
    }
    errors: dict[str, BaseException] = {}
    seeds = task_seeds(root_seed, 5)  # one root per stage, the last for the inner sub-runs
    # a nested node's branches run only through the folds stage 2 expands for it
    skip = {t.task_id for t in compiled.tasks if owner.get(t.node_id) in nested}
    by_id = {t.task_id: t for t in compiled.tasks}

    unwritten: set[str] = set()  # nodes with a result kept out of the cache by a cancel

    def failed(status: RunStatus) -> PipelineRun:
        for node_id in unwritten:  # their results cannot be shown: not "done"
            node_state(node_id, "stale")
        for search_id in searches:  # a branch error is the search's too
            branch = next((e for t, e in errors.items() if search_of(t) == search_id), None)
            if branch is not None:
                errors.setdefault(f"{search_id}:run", branch)
        return PipelineRun(status, done, errors, cached(), keys())

    def search_of(task_id: str) -> str | None:
        """The search whose generated node runs ``task_id``."""
        return owner.get(task_id.split(":", 1)[0])

    def spec(task: Task, stage: Mapping[str, Task]) -> tuple[_Spec, tuple[str, ...]]:
        deps: list[str] = []
        inputs: list[tuple[str, int, str]] = []
        values: dict[str, object] = {}
        node = nodes[task.node_id]
        block = None if task.kind == "select" else registry.get(node["block_id"])
        multiple: set[str] = (
            set()
            if block is None
            else {p.port_id for p in registry.meta(node["block_id"]).inputs if p.multiple}
        )
        for k, i in enumerate(task.inputs):
            # a multiple input gets one key per edge, gathered in edge order by execute_task (R140)
            key = f"{i.port_id}{_MULTI}{k}" if i.port_id in multiple else i.port_id
            if i.rule is not None:
                # shortcut: implicit port views (DATA_MODEL §4.4) are not executed yet; validate refuses
                # them (PIPELINE_CONVERSION_UNSUPPORTED, R71 b); execute them with the first block that needs one.
                raise NotImplementedError(f"implicit conversion {i.rule} on {task.task_id}")
            if i.task_id in stage:
                if i.task_id not in deps:
                    deps.append(i.task_id)
                inputs.append((key, deps.index(i.task_id), i.output))
            else:
                values[key] = done[i.task_id].values[i.output]
        replay: tuple[ReplayStep, ...] | VibeChemError = ()
        if task.kind == "run" and node["block_id"] == TEST_SET:
            try:
                replay = replay_steps(task.node_id, pipeline, registry, done, sharer)
            except VibeChemError as exc:  # raised by the task, so the run reports it on the node
                replay = exc
        return (
            _Spec(
                block,
                task.kind,
                node.get("params", {}),
                tuple(inputs),
                values,
                task.fold,
                task.part,
                replay,
            ),
            tuple(deps),
        )

    def run(tasks: list[Task], seed: int) -> _Steps[RunStatus]:
        stage: dict[str, Task] = {}
        own: dict[str, int] = {}
        for t in tasks:
            if cancelled():
                return "cancelled"
            own[t.task_id] = _named_seed(seed, t.task_id)
            if t.node_id in owner or not hit(t, own[t.task_id]):  # a candidate is never stored
                stage[t.task_id] = t
        if not stage:
            return "succeeded"
        announce(stage)
        jobs: list[Job] = []
        candidates: dict[str, dict[str, Task]] = {}  # by validate.cv node: its full-row tasks
        for t in stage.values():
            if cancelled():
                return "cancelled"
            if t.node_id in owner:
                cv = searches[owner[t.node_id]].generated[t.node_id]
                candidates.setdefault(cv, {})[t.task_id] = t
                continue
            s, deps = spec(t, stage)
            args = (own[t.task_id], execute_task, packed(s))  # its own seed, not the job list's
            jobs.append(Job(t.task_id, t.node_id, _seeded, args, deps, job_bytes))
        for cv, mine in candidates.items():
            if cancelled():
                return "cancelled"
            chain, outside = chained(mine, own, stage)
            keep = frozenset(i.task_id for i in by_id[f"{cv}:run"].inputs)
            last = next(reversed(mine.values()))
            args = ((chain,), keep, outside)
            jobs.append(Job(last.task_id, last.node_id, execute_fold, args, outside, job_bytes))
        result = yield (jobs, seed, budget(stage))
        for task_id, out in result.results.items():
            if isinstance(out, dict):
                done.update(cast(dict[str, TaskOutput], out))
            else:
                store(task_id, cast(TaskOutput, out))
        errors.update(blamed(result))
        if result.status == "succeeded" and cancelled():  # pressed while the results were stored
            return "cancelled"
        return result.status

    def chained(
        tasks: Mapping[str, Task],
        own: Mapping[str, int],
        stage: Mapping[str, Task],
        fold: Fold | None = None,
    ) -> tuple[_Chain, tuple[str, ...]]:
        """``tasks`` as one chain, and the tasks of ``stage`` outside it that it needs."""
        chain: list[tuple[str, int, _Spec, tuple[str, ...]]] = []
        outside: dict[str, None] = {}
        for t in tasks.values():
            s, deps = spec(t, stage)
            s = packed(s if fold is None else _one_fold(s, fold))
            chain.append((t.task_id, own[t.task_id], s, deps))
            outside.update(dict.fromkeys(d for d in deps if d not in tasks))
        return tuple(chain), tuple(outside)

    def blamed(result: RunResult) -> dict[str, BaseException]:
        """The errors by the task that raised, not by the job that held it."""
        return {getattr(e, _FAILED_TASK, k): e for k, e in result.errors.items()}

    def plan_key(task: Task, seed: int, **key: Any) -> None:
        if rc is not None and task.task_id not in rc.keys:
            node = nodes[task.node_id]
            rc.plan(task, registry.get(node["block_id"]), node.get("params", {}), seed, **key)

    def hit(task: Task, seed: int, **key: Any) -> bool:
        """Key ``task``; load it into ``done`` if the cache holds all its outputs."""
        if rc is None:
            return False
        plan_key(task, seed, **key)
        # shortcut: every hit is read from disk, also when no task that runs needs it; load lazily if run start-up gets slow
        loaded = rc.load(task.task_id) if reuse else None
        if loaded is not None:
            done[task.task_id] = TaskOutput(*loaded)
            node_state(task.node_id, "done")
        return loaded is not None

    def node_state(node_id: str, state: str, data: Mapping[str, object] | None = None) -> None:
        if events is not None:
            events.node(node_id, state, data)

    def announce(task_ids: Collection[str]) -> None:
        """A search node is running while its candidates are (its own task comes last)."""
        for search_id in dict.fromkeys(search_of(t) for t in task_ids):
            if search_id is not None:
                node_state(search_id, "running")

    def cancelled() -> bool:
        return cancel is not None and cancel.is_set()

    def waiting() -> int:
        """Tasks of stages 3 and 4 still to do: progress is not complete while there are any."""
        return len(held - skip - done.keys())

    def store(task_id: str, out: TaskOutput) -> None:
        done[task_id] = out
        # a search's candidates are not written: minutes of small files (R108), and the
        # search node's own entry holds their scores
        if rc is None or search_of(task_id) is not None:
            return
        if cancelled():
            unwritten.add(task_id.split(":", 1)[0])
        else:
            rc.store(task_id, out.values, out.warnings)

    def cached() -> frozenset[str]:
        return frozenset() if rc is None else frozenset(rc.hits)

    def keys() -> dict[str, Mapping[str, str]]:
        return {} if rc is None else {t: k for t, k in rc.keys.items() if k and t in done}

    def run_folds(
        by_node: Mapping[str, list[tuple[Fold, FoldTasks]]], seed: int
    ) -> _Steps[RunStatus]:
        """One job per fold; a node's fold tasks draw their seeds from the node's own root and their ids."""
        tasks = [t for groups in by_node.values() for _, ft in groups for t in ft.tasks]
        if not tasks:
            return "succeeded"
        jobs: list[Job] = []
        cores = budget(t.task_id for t in tasks)
        n_folds = sum(len(groups) for groups in by_node.values())
        merged = max(1, n_folds // (_JOBS_PER_WORKER * (cores or executor.max_workers)))
        for node_id, groups in by_node.items():
            trimmed = node_id in owner or node_id in nested  # folds of a search's candidates
            size = merged if node_id in owner else 1
            for at in range(0, len(groups), size):
                if cancelled():
                    return "cancelled"
                chains: list[_Chain] = []
                keep: set[str] = set()
                for fold, ft in groups[at : at + size]:
                    local = {t.task_id: t for t in ft.tasks}
                    own = {t: _named_seed(fold_roots[node_id], t) for t in local}
                    chains.append(chained(local, own, local, fold)[0])
                    if trimmed:
                        keep |= {ft.state.task_id, _validation_input(ft, registry, nodes).task_id}
                        keep.update(t.task_id for t in ft.tasks if _is_selection(t, nodes))
                state = groups[at][1].state.task_id
                args = (tuple(chains), frozenset(keep) if trimmed else None)
                job = Job(state, state.split(":", 1)[0], execute_fold, args)
                jobs.append(replace(job, memory_bytes=job_bytes))
        announce([t.task_id for t in tasks])
        result = yield (jobs, seed, cores)
        for outs in result.results.values():
            done.update(cast(dict[str, TaskOutput], outs))
        errors.update(blamed(result))
        return result.status

    def packed(s: _Spec) -> _Spec:
        return replace(s, values={k: sharer.pack(v) for k, v in s.values.items()})

    def budget(task_ids: Iterable[str]) -> int | None:
        # option A: the search's workers budget the whole stage, other nodes included
        found = {s for t in task_ids if (s := search_of(t)) is not None}
        return min((searches[s].workers for s in found), default=None)

    if cancelled():  # pressed while the candidates were planned
        return failed("cancelled")

    # Stage 1: top-level tasks that do not need a validation node (validate.test_set runs
    # in Stage 4 so every upstream fit state and validate.cv model is already in ``done``)
    held = {f"{node_id}:run" for node_id in (*compiled.fold_plans, *compiled.validations)} | {
        t.task_id for t in compiled.tasks if nodes[t.node_id]["block_id"] == TEST_SET
    }
    for task in compiled.tasks:
        if any(i.task_id in held for i in task.inputs):
            held.add(task.task_id)
    if events is not None:
        events.later(waiting())
    first = [t for t in compiled.tasks if t.task_id not in held | skip and t.task_id not in done]

    # Stage 3 order and seeds
    validation = [n for n in compiled.fold_plans if n not in searches and f"{n}:run" not in skip]
    stage3 = validation + list(searches)
    node_seeds = {n: _named_seed(seeds[2], n) for n in stage3}
    fold_roots = {n: _named_seed(seeds[1], n) for n in stage3}
    inner_seeds = {n: _named_seed(seeds[4], n) for n in nested}
    # entries stored before T6.06c lack details.selections: never serve them
    selecting = any(n["block_id"].startswith(_SELECT) for n in pipeline["nodes"])

    def extra_key(node_id: str) -> dict[str, object] | None:
        """What else keys a stage-3 node; ``None``: a search without a key."""
        extra: dict[str, object] = {"fold_root": fold_roots[node_id]}
        if selecting:
            extra["selections"] = 1
        if node_id in nested:
            # its branches never run as top-level tasks, so their block versions go in here
            ids = [n["block_id"] for i, n in nodes.items() if node_id in (i, owner.get(i))]
            inner = nodes[node_id].get("params", {}).get("inner_folds", {})
            ids += [inner["block_id"]] if isinstance(inner, dict) and "block_id" in inner else []
            versions = {b: registry.meta(b).version for b in sorted(set(ids)) if b in registry}
            extra |= {"inner_seed": inner_seeds[node_id], "versions": versions}
        elif node_id in searches and rc is not None:
            branches = [rc.keys.get(f"{cv}:run") for cv in _ids(searches[node_id])]
            if any(b is None for b in branches):
                _log.info("cache: no key for search %s (a branch has none)", node_id)
                return None  # the search always runs
            extra["branches"] = branches
        return extra

    # A search's key holds its candidates' keys, so they are keyed before stage 1: a search
    # that is stored needs none of them
    covered: dict[str, TaskOutput] = {}  # search -> its stored result
    if rc is not None and len(searches) > len(nested):
        for task in first:
            if cancelled():
                return failed("cancelled")
            plan_key(task, _named_seed(seeds[0], task.task_id))
        for node_id in validation:
            if cancelled():
                return failed("cancelled")
            if node_id in owner:
                task = by_id[f"{node_id}:run"]
                plan_key(task, node_seeds[node_id], always_seed=True, extra=extra_key(node_id))
        for node_id in [n for n in searches if n not in nested]:
            if (extra := extra_key(node_id)) is None:
                continue
            task = by_id[f"{node_id}:run"]
            plan_key(task, node_seeds[node_id], always_seed=True, extra=extra)
            loaded = rc.load(task.task_id) if reuse else None
            if loaded is not None:
                covered[node_id] = TaskOutput(*loaded)
                mine = {t.task_id for t in compiled.tasks if owner.get(t.node_id) == node_id}
                rc.hits |= mine
                skip |= mine
        first = [t for t in first if t.task_id not in skip]
        validation = [n for n in validation if f"{n}:run" not in skip]
        stage3 = validation + list(searches)
        if events is not None:
            events.later(waiting())
    if (status := (yield from run(first, seeds[0]))) != "succeeded":
        lost = _isolated(compiled, errors) if status == "failed" else None
        if lost is None or lost & {f"{n}:run" for n in searches}:
            return failed(status)
        skip |= lost  # siblings of the failed model go on; what needs only it does not run
        validation = [n for n in validation if f"{n}:run" not in skip]
        stage3 = validation + list(searches)

    # Validation, search and nested nodes loaded from the cache
    for node_id in stage3:
        if cancelled():
            return failed("cancelled")
        if node_id in covered:
            done[f"{node_id}:run"] = covered[node_id]
            node_state(node_id, "done")
        elif node_id not in owner and (node_id not in searches or node_id in nested):
            extra = extra_key(node_id)
            hit(by_id[f"{node_id}:run"], node_seeds[node_id], always_seed=True, extra=extra)

    # Stage 1a: the tests of every validate.validation node, one sub-run per model
    for node_id, checked in compiled.validations.items():
        task, node_seed = by_id[f"{node_id}:run"], _named_seed(seeds[2], node_id)
        if task.task_id in skip:
            continue
        if cancelled():
            return failed("cancelled")
        full = validation_registry(registry)
        versions = {b: full.meta(b).version for b in full.block_ids() if b.startswith(("validate.", "split."))}  # fmt: skip
        if hit(task, node_seed, always_seed=True, extra={"root": root_seed, "versions": versions}):
            models = cast(Results, done[task.task_id].values["results"]).details["models"]
            if all(m["status"] == "succeeded" for m in models):
                continue
            del done[task.task_id]  # a failure may have passed (e.g. out of memory): try again
            cast(RunCache, rc).hits.discard(task.task_id)
        node_state(node_id, "running")
        try:
            model_runs, found = yield from _validation_runs(
                checked, pipeline, full, done, errors, executor, sharer, root_seed, cancel
            )
            if cancelled():
                return failed("cancelled")
            values = {"model": [r.model for r in model_runs if r.model is not None], "model_runs": model_runs}  # fmt: skip
            s = _Spec(registry.get(VALIDATION), "run", nodes[node_id].get("params", {}), (), values, None, None)  # fmt: skip
            out = execute_task(node_seed, s)
            unique = tuple({str(w): w for w in (*found, *out.warnings)}.values())
            store(task.task_id, TaskOutput(out.values, unique))
        except Exception as exc:  # noqa: BLE001  (a node error: bad tests, or every model failed)
            if cancelled():
                return failed("cancelled")
            _log.exception("validation node %s failed", node_id)
            errors[task.task_id] = exc
            node_state(node_id, "error", error_state(node_id, exc))
            return failed("failed")
        node_state(node_id, "done")
        if events is not None:
            events.later(waiting())

    # Stage 1b: the inner search of every nested node on each outer training set
    choices: dict[str, list[InnerChoice]] = {}
    inner_warnings: dict[str, list[Warning]] = {}
    for node_id in [n for n in nested if f"{n}:run" not in done]:
        seed = inner_seeds[node_id]
        node_state(node_id, "running")
        try:
            choices[node_id], inner_warnings[node_id] = yield from _inner_runs(
                node_id,
                compiled,
                pipeline,
                registry,
                done,
                executor,
                sharer,
                seed,
                searches[node_id].branches,
                cancel,
            )
        except Exception as exc:  # noqa: BLE001  (a node error of the nested node)
            if cancelled():  # the inner runs stopped on the cancel: not a node error
                return failed("cancelled")
            _log.exception("inner search of nested node %s failed", node_id)
            errors[f"{node_id}:run"] = exc
            return failed("failed")

    # Stage 2: fold tasks of every validation node (a search's work is in its branches)
    expanded: dict[str, list[tuple[Fold, FoldTasks]]] = {}
    for node_id, plan in compiled.fold_plans.items():
        if node_id in searches or f"{node_id}:run" in skip or f"{node_id}:run" in done:
            continue
        folds: FoldSet = done[plan.folds.task_id].values[plan.folds.output]  # pyright: ignore[reportAssignmentType]
        if cancelled():
            return failed("cancelled")
        expanded[node_id] = [(f, plan.expand(f.fold, f.repeat)) for f in folds.folds]
    for node_id, picked in choices.items():  # per outer fold only the branch its inner search chose
        plan = compiled.fold_plans[node_id]
        folds = done[plan.folds.task_id].values[plan.folds.output]  # pyright: ignore[reportAssignmentType]
        expanded[node_id] = []
        for fold, choice in zip(folds.folds, picked, strict=True):
            branch = searches[node_id].branches[choice.candidate][1]
            ft = compiled.fold_plans[branch].expand(fold.fold, fold.repeat)
            expanded[node_id].append((fold, ft))
    if (status := (yield from run_folds(expanded, seeds[1]))) != "succeeded":
        return failed(status)

    # Stage 2b: parallel permutations for validate.permutation nodes (T6.05b)
    perm_nodes = [
        n for n in validation if nodes[n]["block_id"] == PERMUTATION and f"{n}:run" not in done
    ]
    perm_baselines: dict[str, PermutationBaseline] = {}
    perm_full_inputs: dict[str, SpectralDataset] = {}
    perm_fold_runs: dict[str, list[FoldRun]] = {}
    perm_warnings: dict[str, tuple[Warning, ...]] = {}
    perm_roots: dict[str, int] = {}
    perm_counts: dict[str, int] = {}
    perm_scores: dict[str, list[PermutationScore]] = {}
    if perm_nodes:
        if events is not None:
            events.later(waiting())
        perm_jobs: list[Job] = []
        for node_id in perm_nodes:
            if cancelled():
                return failed("cancelled")
            plan = compiled.fold_plans[node_id]
            task = by_id[f"{node_id}:run"]
            node_state(node_id, "running")
            try:
                parsed_p = parse_params(PermutationParams, nodes[node_id].get("params", {}))
                s_perm, _ = spec(task, {})
                model_state = cast(State, s_perm.values["model"])
                folds_val = cast(FoldSet, s_perm.values["folds"])
                runs = [
                    _fold_run(fold, ft, done, registry, nodes) for fold, ft in expanded[node_id]
                ]
                full_in = full_model_input(plan, compiled.tasks, done, registry, nodes)
                p_root = permutation_root_seed(node_seeds[node_id], parsed_p.seed)
                with WARNINGS_LOCK, warnings.catch_warnings(record=True) as caught:
                    warnings.simplefilter("always")
                    baseline = prepare_permutation(
                        model_state,
                        folds_val,
                        parsed_p,
                        runs,
                        full_in,
                        rng=np.random.default_rng(p_root),
                        fixed_n_lv=fixed_model_lv(plan, nodes, model_state),
                    )
                p_job = build_permutation_job(
                    plan,
                    pipeline,
                    registry,
                    done,
                    sharer,
                    n_lv=baseline.n_lv,
                    is_classification=baseline.is_classification,
                    params=parsed_p,
                )
            except Exception as exc:  # noqa: BLE001  (a node error of the permutation node)
                _log.exception("permutation node %s failed during baseline setup", node_id)
                errors[task.task_id] = exc
                node_state(node_id, "error", error_state(node_id, exc))
                return failed("failed")
            perm_baselines[node_id] = baseline
            perm_full_inputs[node_id] = full_in
            perm_fold_runs[node_id] = runs
            perm_warnings[node_id] = tuple(
                w.message for w in caught if isinstance(w.message, Warning)
            )
            perm_roots[node_id] = p_root
            perm_counts[node_id] = parsed_p.n_permutations
            for b, p_seed in enumerate(task_seeds(p_root, parsed_p.n_permutations)):
                perm_jobs.append(
                    Job(
                        f"{node_id}:perm/{b}",
                        node_id,
                        _seeded,
                        (p_seed, execute_permutation, p_job),
                        memory_bytes=job_bytes,
                    )
                )
        if events is not None:
            events.hold(perm_nodes)
        try:
            perm_result = yield (perm_jobs, seeds[2], None)
        finally:
            if events is not None:
                events.hold(())
        if perm_result.status != "succeeded":
            for node_id in perm_nodes:
                prefix = f"{node_id}:perm/"
                for b in range(perm_counts[node_id]):
                    if (err := perm_result.errors.get(f"{prefix}{b}")) is not None:
                        errors.setdefault(f"{node_id}:run", err)
                        break
            errors.update(perm_result.errors)
            return failed(perm_result.status)
        if cancelled():
            return failed("cancelled")
        for node_id in perm_nodes:
            perm_scores[node_id] = [
                cast(PermutationScore, perm_result.results[f"{node_id}:perm/{b}"])
                for b in range(perm_counts[node_id])
            ]

    # Stage 3: validation nodes, here, with their fold runs; searches after their branches
    if events is not None:
        events.later(waiting())  # without the nodes loaded from the cache
    for node_id in stage3:
        task, node_seed = by_id[f"{node_id}:run"], node_seeds[node_id]
        if task.task_id in done:
            continue  # loaded from the cache
        if cancelled():
            return failed("cancelled")
        node_state(node_id, "running")
        try:
            s, _ = spec(task, {})
            # a grid search has no fold tasks of its own: it takes its best branch's
            selections = _selections(expanded.get(node_id, []), done, nodes)
            if node_id in nested:
                runs = [
                    _fold_run(fold, ft, done, registry, nodes) for fold, ft in expanded[node_id]
                ]
                values = {**s.values, "fold_runs": runs, "choices": choices[node_id]}
                out = execute_task(node_seed, replace(s, values=values))
                search = searches[node_id]
                found = (
                    *_first(search),
                    *inner_warnings[node_id],
                    *out.warnings,
                    *_unconverged(node_id, done),
                )
                unique = tuple({str(w): w for w in found}.values())
                store(task.task_id, _with_selections(TaskOutput(out.values, unique), selections))
            elif node_id in searches:
                store(task.task_id, _search_output(node_seed, node_id, s, searches[node_id], done))
            elif node_id in perm_baselines:
                values = {
                    **s.values,
                    "fold_runs": perm_fold_runs[node_id],
                    "full_spectra": perm_full_inputs[node_id],
                    "permutation_scores": perm_scores[node_id],
                    "baseline": perm_baselines[node_id],
                    "effective_seed": perm_roots[node_id],
                }
                out = execute_task(node_seed, replace(s, values=values))
                found = (*perm_warnings[node_id], *out.warnings)
                unique = tuple({str(w): w for w in found}.values())
                store(task.task_id, _with_selections(TaskOutput(out.values, unique), selections))
            else:
                runs = [_fold_run(fold, ft, done, registry, nodes) for fold, ft in expanded[node_id]]  # fmt: skip
                values = {**s.values, "fold_runs": runs}
                out = execute_task(node_seed, replace(s, values=values))
                store(task.task_id, _with_selections(out, selections))
        except Exception as exc:  # noqa: BLE001  (a node error, as the scheduler records worker failures)
            _log.exception("validation node %s failed", node_id)
            errors[task.task_id] = exc
            node_state(node_id, "error", error_state(node_id, exc))
            return failed("failed")
        node_state(node_id, "done")
        if events is not None:
            events.step()

    # Stage 4: what depends on validation nodes
    rest = [t for t in compiled.tasks if t.task_id in held - skip and t.task_id not in done]
    if events is not None:
        events.later(0)  # these are counted as the jobs of their stage
    if (status := (yield from run(rest, seeds[3]))) != "succeeded":
        return failed(status)
    if cancelled():  # pressed during the last node
        return failed("cancelled")
    # a model that failed beside its siblings leaves its own node in error
    return PipelineRun("failed" if errors else status, done, errors, cached(), keys())


def _quiet(_type: str, _data: dict[str, object]) -> None:
    pass


def _ids(search: Search) -> list[str]:
    return [cv for _, cv in search.branches]


def _first(search: Search) -> tuple[Warning, ...]:
    return () if search.warning is None else (search.warning,)


def _unconverged(node_id: str, done: Mapping[str, TaskOutput]) -> tuple[Warning, ...]:
    """The ``BLOCK_SOLVER_NOT_CONVERGED`` warnings of the candidate fits of ``node_id``."""
    prefix = f"{node_id}.c"
    return tuple(
        w
        for task_id, out in done.items()
        if task_id.startswith(prefix)
        for w in out.warnings
        if isinstance(w, VibeChemWarning) and w.code == BLOCK_SOLVER_NOT_CONVERGED
    )


def _inner_runs(
    node_id: str,
    compiled: CompiledPipeline,
    pipeline: Mapping[str, Any],
    registry: Registry,
    done: Mapping[str, TaskOutput],
    executor: Executor,
    sharer: Sharer,
    seed: int,
    branches: list[tuple[Chain, str]],
    cancel: threading.Event | None,
) -> _Steps[tuple[list[InnerChoice], list[Warning]]]:
    """Per outer fold: the inner search's choice, from a sub-run on the fold's training
    rows of the fold source stream (METHODS.md#nested-cv steps 1-2); and the inner
    searches' warnings. The sub-runs share the scheduler (:func:`_together`). Raises the
    first error (in outer fold order) of a failed sub-run."""
    plan = compiled.fold_plans[node_id]
    source = (plan.source.task_id.split(":", 1)[0], plan.source.output)
    data: SpectralDataset = done[plan.source.task_id].values[plan.source.output]  # pyright: ignore[reportAssignmentType]
    folds: FoldSet = done[plan.folds.task_id].values[plan.folds.output]  # pyright: ignore[reportAssignmentType]
    doc = inner_pipeline(pipeline, node_id, source, registry)
    inner = compile_pipeline(doc, registry)
    # upstream outputs are reused; the refit subgraph is re-fitted on the inner rows
    ids = [n["node_id"] for n in doc["nodes"]]
    reused = {n: done[f"{n}:run"].values for n in ids if f"{n}:run" in done and n not in plan.nodes}
    found: list[Warning] = []
    picked: list[InnerChoice] = []
    subs: list[_Steps[PipelineRun]] = []
    for fold, fold_seed in zip(folds.folds, task_seeds(seed, len(folds.folds)), strict=True):
        rows = fold_rows(data, fold, "train")  # a sub-run sees only its outer training rows
        sources = {**reused, source[0]: {**reused[source[0]], source[1]: rows}}
        subs.append(_guarded(_steps(inner, doc, registry, sources, executor, sharer, root_seed=fold_seed, cancel=cancel)))  # fmt: skip
    runs = yield from _together(subs)
    position = {t.task_id: k for k, t in enumerate(inner.tasks)}
    for fold, sub in zip(folds.folds, runs, strict=True):  # the first failed fold in fold order
        if sub.status != "succeeded":
            # task order, not completion order: the reported error never depends on timing
            ids = sorted(sub.errors, key=lambda t: (position.get(t, len(position)), t))
            exc = sub.errors[ids[0]] if ids else RuntimeError(f"inner run {sub.status}")
            exc.add_note(f"inner search of {node_id}, outer fold {fold.fold} repeat {fold.repeat}")
            if len(ids) > 1:
                exc.add_note(f"also failed in that inner run: {', '.join(ids[1:])}")
            raise exc
        out = sub.outputs[f"{inner_search_id(node_id)}:run"]
        choice = inner_choice(cast(Results, out.values["results"]))
        # the outer branches must be the inner candidates in the same order
        if choice.chain != chain_label(branches[choice.candidate][0]):
            raise RuntimeError(f"{node_id}: inner candidate {choice.candidate} is not outer branch {choice.candidate}")  # fmt: skip
        picked.append(choice)
        found += out.warnings
    return picked, found


def _isolated(compiled: CompiledPipeline, errors: Mapping[str, BaseException]) -> set[str] | None:
    """The tasks lost to the stage-1 ``errors``, when each of them is on the path of a model
    whose ``validate.validation`` node has another model left to test; else ``None``."""
    broken = {t.split(":", 1)[0] for t in errors}
    covered: set[str] = set()
    alive: set[str] = set()
    for node_id, plan in compiled.validations.items():
        hurt = [m for m in plan.models if broken & set(m.nodes)]
        if len(hurt) < len(plan.models):
            alive.add(f"{node_id}:run")
            covered.update(n for m in hurt for n in m.nodes)
    if not broken <= covered:
        return None
    lost = set(errors)
    for task in compiled.tasks:  # in topological order
        if task.task_id not in alive and any(i.task_id in lost for i in task.inputs):
            lost.add(task.task_id)
    return lost


def _validation_runs(
    plan: ValidationPlan,
    pipeline: Mapping[str, Any],
    registry: Registry,
    done: Mapping[str, TaskOutput],
    errors: Mapping[str, BaseException],
    executor: Executor,
    sharer: Sharer,
    root_seed: int,
    cancel: threading.Event | None,
) -> _Steps[tuple[list[ModelRun], list[Warning]]]:
    """Every model of ``plan``'s node with its results or its error, in edge order, and the
    warnings of their tests. ``ParamError`` for bad tests."""
    nodes = {n["node_id"]: n for n in pipeline["nodes"]}
    params, tests = check_validation(nodes[plan.node_id].get("params", {}), registry)
    runs: dict[int, ModelRun] = {}
    subs: dict[int, _Steps[PipelineRun]] = {}
    order: dict[int, dict[str, int]] = {}

    def fail(k: int, exc: BaseException) -> None:
        if not isinstance(exc, Exception):
            raise exc
        node_id = plan.models[k].node_id
        _log.error("model %s of %s failed", node_id, plan.node_id, exc_info=exc)
        runs[k] = ModelRun(node_id, nodes[node_id]["block_id"], error=exc)

    for k, path in enumerate(plan.models):
        by_node = {t.split(":", 1)[0]: e for t, e in errors.items()}
        upstream = next((by_node[n] for n in path.nodes if n in by_node), None)
        if upstream is not None:  # it failed on all rows already
            fail(k, upstream)
            continue
        try:
            check_model(pipeline, path, tests, registry)
        except VibeChemError as exc:
            fail(k, exc)
            continue
        doc = model_pipeline(pipeline, plan, path, params, tests, registry, max_workers=executor.max_workers)  # fmt: skip
        compiled = compile_pipeline(doc, registry)
        order[k] = {t.task_id: i for i, t in enumerate(compiled.tasks)}
        # upstream outputs are reused; the refit subgraph is fitted again on the allowed rows
        given = [n["node_id"] for n in doc["nodes"] if n["node_id"] not in path.nodes]
        sources = {n: done[f"{n}:run"].values for n in given if f"{n}:run" in done}
        subs[k] = _guarded(_steps(compiled, doc, registry, sources, executor, sharer, root_seed=root_seed, cancel=cancel))  # fmt: skip
    finished = yield from _together(list(subs.values()))
    found: list[Warning] = []
    for k, sub in zip(subs, finished, strict=True):
        if sub.status != "succeeded":
            # task order, not completion order: the reported error never depends on timing
            first = min(sub.errors, key=lambda t: (order[k].get(t, len(order[k])), t), default=None)
            fail(k, RuntimeError(f"model run {sub.status}") if first is None else sub.errors[first])
            continue
        path = plan.models[k]
        outputs = {t: out.values for t, out in sub.outputs.items()}
        try:
            runs[k] = model_run(plan, path, tests, nodes[path.node_id]["block_id"], outputs)
        except VibeChemError as exc:
            fail(k, exc)
            continue
        mine = f"{plan.node_id}."
        found += [w for t, out in sub.outputs.items() if log_node(t).startswith(mine) for w in out.warnings]  # fmt: skip
    return [runs[k] for k in range(len(plan.models))], found


def _named_seed(root: int, name: str) -> int:
    """Seed of the task or node ``name`` under ``root``: it follows the id, not a position in
    a list (R105 b); a 53-bit ``int`` like :func:`~vibechem_engine.executor.task_seeds`."""
    word = int.from_bytes(hashlib.sha256(name.encode()).digest()[:8], "little")
    child = np.random.SeedSequence(root, spawn_key=(word,))
    return int(child.generate_state(1, np.uint64)[0] >> 11)


def _seeded(_seed: int, seed: int, fn: Any, *args: object) -> object:
    """A merged job: run ``fn`` with the seed of its own sub-run, not the merged list's."""
    return fn(seed, *args)


def _guarded(run: _Steps[PipelineRun]) -> _Steps[PipelineRun]:
    """``run``, with an exception raised inside it returned as a failed run, so one
    sub-run's exception neither stops the others nor hides an earlier fold's failure."""
    try:
        return (yield from run)
    except Exception as exc:  # noqa: BLE001  (reported by the caller, in fold order)
        return PipelineRun("failed", {}, {"<sub-run>": exc})


def _together[T](runs: Sequence[_Steps[T]]) -> _Steps[list[T]]:
    """Run ``runs`` in lockstep: their pending stages go out as one stage, run ``i``'s jobs
    after those of the runs before it and its ids prefixed ``<i>|``; each run gets its own
    part of the result. Returns the runs' values in order; an exception of a run (or of
    the scheduler) leaves this generator, after the others are closed."""
    try:
        return (yield from _lockstep(runs))
    finally:
        for run in runs:
            run.close()


def _lockstep[T](runs: Sequence[_Steps[T]]) -> _Steps[list[T]]:
    values: dict[int, T] = {}

    def step(i: int, result: RunResult | None) -> _Batch | None:
        try:
            return runs[i].send(cast(RunResult, result))
        except StopIteration as stop:
            values[i] = cast(T, stop.value)
            return None

    pending = {i: b for i in range(len(runs)) if (b := step(i, None)) is not None}
    while pending:
        jobs: list[Job] = []
        for i, (batch, seed, _) in pending.items():
            for job, own in zip(batch, task_seeds(seed, len(batch)), strict=True):
                if job.fallback is not None:  # its fn would get the wrapped args and seed
                    raise NotImplementedError(f"merged job {job.task_id} has a fallback")
                jobs.append(
                    replace(
                        job,
                        task_id=f"{i}|{job.task_id}",
                        node_id=f"{i}|{job.node_id}",
                        fn=_seeded,
                        args=(own, job.fn, *job.args),
                        deps=tuple(f"{i}|{d}" for d in job.deps),
                    )
                )
        cores = min((c for _, _, c in pending.values() if c is not None), default=None)
        merged = yield (jobs, 0, cores)  # root seed unused: every job carries its own
        pending = {i: b for i in pending if (b := step(i, _part(merged, f"{i}|"))) is not None}
    return [values[i] for i in range(len(runs))]


def _part(result: RunResult, prefix: str) -> RunResult:
    """The part of a merged stage's result that belongs to one run (prefix removed)."""
    cut = len(prefix)

    def mine[V](items: Mapping[str, V]) -> dict[str, V]:
        return {k[cut:]: v for k, v in items.items() if k.startswith(prefix)}

    errors = mine(result.errors)
    failed = tuple(n[cut:] for n in result.failed_nodes if n.startswith(prefix))
    unfinished = tuple(n[cut:] for n in result.unfinished_nodes if n.startswith(prefix))
    # from this run's own jobs: another run's failure does not fail this one
    status: RunStatus = "failed" if errors else "cancelled" if unfinished else "succeeded"
    return RunResult(status, result.duration_s, mine(result.results), errors, failed, unfinished)


def _search_output(
    seed: int, node_id: str, spec: _Spec, search: Search, done: Mapping[str, TaskOutput]
) -> TaskOutput:
    """Run a search node on its branches' results; its warnings (serial limit first)
    plus theirs and its candidates' non-convergence, once each."""
    outs = [done[f"{cv}:run"] for _, cv in search.branches]
    results = [cast(Results, o.values["results"]) for o in outs]
    candidates = [(chain, r) for (chain, _), r in zip(search.branches, results, strict=True)]
    out = execute_task(seed, replace(spec, values={**spec.values, "candidates": candidates}))
    unique = {
        str(w): w
        for w in (
            *_first(search),
            *(w for o in (out, *outs) for w in o.warnings),
            *_unconverged(node_id, done),
        )
    }
    best = int(cast(Results, out.values["results"]).details["best"])
    chosen = results[best].details.get("selections")
    return _with_selections(TaskOutput(out.values, tuple(unique.values())), chosen)


def _is_selection(task: Task, nodes: Mapping[str, Mapping[str, Any]]) -> bool:
    """Whether ``task`` fits a variable-selection block."""
    return task.kind == "fit" and str(nodes[task.node_id]["block_id"]).startswith(_SELECT)


def _selections(
    groups: Sequence[tuple[Fold, FoldTasks]],
    done: Mapping[str, TaskOutput],
    nodes: Mapping[str, Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Per fold (in ``Folds`` order) and selection node (task order), the axis values its
    fold state kept: ``details.selections`` (DATA_MODEL.md §2.8, METHODS.md#selection-in-cv)."""
    found: list[dict[str, Any]] = []
    for fold, ft in groups:
        for t in ft.tasks:
            if not _is_selection(t, nodes):
                continue
            state = cast(State, done[t.task_id].values[STATE])
            selected = state.arrays["axis"][state.arrays["keep"]]
            found.append(
                {
                    "node_id": t.node_id,
                    "block_id": str(nodes[t.node_id]["block_id"]),
                    "fold": int(fold.fold),
                    "repeat": int(fold.repeat),
                    "selected": [float(v) for v in selected],
                }
            )
    return found


def _with_selections(out: TaskOutput, selections: list[dict[str, Any]] | None) -> TaskOutput:
    """``out`` with ``selections`` added to its ``Results.details`` (unchanged when empty)."""
    if not selections:
        return out
    results = cast(Results, out.values["results"])
    details = {**results.details, "selections": selections}
    return TaskOutput({**out.values, "results": replace(results, details=details)}, out.warnings)


def _validation_input(
    ft: FoldTasks, registry: Registry, nodes: Mapping[str, Mapping[str, Any]]
) -> TaskInput:
    """The refit source's first input on the validation rows."""
    task = next(t for t in ft.tasks if t.task_id == ft.validation)
    first = registry.meta(nodes[task.node_id]["block_id"]).inputs[0].port_id
    return next(i for i in task.inputs if i.port_id == first)


def _fold_run(
    fold: Fold,
    ft: FoldTasks,
    done: Mapping[str, TaskOutput],
    registry: Registry,
    nodes: Mapping[str, Mapping[str, Any]],
) -> FoldRun:
    """The fold's state and the refit source's first input on the validation rows."""
    state: State = done[ft.state.task_id].values[ft.state.output]  # pyright: ignore[reportAssignmentType]
    wired = _validation_input(ft, registry, nodes)
    spectra: SpectralDataset = done[wired.task_id].values[wired.output]  # pyright: ignore[reportAssignmentType]
    return FoldRun(fold, state, spectra)


def _one_fold(spec: _Spec, fold: Fold) -> _Spec:
    """A select task carries its own fold, not the whole ``FoldSet``."""
    if spec.kind != "select":
        return spec
    assert spec.fold == (fold.fold, fold.repeat)
    values = {k: v for k, v in spec.values.items() if k != "folds"}
    return replace(spec, values={**values, "fold": fold})
