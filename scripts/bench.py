# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/bench.py
"""Stage 2 speed limits (plan_phase7.md §12.4) on real VibeChem workloads.

    uv run python scripts/bench.py [--quick] [--check] [--json] [--output PATH]
        [--workers N] [--repeats N] [--seed 20261222]

Measures the engine-side limits from §12.4 through the real engine API and core
blocks:

* ``health_during_import``: ``GET /api/v1/health`` of a real engine process while it
  imports a 20 MB CSV (1,000 x 1,040), the size ADR-014 names (limit 0.2 s).
* ``import_csv_1000x1500`` / ``import_excel_1000x1500``: inspect + commit of a
  1,000 x 1,500 table (limit 2.0 s; quick mode uses a 250 x 300 Excel smoke file).
* ``cancel_latency``: Stop of a busy 1,000-permutation PLS run (limit 1.0 s).
* ``nir_template_second_run``: warm-pool second run of the NIR template
  (60 x 401 gasoline: SNV -> Savitzky-Golay -> PLS -> nested 5-fold CV) after
  changing the SG window (limit 0.5 s).
* ``snv_second_run``: warm-pool second run of SNV alone after changing ``ddof``
  (limit 0.2 s).
* ``engine_cold_start`` / ``engine_warm_start``: ``create_app()`` in a fresh
  subprocess and in-process (limit 4.0 s).

Quick mode runs one repeat (full mode: five, reporting median and max; the
slowest run decides PASS/FAIL). ``--check`` exits non-zero when any limit is
broken. BLAS thread environment variables default to 1 unless already set;
``--workers`` is passed as the engine's ``cores`` for Part B / Part C of §12.8.
"""
# The engine API returns JSON through TestClient; pyright sees a mix of Any/Unknown.
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false

from __future__ import annotations

import argparse
import csv
import http.client
import json
import math
import os
import platform
import statistics
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Callable, Generator
from contextlib import contextmanager, suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

_THREAD_ENV_VARS = (
    "OPENBLAS_NUM_THREADS",
    "OMP_NUM_THREADS",
    "MKL_NUM_THREADS",
    "VECLIB_MAXIMUM_THREADS",
)

REPO = Path(__file__).resolve().parents[1]
GASOLINE = REPO / "testdata" / "datasets" / "gasoline_nir.csv"
V1 = "/api/v1"
TOKEN = "bench-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
IMPORT_ROWS, IMPORT_COLS = 1000, 1500
HEALTH_COLS = 1040  # 1,000 rows of it are 20 MB
QUICK_EXCEL_ROWS, QUICK_EXCEL_COLS = 250, 300
LIMIT_HEALTH_S = 0.2
LIMIT_IMPORT_S = 2.0
LIMIT_CANCEL_S = 1.0
LIMIT_NIR_S = 0.5
LIMIT_SNV_S = 0.2
LIMIT_STARTUP_S = 4.0


@dataclass(frozen=True)
class Metric:
    """One measured §12.4 limit: all samples in seconds, slowest sample decides."""

    name: str
    label: str
    limit_s: float
    samples_s: tuple[float, ...]
    notes: str = ""

    @property
    def median_s(self) -> float:
        return statistics.median(self.samples_s) if self.samples_s else float("inf")

    @property
    def max_s(self) -> float:
        return max(self.samples_s, default=float("inf"))

    @property
    def passed(self) -> bool:
        return bool(self.samples_s) and self.max_s <= self.limit_s


@dataclass(frozen=True)
class Settings:
    quick: bool
    workers: int
    repeats: int
    seed: int


