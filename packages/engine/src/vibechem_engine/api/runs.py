# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/runs.py
"""Run routes: start, list, get, cancel (DATA_MODEL.md §2.7).

``POST …/runs`` checks the request (revision, targets, validation, datasets), sends
``run.started`` and returns ``202``; the run itself goes on in a thread: it loads the
datasets (``data/<dataset_id>/``, their stored ``result_key`` as source keys, R55 b),
opens the project's result cache (``cache/``, cap from the settings) and calls
:func:`~vibechem_engine.runners.run_pipeline` with the memory budget
(``memory_budget_fraction`` times the available memory) on the project's warm process pool
(``Runs.pools``, kept between runs; a small run uses one worker). Its node and
progress events and ``run.finished`` go to the :class:`~vibechem_engine.api.events.EventHub`
and into the run's snapshot (``GET …/runs/{run_id}``). One run per open project at a
time (``409 RUN_ALREADY_ACTIVE``): the cache folder has one owner. Closing the project
cancels its run, waits for it and stops the pool, and so does the end of the app. A run that
fails without a failed node sends its reason as a coded ``log`` event (R124).

:class:`Runs` also keeps what the runs produced (:mod:`.records`, T4.02c): the results
routes and ``stale_nodes`` of the validate route read it.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import AsyncGenerator, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

import psutil
from fastapi import APIRouter, FastAPI
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field

from vibechem_core.blocks.data.dataset import DATASET_PORT, dataset_output_ports
from vibechem_core.errors import VibeChemError
from vibechem_core.registry import Registry
from vibechem_engine.api.errors import ENGINE_INTERNAL_ERROR
from vibechem_engine.api.estimates import (
    AUTO_RUN_HEAVY_THRESHOLD_S,
    _fold_count,  # pyright: ignore[reportPrivateUsage]
    estimate_pipeline,
    pipeline_limits,
)
from vibechem_engine.api.events import EventHub
from vibechem_engine.api.limits import Preset
from vibechem_engine.api.models import (
    CancelledRun,
    RunList,
    RunSnapshot,
    StartedRun,
    documented,
)
from vibechem_engine.api.pipelines import (
    PIPELINE_NOT_FOUND,
    PIPELINE_REVISION_CONFLICT,
    dataset_port_issues,
)
from vibechem_engine.api.projects import Session, invalid
from vibechem_engine.api.records import NodeRecord, Port, Producer, Records, cut, fingerprint
from vibechem_engine.api.routes import limit_preset
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import CompiledPipeline, compile_pipeline
from vibechem_engine.errors import ApiError
from vibechem_engine.executor import ProcessExecutor, WarmPools
from vibechem_engine.formats import PipelineFile, ProjectFile, load_pipeline
from vibechem_engine.ids import new_id
from vibechem_engine.pipeline import DATASET_BLOCK, Pipeline
from vibechem_engine.project import cache_dir
from vibechem_engine.project.datasets import (
    DATASET_NOT_FOUND,
    dataset_info,
    load_dataset,
    load_dataset_ports,
    output_key,
    output_ref,
)
from vibechem_engine.runners import PipelineRun, run_pipeline
from vibechem_engine.runners.nested import NESTED_CV
from vibechem_engine.runners.permutation import PERMUTATION
from vibechem_engine.runners.search import GRID_SEARCH

__all__ = [
    "RUN_ALREADY_ACTIVE",
    "RUN_NOT_FOUND",
    "RUN_PIPELINE_INVALID",
    "Runs",
    "StartRun",
    "make_runs_router",
]

_log = logging.getLogger(__name__)

RUN_ALREADY_ACTIVE = "RUN_ALREADY_ACTIVE"
RUN_NOT_FOUND = "RUN_NOT_FOUND"
RUN_PIPELINE_INVALID = "RUN_PIPELINE_INVALID"
_JOIN_TIMEOUT_S = 60.0  # the scheduler kills stuck workers within 1 s; this is a backstop
_SMALL_RUN_FITS = 50  # below this (and when quick) a run does not pay for several workers

make_executor: Any = ProcessExecutor
"""``(max_workers, spill_dir) -> Executor`` for a run; tests swap in an in-process one."""


class StartRun(BaseModel):
    """``POST …/runs`` body."""

    model_config = ConfigDict(extra="forbid", strict=True)
    pipeline_id: str
    revision: Annotated[int, Field(ge=0)]
    targets: list[str] = Field(default_factory=list[str])
    mode: Literal["incremental", "full"] = "incremental"
    lane: Literal["manual", "auto"] = "manual"
    cores: Annotated[int, Field(ge=1)] | None = None
    seed: Annotated[int, Field(ge=0)] | None = None


def _auto_filter(
    doc: dict[str, Any], path: Path, project: ProjectFile, registry: Registry, preset: Preset
) -> dict[str, Any]:
    """Keep only nodes eligible for the ``auto`` lane whose parents are also kept (§6.6)."""
    limits = pipeline_limits(path, project, doc, registry, preset=preset)
    nodes = {n["node_id"]: n for n in doc["nodes"]}
    parents: dict[str, list[str]] = {nid: [] for nid in nodes}
    children: dict[str, list[str]] = {nid: [] for nid in nodes}
    indeg: dict[str, int] = dict.fromkeys(nodes, 0)
    for e in doc["edges"]:
        src, dst = e["from_node"], e["to_node"]
        if src in nodes and dst in nodes:
            parents[dst].append(src)
            children[src].append(dst)
            indeg[dst] += 1

    ready = [nid for nid, deg in indeg.items() if deg == 0]
    keep: set[str] = set()
    idx = 0
    while idx < len(ready):
        nid = ready[idx]
        idx += 1
        node = nodes[nid]
        bid = node["block_id"]
        pin = node.get("auto_run")
        if pin is True:
            eligible = True
        elif pin is False:
            eligible = False
        elif bid == DATASET_BLOCK:
            eligible = True
        elif bid in registry:
            node_limit = limits.get(nid)
            eligible = node_limit is not None and node_limit.auto_run_eligible
        else:
            eligible = False
        if eligible and all(p in keep for p in parents[nid]):
            keep.add(nid)
        for child in children[nid]:
            indeg[child] -= 1
            if indeg[child] == 0:
                ready.append(child)

    # Also drop members of executable groups whose Validation node is waiting (not in keep),
    # otherwise auto runs would fail validation on an unresolved executable group.
    exec_groups = [
        g for g in doc.get("groups", []) if g.get("kind") in ("best_of", "one_of", "all_of")
    ]
    if exec_groups:
        kept_vals = {nid for nid in keep if nodes[nid]["block_id"] == "validate.validation"}
        # Any node that feeds a kept Validation stays; executable-group members without one wait.
        feeds_val: set[str] = set(kept_vals)
        stack = list(kept_vals)
        while stack:
            cur = stack.pop()
            for p in parents.get(cur, ()):
                if p not in feeds_val:
                    feeds_val.add(p)
                    stack.append(p)
        member_ids: set[str] = set()
        for g in exec_groups:
            for m in g.get("members", ()):
                if m in nodes:
                    member_ids.add(m)
        drop_unresolved = {nid for nid in member_ids if nid not in feeds_val}
        if drop_unresolved:
            # Propagate drop downstream.
            stack = list(drop_unresolved)
            while stack:
                cur = stack.pop()
                keep.discard(cur)
                for c in children.get(cur, ()):
                    if c in keep:
                        keep.discard(c)
                        stack.append(c)

    kept_groups = [
        g
        for g in doc.get("groups", [])
        if g.get("kind") not in ("best_of", "one_of", "all_of")
        or all(m in keep or m not in nodes for m in g.get("members", ()))
    ]
    return {
        **doc,
        "nodes": [n for n in doc["nodes"] if n["node_id"] in keep],
        "edges": [e for e in doc["edges"] if e["from_node"] in keep and e["to_node"] in keep],
        **({"groups": kept_groups} if "groups" in doc else {}),
    }


def _small(
    doc: Mapping[str, Any], estimates: Mapping[str, float | None], registry: Registry, rows: int
) -> bool:
    """Whether one worker runs ``doc`` about as fast as several, their start included: under
    ``_SMALL_RUN_FITS`` tasks and about 2 s of work. ``rows``: samples of the largest dataset."""
    nodes = {n["node_id"]: n for n in doc["nodes"]}
    # Searches keep the pool asked for: their serial limit and warning (N31) read its size.
    if {n["block_id"] for n in doc["nodes"]} & {
        GRID_SEARCH,
        NESTED_CV,
        PERMUTATION,
        "validate.validation",
    }:
        return False
    fits = len(nodes)
    for edge in doc["edges"]:
        if edge["to_port"] == "folds":
            source = nodes[edge["from_node"]]
            folds = _fold_count(source["block_id"], source.get("params", {}), rows)
            if folds is None:
                return False
            fits += folds
    unknown = [n["block_id"] for i, n in nodes.items() if estimates.get(i) is None]
    seconds = sum(s for s in estimates.values() if s is not None)
    return (
        fits < _SMALL_RUN_FITS
        and seconds <= AUTO_RUN_HEAVY_THRESHOLD_S
        and all(registry.meta(b).cost == "light" for b in unknown)
    )


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass
class _Run:
    """One run and its snapshot (§2.7); changed only under :class:`_Runs` ``lock``."""

    run_id: str
    project_id: str
    pipeline_id: str
    revision: int
    seed: int
    cores: int
    node_ids: list[str]
    lane: Literal["manual", "auto"] = "manual"
    status: str = "queued"
    started_at: str | None = None
    finished_at: str | None = None
    progress: dict[str, Any] = field(
        default_factory=lambda: {"done_tasks": 0, "total_tasks": 0, "eta_s": None}
    )
    nodes: dict[str, dict[str, Any]] = field(default_factory=dict[str, dict[str, Any]])
    last_seq: int | None = None
    failure: str | None = None  # code of a failure outside the nodes (R124)
    cancel: threading.Event = field(default_factory=threading.Event)
    thread: threading.Thread | None = None

    def active(self) -> bool:
        return self.status in ("queued", "running")

    def snapshot(self) -> dict[str, Any]:
        return {
            "run_id": self.run_id,
            "pipeline_id": self.pipeline_id,
            "revision": self.revision,
            "status": self.status,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "seed": self.seed,
            "cores_used": self.cores,
            "progress": dict(self.progress),
            "nodes": [dict(self.nodes[n]) for n in self.node_ids if n in self.nodes],
            "last_seq": self.last_seq,
        }


class Runs:
    """The runs of the open project, what they produced, its result cache, and the event
    publishing."""

    def __init__(self, hub: EventHub, registry: Registry) -> None:
        self.hub, self.registry = hub, registry
        self.lock = threading.Lock()
        self.runs: dict[str, _Run] = {}  # start order
        self.caches: dict[str, ResultCache] = {}  # by project_id
        self.records = Records()
        self.data_ports: dict[tuple[str, str], tuple[Port, ...]] = {}
        """The outputs of the data nodes with named ``output_ports``, by ``(pipeline_id,
        node_id)``: ``records`` holds one key per data node, that of the whole dataset."""
        self.pools = WarmPools()

    def emit(self, run: _Run, kind: str, data: dict[str, Any]) -> int:
        """Publish one event of ``run`` and apply it to the run's snapshot."""
        with self.lock:
            if kind == "node.state":
                run.nodes[str(data["node_id"])] = dict(data)  # a new state drops the progress
            elif kind == "node.progress" and data["node_id"] in run.nodes:
                run.nodes[str(data["node_id"])]["progress"] = {
                    "done": data["done"], "total": data["total"]}  # fmt: skip
            elif kind == "run.progress":
                run.progress = {k: data[k] for k in ("done_tasks", "total_tasks", "eta_s")}
            run.last_seq = self.hub.publish(
                kind, data, project_id=run.project_id, run_id=run.run_id
            )
            return run.last_seq

    def fail(self, run: _Run, message: str, cause: BaseException | None = None) -> None:
        """Log and publish why ``run`` fails although no node does (R124)."""
        trace_id = new_id("tr")
        _log.error("run %s failed: %s (%s)", run.run_id, message, trace_id, exc_info=cause)
        if cause is not None:
            message = f"{message}: {cause!r}"
        coded = isinstance(cause, VibeChemError)
        error = cause if coded else VibeChemError(ENGINE_INTERNAL_ERROR, {"detail": message})
        run.failure = error.code
        self.emit(run, "log", {"level": "error", "message": message, "trace_id": trace_id,
                               "code": error.code, "message_key": error.message_key,
                               "params": dict(error.params)})  # fmt: skip

    def open_cache(self, project_id: str, cap_bytes: int) -> ResultCache:
        """The project's result cache (one instance until the project closes); ``OSError``
        if the folder cannot be used."""
        with self.lock:
            cache = self.caches.get(project_id)
            if cache is None:
                cache = ResultCache(cache_dir(project_id), cap_bytes)
                self.caches[project_id] = cache
            cache.cap_bytes = cap_bytes  # the settings may have changed
            return cache

    def cache(self, project_id: str, cap_bytes: int) -> ResultCache | None:
        """:meth:`open_cache`, or ``None`` (do without it) if it cannot be opened."""
        try:
            return self.open_cache(project_id, cap_bytes)
        except Exception:  # noqa: BLE001  (R71 e: a cache problem never fails the run)
            _log.warning("cache of %s: cannot open it, running without", project_id, exc_info=True)
            return None

    def active(self, project_id: str) -> bool:
        """Whether a run of ``project_id`` is queued or running."""
        with self.lock:
            return any(r.active() and r.project_id == project_id for r in self.runs.values())

    def node_view(
        self, project: ProjectFile, doc: dict[str, Any], node_id: str,
        cap_bytes: int, seed: int,
    ) -> tuple[str, NodeRecord | None]:  # fmt: skip
        """State of ``node_id`` in the stored pipeline ``doc`` (§2.6) and the record whose
        results it may show: during a run of the node the live state and no record; else
        ``idle`` (never run), ``stale`` (edited since, run with another ``seed`` than the
        next run's, or a result is gone) or the state the last run left."""
        pipeline_id = str(doc["pipeline_id"])
        with self.lock:
            for run in reversed(list(self.runs.values())):
                if (run.active() and run.project_id == project.project_id
                        and run.pipeline_id == pipeline_id and node_id in run.node_ids):  # fmt: skip
                    return str(run.nodes.get(node_id, {}).get("state", "queued")), None
            record = self.records.nodes.get((pipeline_id, node_id))
            if record is None:
                return "idle", None
            current = self.records.current(pipeline_id, record, project.datasets)
        if not current or record.fingerprint != fingerprint(doc, node_id, self.registry, seed):
            return "stale", record
        if record.state != "done" or not record.ports:
            return record.state, record
        if record.dataset_id is not None:
            present = record.dataset_id in project.datasets
        else:
            cache = self.cache(project.project_id, cap_bytes)
            present = cache is not None and all(
                p.result_key is not None and p.result_key in cache for p in record.ports
            )
        return ("done" if present else "stale"), record

    def stale_nodes(
        self, project: ProjectFile, pipeline: PipelineFile, cap_bytes: int, seed: int
    ) -> list[str]:
        """The ``stale`` nodes of ``pipeline``, in node order."""
        doc = pipeline.model_dump(mode="json")
        return [
            n["node_id"]
            for n in doc["nodes"]
            if self.node_view(project, doc, n["node_id"], cap_bytes, seed)[0] == "stale"
        ]

    def stop_all(self) -> None:
        """Cancel every active run, wait for them, stop the workers, forget the project's
        runs and cache."""
        with self.lock:
            active = [r for r in self.runs.values() if r.active()]
        for run in active:
            run.cancel.set()
        stuck = False
        for run in active:
            if run.thread is not None:
                run.thread.join(_JOIN_TIMEOUT_S)
                if run.thread.is_alive():
                    stuck = True
                    _log.error("run %s did not stop within %s s", run.run_id, _JOIN_TIMEOUT_S)
        self.pools.close(kill=stuck)
        with self.lock:
            self.runs.clear()
            self.caches.clear()
            self.records.clear()
            self.data_ports.clear()

    def ports(self, pipeline_id: str, node_id: str, record: NodeRecord) -> tuple[Port, ...]:
        """The output ports of ``record``, the node's current one."""
        return self.data_ports.get((pipeline_id, node_id), record.ports)

    def record_data_ports(
        self, run: _Run, doc: Mapping[str, Any], produced: Mapping[str, tuple[str, str]],
        keys: Mapping[str, Mapping[str, str]],
    ) -> None:  # fmt: skip
        """After ``records.add``: a result key per named output of each data node. The caller
        holds ``lock``."""
        for node in doc["nodes"]:
            node_id = str(node["node_id"])
            if node_id not in produced or run.nodes.get(node_id, {}).get("state") != "done":
                continue  # the node keeps its earlier record
            place = (run.pipeline_id, node_id)
            self.data_ports.pop(place, None)
            if list(keys[node_id]) == [DATASET_PORT]:
                continue
            self.data_ports[place] = tuple(
                Port(p, "Spectra", key) for p, key in keys[node_id].items()
            )
            for port_id, key in keys[node_id].items():
                self.records.producers[run.project_id, key] = Producer(
                    node_id, node["block_id"], str(node.get("block_version")), "Spectra",
                    node.get("params", {}), output_ref(produced[node_id][0], port_id),
                )  # fmt: skip


