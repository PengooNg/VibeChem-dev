# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/measure_limits.py
"""Measure the fit weights behind the computation limits (plan_phase7.md §6.6, §12.8 Part A).

    uv run python scripts/measure_limits.py [--quick] [--verify] [--out PATH]

Times every block of ``vibechem_engine.api.limits.LIMITS`` on synthetic spectra, one case at a
time in one worker process with one BLAS thread. Each case is the median of 3 repeats; a case
that takes more than 60 s is stopped, and larger sizes of that block and setting are then not
tried. Full mode measures 60x400, 500x1500 and 2000x2000 and takes several minutes; ``--quick``
measures 60x400 only.

Report: ``reports/limits_<date>.csv`` (``--quick``: ``limits_<date>_quick.csv``).

* ``weight`` is measured: seconds per fit, divided by the seconds of one ``model.pls`` fit on
  the same data. A validation block is timed on ``model.pls``, so its weight should be near 1;
  above that is the engine's own overhead.
* ``million_values`` is what the engine counts: fits * n * p * the weight in the code table.
* A stopped case has empty ``seconds`` and ``weight``.
* kNN does its work when it predicts, so its time is a fit and the prediction of one fold.
* MLR and QDA need more samples than variables, so they get fewer variables (column ``p``).

``--verify`` ends with exit code 1 when a measured weight is more than 2 times above or below
the code table (validation blocks have no weight of their own and are not judged).
"""

from __future__ import annotations

import os

# Before NumPy loads its BLAS; the worker process inherits them.
for _name in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_name] = "1"

import argparse
import csv
import multiprocessing
import statistics
import sys
import time
import warnings
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import Future
from dataclasses import dataclass, field
from datetime import date
from multiprocessing.connection import Connection
from pathlib import Path
from typing import Any, cast

import numpy as np

from vibechem_core.block import parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.data import Axis, SpectralDataset
from vibechem_engine.api.limits import LIMITS, block_fits, block_weight

SIZES = ((60, 400), (500, 1500), (2000, 2000))
REPEATS = 3
TIMEOUT_S = 60.0
MIN_TIMED_S = 0.05  # shorter calls are timed in a loop this long
TOLERANCE = 2.0  # --verify: largest measured / table ratio, either way
FOLDS = 5
REFERENCE = "model.pls"
COLUMNS = ("block", "n", "p", "setting", "fits", "seconds", "weight", "million_values")
SNV: dict[str, Any] = {"block_id": "preprocess.snv", "params": {}}
SETTINGS: dict[str, dict[str, Any]] = {
    "model.pls": {"n_components": 20, "n_components_mode": "search_max"},
    "select.cars": {"n_runs": 50},
    "select.ipls": {"n_intervals": 20},
    "validate.permutation": {"n_permutations": 20},
    "validate.grid_search": {"search_space": [[None, SNV]]},
    "validate.nested_cv": {"search_space": [[None, SNV]]},
}


@dataclass(frozen=True)
class Case:
    block_id: str
    n: int
    p: int
    params: dict[str, Any] = field(default_factory=dict[str, Any])

    @property
    def setting(self) -> str:
        parts = [
            f"combinations={len(value[0])}" if name == "search_space" else f"{name}={value}"
            for name, value in self.params.items()
        ]
        if self.block_id.startswith("validate."):
            parts = [REFERENCE, f"folds={FOLDS}", *parts]
        return "; ".join(parts) or "default"


@dataclass(frozen=True)
class Row:
    case: Case
    fits: int
    seconds: float | None  # None: stopped at the time limit
    weight: float | None
    table_weight: float

    def cells(self) -> tuple[object, ...]:
        c = self.case
        values = self.fits * c.n * c.p * self.table_weight / 1e6
        return (
            c.block_id, c.n, c.p, c.setting, self.fits,
            "" if self.seconds is None else f"{self.seconds:.6f}",
            "" if self.weight is None else f"{self.weight:.3f}",
            f"{values:.6f}",
        )  # fmt: skip


