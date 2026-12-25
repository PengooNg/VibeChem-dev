# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/scheduler/test_scheduler.py
"""Scheduler (T2.08): dependencies, seeds, budgets, failures, cancel, events; recovery (T2.09)."""
# cloudpickle ships no type information.
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false

from __future__ import annotations

import os
import sys
import threading
import time
from collections import Counter
from collections.abc import Callable, Iterator
from concurrent.futures import BrokenExecutor, Future, ThreadPoolExecutor
from pathlib import Path
from typing import Any, cast

import cloudpickle
import numpy as np
import pytest
from numpy.typing import NDArray

import vibechem_engine.scheduler as sched
from vibechem_core.errors import BlockInputError
from vibechem_engine.executor import MappedArray, ProcessExecutor, task_seeds
from vibechem_engine.scheduler import Fallback, Job, estimate_memory, run_jobs

# Workers cannot import this test module (pytest --import-mode=importlib).
cloudpickle.register_pickle_by_value(sys.modules[__name__])


class ThreadExecutor:
    """In-process executor; ``track`` records the peak of a summed load (jobs, threads, bytes)."""

    def __init__(self, max_workers: int) -> None:
        self._pool = ThreadPoolExecutor(max_workers)
        self._max_workers = max_workers
        self._lock = threading.Lock()
        self.load: dict[str, int] = {}
        self.peak: dict[str, int] = {}

    @property
    def max_workers(self) -> int:
        return self._max_workers

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        return self._pool.submit(fn, *args)

    def restart(self) -> None:
        self._pool.shutdown(wait=False)  # threads cannot be killed; a test double only
        self._pool = ThreadPoolExecutor(self._max_workers)

    def share(self, array: NDArray[np.generic], *, min_bytes: int = 0) -> NDArray[np.generic]:  # noqa: ARG002
        return array  # same process: nothing to save

    def release(self, shared: MappedArray) -> None:
        pass

    def shutdown(self) -> None:
        self._pool.shutdown()

    def track(self, amounts: dict[str, int], sign: int) -> None:
        with self._lock:
            for tag, amount in amounts.items():
                self.load[tag] = self.load.get(tag, 0) + sign * amount
                self.peak[tag] = max(self.peak.get(tag, 0), self.load[tag])


@pytest.fixture
def pool() -> Iterator[ThreadExecutor]:
    executor = ThreadExecutor(4)
    yield executor
    executor.shutdown()


def busy(pool: ThreadExecutor, **amounts: int) -> Callable[..., int]:
    def work(seed: int, *_: object) -> int:
        pool.track({"jobs": 1, **amounts}, 1)
        time.sleep(0.02)
        pool.track({"jobs": 1, **amounts}, -1)
        return seed

    return work


def echo(seed: int, *inputs: object) -> tuple[int, tuple[object, ...]]:
    return seed, inputs


def draw(seed: int, scale: float, *upstream: float) -> float:
    return float(np.random.default_rng(seed).normal() * scale + sum(upstream))


def fail(_seed: int, *_: object) -> None:
    raise BlockInputError("BLOCK_CONSTANT_SPECTRA", {"rows": 3})


class Recorder:
    def __init__(self) -> None:
        self.events: list[tuple[str, dict[str, object]]] = []

    def __call__(self, type_: str, data: dict[str, object]) -> None:
        self.events.append((type_, data))

    def of(self, type_: str) -> list[dict[str, object]]:
        return [d for t, d in self.events if t == type_]


def test_dependency_results_follow_args_and_seeds_follow_list_position(
    pool: ThreadExecutor,
) -> None:
    jobs = [
        Job("c", "nd_c", echo, ("z",), ("a", "b")),  # listed first, runs last
        Job("a", "nd_a", echo, ("x",)),
        Job("b", "nd_b", echo, (), ("a",)),
    ]
    run = run_jobs(jobs, pool, root_seed=11)
    seeds = task_seeds(11, 3)
    a, b = run.results["a"], run.results["b"]
    assert a == (seeds[1], ("x",))
    assert b == (seeds[2], (a,))
    assert run.results["c"] == (seeds[0], ("z", a, b))
    assert (run.status, run.failed_nodes, run.unfinished_nodes) == ("succeeded", (), ())


def test_ready_jobs_start_in_list_order_whenever_they_became_ready() -> None:
    started: list[str] = []

    def mark(tag: str) -> Callable[..., None]:
        def work(_seed: int, *_: object) -> None:
            started.append(tag)

        return work

    one = ThreadExecutor(1)
    jobs = [Job("a0", "a", mark("a0")), Job("a1", "a", mark("a1"), deps=("a0",))]
    jobs += [Job("b0", "b", mark("b0")), Job("b1", "b", mark("b1"))]
    try:
        assert run_jobs(jobs, one, root_seed=0).status == "succeeded"
    finally:
        one.shutdown()
    assert started == ["a0", "a1", "b0", "b1"]  # a1 became ready after b0, starts first