def _work(
    runs: Runs, run: _Run, path: Path, project: ProjectFile, compiled: CompiledPipeline,
    doc: dict[str, Any],
    datasets: dict[str, str],
    reuse: bool, settings: Any, wait_for: tuple[threading.Thread, ...] = (),
) -> None:  # fmt: skip
    """The run thread: wait for any preempted auto run, run the pipeline, then send ``run.finished``."""
    started = time.monotonic()
    for prev in wait_for:
        prev.join(_JOIN_TIMEOUT_S)
        if prev.is_alive():
            runs.fail(run, f"Previous run {prev.name} did not stop within {_JOIN_TIMEOUT_S} s")
            with runs.lock:
                run.status, run.finished_at = "failed", _now()
            runs.emit(
                run,
                "run.finished",
                {
                    "status": "failed",
                    "duration_s": round(time.monotonic() - started, 3),
                    "failed_nodes": [],
                    "cached_tasks": None,
                },
            )
            return
    with runs.lock:
        run.status = "running"
    out: PipelineRun | None = None
    produced: dict[str, tuple[str, str]] = {}  # data node -> (dataset_id, result_key)
    keys: dict[str, dict[str, str]] = {}  # data node -> output port -> result key
    status = "failed"

    def emit(kind: str, data: dict[str, object]) -> None:
        runs.emit(run, kind, data)

    try:
        if run.cancel.is_set():
            status = "cancelled"
        else:
            ports = {
                n["node_id"]: dataset_output_ports(n.get("params", {}))
                for n in doc["nodes"]
                if n["node_id"] in datasets
            }
            sources = {
                n: {DATASET_PORT: load_dataset(path, d)}
                if ports[n] == (DATASET_PORT,)
                else load_dataset_ports(path, d, ports[n])
                for n, d in datasets.items()
            }
            produced = {
                n: (d, str(dataset_info(path, d)["result_key"])) for n, d in datasets.items()
            }
            keys = {
                n: {p: key if p == DATASET_PORT else output_key(key, p) for p in ports[n]}
                for n, (_, key) in produced.items()
            }
            budget = int(settings.memory_budget_fraction * psutil.virtual_memory().available)
            cache = runs.cache(project.project_id, settings.cache_cap_bytes)
            rows = max((d.n_samples for out in sources.values() for d in out.values()), default=0)
            estimates = estimate_pipeline(path, project, doc, runs.registry)
            if run.cores > 1 and _small(doc, estimates, runs.registry, rows):
                with runs.lock:
                    run.cores = 1
            pool = runs.pools.get(run.cores, make_executor)
            out = run_pipeline(
                compiled, doc, runs.registry, sources, pool,
                root_seed=run.seed, cache=cache, source_keys=None if cache is None else keys,
                memory_budget_bytes=budget, reuse=reuse,
                emit=emit, cancel=run.cancel,
            )  # fmt: skip
            status = (
                "cancelled" if run.cancel.is_set() and out.status == "succeeded" else out.status
            )
    except Exception as exc:  # noqa: BLE001  (an engine bug or unreadable data: the run fails, the engine stays up)
        runs.fail(run, "Run failed", exc)
        runs.pools.close(kill=True)  # whatever broke, the next run starts on fresh workers
        with runs.lock:
            unfinished = [n for n, s in run.nodes.items() if s["state"] in ("queued", "running")]
        for node_id in unfinished:  # R58 a: no spinner left behind
            runs.emit(run, "node.state", {"node_id": node_id, "state": "stale"})
    finally:  # always: an active run that never ends would block the project (409)
        unrecorded: Exception | None = None
        with runs.lock:  # results are listed from the moment the run is no longer active
            try:
                states = {n: str(s["state"]) for n, s in run.nodes.items()}
                runs.records.add(
                    run.pipeline_id,
                    doc,
                    runs.registry,
                    states,
                    out,
                    produced,
                    run.seed,
                    project_id=run.project_id,
                )
                runs.record_data_ports(run, doc, produced, keys)
            except Exception as exc:  # noqa: BLE001  (an engine bug: the run must still end)
                runs.records.drop(run.pipeline_id)  # a half-made record must not read as done
                unrecorded, status = exc, "failed"
            run.status, run.finished_at = status, _now()
            failed = [n for n in run.node_ids if run.nodes.get(n, {}).get("state") == "error"]
            done = [n for n in run.node_ids if run.nodes.get(n, {}).get("state") == "done"]
        if unrecorded is not None:  # emit takes the lock
            runs.fail(run, "The run's results were not recorded", unrecorded)
            for node_id in done:  # their results are gone with the records
                runs.emit(run, "node.state", {"node_id": node_id, "state": "stale"})
        if status == "failed" and not failed and run.failure is None:
            cause = None if out is None else next(iter(out.errors.values()), None)
            runs.fail(run, "The run failed without a failed node", cause)
        cached = None if out is None else len(out.cached)
        duration = round(time.monotonic() - started, 3)
        runs.emit(run, "run.finished", {"status": status, "duration_s": duration,
                                        "failed_nodes": failed, "cached_tasks": cached})  # fmt: skip


