# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/executor/__init__.py
"""Task executor (ARCHITECTURE.md §3.4, ADR-004; measured in ``docs/spikes/parallel.md``).

:class:`ProcessExecutor` runs tasks in a warm loky process pool. Every worker caps BLAS at
one thread, so results do not depend on the core count: the thread-count variables of
OpenBLAS, OpenMP, MKL and Accelerate are set to 1 before anything loads (this also covers
SciPy's own OpenBLAS, loaded later), and threadpoolctl caps what NumPy loaded. :meth:`ProcessExecutor.share`
saves a large array once as ``.npy``; workers open it memory-mapped instead of receiving a
pickled copy per task. :func:`task_seeds` gives each task its own seed from the run's
root seed. :class:`WarmPools` keeps a project's pools between runs (T7.02). The scheduler
(T2.08) owns the core budget and the task order; other
executors (Dask, Ray, HPC) implement :class:`Executor`.
"""
# loky and threadpoolctl ship no type information.
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false

from __future__ import annotations

import contextlib
import importlib
import logging
import os
import shutil
import tempfile
import threading
import time
import uuid
from collections.abc import Callable
from concurrent.futures import Future
from dataclasses import dataclass
from pathlib import Path
from types import TracebackType
from typing import Protocol, Self, cast

import loky
import numpy as np
import psutil
from loky.process_executor import TerminatedWorkerError
from numpy.typing import NDArray
from threadpoolctl import threadpool_limits

from vibechem_engine.executor.freeze import loky_freeze_support

__all__ = [
    "SHARE_THRESHOLD_BYTES",
    "Executor",
    "MappedArray",
    "ProcessExecutor",
    "TerminatedWorkerError",
    "WarmPools",
    "default_workers",
    "loky_freeze_support",
    "sweep_spill_folders",
    "task_seeds",
]

_log = logging.getLogger(__name__)
SHARE_THRESHOLD_BYTES = 1 << 20
"""Arrays of at least this many bytes are passed to workers as memory-mapped files."""

_WORKER_ENV = dict.fromkeys(
    ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"), "1"
)
_limiter: object = None  # keeps the worker's thread limit alive for the worker's life


class Executor(Protocol):
    """What the scheduler needs from an executor."""

    @property
    def max_workers(self) -> int: ...

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]: ...

    def share(
        self, array: NDArray[np.generic], *, min_bytes: int = SHARE_THRESHOLD_BYTES
    ) -> NDArray[np.generic] | MappedArray:
        """``array`` itself, or a handle the workers open (in-process executors: itself)."""
        ...

    def release(self, shared: MappedArray) -> None:
        """Delete what :meth:`share` saved for ``shared`` once no task needs it."""
        ...

    def restart(self) -> None:
        """Kill the workers (their tasks fail) and start fresh ones: crash and cancel recovery."""
        ...

    def shutdown(self) -> None: ...


@dataclass(frozen=True)
class MappedArray:
    """A ``.npy`` file a worker opens with ``np.load(mmap_mode="r")`` (read-only)."""

    path: str


def default_workers() -> int:
    """Physical cores this process may use (affinity and cgroup limits included): extra SMT
    threads add little to these memory-bound tasks (``docs/spikes/profiling.md``)."""
    return max(1, int(loky.cpu_count(only_physical_cores=True)))


def task_seeds(root_seed: int, n_tasks: int) -> list[int]:
    """One seed per task: child *i* of ``SeedSequence(root_seed).spawn(n_tasks)``.

    Each child becomes one 53-bit ``int`` (the cache key's ``seed``; exact as a JSON number
    in the UI); a task builds its generator with ``numpy.random.default_rng(seed)``. Call it
    once per run over the whole task list in a stable order: task *i* must be the same task
    on every run, and two calls with the same root give the same seeds.
    """
    children = np.random.SeedSequence(root_seed).spawn(n_tasks)
    return [int(child.generate_state(1, np.uint64)[0] >> 11) for child in children]


