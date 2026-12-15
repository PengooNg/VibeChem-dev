# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_n1_missing.py
"""End-to-end tests for METHODS.md N1 / D4 entry NaN handling in ``run_pipeline``."""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from vibechem_core.blocks import default_registry
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import VibeChemWarning
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.executor import MappedArray
from vibechem_engine.runners import DATA_MISSING_VALUES_REMOVED, run_pipeline

REGISTRY = default_registry()


class _ThreadExecutor:
    def __init__(self) -> None:
        self._pool = ThreadPoolExecutor(1)

    @property
    def max_workers(self) -> int:
        return 1

    def submit[R](self, fn: Callable[..., R], /, *args: object) -> Future[R]:
        return self._pool.submit(fn, *args)

    def restart(self) -> None:
        pass

    def share(self, array: NDArray[np.generic], *, min_bytes: int = 0) -> NDArray[np.generic]:  # noqa: ARG002
        return array

    def release(self, shared: MappedArray) -> None:
        pass

    def shutdown(self) -> None:
        self._pool.shutdown()


def _nan_dataset(*, all_rows_nan: bool = False) -> SpectralDataset:
    rng = np.random.default_rng(7)
    X = rng.normal(1.0, 0.2, size=(10, 6))
    if all_rows_nan:
        X[:, 0] = np.nan
    else:
        X[1, 2] = np.nan
        X[4, 5] = np.nan
    y = rng.normal(10.0, 1.0, size=(10, 1))
    return SpectralDataset(
        X,
        Axis([1000.0, 1002.0, 1004.0, 1006.0, 1008.0, 1010.0], "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(10)],
        row_index=list(range(10)),
        source_id="ds_nan",
        y=y,
        y_columns=["y"],
        y_units=["%"],
    )


def _pipeline(middle_block: str, middle_params: dict[str, Any]) -> dict[str, Any]:
    return {
        "format_version": 2,
        "nodes": [
            {
                "node_id": "nd_in",
                "block_id": "data.dataset",
                "block_version": "1.0.0",
                "params": {"dataset_id": "ds_nan"},
            },
            {
                "node_id": "nd_mid",
                "block_id": middle_block,
                "block_version": "1.0.0",
                "params": middle_params,
            },
            {
                "node_id": "nd_pls",
                "block_id": "model.pls",
                "block_version": "1.0.0",
                "params": {"n_components": 2},
            },
        ],
        "edges": [
            {
                "edge_id": "e1",
                "from_node": "nd_in",
                "from_port": "spectra",
                "to_node": "nd_mid",
                "to_port": "spectra",
            },
            {
                "edge_id": "e2",
                "from_node": "nd_mid",
                "from_port": "spectra",
                "to_node": "nd_pls",
                "to_port": "spectra",
            },
        ],
    }


def test_n1_drops_nan_rows_at_entry_and_emits_warning(tmp_path: Path) -> None:
    doc = _pipeline("preprocess.snv", {})
    compiled = compile_pipeline(doc, REGISTRY)
    logged: list[tuple[str, dict[str, object]]] = []
    pool = _ThreadExecutor()
    try:
        run = run_pipeline(
            compiled,
            doc,
            REGISTRY,
            {"nd_in": {"spectra": _nan_dataset()}},
            pool,
            root_seed=0,
            cache=ResultCache(tmp_path / "cache", 10_000_000),
            source_keys={"nd_in": {"spectra": "res_raw"}},
            emit=lambda kind, data: logged.append((kind, data)),
        )
    finally:
        pool.shutdown()
    assert run.status == "succeeded"
    out = run.output("nd_mid", "spectra")
    assert isinstance(out, SpectralDataset)
    assert out.n_samples == 8
    assert "s1" not in out.sample_ids
    assert "s4" not in out.sample_ids
    assert any(step.startswith("RemoveMissing(removed=2)") for step in out.history)
    warnings_found = [
        w for w in run.outputs["nd_in:run"].warnings if isinstance(w, VibeChemWarning)
    ]
    assert len(warnings_found) == 1
    assert warnings_found[0].code == DATA_MISSING_VALUES_REMOVED
    assert dict(warnings_found[0].params) == {"count": 2, "sample_ids": ["s1", "s4"]}
    assert any(
        kind == "log" and payload.get("code") == DATA_MISSING_VALUES_REMOVED
        for kind, payload in logged
    )


def test_n1_skips_removal_when_data_impute_is_directly_downstream() -> None:
    doc = _pipeline("data.impute", {"action": "impute", "strategy": "mean"})
    compiled = compile_pipeline(doc, REGISTRY)
    pool = _ThreadExecutor()
    try:
        run = run_pipeline(
            compiled,
            doc,
            REGISTRY,
            {"nd_in": {"spectra": _nan_dataset()}},
            pool,
            root_seed=0,
        )
    finally:
        pool.shutdown()
    assert run.status == "succeeded"
    out = run.output("nd_mid", "spectra")
    assert isinstance(out, SpectralDataset)
    assert out.n_samples == 10
    assert np.isfinite(out.X).all()
    assert run.outputs["nd_in:run"].warnings == ()


def test_n1_fails_cleanly_when_every_row_has_nan() -> None:
    doc = _pipeline("preprocess.snv", {})
    compiled = compile_pipeline(doc, REGISTRY)
    pool = _ThreadExecutor()
    try:
        run = run_pipeline(
            compiled,
            doc,
            REGISTRY,
            {"nd_in": {"spectra": _nan_dataset(all_rows_nan=True)}},
            pool,
            root_seed=0,
        )
    finally:
        pool.shutdown()
    assert run.status == "failed"
    assert "nd_in:run" in run.errors