def test_bad_job_lists_are_rejected(pool: ThreadExecutor) -> None:
    with pytest.raises(ValueError, match="unknown"):
        run_jobs([Job("a", "n", echo, deps=("zz",))], pool, root_seed=0)
    with pytest.raises(ValueError, match="cycle"):
        run_jobs(
            [Job("a", "n", echo, deps=("b",)), Job("b", "n", echo, deps=("a",))], pool, root_seed=0
        )
    with pytest.raises(ValueError, match="threads"):
        run_jobs([Job("a", "n", echo, threads=3)], pool, root_seed=0, cores=2)
    with pytest.raises(ValueError, match="repeated"):
        run_jobs([Job("a", "n", echo), Job("a", "m", echo)], pool, root_seed=0)


def test_core_budget_counts_kernel_threads(pool: ThreadExecutor) -> None:
    jobs = [Job(f"w{i}", "nd", busy(pool, threads=2), threads=2) for i in range(6)]
    jobs += [Job(f"s{i}", "nd", busy(pool, threads=1)) for i in range(4)]
    run = run_jobs(jobs, pool, root_seed=0, cores=3)
    assert run.status == "succeeded"
    assert pool.peak["threads"] == 3  # budget used, never exceeded
    assert pool.peak["jobs"] <= 3


def test_memory_budget_throttles_and_oversize_job_runs_alone(pool: ThreadExecutor) -> None:
    events = Recorder()
    jobs = [Job(f"m{i}", "nd", busy(pool, bytes=60), memory_bytes=60) for i in range(4)]
    jobs.append(Job("big", "nd_big", busy(pool, bytes=500), memory_bytes=500))
    run = run_jobs(jobs, pool, root_seed=0, memory_budget_bytes=130, emit=events)
    assert run.status == "succeeded"
    assert pool.peak["jobs"] == 2  # 2 x 60 fit in 130, a third does not
    assert pool.peak["bytes"] == 500  # the big job alone
    assert events.of("memory.throttled")[0] == {"old_workers": 4, "new_workers": 2}


def test_estimate_memory_is_inputs_plus_one_copy() -> None:
    assert estimate_memory(np.zeros((10, 5)), np.zeros(3, np.float32)) == 2 * (400 + 12)


def test_failure_skips_dependants_and_keeps_independent_branches(
    pool: ThreadExecutor, caplog: pytest.LogCaptureFixture
) -> None:
    events = Recorder()
    jobs = [
        Job("a", "nd_a", echo),
        Job("b", "nd_b", fail, (), ("a",)),
        Job("c", "nd_c", echo, (), ("b",)),
        Job("d", "nd_d", echo, (), ("a",)),
    ]
    run = run_jobs(jobs, pool, root_seed=0, emit=events)
    assert run.status == "failed"
    assert set(run.results) == {"a", "d"}
    assert isinstance(run.errors["b"], BlockInputError)
    assert (run.failed_nodes, run.unfinished_nodes) == (("nd_b",), ("nd_c",))
    error = {"node_id": "nd_b", "state": "error", "code": "BLOCK_CONSTANT_SPECTRA"}
    assert any(error.items() <= e.items() for e in events.of("node.state"))
    assert events.of("run.progress")[-1]["done_tasks"] == 4
    assert "task b of node nd_b failed" in caplog.text  # traceback goes to the log


def test_cancel_stops_dispatch_and_lets_running_jobs_finish(pool: ThreadExecutor) -> None:
    cancel = threading.Event()

    def first(_seed: int) -> str:
        cancel.set()
        return "finished"

    jobs = [Job("a", "nd_a", first), Job("b", "nd_b", echo, (), ("a",))]
    events = Recorder()
    run = run_jobs(jobs, pool, root_seed=0, cancel=cancel, emit=events)
    assert run.status == "cancelled"
    assert run.results == {"a": "finished"}
    assert run.unfinished_nodes == ("nd_b",)
    assert events.of("run.progress")[-1] == {"done_tasks": 1, "total_tasks": 2, "eta_s": None}