def _exit_with(parent: int) -> None:
    """End this worker when the process ``parent`` has ended (including POSIX zombies)."""
    with contextlib.suppress(psutil.NoSuchProcess, psutil.ZombieProcess):
        proc = psutil.Process(parent)
        while True:
            if proc.status() == psutil.STATUS_ZOMBIE:
                break
            try:
                proc.wait(timeout=0.25)
                break
            except psutil.TimeoutExpired:
                continue
    os._exit(1)


def _init_worker(parent: int) -> None:
    """loky initializer: cap BLAS and OpenMP at one thread in this worker, and tie its life to
    ``parent``: a killed engine (how the desktop app stops it on Windows) runs no clean-up, and
    its warm workers would stay for the whole idle timeout."""
    global _limiter  # noqa: PLW0603
    threading.Thread(target=_exit_with, args=(parent,), daemon=True).start()
    # threadpoolctl only limits libraries already loaded (spike finding 2).
    importlib.import_module("numpy")
    _limiter = threadpool_limits(limits=1)


def _run[R](fn: Callable[..., R], args: tuple[object, ...]) -> R:
    """Worker side of :meth:`ProcessExecutor.submit`: open shared arrays, call ``fn``."""
    opened = [
        np.load(a.path, mmap_mode="r", allow_pickle=False) if isinstance(a, MappedArray) else a
        for a in args
    ]
    return fn(*opened)


class ProcessExecutor:
    """Warm loky process pool; see the module docstring.

    ``spill_dir`` holds the shared ``.npy`` files (the run's cache folder); they are
    deleted by :meth:`release` or on :meth:`shutdown`. Idle workers exit after
    ``idle_timeout`` seconds and are started again on the next task.
    """

    def __init__(self, max_workers: int, spill_dir: Path, *, idle_timeout: float = 300) -> None:
        self._max_workers = max_workers
        self._spill_dir = spill_dir
        self._spilled: list[Path] = []
        self._idle_timeout = idle_timeout
        self._pool = self._new_pool()

    def _new_pool(self) -> loky.ProcessPoolExecutor:
        return loky.ProcessPoolExecutor(
            max_workers=self._max_workers,
            timeout=self._idle_timeout,
            initializer=_init_worker,
            initargs=(os.getpid(),),
            env=_WORKER_ENV,
        )

    @property
    def max_workers(self) -> int:
        return self._max_workers

    def share(
        self, array: NDArray[np.generic], *, min_bytes: int = SHARE_THRESHOLD_BYTES
    ) -> NDArray[np.generic] | MappedArray:
        """Return ``array`` itself if under ``min_bytes`` or of object dtype, else save it once
        and return its :class:`MappedArray`.

        Pass the result as a top-level task argument (inside a list or dataclass it stays a
        :class:`MappedArray`; ``runners.shared`` opens those); the task receives an array
        either way. A small array is pickled when the task is sent, so do not change it in
        place after :meth:`submit`. :meth:`release` deletes the file once the run is over.
        """
        if array.nbytes < min_bytes or array.dtype.hasobject:  # object arrays need pickle
            return array
        self._spill_dir.mkdir(parents=True, exist_ok=True)
        path = self._spill_dir / f"shared_{uuid.uuid4().hex}.npy"
        np.save(path, array, allow_pickle=False)
        self._spilled.append(path)
        return MappedArray(str(path))

    def release(self, shared: MappedArray) -> None:
        """Delete the file of ``shared`` (call when no running or queued task uses it).

        A file a worker still has open (Windows) is logged and left for :meth:`shutdown`.
        """
        path = Path(shared.path)
        try:
            path.unlink(missing_ok=True)
        except OSError:
            _log.warning(
                "could not delete shared array %s; retried on shutdown", path, exc_info=True
            )
            return
        if path in self._spilled:
            self._spilled.remove(path)

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        """Run ``fn(*args)`` in a worker; :class:`MappedArray` arguments arrive memory-mapped."""
        return cast("Future[R]", self._pool.submit(_run, fn, args))

    def restart(self) -> None:
        """Kill the workers and start a new pool; running and queued tasks fail.

        Used after a worker crash (loky then refuses new tasks) and for stuck workers on
        cancel. Shared files stay.
        """
        self._pool.shutdown(wait=False, kill_workers=True)
        self._pool = self._new_pool()

    def shutdown(self, *, kill: bool = False) -> None:
        """Stop the workers and delete the shared files.

        Waits for every submitted task; ``kill`` terminates the workers instead (running and
        queued tasks then fail).
        """
        try:
            # Workers hold the memory maps open; Windows cannot delete the files before they exit.
            self._pool.shutdown(wait=True, kill_workers=kill)
        finally:
            for path in self._spilled:
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    _log.warning("could not delete shared array %s", path, exc_info=True)
            self._spilled.clear()

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.shutdown(kill=exc is not None)  # an error: don't run the rest of the queue


