# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_estimates.py
"""Per-node compute-time estimates ``est_s`` (DATA_MODEL.md §2.6, §8.2, T4.02d)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from vibechem_core.blocks import default_registry
from vibechem_engine.api.estimates import AUTO_RUN_HEAVY_THRESHOLD_S, estimate_pipeline
from vibechem_engine.formats import ProjectFile

REGISTRY = default_registry()


def _fake_project(tmp_path: Path, dataset_id: str, n_samples: int, n_variables: int) -> ProjectFile:
    ds_dir = tmp_path / "data" / dataset_id
    ds_dir.mkdir(parents=True)
    state: dict[str, Any] = {
        "state_version": 1,
        "values": {"n_samples": n_samples, "n_variables": n_variables},
        "arrays": [],
    }
    (ds_dir / "state.json").write_text(json.dumps(state), encoding="utf-8")
    return ProjectFile(
        format_version=1,
        project_id="prj_test",
        name="Test",
        created_at="2026-12-08T00:00:00Z",
        updated_at="2026-12-08T00:00:00Z",
        datasets=(dataset_id,),
        pipelines=(),
    )


def _node(node_id: str, block_id: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"node_id": node_id, "block_id": block_id, "params": params or {}}


def _edge(src: str, sp: str, dst: str, dp: str) -> dict[str, Any]:
    return {"from_node": src, "from_port": sp, "to_node": dst, "to_port": dp}


def test_estimates_scale_with_dataset_shape_and_cross_threshold(tmp_path: Path) -> None:
    small = _fake_project(tmp_path / "small", "ds_1", n_samples=60, n_variables=401)
    large = _fake_project(tmp_path / "large", "ds_1", n_samples=3000, n_variables=2000)
    doc = {
        "nodes": [
            _node("nd_src", "data.dataset", {"dataset_id": "ds_1"}),
            _node("nd_snv", "preprocess.snv"),
            _node("nd_ks", "split.kennard_stone"),
        ],
        "edges": [
            _edge("nd_src", "spectra", "nd_snv", "spectra"),
            _edge("nd_snv", "spectra", "nd_ks", "spectra"),
        ],
    }
    est_small = estimate_pipeline(tmp_path / "small", small, doc, REGISTRY)
    est_large = estimate_pipeline(tmp_path / "large", large, doc, REGISTRY)

    assert est_small["nd_src"] == 0.0
    assert est_small["nd_snv"] is not None
    assert est_small["nd_snv"] < AUTO_RUN_HEAVY_THRESHOLD_S
    assert est_small["nd_ks"] is not None
    assert est_small["nd_ks"] < AUTO_RUN_HEAVY_THRESHOLD_S
    assert est_large["nd_ks"] is not None
    assert est_large["nd_ks"] > AUTO_RUN_HEAVY_THRESHOLD_S


def test_estimates_return_none_when_shape_unknown_or_disconnected(tmp_path: Path) -> None:
    project = _fake_project(tmp_path, "ds_known", n_samples=100, n_variables=500)
    doc = {
        "nodes": [
            _node("nd_missing", "data.dataset", {"dataset_id": "ds_unknown"}),
            _node("nd_snv", "preprocess.snv"),
            _node("nd_orphan", "preprocess.savgol"),
        ],
        "edges": [_edge("nd_missing", "spectra", "nd_snv", "spectra")],
    }
    est = estimate_pipeline(tmp_path, project, doc, REGISTRY)
    assert est == {"nd_missing": None, "nd_snv": None, "nd_orphan": None}


def test_estimates_for_grid_search_and_nested_cv(tmp_path: Path) -> None:
    project = _fake_project(tmp_path, "ds_1", n_samples=200, n_variables=500)
    doc = {
        "nodes": [
            _node("nd_src", "data.dataset", {"dataset_id": "ds_1"}),
            _node("nd_kfold", "validate.kfold", {"k": 5}),
            _node("nd_pls", "model.pls", {"n_components": 10}),
            _node("nd_cv", "validate.cv"),
            _node(
                "nd_gs",
                "validate.grid_search",
                {"search_space": [[None, {"block_id": "preprocess.snv", "params": {}}]]},
            ),
            _node(
                "nd_ncv",
                "validate.nested_cv",
                {
                    "search_space": [[None, {"block_id": "preprocess.snv", "params": {}}]],
                    "inner_folds": {"block_id": "validate.kfold", "params": {"k": 3}},
                },
            ),
        ],
        "edges": [
            _edge("nd_src", "spectra", "nd_kfold", "spectra"),
            _edge("nd_src", "spectra", "nd_pls", "spectra"),
            _edge("nd_pls", "model", "nd_cv", "model"),
            _edge("nd_kfold", "folds", "nd_cv", "folds"),
            _edge("nd_pls", "model", "nd_gs", "model"),
            _edge("nd_kfold", "folds", "nd_gs", "folds"),
            _edge("nd_pls", "model", "nd_ncv", "model"),
            _edge("nd_kfold", "folds", "nd_ncv", "folds"),
        ],
    }
    est = estimate_pipeline(tmp_path, project, doc, REGISTRY)
    assert est["nd_pls"] is not None
    assert est["nd_cv"] is not None
    assert est["nd_cv"] > est["nd_pls"]
    assert est["nd_gs"] is not None
    assert est["nd_gs"] > est["nd_cv"]
    assert est["nd_ncv"] is not None
    assert est["nd_ncv"] > est["nd_gs"]


def test_estimates_for_penalised_models_match_mlr(tmp_path: Path) -> None:
    project = _fake_project(tmp_path, "ds_1", n_samples=100, n_variables=50)
    estimates: dict[str, float | None] = {}
    for block_id in ("model.mlr", "model.ridge", "model.lasso", "model.elastic_net"):
        doc = {
            "nodes": [
                _node("nd_src", "data.dataset", {"dataset_id": "ds_1"}),
                _node("nd_mdl", block_id),
            ],
            "edges": [_edge("nd_src", "spectra", "nd_mdl", "spectra")],
        }
        estimates[block_id] = estimate_pipeline(tmp_path, project, doc, REGISTRY)["nd_mdl"]
    assert estimates["model.mlr"] is not None
    assert estimates["model.mlr"] > 0
    for block_id in ("model.ridge", "model.lasso", "model.elastic_net"):
        assert estimates[block_id] == estimates["model.mlr"]