def test_node_states_and_throttled_progress(pool: ThreadExecutor) -> None:
    events = Recorder()
    jobs = [Job(f"f{i}", "nd_cv", echo) for i in range(5)] + [
        Job("m", "nd_m", echo, (), tuple(f"f{i}" for i in range(5)))
    ]
    run_jobs(jobs, pool, root_seed=0, emit=events, clock=lambda: 0.0)  # time stands still
    states = [(d["node_id"], d["state"]) for d in events.of("node.state")]
    assert states[:2] == [("nd_cv", "queued"), ("nd_m", "queued")]
    assert states.index(("nd_cv", "running")) < states.index(("nd_cv", "done"))
    assert states[-2:] == [("nd_m", "running"), ("nd_m", "done")]
    # Within one throttle interval only the first and the last update are sent.
    assert [(d["done"], d["total"]) for d in events.of("node.progress")] == [(1, 5), (5, 5)]
    assert [d["done_tasks"] for d in events.of("run.progress")] == [1, 6]


def test_results_identical_on_one_and_three_workers(tmp_path: Path) -> None:
    jobs = [Job(f"f{i}", "nd_f", draw, (float(i),)) for i in range(8)]
    jobs.append(Job("sum", "nd_sum", draw, (0.0,), tuple(f"f{i}" for i in range(8))))
    runs = []
    for workers in (1, 3):
        with ProcessExecutor(workers, tmp_path) as executor:
            runs.append(run_jobs(jobs, executor, root_seed=20261117).results)
    assert runs[0] == runs[1]


def test_executor_error_propagates_after_running_jobs_end(pool: ThreadExecutor) -> None:
    submit, finished, calls = pool.submit, threading.Event(), [0]

    def slow(_seed: int) -> None:
        time.sleep(0.05)
        finished.set()

    def second_submit_fails(fn: Callable[..., object], /, *args: object) -> Future[object]:
        calls[0] += 1
        if calls[0] == 2:
            raise RuntimeError("pool broken")
        return submit(fn, *args)

    pool.submit = second_submit_fails  # type: ignore[method-assign]
    with pytest.raises(RuntimeError, match="pool broken"):
        run_jobs([Job("a", "nd_a", slow), Job("b", "nd_b", echo)], pool, root_seed=0)
    assert finished.is_set()  # job a ran to its end before the error left run_jobs


def crash(_seed: int, *_: object) -> None:
    os._exit(3)  # a native kernel that takes its worker down


def reference(_seed: int, *_: object) -> str:
    return "python"


def nap(_seed: int, seconds: float) -> str:
    time.sleep(seconds)
    return "slept"


def test_worker_crash_retries_once_alone_with_the_python_reference(tmp_path: Path) -> None:
    events = Recorder()
    jobs = [
        Job("k", "nd_k", crash, fallback=Fallback(reference, "model.pls", "pls_nipals")),
        Job("o", "nd_o", nap, (0.5,)),  # running when the worker dies: retried as it is
        Job("x", "nd_x", crash),  # no reference: crashes again on its retry
        Job("d", "nd_d", echo, (), ("x",)),
    ]
    with ProcessExecutor(3, tmp_path) as executor:
        run = run_jobs(jobs, executor, root_seed=0, emit=events)
        assert executor.submit(echo, 1).result() == (1, ())  # a fresh pool after the crash
    assert (run.results["k"], run.results["o"]) == ("python", "slept")
    fallback = {"block_id": "model.pls", "kernel": "pls_nipals", "reason": "worker_crashed"}
    assert events.of("native.fallback") == [fallback]
    assert (run.status, run.failed_nodes, run.unfinished_nodes) == ("failed", ("nd_x",), ("nd_d",))


def test_memory_error_halves_concurrency_retries_alone_then_fails_with_a_code(
    pool: ThreadExecutor,
) -> None:
    events, tries = Recorder(), Counter[str]()

    def hungry(_seed: int, name: str) -> str:
        pool.track({"jobs": 1}, 1)
        try:
            tries[name] += 1
            time.sleep(0.05)
            if name == "always" or (name == "once" and tries[name] == 1):
                raise MemoryError
            return name
        finally:
            pool.track({"jobs": 1}, -1)

    jobs = [Job("a", "nd_a", hungry, ("once",)), Job("b", "nd_b", hungry, ("always",))]
    jobs += [Job(f"f{i}", "nd_f", hungry, (f"f{i}",)) for i in range(4)]
    run = run_jobs(jobs, pool, root_seed=0, emit=events)
    assert run.results["a"] == "once"
    assert tries == Counter(once=2, always=2, f0=1, f1=1, f2=1, f3=1)
    throttled = [(d["old_workers"], d["new_workers"]) for d in events.of("memory.throttled")]
    assert throttled == [(4, 2), (2, 1)]  # one halving per first MemoryError
    error = {"node_id": "nd_b", "state": "error", "code": "RUN_OUT_OF_MEMORY"}
    assert any(error.items() <= e.items() for e in events.of("node.state"))
    assert (run.status, run.failed_nodes) == ("failed", ("nd_b",))