def cases(sizes: Sequence[tuple[int, int]]) -> list[Case]:
    """Every block of the table at every size, each size after its reference fit."""
    found: list[Case] = []
    for n, p in sizes:
        for block_id in LIMITS:
            fewer = {"model.mlr": n // 2, "model.qda": n // 12}.get(block_id, p)
            params = SETTINGS.get(block_id, {})
            found.append(Case(block_id, n, min(p, fewer), params))
    # The reference of every shape first: the weights divide by it
    shapes = dict.fromkeys((c.n, c.p) for c in found)
    return [
        *(Case(REFERENCE, n, p) for n, p in shapes),
        *(c for c in found if c.block_id != REFERENCE),
    ]


def synthetic_dataset(n: int, p: int) -> SpectralDataset:
    """Six random bands and noise, a response from two of them and three equal classes."""
    rng = np.random.default_rng(20261222)
    axis = np.linspace(400.0, 4000.0, p)
    centres = np.linspace(700.0, 3700.0, 6)
    heights = rng.uniform(0.2, 1.0, (n, 6))
    bands = np.exp(-(((axis - centres[:, None]) / 120.0) ** 2))
    X = heights @ bands + rng.normal(0.0, 0.03, (n, p))
    y = 2.0 * heights[:, 0] + heights[:, 1] + rng.normal(0.0, 0.02, n)
    classes = np.empty(n, dtype=np.intp)
    classes[np.argsort(y)] = np.arange(n) * 3 // n
    return SpectralDataset(
        X,
        Axis(axis, "cm-1"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="limits",
        y=y[:, None],
        y_columns=("y",),
        y_units=("",),
        classes=tuple("abc"[i] for i in classes),
        class_column="class",
    )


class _InlineExecutor:
    """Runs every task in the calling thread for single-core timing."""

    max_workers = 1

    def submit(self, fn: Any, /, *args: object) -> Future[Any]:
        future: Future[Any] = Future()
        try:
            future.set_result(fn(*args))
        except Exception as exc:  # noqa: BLE001 (handed to the caller through the future)
            future.set_exception(exc)
        return future

    def share(self, array: Any, *, min_bytes: int = 0) -> Any:  # noqa: ARG002
        return array

    def release(self, shared: Any) -> None:
        pass

    def restart(self) -> None:
        pass

    def shutdown(self) -> None:
        pass


def _task(case: Case, data: SpectralDataset) -> Callable[[], object]:
    """The call to time: one fit, or one validation run of PLS inside this process."""
    if not case.block_id.startswith("validate."):
        block = default_registry().get(case.block_id)
        params_type = cast("type[object]", block.params_type)
        params = parse_params(params_type, case.params)
        fitted = block()
        if case.block_id == "model.knn":  # its fit only stores the rows: time a fold, both parts
            held_out = data.rows(np.arange(0, case.n, FOLDS))
            return lambda: fitted.apply(held_out, params, fitted.fit(data, params))  # type: ignore[attr-defined]
        return lambda: fitted.fit(data, params)  # type: ignore[attr-defined]

    from vibechem_engine.pipeline import Pipeline  # noqa: PLC0415

    def node(node_id: str, block_id: str, params: dict[str, Any]) -> dict[str, Any]:
        version = default_registry().meta(block_id).version
        return {"node_id": node_id, "block_id": block_id, "block_version": version,
                "params": params}  # fmt: skip

    def edge(src: str, dst: str, port: str) -> dict[str, str]:
        return {"from_node": src, "from_port": port, "to_node": dst, "to_port": port}

    if case.block_id == "validate.validation":
        check_params = dict(case.params)
        check_node = node("check", case.block_id, check_params)
        check_node["tests"] = [{"id": "t1", "type": "kfold", "params": {"k": FOLDS}}]
        pipeline = Pipeline(
            {
                "nodes": [
                    node("data", "data.dataset", {"dataset_id": "limits"}),
                    node("model", REFERENCE, {}),
                    check_node,
                ],
                "edges": [
                    edge("data", "model", "spectra"),
                    edge("model", "check", "model"),
                ],
            }
        )
    else:
        pipeline = Pipeline(
            {
                "nodes": [
                    node("data", "data.dataset", {"dataset_id": "limits"}),
                    node("folds", "validate.kfold", {"k": FOLDS}),
                    node("model", REFERENCE, {}),
                    node("check", case.block_id, case.params),
                ],
                "edges": [
                    edge("data", "folds", "spectra"),
                    edge("data", "model", "spectra"),
                    edge("model", "check", "model"),
                    edge("folds", "check", "folds"),
                ],
            }
        )

    def run() -> None:
        done = pipeline.run({"limits": data}, executor=cast(Any, _InlineExecutor()))
        if done.status != "succeeded":
            raise RuntimeError(f"{case.block_id}: run {done.status}: {dict(done.errors)}")

    return run


def _worker(connection: Connection) -> None:
    """Send the median time (s) or the error text of each case received."""
    warnings.simplefilter("ignore")
    data: SpectralDataset | None = None
    while True:
        case: Case = connection.recv()
        try:
            if data is None or data.X.shape != (case.n, case.p):
                data = synthetic_dataset(case.n, case.p)
            task = _task(case, data)
            # The first call warms the caches; it counts only when it is long enough not to matter
            begin = time.perf_counter()
            task()
            first = time.perf_counter() - begin
            times = [first] if first > 1.0 else []
            loops = max(1, int(MIN_TIMED_S / first))
            # Fewer repeats rather than no result when the next one would not fit
            while len(times) < REPEATS and (sum(times) + first < 0.9 * TIMEOUT_S or not times):
                begin = time.perf_counter()
                for _ in range(loops):
                    task()
                times.append((time.perf_counter() - begin) / loops)
            connection.send(statistics.median(times))
        except Exception as exc:  # noqa: BLE001 (reported by the parent, which stops)
            connection.send(f"{type(exc).__name__}: {exc}")


class Worker:
    """One process that times cases; killed and replaced when a case takes too long."""

    def __init__(self) -> None:
        self._start()

    def _start(self) -> None:
        context = multiprocessing.get_context("spawn")
        self.connection, theirs = context.Pipe()
        self.process = context.Process(target=_worker, args=(theirs,), daemon=True)
        self.process.start()
        theirs.close()

    def measure(self, case: Case) -> float | None:
        """Median seconds, or ``None`` when stopped at the time limit."""
        self.connection.send(case)
        if not self.connection.poll(TIMEOUT_S):
            self.close()
            self._start()
            return None
        answer: float | str = self.connection.recv()
        if isinstance(answer, str):
            raise RuntimeError(f"{case.block_id} at {case.n}x{case.p}: {answer}")  # noqa: TRY004
        return answer

    def close(self) -> None:
        self.process.kill()
        self.process.join()
        self.connection.close()


def measure(sizes: Sequence[tuple[int, int]]) -> Iterator[Row]:
    """Time every case, printing and yielding each row as soon as it is known."""
    registry = default_registry()
    reference: dict[tuple[int, int], float] = {}
    stopped: set[str] = set()
    worker = Worker()
    try:
        for case in cases(sizes):
            validates = LIMITS[case.block_id].weight is None
            weighed = (REFERENCE, dict[str, Any]()) if validates else (case.block_id, case.params)
            table = block_weight(registry, *weighed, case.n, case.p)
            fits = block_fits(registry, case.block_id, case.params, FOLDS, case.n)
            seconds = None if case.block_id in stopped else worker.measure(case)
            weight = None
            if seconds is None:
                stopped.add(case.block_id)
            elif case.block_id == REFERENCE:
                reference[case.n, case.p] = seconds
                weight = 1.0
            else:
                weight = seconds / fits / reference[case.n, case.p]
            shown = (
                f"stopped (> {TIMEOUT_S:.0f} s here or at a smaller size)"
                if seconds is None
                else f"{seconds:9.4f} s  weight {weight:7.2f}  table {table:7.2f}"
            )
            print(f"{case.block_id:26} {case.n:5}x{case.p:<5} fits {fits:4}  {shown}", flush=True)
            yield Row(case, fits, seconds, weight, table)
    finally:
        worker.close()


def deviations(rows: Sequence[Row]) -> list[Row]:
    """Rows whose own measured weight is more than ``TOLERANCE`` times off the table."""
    return [
        r
        for r in rows
        if r.weight is not None
        and LIMITS[r.case.block_id].weight is not None
        and not 1 / TOLERANCE <= r.weight / r.table_weight <= TOLERANCE
    ]


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    p.add_argument("--quick", action="store_true", help="60x400 only (about 20 s)")
    p.add_argument("--verify", action="store_true", help="exit 1 if a weight is over 2x off")
    p.add_argument("--out", type=Path, help="CSV file to write")
    args = p.parse_args(argv)
    name = f"limits_{date.today().isoformat()}{'_quick' if args.quick else ''}.csv"
    out: Path = args.out or Path(__file__).resolve().parents[1] / "reports" / name

    rows: list[Row] = []
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(COLUMNS)
        for row in measure(SIZES[:1] if args.quick else SIZES):
            writer.writerow(row.cells())
            file.flush()  # a long run that breaks off keeps what it measured
            rows.append(row)
    print(f"wrote {out}")

    if args.verify:
        off = deviations(rows)
        for r in off:
            print(
                f"OFF {r.case.block_id} at {r.case.n}x{r.case.p}: "
                f"measured {r.weight:.2f}, table {r.table_weight:.2f}"
            )
        print(f"verify: {len(off)} weight(s) more than {TOLERANCE:g}x off the table")
        return 1 if off else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