class Engine:
    """The real engine API with one open project, through FastAPI's TestClient."""

    def __init__(self, client: Any, url: str, workers: int) -> None:
        self.client = client
        self.url = url
        self.workers = workers

    def call(self, method: str, path: str, **body: Any) -> Any:
        response = self.client.request(method, f"{V1}{path}", json=body or None, headers=AUTH)
        if response.status_code >= 400:
            raise RuntimeError(f"{method} {path} -> {response.status_code}: {response.text[:300]}")
        return response

    def inspect(self, path: Path) -> dict[str, Any]:
        response = self.call("POST", f"{self.url}/imports", paths=[str(path)])
        if response.status_code != 200:
            raise RuntimeError(f"import inspect -> {response.status_code}")
        return dict(response.json())

    def commit(self, inspected: dict[str, Any], name: str) -> dict[str, Any]:
        suggested: dict[str, Any] = dict(inspected["suggested_roles"])
        spectral: dict[str, Any] = dict(suggested.pop("spectral_columns"))
        roles = {
            **suggested,
            "spectral_columns": {"from": spectral["from"], "to": spectral["to"]},
            "axis_unit": spectral["axis_unit"],
            "signal_unit": "absorbance",
        }
        response = self.call(
            "POST",
            f"{self.url}/imports/{inspected['import_id']}/commit",
            name=name,
            roles=roles,
        )
        if response.status_code != 201:
            raise RuntimeError(f"import commit -> {response.status_code}")
        return dict(response.json())

    def import_file(self, path: Path, name: str) -> dict[str, Any]:
        return self.commit(self.inspect(path), name)

    def delete_dataset(self, dataset_id: str) -> None:
        with suppress(RuntimeError):
            self.call("DELETE", f"{self.url}/datasets/{dataset_id}?force=true")

    def create_pipeline(
        self,
        name: str,
        *,
        template_id: str | None = None,
        dataset_id: str | None = None,
    ) -> dict[str, Any]:
        body: dict[str, Any] = {"name": name}
        if template_id is not None:
            body["template_id"] = template_id
        if dataset_id is not None:
            body["dataset_id"] = dataset_id
        response = self.call("POST", f"{self.url}/pipelines", **body)
        if response.status_code != 201:
            raise RuntimeError(f"create pipeline -> {response.status_code}")
        return dict(response.json())

    def put_pipeline(self, doc: dict[str, Any], **changes: Any) -> dict[str, Any]:
        payload = {**doc, **changes}
        headers = {**AUTH, "If-Match": str(doc["revision"])}
        response = self.client.put(
            f"{V1}{self.url}/pipelines/{doc['pipeline_id']}",
            json=payload,
            headers=headers,
        )
        if response.status_code != 200:
            raise RuntimeError(f"PUT pipeline -> {response.status_code}: {response.text[:300]}")
        return dict(response.json())

    def update_node_param(
        self, doc: dict[str, Any], node_id: str, key: str, value: Any
    ) -> dict[str, Any]:
        nodes = [
            {**node, "params": {**node["params"], key: value}}
            if node["node_id"] == node_id
            else node
            for node in doc["nodes"]
        ]
        return self.put_pipeline(doc, nodes=nodes)

    def start_run(self, doc: dict[str, Any], *, mode: str = "full") -> str:
        response = self.call(
            "POST",
            f"{self.url}/runs",
            pipeline_id=doc["pipeline_id"],
            revision=doc["revision"],
            mode=mode,
            cores=self.workers,
        )
        if response.status_code != 202:
            raise RuntimeError(f"start run -> {response.status_code}")
        return str(response.json()["run_id"])

    def snapshot(self, run_id: str) -> dict[str, Any]:
        response = self.call("GET", f"{self.url}/runs/{run_id}")
        return dict(response.json())

    def wait_run(self, run_id: str, *, timeout: float = 120.0) -> dict[str, Any]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            snap = self.snapshot(run_id)
            if snap["status"] in ("succeeded", "failed", "cancelled"):
                return snap
            time.sleep(0.005)
        raise TimeoutError(f"run {run_id} did not finish within {timeout} s")

    def wait_node_running(
        self, run_id: str, node_id: str, *, timeout: float = 60.0
    ) -> dict[str, Any]:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            snap = self.snapshot(run_id)
            if snap["status"] in ("succeeded", "failed", "cancelled"):
                raise RuntimeError(f"cancel workload ended before cancel: {snap['status']}")
            states = {str(node["node_id"]): str(node["state"]) for node in snap.get("nodes", [])}
            if snap["status"] == "running" and states.get(node_id) == "running":
                return snap
            time.sleep(0.005)
        raise TimeoutError(f"node {node_id} of run {run_id} never became running")

    def timed_run(
        self, doc: dict[str, Any], *, mode: str = "full", timeout: float = 120.0
    ) -> float:
        started = time.perf_counter()
        run_id = self.start_run(doc, mode=mode)
        snap = self.wait_run(run_id, timeout=timeout)
        elapsed = time.perf_counter() - started
        if snap["status"] != "succeeded":
            raise RuntimeError(
                f"run {run_id} ended {snap['status']}: "
                f"{[(n['node_id'], n['state']) for n in snap.get('nodes', [])]}"
            )
        return elapsed


