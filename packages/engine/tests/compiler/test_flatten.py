# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/compiler/test_flatten.py
"""Format v2 groups, frames and notes: flattening, identical results & cache keys, v1 golden load."""

from __future__ import annotations

import copy
import json
from concurrent.futures import Future
from pathlib import Path
from typing import Any

import numpy as np

from vibechem import Pipeline
from vibechem_core.blocks import default_registry
from vibechem_core.data import Axis, SpectralDataset
from vibechem_engine.api.records import fingerprint
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import compile_pipeline, flatten_pipeline
from vibechem_engine.runners import run_pipeline

TESTDATA = Path(__file__).parents[4] / "testdata"


class _InlineExecutor:
    max_workers = 1

    def submit(self, fn: Any, *args: Any) -> Future[Any]:
        fut: Future[Any] = Future()
        try:
            fut.set_result(fn(*args))
        except BaseException as exc:  # noqa: BLE001
            fut.set_exception(exc)
        return fut

    def share(self, array: Any, *, min_bytes: int = 0) -> Any:  # noqa: ARG002
        return array

    def release(self, mapped: Any) -> None:
        pass

    def restart(self) -> None:
        pass

    def shutdown(self, *, kill: bool = False) -> None:
        pass


def _dataset() -> SpectralDataset:
    rng = np.random.default_rng(7)
    x = rng.normal(1.0, 0.2, size=(12, 30))
    y = x[:, :3].sum(axis=1, keepdims=True)
    return SpectralDataset(
        X=x,
        axis=Axis(values=np.linspace(1100.0, 2500.0, 30), unit="nm"),
        signal_unit="absorbance",
        sample_ids=tuple(f"s{i}" for i in range(12)),
        row_index=np.arange(12, dtype=np.int64),
        source_id="ds_1",
        y=y,
        y_columns=("octane",),
        y_units=("%",),
    )


def _flat_doc() -> dict[str, Any]:
    return {
        "format_version": 2,
        "pipeline_id": "ppl_flat",
        "name": "Prep + PLS",
        "revision": 0,
        "nodes": [
            {
                "node_id": "nd_src",
                "block_id": "data.dataset",
                "block_version": "1.0.0",
                "params": {"dataset_id": "ds_1"},
                "position": {"x": 0.0, "y": 0.0},
                "label": None,
                "auto_run": None,
                "notes": None,
            },
            {
                "node_id": "nd_snv",
                "block_id": "preprocess.snv",
                "block_version": "1.0.0",
                "params": {"ddof": 1},
                "position": {"x": 200.0, "y": 0.0},
                "label": None,
                "auto_run": None,
                "notes": None,
            },
            {
                "node_id": "nd_sg",
                "block_id": "preprocess.savgol",
                "block_version": "1.0.0",
                "params": {"window": 7, "polyorder": 2, "deriv": 1},
                "position": {"x": 400.0, "y": 0.0},
                "label": None,
                "auto_run": None,
                "notes": None,
            },
        ],
        "edges": [
            {
                "edge_id": "eg_1",
                "from_node": "nd_src",
                "from_port": "spectra",
                "to_node": "nd_snv",
                "to_port": "spectra",
            },
            {
                "edge_id": "eg_2",
                "from_node": "nd_snv",
                "from_port": "spectra",
                "to_node": "nd_sg",
                "to_port": "spectra",
            },
        ],
        "groups": [],
        "frames": [],
        "created_at": "2026-12-09T00:00:00Z",
        "updated_at": "2026-12-09T00:00:00Z",
    }


def _grouped_doc() -> dict[str, Any]:
    doc = copy.deepcopy(_flat_doc())
    doc["nodes"][1]["notes"] = "Scatter correction"
    doc["nodes"][2]["notes"] = "First derivative"
    doc["groups"] = [
        {
            "group_id": "grp_prep",
            "label": "Preprocessing",
            "node_ids": ["nd_snv", "nd_sg"],
            "promoted_params": [
                {"node_id": "nd_snv", "param": "ddof"},
                {"node_id": "nd_sg", "param": "window"},
            ],
            "collapsed": True,
        }
    ]
    doc["frames"] = [
        {
            "frame_id": "frm_1",
            "label": "Prep stage",
            "node_ids": ["nd_snv", "nd_sg"],
            "color": "preprocess",
            "notes": "Standard NIR preprocessing",
        }
    ]
    doc["annotations"] = [
        {"id": "nt_1", "kind": "text", "x": 10.0, "y": 20.0, "text": "Compare derivatives"},
        {"id": "nt_2", "kind": "arrow", "x1": 10.0, "y1": 20.0, "x2": 200.0, "y2": 0.0},
    ]
    return doc


