# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/measure_limits.py
"""Measure the fit weights behind the computation limits (plan_phase7.md §6.6, §12.8 Part A).

    uv run python scripts/measure_limits.py [--quick] [--verify] [--out PATH]

Times every block of ``vibechem_engine.api.limits.LIMITS`` and the PCA and clustering blocks, one
case at a time in one worker process with one BLAS thread. Each case is the fastest of 3 repeats
(fewer when they take over 10 s together), because other programs only ever add time; a case that
takes more than 30 s is stopped, and larger sizes of that block are then not tried. Full mode measures synthetic spectra of
60x400, 500x1500 and 2000x2000 and the two reference datasets in ``testdata/`` (gasoline NIR
60x401 for regression, olive oil FTIR 120x570 for classification), and takes several minutes;
``--quick`` measures the synthetic 60x400 only.

Report: ``reports/limits_<date>.csv`` (``--quick``: ``limits_<date>_quick.csv``).

* ``weight`` is measured: seconds per fit, divided by the seconds of one ``model.pls`` fit on
  the same data, timed right before and right after the block, so a computer that is busier for a
  while slows both. That fit is a search up to 20 LV, not the block's default of 5 LV, so the unit
  does not move with the default. A validation block is timed on the same ``model.pls``, so its
  weight should be near 1; above that is the engine's own overhead.
* ``million_values`` is what the engine counts: fits * n * p * the weight in the code table.
* A stopped case has empty ``seconds`` and ``weight``.
* kNN does its work when it predicts, so its time is a fit and the prediction of one fold.
* MLR and QDA need more samples than variables, so they get fewer variables (column ``p``).

``--verify`` ends with exit code 1 when a measured weight is more than 2 times above or below
the code table; a stopped case counts with the weight it had reached. On the reference datasets
only a weight above counts: an iterative fit may end early on real spectra (elastic net does). Validation blocks have no
weight of their own and are not judged. PCA and clustering have no row in the table because they
always run by themselves: they fail when they cost more than the values limit allows.
"""

from __future__ import annotations

import os

# Before NumPy loads its BLAS; the worker process inherits them.
for _name in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[_name] = "1"

import argparse
import csv
import multiprocessing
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
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine.api.limits import LIMITS, MEDIUM_VALUES_LIMIT, block_fits, block_weight

SIZES = ((60, 400), (500, 1500), (2000, 2000))
REPEATS = 3
TIMEOUT_S = 30.0
REPEAT_WITHIN_S = 10.0  # no further repeat when it would take the case over this
MIN_TIMED_S = 0.05  # shorter calls are timed in a loop this long
TOLERANCE = 2.0  # --verify: largest measured / table ratio, either way
FOLDS = 5
REFERENCE = "model.pls"
SYNTHETIC = "synthetic"
COLUMNS = ("block", "data", "n", "p", "setting", "fits", "seconds", "weight", "million_values")
SNV: dict[str, Any] = {"block_id": "preprocess.snv", "params": {}}
EXPLORE = ("explore.pca", "explore.hierarchical", "explore.kmeans")  # always automatic: no row
REAL = {
    "gasoline_nir": (
        "model.ridge", "model.pcr", "model.lasso", "model.elastic_net",
        *(b for b in LIMITS if b.startswith(("select.", "validate."))),
    ),
    "olive_oil_ftir": (
        "model.knn", "model.simca", "model.plsda", "model.lda", "model.pca_lda",
    ),
}  # fmt: skip
"""The blocks timed on each reference dataset: gasoline has a response, olive oil has classes. MLR
and QDA need more samples than variables, which neither has."""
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
    data: str = SYNTHETIC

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
    at_least: float = 0.0  # weight a stopped case had reached

    def cells(self) -> tuple[object, ...]:
        c = self.case
        values = self.fits * c.n * c.p * self.table_weight / 1e6
        return (
            c.block_id, c.data, c.n, c.p, c.setting, self.fits,
            "" if self.seconds is None else f"{self.seconds:.6f}",
            "" if self.weight is None else f"{self.weight:.3f}",
            f"{values:.6f}",
        )  # fmt: skip