@contextmanager
def open_engine(workdir: Path, workers: int) -> Generator[Engine, None, None]:
    """A fresh engine app and project, closed with its workers at the end."""
    from fastapi.testclient import TestClient  # noqa: PLC0415

    from vibechem_engine.api import create_app  # noqa: PLC0415

    workdir.mkdir(parents=True, exist_ok=True)
    folder = workdir / "project.vibechem"
    with TestClient(create_app(TOKEN), headers=AUTH) as client:
        client.get(f"{V1}/health", headers=AUTH)  # build the middleware stack first
        response = client.post(
            f"{V1}/projects", json={"path": str(folder), "name": "Bench"}, headers=AUTH
        )
        if response.status_code != 201:
            raise RuntimeError(f"create project -> {response.status_code}: {response.text[:300]}")
        project_id = str(response.json()["project_id"])
        engine = Engine(client, f"/projects/{project_id}", workers)
        try:
            yield engine
        finally:
            with suppress(Exception):
                engine.call("POST", f"{engine.url}/close")


def write_bench_table(path: Path, rows: int, cols: int, seed: int) -> None:
    """A 1,000 x 1,500-like spectra table (sample ID + numeric spectrum headers)."""
    import numpy as np  # noqa: PLC0415
    from numpy.typing import NDArray  # noqa: PLC0415

    from vibechem_core.io import write_table  # noqa: PLC0415

    rng = np.random.default_rng(seed)
    samples: NDArray[Any] = np.array([f"s{i}" for i in range(rows)])
    spectra = rng.normal(0.5, 0.2, size=(rows, cols)).astype(np.float64)
    columns: list[tuple[str, NDArray[Any]]] = [("sample", samples)]
    columns.extend((str(1000 + 2 * j), spectra[:, j]) for j in range(cols))
    fmt: Literal["csv", "xlsx"] = "xlsx" if path.suffix.lower() == ".xlsx" else "csv"
    write_table(path, columns, fmt)


def measure_startup(repeats: int) -> list[Metric]:
    """Cold ``create_app()`` in a fresh process and warm ``create_app()`` in-process."""
    code = (
        "import time; "
        "started = time.perf_counter(); "
        "from vibechem_engine.api.app import create_app; "
        "create_app('bench'); "
        "print(time.perf_counter() - started)"
    )
    cold: list[float] = []
    for _ in range(repeats):
        out = subprocess.run(
            [sys.executable, "-c", code],
            capture_output=True,
            text=True,
            check=True,
            timeout=60,
        )
        cold.append(float(out.stdout.strip().splitlines()[-1]))

    from vibechem_engine.api.app import create_app  # noqa: PLC0415

    warm: list[float] = []
    for _ in range(repeats):
        started = time.perf_counter()
        create_app("bench")
        warm.append(time.perf_counter() - started)

    return [
        Metric(
            "engine_cold_start",
            "Engine cold create_app() start",
            LIMIT_STARTUP_S,
            tuple(cold),
            "fresh Python subprocess: import + create_app()",
        ),
        Metric(
            "engine_warm_start",
            "Engine warm create_app() start",
            LIMIT_STARTUP_S,
            tuple(warm),
            "in-process create_app() after import",
        ),
    ]