def test_grouped_pipeline_matches_flat_results_and_cache_keys(tmp_path: Path) -> None:
    registry = default_registry()
    flat = _flat_doc()
    grouped = _grouped_doc()

    flattened = flatten_pipeline(grouped)
    assert "annotations" not in flattened
    assert flattened["nodes"] == flatten_pipeline(flat)["nodes"]
    compiled_flat = compile_pipeline(flat, registry)
    compiled_grouped = compile_pipeline(grouped, registry)
    assert compiled_grouped == compiled_flat

    ds = _dataset()
    sources = {"nd_src": {"spectra": ds}}
    source_keys = {"nd_src": {"spectra": "res_" + "a" * 64}}
    cache_flat = ResultCache(tmp_path / "cache_flat", 50 * 1024 * 1024)
    cache_grouped = ResultCache(tmp_path / "cache_grouped", 50 * 1024 * 1024)

    run_flat = run_pipeline(
        compiled_flat,
        flat,
        registry,
        sources,
        _InlineExecutor(),  # type: ignore[arg-type]
        root_seed=42,
        cache=cache_flat,
        source_keys=source_keys,
    )
    run_grouped = run_pipeline(
        compiled_grouped,
        grouped,
        registry,
        sources,
        _InlineExecutor(),  # type: ignore[arg-type]
        root_seed=42,
        cache=cache_grouped,
        source_keys=source_keys,
    )

    assert run_flat.status == "succeeded"
    assert run_grouped.status == "succeeded"
    assert run_grouped.keys == run_flat.keys
    out_grouped = run_grouped.output("nd_sg", "spectra")
    out_flat = run_flat.output("nd_sg", "spectra")
    assert isinstance(out_grouped, SpectralDataset)
    assert isinstance(out_flat, SpectralDataset)
    np.testing.assert_array_equal(out_grouped.X, out_flat.X)


def test_validate_reports_issues_inside_group_at_inner_node() -> None:
    doc = _grouped_doc()
    # Invalid param value on an inner node + unknown promoted param name
    doc["nodes"][2]["params"]["window"] = 4  # even -> BLOCK_PARAM_INVALID (not_odd)
    doc["groups"][0]["promoted_params"].append({"node_id": "nd_sg", "param": "no_such_param"})

    issues = Pipeline(doc).validate()
    sg_issues = [i for i in issues if i.node_id == "nd_sg"]
    reasons = {(i.code, i.params.get("param_id"), i.params.get("reason")) for i in sg_issues}
    assert ("BLOCK_PARAM_INVALID", "window", "not_odd") in reasons
    assert ("BLOCK_PARAM_INVALID", "no_such_param", "unknown") in reasons


def test_fingerprint_ignores_groups_frames_and_notes() -> None:
    flat = _flat_doc()
    grouped = _grouped_doc()
    for nid in ("nd_src", "nd_snv", "nd_sg"):
        registry = default_registry()
        assert fingerprint(grouped, nid, registry, 1) == fingerprint(flat, nid, registry, 1)


def test_v1_golden_file_loads_and_runs_unchanged(tmp_path: Path) -> None:
    v1_doc = copy.deepcopy(_flat_doc())
    v1_doc["format_version"] = 1
    del v1_doc["groups"]
    del v1_doc["frames"]
    for n in v1_doc["nodes"]:
        del n["notes"]

    path = tmp_path / "golden_v1.vcp.json"
    path.write_text(json.dumps(v1_doc), encoding="utf-8")

    pipeline = Pipeline.load(path)
    assert pipeline.document["format_version"] == 3
    assert pipeline.document["groups"] == []
    assert pipeline.document["frames"] == []
    assert pipeline.document["annotations"] == []

    ds = _dataset()
    run_v1 = pipeline.run({"ds_1": ds}, seed=7, executor=_InlineExecutor())  # type: ignore[arg-type]
    run_v2 = Pipeline(_flat_doc()).run({"ds_1": ds}, seed=7, executor=_InlineExecutor())  # type: ignore[arg-type]
    assert run_v1.status == "succeeded"
    out_v1 = run_v1.output("nd_sg", "spectra")
    out_v2 = run_v2.output("nd_sg", "spectra")
    assert isinstance(out_v1, SpectralDataset)
    assert isinstance(out_v2, SpectralDataset)
    np.testing.assert_array_equal(out_v1.X, out_v2.X)