def test_cancel_kills_stuck_workers_after_the_timeout(tmp_path: Path) -> None:
    cancel = threading.Event()
    jobs = [Job("s", "nd_s", nap, (60.0,)), Job("t", "nd_t", echo, (), ("s",))]
    timer = threading.Timer(1.0, cancel.set)
    started = time.monotonic()
    with ProcessExecutor(1, tmp_path) as executor:
        timer.start()
        run = run_jobs(jobs, executor, root_seed=0, cancel=cancel, cancel_timeout_s=0.5)
        assert executor.submit(echo, 2).result() == (2, ())  # stuck worker replaced
    assert time.monotonic() - started < 30
    assert (run.status, run.results, run.errors) == ("cancelled", {}, {})
    assert run.unfinished_nodes == ("nd_s", "nd_t")


def test_ctrl_c_kills_running_workers_instead_of_waiting(tmp_path: Path) -> None:
    def interrupt(event: str, data: dict[str, object]) -> None:
        if event == "node.state" and data["state"] == "running":
            raise KeyboardInterrupt  # what Ctrl-C raises in the main thread

    started = time.monotonic()
    with ProcessExecutor(1, tmp_path) as executor:
        with pytest.raises(KeyboardInterrupt):
            run_jobs([Job("s", "nd_s", nap, (60.0,))], executor, root_seed=0, emit=interrupt)
        assert executor.submit(echo, 2).result() == (2, ())  # killed worker replaced
    assert time.monotonic() - started < 30  # R71 (a): no wait for the 60 s job


def test_failed_bystander_is_not_retried_after_pool_break(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """R71 (f): a bystander that already failed with its own error is recorded, not retried."""
    calls: Counter[str] = Counter()

    class _BreakPool:
        max_workers = 2

        def submit(self, fn: Callable[..., object], /, *args: object) -> Future[object]:
            name = str(args[1])
            calls[name] += 1
            fut: Future[object] = Future()
            if name == "bad":
                fut.set_exception(ValueError("bad input"))
            elif name == "boom" and calls[name] == 1:
                fut.set_exception(BrokenExecutor("worker died"))
            else:
                fut.set_result(fn(*args))
            return fut

        def share(self, array: Any, *, min_bytes: int = 0) -> Any:
            _ = min_bytes
            return array

        def release(self, shared: Any) -> None:
            pass

        def restart(self) -> None:
            pass

        def shutdown(self) -> None:
            pass

    def work(_seed: int, name: str) -> str:
        return name

    # Force wait() to yield only the broken future first, leaving the already-done failed bystander
    # in `running` when the pool-break loop runs.
    real_wait: Any = sched.wait  # pyright: ignore[reportPrivateImportUsage]
    first = [True]

    def one_at_a_time(fs: Any, **kw: Any) -> tuple[set[Any], set[Any]]:
        if first[0]:
            first[0] = False
            by_exc = [f for f in fs if isinstance(f.exception(), BrokenExecutor)]
            if by_exc:
                picked = by_exc[0]
                return {picked}, set(fs) - {picked}
        return cast(tuple[set[Any], set[Any]], real_wait(fs, **kw))

    monkeypatch.setattr(sched, "wait", one_at_a_time)
    run = run_jobs(
        [Job("a", "nd_a", work, ("bad",)), Job("b", "nd_b", work, ("boom",))],
        _BreakPool(),  # type: ignore[arg-type]
        root_seed=0,
    )
    assert calls["bad"] == 1
    assert isinstance(run.errors["a"], ValueError)
    assert run.results["b"] == "boom"


def test_broken_pool_during_submit_after_restart_fails_job_cleanly() -> None:
    """R58 (c): if submit still raises BrokenExecutor after restart, fail the job instead of raising."""

    class _AlwaysBrokenSubmit:
        max_workers = 1
        restarts = 0

        def submit(self, _fn: Callable[..., object], /, *_args: object) -> Future[object]:
            raise BrokenExecutor("still broken")

        def share(self, array: Any, *, min_bytes: int = 0) -> Any:
            _ = min_bytes
            return array

        def release(self, shared: Any) -> None:
            pass

        def restart(self) -> None:
            self.restarts += 1

        def shutdown(self) -> None:
            pass

    pool = _AlwaysBrokenSubmit()
    run = run_jobs([Job("a", "nd_a", echo)], pool, root_seed=0)  # type: ignore[arg-type]
    assert pool.restarts == 1
    assert run.status == "failed"
    assert run.failed_nodes == ("nd_a",)
    assert isinstance(run.errors["a"], BrokenExecutor)