@contextmanager
def engine_process() -> Generator[Callable[..., Any], None, None]:
    """The engine as the app runs it, in its own process: ``call(method, path, body)``.

    In-process, the probe and TestClient's threads would compete with the import for one
    interpreter lock, and the time measured would be mostly theirs.
    """
    process = subprocess.Popen(
        [sys.executable, "-m", "vibechem_engine.api"],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    )
    try:
        assert process.stdout is not None
        hello = json.loads(process.stdout.readline())
        headers = {"Authorization": f"Bearer {hello['token']}", "Content-Type": "application/json"}
        local = threading.local()  # one kept-alive connection per thread, as in the app

        def call(method: str, path: str, body: Any = None) -> Any:
            if not hasattr(local, "connection"):
                local.connection = http.client.HTTPConnection(
                    "127.0.0.1", hello["port"], timeout=60
                )
            payload = None if body is None else json.dumps(body)
            local.connection.request(method, f"{V1}{path}", payload, headers)
            response = local.connection.getresponse()
            data = response.read()
            if response.status >= 400:
                raise RuntimeError(f"{method} {path} -> {response.status}: {data[:300]!r}")
            return json.loads(data) if data else None

        yield call
    finally:
        process.kill()
        process.wait()


def _import_job(
    call: Callable[..., Any], url: str, csv_path: Path, box: dict[str, Any], done: threading.Event
) -> None:
    try:
        call("POST", f"{url}/imports", {"paths": [str(csv_path)]})
    except BaseException as exc:  # noqa: BLE001 (re-raised in the main thread)
        box["error"] = exc
    finally:
        done.set()


def measure_health_during_import(workdir: Path, csv_path: Path, repeats: int, notes: str) -> Metric:
    """Worst ``GET /health`` latency while a CSV import runs in the same engine."""
    samples: list[float] = []
    workdir.mkdir(parents=True, exist_ok=True)
    with engine_process() as call:
        project = call(
            "POST", "/projects", {"path": str(workdir / "project.vibechem"), "name": "Bench"}
        )
        url = f"/projects/{project['project_id']}"
        for _ in range(repeats):
            done = threading.Event()
            box: dict[str, Any] = {}
            thread = threading.Thread(
                target=_import_job, args=(call, url, csv_path, box, done), daemon=True
            )
            thread.start()
            latencies: list[float] = []
            while not latencies or not done.is_set():
                started = time.perf_counter()
                call("GET", "/health")
                latencies.append(time.perf_counter() - started)
            thread.join(timeout=60)
            if "error" in box:
                raise RuntimeError(f"concurrent import failed: {box['error']!r}")
            samples.append(max(latencies))
    return Metric(
        "health_during_import",
        "Engine /health during concurrent import",
        LIMIT_HEALTH_S,
        tuple(samples),
        notes,
    )


def measure_import(
    engine: Engine,
    path: Path,
    name: str,
    label: str,
    repeats: int,
    notes: str,
) -> Metric:
    """Inspect + commit of a table, with suggested roles, per repeat."""
    samples: list[float] = []
    for trial in range(repeats):
        started = time.perf_counter()
        inspected = engine.inspect(path)
        dataset = engine.commit(inspected, f"{name}_{trial}")
        samples.append(time.perf_counter() - started)
        engine.delete_dataset(str(dataset["dataset_id"]))
    return Metric(name, label, LIMIT_IMPORT_S, tuple(samples), notes)


def measure_nir_template(engine: Engine, dataset_id: str, repeats: int) -> Metric:
    """Warm second run of the NIR template after changing the SG window."""
    doc = engine.create_pipeline("nir_template", template_id="tpl_nir_pls", dataset_id=dataset_id)
    engine.timed_run(doc, mode="full")  # first run warms the pool
    samples: list[float] = []
    for trial in range(repeats):
        window = 11 if trial % 2 == 0 else 15
        doc = engine.update_node_param(doc, "nd_sg", "window", window)
        samples.append(engine.timed_run(doc, mode="full"))
    return Metric(
        "nir_template_second_run",
        "NIR template second run with changed SG setting",
        LIMIT_NIR_S,
        tuple(samples),
        "60x401 gasoline; SNV -> SG -> PLS -> nested 5-fold CV; SG window toggled",
    )


