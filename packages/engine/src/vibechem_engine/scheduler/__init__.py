# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/scheduler/__init__.py
"""Scheduler: runs a run's jobs on an executor (ARCHITECTURE.md §2.2 step 5, §3.4-3.6).

:func:`run_jobs` dispatches every :class:`Job` whose dependencies are done, within

- the **core budget**: the ``threads`` of the running jobs add up to at most ``cores``,
  and at most ``executor.max_workers`` jobs run at once;
- the **memory budget**: the ``memory_bytes`` estimates (:func:`estimate_memory`) of the
  running jobs add up to at most ``memory_budget_bytes``. A job over the budget runs
  alone. When only memory holds a ready job back, ``memory.throttled`` is emitted.

Seeds: job *i* of the list gets seed *i* of :func:`~vibechem_engine.executor.task_seeds`,
so the dispatch order never changes a job's seed or its result. Ready jobs start in list
order (a retry first), whenever they became ready: the list order is the priority. A job runs in a worker as
``fn(seed, *args, *dependency results)``. A failed job's dependants are not run;
independent branches go on. Setting ``cancel`` stops dispatching; running jobs finish, and
workers still busy ``cancel_timeout_s`` later are killed and replaced (``executor.restart``).

Recovery (§3.6), one retry per job, run alone:

- a worker dies (native crash; on Linux also an OOM kill): loky fails every running job,
  so the pool is restarted and each of them is retried, with its :class:`Fallback`
  (Python reference, ``native.fallback`` event) if it has one. Which job crashed is
  unknown, so a bystander with a fallback uses it too (same numbers by the reference tests).
  Another broken pool (a task or result that cannot be unpickled) is retried without it;
- a worker that died between two jobs (a warm pool idle since the last run) is noticed when
  the next job is submitted: the pool is restarted and no job uses its retry;
- a job raises ``MemoryError``: the concurrency cap is halved (``memory.throttled``) and the
  job retried; a second ``MemoryError`` is the node error ``RUN_OUT_OF_MEMORY``.

Events (DATA_MODEL.md §3, ``emit(type, data)``; the WebSocket layer adds ``seq``):
``node.state`` (``queued`` at start, ``running``, ``done``, ``error``), ``node.progress``
(nodes with more than one job), ``run.progress``, ``memory.throttled``. Progress is sent
at most every 0.25 s per node and for the run; the last update always goes out.
``run.started`` / ``run.finished`` carry pipeline fields the caller owns; it sends them
from the returned :class:`RunResult`.
"""

from __future__ import annotations

import bisect
import graphlib
import logging
import threading
import time
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import FIRST_COMPLETED, BrokenExecutor, Future, wait
from dataclasses import dataclass
from typing import Literal

import numpy as np
from numpy.typing import NDArray

from vibechem_core.errors import VibeChemError
from vibechem_engine.executor import Executor, TerminatedWorkerError, task_seeds

__all__ = [
    "CANCEL_TIMEOUT_S",
    "PROGRESS_INTERVAL_S",
    "RUN_OUT_OF_MEMORY",
    "Emit",
    "Fallback",
    "Job",
    "RunResult",
    "error_state",
    "estimate_memory",
    "run_jobs",
]

_log = logging.getLogger(__name__)

PROGRESS_INTERVAL_S = 0.25
"""At most 4 progress events per second per node (DATA_MODEL.md §3)."""
RUN_OUT_OF_MEMORY = "RUN_OUT_OF_MEMORY"
CANCEL_TIMEOUT_S = 0.5
"""Grace of the running jobs after a cancel; with the poll and the kill, Stop takes < 1 s."""
_CANCEL_POLL_S = 0.1

type Emit = Callable[[str, dict[str, object]], None]
type RunStatus = Literal["succeeded", "failed", "cancelled"]


@dataclass(frozen=True, slots=True)
class Fallback:
    """Python reference of a job's native kernel, run if the kernel takes its worker down."""

    fn: Callable[..., object]
    block_id: str
    kernel: str