def cases(sizes: Sequence[tuple[int, int]], real: Sequence[str] = ()) -> list[Case]:
    """Every block at every synthetic size and on the ``real`` datasets."""
    found: list[Case] = []
    for name in real:
        n, p = _dataset(name, 0, 0).X.shape
        found += [Case(b, n, p, SETTINGS.get(b, {}), name) for b in (*REAL[name], *EXPLORE)]
    for n, p in sizes:
        for block_id in (*LIMITS, *EXPLORE):
            if block_id == REFERENCE:
                continue
            if (block_id, n) == ("select.ipls", 2000):
                continue  # takes minutes
            fewer = {"model.mlr": n // 2, "model.qda": n // 12}.get(block_id, p)
            found.append(Case(block_id, n, min(p, fewer), SETTINGS.get(block_id, {})))
    # Cases of the same data together, after one row of the reference fit on it
    found.sort(key=lambda c: (c.data, c.n, c.p))
    shapes = dict.fromkeys((c.data, c.n, c.p) for c in found)
    return [
        case
        for data, n, p in shapes
        for case in (
            Case(REFERENCE, n, p, SETTINGS[REFERENCE], data),
            *(c for c in found if (c.data, c.n, c.p) == (data, n, p)),
        )
    ]


def _dataset(name: str, n: int, p: int) -> SpectralDataset:
    """Synthetic spectra of ``n`` x ``p``, or the whole reference dataset ``name``."""
    return synthetic_dataset(n, p) if name == SYNTHETIC else reference_dataset(name)


def reference_dataset(name: str) -> SpectralDataset:
    """Gasoline NIR or olive oil FTIR; the class codes of olive oil are also its response, so
    the reference PLS fit has one."""
    found = load_reference_dataset(name)
    n = len(found.spectra)
    classes = found.target if found.target.dtype.kind == "U" else None
    y = found.target if classes is None else np.unique(classes, return_inverse=True)[1]
    return SpectralDataset(
        found.spectra,
        Axis(found.axis, cast(Any, found.axis_unit)),
        signal_unit="absorbance",
        sample_ids=[str(i) for i in found.sample_ids],
        row_index=np.arange(n),
        source_id="limits",
        y=y.astype(np.float64)[:, None],
        y_columns=(found.target_name if classes is None else "code",),
        y_units=("",),
        classes=None if classes is None else [str(c) for c in classes],
        class_column=None if classes is None else found.target_name,
    )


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
        fitted: Any = block()
        if case.block_id == "model.knn":  # its fit only stores the rows: time a fold, both parts
            held_out = data.rows(np.arange(0, case.n, FOLDS))
            return lambda: fitted.apply(held_out, params, fitted.fit(data, params))
        if not block.fitted:  # hierarchical clustering
            return lambda: fitted.apply(data, params)
        return lambda: fitted.fit(data, params)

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
                    node("model", REFERENCE, SETTINGS[REFERENCE]),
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
                    node("model", REFERENCE, SETTINGS[REFERENCE]),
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
    """Send the fastest time (s) or the error text of each case received."""
    warnings.simplefilter("ignore")
    data: SpectralDataset | None = None
    loaded: tuple[str, int, int] | None = None
    while True:
        case: Case = connection.recv()
        try:
            if data is None or loaded != (case.data, case.n, case.p):
                data = _dataset(case.data, case.n, case.p)
                loaded = (case.data, case.n, case.p)
            task = _task(case, data)
            # The first call warms the caches; it counts only when it is long enough not to matter
            begin = time.perf_counter()
            task()
            first = time.perf_counter() - begin
            times = [first] if first > 1.0 else []
            loops = max(1, int(MIN_TIMED_S / first))
            while len(times) < REPEATS and (sum(times) + first < REPEAT_WITHIN_S or not times):
                begin = time.perf_counter()
                for _ in range(loops):
                    task()
                times.append((time.perf_counter() - begin) / loops)
            connection.send(min(times))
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
        """Fastest seconds, or ``None`` when stopped at the time limit."""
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


def _validates(block_id: str) -> bool:
    """The block repeats its model chain and has no weight of its own."""
    return block_id in LIMITS and LIMITS[block_id].weight is None


def measure(sizes: Sequence[tuple[int, int]], real: Sequence[str] = ()) -> Iterator[Row]:
    """Time every case, printing and yielding each row as soon as it is known."""
    registry = default_registry()
    before = 0.0  # the reference fit on the data of the case, as timed last
    stopped: set[str] = set()
    worker = Worker()
    try:
        for case in cases(sizes, real):
            weighed = (
                (REFERENCE, SETTINGS[REFERENCE])
                if _validates(case.block_id)
                else (case.block_id, case.params)
            )
            # As the engine counts it: a block without a row has weight 1
            table = block_weight(registry, *weighed, case.n, case.p) or 1.0
            fits = block_fits(registry, case.block_id, case.params, FOLDS, case.n)
            skipped = case.block_id in stopped
            seconds = None if skipped else worker.measure(case)
            weight, at_least = None, 0.0
            if case.block_id == REFERENCE:
                assert seconds is not None, "the reference fit was stopped"
                before, weight = seconds, 1.0
            elif seconds is None:
                stopped.add(case.block_id)
                at_least = 0.0 if skipped else TIMEOUT_S / fits / before
            else:
                after = worker.measure(
                    Case(REFERENCE, case.n, case.p, SETTINGS[REFERENCE], case.data)
                )
                assert after is not None, "the reference fit was stopped"
                weight = seconds / fits / ((before + after) / 2)
                before = after
            shown = (
                f"stopped (> {TIMEOUT_S:.0f} s here or at a smaller size)"
                if seconds is None
                else f"{seconds:9.4f} s  weight {weight:7.2f}  table {table:7.2f}"
            )
            size = f"{case.n:5}x{case.p:<5}"
            print(f"{case.block_id:26} {case.data:14} {size} fits {fits:4}  {shown}", flush=True)
            yield Row(case, fits, seconds, weight, table, at_least)
    finally:
        worker.close()


def deviations(rows: Sequence[Row]) -> list[Row]:
    """Rows whose own measured weight is more than ``TOLERANCE`` times off the table, or above
    the values limit for a block without a row."""
    off: list[Row] = []
    for r in rows:
        if _validates(r.case.block_id):
            continue
        low = r.at_least if r.weight is None else r.weight
        if r.case.block_id not in LIMITS:
            bad = low * r.case.n * r.case.p > MEDIUM_VALUES_LIMIT
        else:
            bad = low > TOLERANCE * r.table_weight or (
                r.weight is not None
                and r.case.data == SYNTHETIC
                and r.weight < r.table_weight / TOLERANCE
            )
        if bad:
            off.append(r)
    return off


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
        for row in measure(SIZES[:1]) if args.quick else measure(SIZES, tuple(REAL)):
            writer.writerow(row.cells())
            file.flush()  # a long run that breaks off keeps what it measured
            rows.append(row)
    print(f"wrote {out}")

    if args.verify:
        off = deviations(rows)
        for r in off:
            print(
                f"OFF {r.case.block_id} on {r.case.data} {r.case.n}x{r.case.p}: measured "
                f"{f'> {r.at_least:.2f}' if r.weight is None else f'{r.weight:.2f}'}, "
                f"table {r.table_weight:.2f}"
            )
        print(
            f"verify: {len(off)} weight(s) more than {TOLERANCE:g}x off the table or over the limit"
        )
        return 1 if off else 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
