# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_templates_run.py
"""Reference runs of the three built-in templates (T6.15, DATA_MODEL.md §6.7).

Each built-in is instantiated for dataset id ``"ds"``, its pipeline validates with no
error-severity issue and runs to success: NIR PLS nested CV on gasoline, PLS-DA on olive
oil (classes and groups), PCA exploration on gasoline. The three runs take about 8 s
together; no slow marker. Master's reference values (seed 1, sanity only, never tight
asserts): gasoline nested CV rmsecv 0.2319, r2cv 0.9766; olive oil accuracy_cv 0.9333,
n_lv 6.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import numpy as np

from vibechem import Pipeline, results_of
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine.cli.data import dataset_from_file
from vibechem_engine.formats import PipelineFile
from vibechem_engine.runners import PipelineRun
from vibechem_engine.templates import builtin_templates, instantiate

TESTDATA = Path(__file__).parents[3] / "testdata"


def _pipeline(template_id: str) -> Pipeline:
    template = next(t for t in builtin_templates() if t.template_id == template_id)
    content: dict[str, Any] = instantiate(template, "ds")
    doc = PipelineFile(
        format_version=3,
        pipeline_id="ppl_tplrun",
        name=template_id,
        revision=0,
        nodes=content["nodes"],
        edges=content["edges"],
        groups=content["groups"],
        frames=content["frames"],
        created_at="2026-12-17T00:00:00Z",
        updated_at="2026-12-17T00:00:00Z",
    )
    return Pipeline(doc)


def _run(template_id: str, data: SpectralDataset) -> tuple[PipelineRun, dict[str, Results]]:
    pipeline = _pipeline(template_id)
    errors = [issue for issue in pipeline.validate() if issue.severity == "error"]
    assert errors == []
    run = pipeline.run({"ds": data}, seed=1, max_workers=2)
    assert run.status == "succeeded", run.errors
    return run, results_of(run, pipeline)


def _gasoline() -> SpectralDataset:
    return dataset_from_file(TESTDATA / "datasets" / "gasoline_nir.csv", "ds")


def _olive_oil() -> SpectralDataset:
    data = load_reference_dataset("olive_oil_ftir")
    assert data.groups is not None
    return SpectralDataset(
        data.spectra,
        Axis(data.axis, "cm-1"),
        signal_unit="absorbance",
        sample_ids=[str(s) for s in data.sample_ids],
        row_index=np.arange(len(data.spectra)),
        source_id="ds",
        group_ids=[str(g) for g in data.groups],
        classes=[str(c) for c in data.target],
        class_column="country",
    )


def test_nir_pls_template_runs_nested_cv_on_gasoline() -> None:
    # reference run: rmsecv 0.2319, r2cv 0.9766; loose floor only
    run, results = _run("tpl_nir_pls", _gasoline())
    assert run.errors == {}
    metrics = results["nd_cv"].metrics
    assert {"rmsecv", "r2cv"} <= set(metrics)
    assert math.isfinite(metrics["rmsecv"])
    assert math.isfinite(metrics["r2cv"])
    assert metrics["r2cv"] > 0.9


def test_general_pls_template_runs_nested_cv_on_gasoline() -> None:
    # autoscaling in place of SNV and Savitzky-Golay; loose floor only
    run, results = _run("tpl_general_pls", _gasoline())
    assert run.errors == {}
    metrics = results["nd_cv"].metrics
    assert math.isfinite(metrics["rmsecv"])
    assert metrics["r2cv"] > 0.9


def test_classification_plsda_template_runs_on_olive_oil() -> None:
    # reference run: accuracy_cv 0.9333, n_lv 6; loose floor only
    run, results = _run("tpl_classification_plsda", _olive_oil())
    assert run.errors == {}
    metrics = results["nd_cv"].metrics
    assert "accuracy_cv" in metrics
    assert math.isfinite(metrics["accuracy_cv"])
    assert metrics["accuracy_cv"] > 0.85


def test_explore_pca_template_runs_without_results_node() -> None:
    run, results = _run("tpl_explore_pca", _gasoline())
    assert run.errors == {}
    assert results == {}  # no Results node
    assert any(task_id.startswith("nd_pca:") for task_id in run.outputs)
    assert run.output("nd_pca", "scores") is not None