@dataclass(frozen=True, slots=True)
class Job:
    """One task to run: ``fn`` must be importable by the workers (module-level)."""

    task_id: str
    node_id: str
    fn: Callable[..., object]
    args: tuple[object, ...] = ()
    deps: tuple[str, ...] = ()  # task ids; their results follow ``args``
    memory_bytes: int = 0
    threads: int = 1  # cores the job uses itself (a C++ kernel's width)
    fallback: Fallback | None = None


@dataclass(frozen=True, slots=True)
class RunResult:
    """Outcome of :func:`run_jobs`; ``unfinished_nodes`` were neither done nor failed."""

    status: RunStatus
    duration_s: float
    results: Mapping[str, object]
    errors: Mapping[str, BaseException]
    failed_nodes: tuple[str, ...]
    unfinished_nodes: tuple[str, ...]


def estimate_memory(*arrays: NDArray[np.generic]) -> int:
    """Memory estimate of a job: its input arrays plus one working copy of each."""
    # shortcut: runners pass the source data (one estimate per run), replace with per-block estimates if throttling misfires.
    return 2 * sum(a.nbytes for a in arrays)


def _ignore(_type: str, _data: dict[str, object]) -> None:
    pass


def run_jobs(
    jobs: Sequence[Job],
    executor: Executor,
    *,
    root_seed: int,
    cores: int | None = None,
    memory_budget_bytes: int | None = None,
    emit: Emit = _ignore,
    cancel: threading.Event | None = None,
    cancel_timeout_s: float = CANCEL_TIMEOUT_S,
    clock: Callable[[], float] = time.monotonic,
) -> RunResult:
    """Run ``jobs`` on ``executor``; see the module docstring.

    ``cores`` defaults to ``executor.max_workers``; ``memory_budget_bytes=None`` means no
    memory limit. Raises ``ValueError`` for a repeated task id, an unknown dependency, a
    cycle, or a job with ``threads`` outside ``1..cores``.
    """
    started = clock()
    cores = executor.max_workers if cores is None else cores
    budget = memory_budget_bytes
    by_id = {j.task_id: j for j in jobs}
    if len(by_id) != len(jobs):
        raise ValueError("repeated task_id")
    for j in jobs:
        if unknown := set(j.deps) - by_id.keys():
            raise ValueError(f"job {j.task_id!r} depends on unknown tasks {sorted(unknown)}")
        if not 1 <= j.threads <= cores:
            raise ValueError(f"job {j.task_id!r} wants {j.threads} threads, budget is {cores}")
    seeds = dict(zip(by_id, task_seeds(root_seed, len(jobs)), strict=True))
    position = {tid: i for i, tid in enumerate(by_id)}
    sorter = graphlib.TopologicalSorter({j.task_id: j.deps for j in jobs})
    sorter.prepare()  # graphlib.CycleError is a ValueError

    node_total = Counter(j.node_id for j in jobs)
    node_ok: Counter[str] = Counter()
    node_settled: Counter[str] = Counter()
    failed: dict[str, None] = {}  # failed nodes, in failure order
    started_nodes: set[str] = set()
    results: dict[str, object] = {}
    errors: dict[str, BaseException] = {}
    blocked: set[str] = set()  # failed jobs and the jobs that depend on them
    ready: list[str] = []  # by (not a retry, list position): retries first, then list order
    running: dict[Future[object], Job] = {}
    threads_used = memory_used = 0
    settled = 0
    last_sent: dict[str | None, float] = {}  # node_id (None = run) -> time of last progress
    throttled_to: int | None = None
    limit = min(executor.max_workers, cores)  # concurrency cap, halved on a MemoryError
    retried: set[str] = set()  # jobs that used their one retry (a retry runs alone)
    crashed: set[str] = set()  # retried after a worker crash: run the fallback
    cancelled_at: float | None = None

    def order(task_id: str) -> tuple[bool, int]:
        return task_id not in retried, position[task_id]

    def requeue(job: Job, exc: BaseException) -> None:
        nonlocal limit
        _log.warning("task %s of node %s: retry alone", job.task_id, job.node_id, exc_info=exc)
        retried.add(job.task_id)
        if isinstance(exc, MemoryError):
            if limit > 1:
                emit("memory.throttled", {"old_workers": limit, "new_workers": limit // 2})
                limit //= 2
        elif isinstance(exc, TerminatedWorkerError):  # not e.g. a task that failed to unpickle
            crashed.add(job.task_id)
        bisect.insort(ready, job.task_id, key=order)

    def record(future: Future[object]) -> BrokenExecutor | None:
        """Record a finished job (or queue its retry); returns the error if it broke the pool."""
        nonlocal threads_used, memory_used
        job = running.pop(future)
        threads_used -= job.threads
        memory_used -= job.memory_bytes
        exc = future.exception()
        if isinstance(exc, BrokenExecutor | MemoryError) and job.task_id not in retried:
            requeue(job, exc)
            return exc if isinstance(exc, BrokenExecutor) else None
        if isinstance(exc, MemoryError):
            error = VibeChemError(RUN_OUT_OF_MEMORY)
            error.__cause__ = exc
            exc = error
        if exc is None:
            results[job.task_id] = future.result()
            node_ok[job.node_id] += 1
            if node_ok[job.node_id] == node_total[job.node_id]:
                emit("node.state", {"node_id": job.node_id, "state": "done"})
        else:
            errors[job.task_id] = exc
            _log.error("task %s of node %s failed", job.task_id, job.node_id, exc_info=exc)
            blocked.add(job.task_id)
            if job.node_id not in failed:
                failed[job.node_id] = None
                emit("node.state", error_state(job.node_id, exc))
        settle(job)
        return exc if isinstance(exc, BrokenExecutor) else None

    def progress(key: str | None, event: str, data: dict[str, object], last: bool) -> None:
        now = clock()
        if last or now - last_sent.get(key, -PROGRESS_INTERVAL_S) >= PROGRESS_INTERVAL_S:
            last_sent[key] = now
            emit(event, data)

    def settle(job: Job) -> None:
        nonlocal settled
        settled += 1
        node_settled[job.node_id] += 1
        sorter.done(job.task_id)
        per_job_s = (clock() - started) / settled  # run throughput, also used for node ETAs
        n, total, done = job.node_id, node_total[job.node_id], node_settled[job.node_id]
        data: dict[str, object]
        if total > 1:
            eta_s = round(per_job_s * (total - done), 1)
            data = {"node_id": n, "done": done, "total": total, "eta_s": eta_s}
            progress(n, "node.progress", data, done == total)
        eta_s = round(per_job_s * (len(jobs) - settled), 1)
        data = {"done_tasks": settled, "total_tasks": len(jobs), "eta_s": eta_s}
        progress(None, "run.progress", data, settled == len(jobs))

    for node_id in node_total:
        emit("node.state", {"node_id": node_id, "state": "queued"})

    def stopping() -> bool:
        return cancel is not None and cancel.is_set()

    try:
        while sorter.is_active():
            cancelled = stopping()
            if cancelled and cancelled_at is None:
                cancelled_at = clock()
            if not cancelled:
                # Step 1: move newly ready jobs in; dependants of a failed job settle unrun.
                for tid in sorted(sorter.get_ready(), key=position.__getitem__):
                    if blocked.intersection(by_id[tid].deps):
                        blocked.add(tid)
                        settle(by_id[tid])
                    else:
                        bisect.insort(ready, tid, key=order)
                if not ready and not running:
                    continue  # settling skipped jobs made others ready
                # Step 2: start ready jobs in list order while the budgets allow (no overtaking).
                settled_in_step = False
                while ready and not stopping():
                    job = by_id[ready[0]]
                    if running and (
                        job.task_id in retried
                        or any(j.task_id in retried for j in running.values())
                    ):
                        break  # a retry runs alone
                    if len(running) >= limit or threads_used + job.threads > cores:
                        break
                    if running and budget is not None and memory_used + job.memory_bytes > budget:
                        if len(running) < limit and throttled_to != len(running):
                            throttled_to = len(running)
                            emit(
                                "memory.throttled",
                                {"old_workers": limit, "new_workers": throttled_to},
                            )
                        break
                    dep_results = [results[d] for d in job.deps]
                    fb = job.fallback if job.task_id in crashed else None
                    call = (job.fn if fb is None else fb.fn, seeds[job.task_id], *job.args)
                    try:
                        future = executor.submit(*call, *dep_results)
                    except BrokenExecutor:  # a worker died since the last wait, or while idle
                        if running:
                            break  # their futures fail too: step 3 restarts the pool
                        executor.restart()
                        try:
                            future = executor.submit(*call, *dep_results)
                        except BrokenExecutor as exc:
                            ready.pop(0)
                            errors[job.task_id] = exc
                            _log.error(
                                "task %s of node %s failed after pool restart",
                                job.task_id,
                                job.node_id,
                                exc_info=exc,
                            )
                            blocked.add(job.task_id)
                            if job.node_id not in failed:
                                failed[job.node_id] = None
                                emit("node.state", error_state(job.node_id, exc))
                            settle(job)
                            settled_in_step = True
                            continue
                    ready.pop(0)
                    if fb is not None:
                        emit(
                            "native.fallback",
                            {
                                "block_id": fb.block_id,
                                "kernel": fb.kernel,
                                "reason": "worker_crashed",
                            },
                        )
                    running[future] = job
                    threads_used += job.threads
                    memory_used += job.memory_bytes
                    if job.node_id not in started_nodes:
                        started_nodes.add(job.node_id)
                        emit("node.state", {"node_id": job.node_id, "state": "running"})
            else:
                settled_in_step = False
            if not running:
                if stopping() or not sorter.is_active():
                    break
                if settled_in_step:
                    continue
                raise RuntimeError("scheduler stalled: no job ready or running")
            # Step 3: wait for a job to finish (polling for a cancel) and record it.
            poll = None if cancel is None else _CANCEL_POLL_S
            finished, _ = wait(running, timeout=poll, return_when=FIRST_COMPLETED)
            if (
                cancelled_at is not None
                and not finished
                and clock() - cancelled_at >= cancel_timeout_s
            ):
                _log.warning("cancel: killing %d stuck workers", len(running))
                executor.restart()
                running.clear()
                break
            broken: BrokenExecutor | None = None
            for future in finished:
                broken = record(future) or broken
            if broken is not None:
                # The pool is dead: keep results and real failures that came in meanwhile, retry the rest.
                for future in [
                    f
                    for f in running
                    if f.done()
                    and not f.cancelled()
                    and not isinstance(f.exception(), BrokenExecutor)
                ]:
                    record(future)
                executor.restart()
                for job in running.values():
                    requeue(job, broken)
                running.clear()
                threads_used = memory_used = 0
    except KeyboardInterrupt:
        try:
            executor.restart()  # Ctrl-C: stop the running jobs now, do not wait for them (R71 a)
        except Exception:  # noqa: BLE001  (logged; the Ctrl-C must still leave the run)
            _log.exception("could not stop the workers after Ctrl-C")
        raise
    except BaseException:
        wait(running)  # let running jobs end before the error leaves the run
        raise
    if settled < len(jobs):
        # The throttle may have held back the last update (cancel).
        emit("run.progress", {"done_tasks": settled, "total_tasks": len(jobs), "eta_s": None})

    status: RunStatus = (
        "cancelled" if stopping() and sorter.is_active() else "failed" if failed else "succeeded"
    )
    unfinished = tuple(n for n in node_total if n not in failed and node_ok[n] < node_total[n])
    return RunResult(status, clock() - started, results, errors, tuple(failed), unfinished)


def error_state(node_id: str, exc: BaseException) -> dict[str, object]:
    """``node.state`` data of a failed node (``code``, ``message_key``, ``params`` if coded)."""
    data: dict[str, object] = {"node_id": node_id, "state": "error"}
    if isinstance(exc, VibeChemError):
        data |= {"code": exc.code, "message_key": exc.message_key, "params": dict(exc.params)}
    return data