_SPILL = "vibechem_run_"
#: Folders of versions before the process number was in the name go after this many seconds.
_OLD = 7 * 24 * 3600


def sweep_spill_folders(root: Path | None = None) -> int:
    """Delete the shared files of engines that no longer run (a killed engine leaves them behind,
    R57 b); returns how many folders went. A folder whose engine may be running stays."""
    gone = 0
    for folder in Path(root or tempfile.gettempdir()).glob(f"{_SPILL}*"):
        pid = folder.name.removeprefix(_SPILL).partition("_")[0]
        try:
            if folder.is_symlink() or not folder.is_dir():
                continue
            if "_" in folder.name.removeprefix(_SPILL) and pid.isdecimal():
                left = not psutil.pid_exists(int(pid))
            else:
                left = time.time() - folder.stat().st_mtime > _OLD
            if left:
                shutil.rmtree(folder)
                gone += 1
        except OSError:
            _log.info("could not delete %s; the next start tries again", folder, exc_info=True)
    return gone


class WarmPools:
    """The worker pools of the open project, kept between runs (T7.02, A9).

    At most two: one worker for small runs and one pool of the core count last asked for.
    One run uses them at a time. Workers idle for 5 minutes exit (``idle_timeout`` of
    :class:`ProcessExecutor`); :meth:`close` ends them at once.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pools: dict[int, tuple[Executor, tempfile.TemporaryDirectory[str]]] = {}

    def get(self, max_workers: int, make: Callable[[int, Path], Executor]) -> Executor:
        """The warm pool of ``max_workers``, else a new one from ``make(max_workers, spill_dir)``;
        a new multi-worker pool replaces the one of another core count."""
        with self._lock:
            if max_workers not in self._pools:
                if max_workers > 1:
                    for other in [n for n in self._pools if n > 1]:
                        self._close(other)
                # R103 (e): a file a worker still holds (Windows) must not fail anything
                spill = tempfile.TemporaryDirectory(
                    prefix=f"{_SPILL}{os.getpid()}_", ignore_cleanup_errors=True
                )
                self._pools[max_workers] = make(max_workers, Path(spill.name)), spill
            pool, spill = self._pools[max_workers]
            for left in Path(spill.name).glob("*.npy"):  # held by a killed worker at the time
                with contextlib.suppress(OSError):
                    left.unlink()
            return pool

    def close(self, *, kill: bool = False) -> None:
        """Stop every pool and delete its shared files; ``kill`` does not wait for its tasks."""
        with self._lock:
            for n in list(self._pools):
                self._close(n, kill=kill)

    def _close(self, max_workers: int, *, kill: bool = False) -> None:
        pool, spill = self._pools.pop(max_workers)
        try:
            if kill:
                pool.restart()
            pool.shutdown()
        except Exception:  # noqa: BLE001  (logged; the next run gets a new pool either way)
            _log.exception("could not stop the pool of %d workers", max_workers)
        spill.cleanup()
        if Path(spill.name).exists():
            _log.warning("spill folder %s not removed", spill.name)
