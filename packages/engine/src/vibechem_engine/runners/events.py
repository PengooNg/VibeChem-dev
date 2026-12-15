# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/runners/events.py
"""The node events of one pipeline run (DATA_MODEL.md §3, T4.02b).

:func:`~vibechem_engine.runners.run_pipeline` runs in stages, one scheduler call each,
on an expanded pipeline (search branches, nested sub-runs). :class:`RunEvents` turns that
into events about the user's pipeline nodes:

- :meth:`RunEvents.start`: every node ``queued``, data source nodes ``done``;
- :meth:`RunEvents.stage` wraps the scheduler's ``emit`` for one stage: ``node.state``
  passes when it changes the node's state (a re-fitted node runs again for its folds:
  ``done`` → ``running`` → ``done``), ``error`` is final, the scheduler's per-stage
  ``queued`` is dropped (every node is already queued); ``run.progress`` counts the jobs
  of all stages so far, plus the validation nodes and their dependants still to come
  (:meth:`RunEvents.later`, :meth:`RunEvents.step`), so it is not complete before they
  are done; events of generated nodes (search branches, ``<i>|`` sub-runs) are not sent;
- :meth:`RunEvents.finish`: error states of failed nodes not yet sent, ``idle`` (run
  cancelled) or ``stale`` (run failed) for every node still ``queued``/``running``
  (R58 a), and each task's warnings once per node as ``log`` events, a fold task's on its
  validation node (R60 b).
"""

from __future__ import annotations

import time
from collections.abc import Collection, Mapping
from typing import TYPE_CHECKING, Any

from vibechem_core.errors import VibeChemWarning
from vibechem_engine.scheduler import PROGRESS_INTERVAL_S, Emit, error_state

if TYPE_CHECKING:
    from vibechem_engine.runners import PipelineRun

__all__ = ["RunEvents", "log_node"]

_OPEN = ("queued", "running")


def log_node(task_id: str) -> str:
    """The node whose log gets a task's warnings: a fold task's (``…@<node>/f0r0``) is its
    validation node's, any other task's its own node's."""
    if "@" in task_id:
        return task_id.split("@", 1)[1].split("/", 1)[0]
    return task_id.split(":", 1)[0]


class RunEvents:
    """Node and progress events of one run of ``nodes`` (the pipeline's node documents)."""

    def __init__(self, emit: Emit, nodes: list[Mapping[str, Any]]) -> None:
        self._emit = emit
        self.block_ids = {n["node_id"]: n["block_id"] for n in nodes}
        self.states: dict[str, str] = {}
        self._jobs = self._done = self._later = 0
        self._sent = 0.0  # time of the last progress sent by step()
        self._complete = True  # whether the last progress sent had every task done
        self._held_done: frozenset[str] = frozenset()

    def hold(self, node_ids: Collection[str]) -> None:
        """Suppress scheduler ``done`` events for ``node_ids`` while Stage 3 still follows."""
        self._held_done = frozenset(node_ids)

    def later(self, n_tasks: int) -> None:
        """``n_tasks`` tasks follow outside the scheduler stages sent so far: they count in
        ``total_tasks``, and while there are any the remaining time is unknown."""
        self._later = n_tasks

    def step(self) -> None:
        """One of those tasks is done (a stage-3 node, computed in the run thread)."""
        self._later -= 1
        self._jobs += 1
        self._done += 1
        now = time.monotonic()
        if not self._later or now - self._sent >= PROGRESS_INTERVAL_S:
            self._sent = now
            self._emit("run.progress", self._progress(None))

    def _progress(self, eta_s: object) -> dict[str, object]:
        self._complete = not self._later and self._done == self._jobs
        return {
            "done_tasks": self._done,
            "total_tasks": self._jobs + self._later,
            "eta_s": None if self._later else eta_s,
        }

    def start(self, sources: list[str]) -> None:
        """Every node ``queued``, the data source nodes ``sources`` ``done``."""
        for node_id in self.block_ids:
            self.node(node_id, "done" if node_id in sources else "queued")

    def node(self, node_id: str, state: str, data: Mapping[str, object] | None = None) -> None:
        """Send ``node.state`` (``data``: the full event data) if it changes the state."""
        current = self.states.get(node_id)
        if node_id not in self.block_ids or current in (state, "error"):
            return
        self.states[node_id] = state
        self._emit("node.state", dict(data or {"node_id": node_id, "state": state}))

    def stage(self, n_jobs: int) -> Emit:
        """The ``emit`` for one scheduler stage of ``n_jobs`` jobs."""
        before = self._done
        self._jobs += n_jobs

        def emit(kind: str, data: dict[str, object]) -> None:
            if kind == "node.state":
                state = str(data["state"])
                nid = str(data["node_id"])
                if state != "queued" and not (state == "done" and nid in self._held_done):
                    self.node(nid, state, data)
            elif kind == "node.progress":
                if data["node_id"] in self.block_ids:
                    self._emit(kind, data)
            elif kind == "run.progress":
                self._done = before + int(data["done_tasks"])  # pyright: ignore[reportArgumentType]
                self._emit(kind, self._progress(data["eta_s"]))
            else:  # memory.throttled, native.fallback
                self._emit(kind, data)

        return emit

    def finish(self, run: PipelineRun) -> None:
        """Error states, ``idle``/``stale`` for unfinished nodes, and the node log."""
        if run.status == "succeeded" and not self._complete:  # what was left came from the cache
            self._later, self._jobs = 0, self._done
            self._emit("run.progress", self._progress(None))
        for task_id, exc in run.errors.items():
            node_id = log_node(task_id)
            if node_id in self.block_ids:
                self.node(node_id, "error", error_state(node_id, exc))
        left = "idle" if run.status == "cancelled" else "stale"
        for node_id, state in list(self.states.items()):
            if state in _OPEN:
                self.node(node_id, left)
        order = {n: i for i, n in enumerate(self.block_ids)}
        logged: set[tuple[str, str]] = set()
        tasks = sorted(run.outputs, key=lambda t: (order.get(log_node(t), len(order)), t))
        for task_id in tasks:
            node_id = log_node(task_id)
            if node_id not in self.block_ids:
                continue  # a generated node: the search node holds its warnings
            for w in run.outputs[task_id].warnings:
                if (node_id, str(w)) in logged:
                    continue
                logged.add((node_id, str(w)))
                data: dict[str, object] = {
                    "level": "warning",
                    "message": str(w),
                    "node_id": node_id,
                    "block_id": self.block_ids[node_id],
                }
                if isinstance(w, VibeChemWarning):
                    data |= {"code": w.code, "message_key": w.message_key, "params": dict(w.params)}
                self._emit("log", data)