def make_runs_router(session: Session, runs: Runs) -> APIRouter:
    """Router for the §2.7 run routes of the open project in ``session``."""

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncGenerator[None]:
        yield
        await run_in_threadpool(runs.stop_all)  # the app ends: no run and no worker outlives it

    router = APIRouter(lifespan=lifespan)
    registry = runs.registry
    session.on_close.append(runs.stop_all)

    def known(project_id: str, run_id: str) -> _Run:
        session.opened(project_id)
        run = runs.runs.get(run_id)
        if run is None or run.project_id != project_id:
            raise ApiError(404, RUN_NOT_FOUND, "Unknown run", {"run_id": run_id})
        return run

    @router.post("/projects/{project_id}/runs", status_code=202, **documented(StartedRun, 202))
    def start(project_id: str, body: StartRun) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        logical = psutil.cpu_count(logical=True) or 1
        if body.cores is not None and body.cores > logical:
            raise invalid(("body", "cores"), f"At most {logical} (logical cores)")
        with session.lock:
            path, project = session.opened(project_id)
            if body.pipeline_id not in project.pipelines:
                raise ApiError(404, PIPELINE_NOT_FOUND, "Unknown pipeline",
                               {"pipeline_id": body.pipeline_id})  # fmt: skip
            stored = load_pipeline(
                path / "pipelines" / f"{body.pipeline_id}.vcp.json", upgrade=False
            )
            if body.revision != stored.revision:
                raise ApiError(409, PIPELINE_REVISION_CONFLICT, "The pipeline was changed elsewhere",
                               {"pipeline_id": body.pipeline_id, "revision": stored.revision})  # fmt: skip
            doc = cut(stored.model_dump(mode="json"), body.targets)
            if body.lane == "auto":
                preset = limit_preset(session.settings)
                doc = _auto_filter(doc, path, project, registry, preset)
            issues = Pipeline(doc, registry).validate()
            issues += dataset_port_issues(path, project, doc)
            if any(i.severity == "error" for i in issues):
                raise ApiError(422, RUN_PIPELINE_INVALID, "The pipeline has errors",
                               {"pipeline_id": body.pipeline_id},
                               extra={"issues": [i.to_dict() for i in issues]})  # fmt: skip
            datasets: dict[str, str] = {}
            for node in doc["nodes"]:
                if node["block_id"] == DATASET_BLOCK:
                    dataset_id = str(node.get("params", {}).get("dataset_id", ""))
                    if dataset_id not in project.datasets:
                        raise ApiError(404, DATASET_NOT_FOUND, "Unknown dataset",
                                       {"dataset_id": dataset_id})  # fmt: skip
                    datasets[node["node_id"]] = dataset_id
            settings = session.settings
            compiled = compile_pipeline(doc, registry)  # may raise: before the run exists
            planned = sum(t.node_id not in datasets for t in compiled.tasks)
            reuse = body.lane == "auto" or body.mode == "incremental"
            with runs.lock:
                active = [
                    r for r in runs.runs.values() if r.active() and r.project_id == project_id
                ]
                if any(r.lane == "manual" for r in active):
                    raise ApiError(409, RUN_ALREADY_ACTIVE, "A run is already active",
                                   {"project_id": project_id})  # fmt: skip
                # ADR-011: auto runs are replaced by newer auto runs and preempted by manual runs.
                wait_for: list[threading.Thread] = []
                for old in active:
                    old.cancel.set()
                    if old.thread is not None:
                        wait_for.append(old.thread)
                run = _Run(
                    new_id("run"), project_id, body.pipeline_id, stored.revision,
                    settings.default_seed if body.seed is None else body.seed,
                    body.cores or settings.cores_to_use, [n["node_id"] for n in doc["nodes"]],
                    lane=body.lane, started_at=_now(),
                )  # fmt: skip
                runs.runs[run.run_id] = run
            first = runs.emit(run, "run.started", {"pipeline_id": run.pipeline_id,
                              "revision": run.revision, "planned_tasks": planned, "cached_tasks": None})  # fmt: skip
            run.thread = threading.Thread(
                target=_work,
                args=(runs, run, path, project, compiled, doc, datasets, reuse, settings, tuple(wait_for)),
                name=f"vibechem-{run.run_id}", daemon=True,
            )  # fmt: skip
            run.thread.start()
        return {"run_id": run.run_id, "status": "queued", "planned_tasks": planned,
                "cached_tasks": None, "first_seq": first}  # fmt: skip

    @router.get("/projects/{project_id}/runs", **documented(RunList))
    def list_runs(project_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            session.opened(project_id)
        with runs.lock:
            mine = [r for r in runs.runs.values() if r.project_id == project_id]
            return {"runs": [r.snapshot() for r in reversed(mine)]}  # newest first

    @router.get("/projects/{project_id}/runs/{run_id}", **documented(RunSnapshot))
    def get(project_id: str, run_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            run = known(project_id, run_id)
        with runs.lock:
            return run.snapshot()

    @router.delete(
        "/projects/{project_id}/runs/{run_id}", status_code=202, **documented(CancelledRun, 202)
    )
    def cancel(project_id: str, run_id: str) -> dict[str, Any]:  # pyright: ignore[reportUnusedFunction]
        with session.lock:
            run = known(project_id, run_id)
        run.cancel.set()
        with runs.lock:
            return {"status": "cancelling" if run.active() else run.status}

    return router