def _node(node_id: str, block_id: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    from vibechem_core.blocks import default_registry  # noqa: PLC0415

    registry = default_registry()
    return {
        "node_id": node_id,
        "block_id": block_id,
        "block_version": registry.meta(block_id).version,
        "params": params or {},
        "position": {"x": 0, "y": 0},
        "label": None,
    }


def _edge(
    edge_id: str, from_node: str, from_port: str, to_node: str, to_port: str
) -> dict[str, Any]:
    return {
        "edge_id": edge_id,
        "from_node": from_node,
        "from_port": from_port,
        "to_node": to_node,
        "to_port": to_port,
    }


def measure_snv(engine: Engine, dataset_id: str, repeats: int) -> Metric:
    """Warm second run of SNV alone on 60 x 401 after changing its ``ddof``."""
    doc = engine.create_pipeline("snv_only")
    doc = engine.put_pipeline(
        doc,
        nodes=[
            _node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
            _node("nd_snv", "preprocess.snv", {"ddof": 1}),
        ],
        edges=[_edge("eg_0", "nd_src", "spectra", "nd_snv", "spectra")],
    )
    engine.timed_run(doc, mode="full")  # first run warms the pool
    samples: list[float] = []
    for trial in range(repeats):
        ddof = 0 if trial % 2 == 0 else 1
        doc = engine.update_node_param(doc, "nd_snv", "ddof", ddof)
        samples.append(engine.timed_run(doc, mode="full"))
    return Metric(
        "snv_second_run",
        "SNV alone second run with changed setting",
        LIMIT_SNV_S,
        tuple(samples),
        "60x401 gasoline; ddof toggled",
    )


def measure_cancel(engine: Engine, dataset_id: str, repeats: int) -> Metric:
    """Stop a busy 1,000-permutation PLS run and time until it is cancelled."""
    doc = engine.create_pipeline("cancel_workload")
    doc = engine.put_pipeline(
        doc,
        nodes=[
            _node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
            _node("nd_snv", "preprocess.snv"),
            _node("nd_pls", "model.pls", {"n_components": 3}),
            _node("nd_folds", "validate.kfold", {"k": 5}),
            _node("nd_perm", "validate.permutation", {"n_permutations": 1000}),
        ],
        edges=[
            _edge("eg_0", "nd_src", "spectra", "nd_folds", "spectra"),
            _edge("eg_1", "nd_src", "spectra", "nd_snv", "spectra"),
            _edge("eg_2", "nd_snv", "spectra", "nd_pls", "spectra"),
            _edge("eg_3", "nd_pls", "model", "nd_perm", "model"),
            _edge("eg_4", "nd_folds", "folds", "nd_perm", "folds"),
        ],
    )
    checked = engine.call("POST", f"{engine.url}/pipelines/{doc['pipeline_id']}/validate")
    if checked.json().get("valid") is not True:
        raise RuntimeError(f"cancel pipeline invalid: {checked.json().get('issues')}")

    samples: list[float] = []
    for _ in range(repeats):
        run_id = engine.start_run(doc, mode="full")
        engine.wait_node_running(run_id, "nd_perm")
        time.sleep(0.05)  # let the workers pick up permutation jobs
        started = time.perf_counter()
        response = engine.call("DELETE", f"{engine.url}/runs/{run_id}")
        if response.status_code != 202:
            raise RuntimeError(f"cancel -> {response.status_code}")
        snap = engine.wait_run(run_id, timeout=10.0)
        elapsed = time.perf_counter() - started
        if snap["status"] != "cancelled":
            raise RuntimeError(f"run ended {snap['status']} instead of cancelled")
        active = {str(node["state"]) for node in snap.get("nodes", [])} & {"queued", "running"}
        if active:
            raise RuntimeError(f"cancelled run still has active nodes: {sorted(active)}")
        samples.append(elapsed)
    return Metric(
        "cancel_latency",
        "Stop / cancel latency of a busy run",
        LIMIT_CANCEL_S,
        tuple(samples),
        "1,000-permutation PLS run cancelled while nd_perm is running",
    )


def measure_all(settings: Settings, workdir: Path) -> list[Metric]:
    """Every §12.4 engine-side metric; files and projects live in ``workdir``."""
    if not GASOLINE.is_file():
        raise FileNotFoundError(f"test data not found: {GASOLINE}")
    for name in _THREAD_ENV_VARS:
        os.environ.setdefault(name, "1")  # before the first NumPy/BLAS import
    metrics = measure_startup(settings.repeats)

    csv_path = workdir / f"table_{IMPORT_ROWS}x{IMPORT_COLS}.csv"
    write_bench_table(csv_path, IMPORT_ROWS, IMPORT_COLS, settings.seed)
    csv_notes = f"{IMPORT_ROWS}x{IMPORT_COLS} CSV ({csv_path.stat().st_size / 1e6:.1f} MB)"
    if settings.quick:
        xlsx_rows, xlsx_cols = QUICK_EXCEL_ROWS, QUICK_EXCEL_COLS
        xlsx_notes = f"quick smoke {xlsx_rows}x{xlsx_cols} Excel"
    else:
        xlsx_rows, xlsx_cols = IMPORT_ROWS, IMPORT_COLS
        xlsx_notes = f"{xlsx_rows}x{xlsx_cols} Excel"
    xlsx_path = workdir / f"table_{xlsx_rows}x{xlsx_cols}.xlsx"
    write_bench_table(xlsx_path, xlsx_rows, xlsx_cols, settings.seed + 1)

    health_path = workdir / f"table_{IMPORT_ROWS}x{HEALTH_COLS}.csv"
    write_bench_table(health_path, IMPORT_ROWS, HEALTH_COLS, settings.seed + 2)
    health_notes = f"{IMPORT_ROWS}x{HEALTH_COLS} CSV ({health_path.stat().st_size / 1e6:.1f} MB)"
    metrics.append(
        measure_health_during_import(
            workdir / "health", health_path, settings.repeats, f"during {health_notes} import"
        )
    )
    with open_engine(workdir / "imports", settings.workers) as engine:
        metrics.append(
            measure_import(
                engine,
                csv_path,
                "import_csv_1000x1500",
                "Import 1,000 x 1,500 CSV",
                settings.repeats,
                csv_notes,
            )
        )
        metrics.append(
            measure_import(
                engine,
                xlsx_path,
                "import_excel_1000x1500",
                "Import 1,000 x 1,500 Excel",
                settings.repeats,
                xlsx_notes,
            )
        )
    with open_engine(workdir / "workloads", settings.workers) as engine:
        dataset = engine.import_file(GASOLINE, "gasoline")
        dataset_id = str(dataset["dataset_id"])
        metrics.append(measure_nir_template(engine, dataset_id, settings.repeats))
        metrics.append(measure_snv(engine, dataset_id, settings.repeats))
        metrics.append(measure_cancel(engine, dataset_id, settings.repeats))
    return metrics


def metric_dict(metric: Metric) -> dict[str, Any]:
    median, maximum = metric.median_s, metric.max_s
    return {
        "name": metric.name,
        "label": metric.label,
        "limit_s": metric.limit_s,
        "median_s": round(median, 6) if math.isfinite(median) else None,
        "max_s": round(maximum, 6) if math.isfinite(maximum) else None,
        "samples_s": [round(sample, 6) for sample in metric.samples_s],
        "passed": metric.passed,
        "notes": metric.notes,
    }


def make_report(settings: Settings, metrics: list[Metric]) -> dict[str, Any]:
    return {
        "mode": "quick" if settings.quick else "full",
        "workers": settings.workers,
        "repeats": settings.repeats,
        "seed": settings.seed,
        "platform": platform.platform(),
        "python": platform.python_version(),
        "cpus": os.cpu_count(),
        "blas_env": {name: os.environ.get(name) for name in _THREAD_ENV_VARS},
        "timestamp": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "passed": bool(metrics) and all(metric.passed for metric in metrics),
        "metrics": [metric_dict(metric) for metric in metrics],
    }


def _seconds(value: float | None) -> str:
    return "-" if value is None else f"{value:.3f}"


def format_table(report: dict[str, Any]) -> str:
    """Plain-text PASS/FAIL table for the terminal."""
    rows: list[tuple[str, str, str, str, str, str]] = []
    for metric in report["metrics"]:
        description = str(metric["label"])
        if metric["notes"]:
            description = f"{description} ({metric['notes']})"
        rows.append(
            (
                str(metric["name"]),
                f"{metric['limit_s']:.3f}",
                _seconds(metric["median_s"]),
                _seconds(metric["max_s"]),
                "PASS" if metric["passed"] else "FAIL",
                description,
            )
        )
    header = ("metric", "limit_s", "median_s", "max_s", "result", "description")
    width = max(len(header[0]), *(len(row[0]) for row in rows)) if rows else len(header[0])
    header_line = (
        f"{header[0]:<{width}}  {header[1]:>7}  {header[2]:>8}  "
        f"{header[3]:>8}  {header[4]:<6}  {header[5]}"
    )
    lines = [
        (
            f"Stage 2 speed limits ({report['mode']}, {report['workers']} worker(s), "
            f"{report['repeats']} repeat(s), seed {report['seed']})"
        ),
        (
            f"Platform: {report['platform']}, Python {report['python']}, "
            f"CPUs {report['cpus']}, BLAS env {report['blas_env']}"
        ),
        "",
        header_line,
        "-" * (width + 7 + 8 + 8 + 6 + 2 * 5 + len(header[5])),
    ]
    for row in rows:
        lines.append(
            f"{row[0]:<{width}}  {row[1]:>7}  {row[2]:>8}  {row[3]:>8}  {row[4]:<6}  {row[5]}"
        )
    lines.extend(["", f"OVERALL: {'PASS' if report['passed'] else 'FAIL'}"])
    return "\n".join(lines)


def write_report(report: dict[str, Any], path: Path) -> None:
    """Write the report as JSON or CSV, chosen by the file suffix."""
    path.parent.mkdir(parents=True, exist_ok=True)
    suffix = path.suffix.lower()
    if suffix == ".json":
        path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    elif suffix == ".csv":
        with path.open("w", encoding="utf-8", newline="") as handle:
            writer = csv.writer(handle)
            writer.writerow(
                [
                    "name",
                    "label",
                    "limit_s",
                    "median_s",
                    "max_s",
                    "passed",
                    "samples_s",
                    "notes",
                ]
            )
            for metric in report["metrics"]:
                writer.writerow(
                    [
                        metric["name"],
                        metric["label"],
                        f"{metric['limit_s']:.6f}",
                        "" if metric["median_s"] is None else f"{metric['median_s']:.6f}",
                        "" if metric["max_s"] is None else f"{metric['max_s']:.6f}",
                        "PASS" if metric["passed"] else "FAIL",
                        ";".join(f"{s:.6f}" for s in metric["samples_s"]),
                        metric["notes"],
                    ]
                )
    else:
        raise ValueError(f"unsupported report suffix: {path.suffix!r}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--quick",
        action="store_true",
        help="fast smoke run: 1 repeat (default) and a smaller Excel smoke file",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="exit non-zero when any measured metric breaks its §12.4 limit",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="json_stdout",
        help="print the report as JSON on stdout instead of the table",
    )
    parser.add_argument(
        "--output",
        type=Path,
        help="also write the report to PATH (.json or .csv, chosen by suffix)",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=1,
        help="worker count passed to engine runs (default 1; vary for §12.8 Part C)",
    )
    parser.add_argument(
        "--repeats",
        type=int,
        default=None,
        help="timed repeats per metric (default 1 with --quick, else 5)",
    )
    parser.add_argument("--seed", type=int, default=20261222, help="generated-table seed")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.workers < 1:
        parser.error("--workers must be >= 1")
    if args.repeats is not None and args.repeats < 1:
        parser.error("--repeats must be >= 1")
    if args.output is not None and args.output.suffix.lower() not in (".json", ".csv"):
        parser.error("--output must end with .json or .csv")
    repeats = args.repeats if args.repeats is not None else (1 if args.quick else 5)
    settings = Settings(
        quick=bool(args.quick),
        workers=int(args.workers),
        repeats=int(repeats),
        seed=int(args.seed),
    )
    with tempfile.TemporaryDirectory(prefix="vibechem_bench_", ignore_cleanup_errors=True) as tmp:
        metrics = measure_all(settings, Path(tmp))
    report = make_report(settings, metrics)
    if args.json_stdout:
        print(json.dumps(report, indent=2))
    else:
        print(format_table(report))
    if args.output is not None:
        write_report(report, args.output)
    return 1 if args.check and not report["passed"] else 0


if __name__ == "__main__":
    sys.exit(main())
