# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_exports_report_blocks.py
"""Every block of the node menu that gives an output has a report: in each file type and each
language, with its name, its settings and the papers of the methods that were used."""

from __future__ import annotations

from html import unescape
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import vibechem_engine.api.runs as runs_module
from vibechem_core.blocks import default_registry
from vibechem_engine import references
from vibechem_engine.report import reference_keys

from .test_datasets import Project, roles
from .test_exports_report import _cv_pipeline, _make_pipeline  # pyright: ignore[reportPrivateUsage]
from .test_pipelines import edges, node
from .test_runs import Executor, finished, started

REGISTRY = default_registry()
FORMATS = ("html", "md", "txt")
LANGUAGES = ("en", "ja", "vi", "zh")

# Settings without which a block cannot run on the data below
PARAMS: dict[str, dict[str, Any]] = {
    "data.average": {"group_by": "metadata", "group_column": "batch"},
    "data.interpolate": {"target": "linspace", "start": 1010.0, "stop": 1290.0, "n_points": 20},
    "data.select": {"column_mode": "include", "column_ranges": [[1000.0, 1200.0]]},
    "data.transform_columns": {"columns": "octane"},
    "explore.correlation": {"mode": "samples"},
    "explore.integrate": {"ranges": [[1050.0, 1100.0]]},
    "explore.pca": {"n_components": 3},
    "explore.snr": {"group_by": "classes"},
    "model.mlr": {},
    "model.pca_lda": {"n_components": 2},
    "model.pcr": {"n_components": 2},
    "model.pls": {"n_components": 2},
    "model.plsda": {"n_components": 2},
    "model.simca": {"n_components": 2},
    "model.qda": {"reg_param": 0.5},
    "plot.spectral_map": {"x_column": "px", "y_column": "py"},
    "preprocess.cut": {"ranges": [[1050.0, 1250.0]]},
    "preprocess.smooth": {"sigma": 2.0},
    "select.cars": {"n_components": 2, "n_segments": 3, "n_runs": 5},
    "select.ipls": {"n_components": 2, "n_segments": 3, "n_intervals": 3},
    "select.jackknife": {"n_components": 2, "n_segments": 3, "t_threshold": 0.1},
    "select.selectivity_ratio": {"n_components": 2, "n_segments": 3},
    "select.spa": {"n_segments": 3, "max_variables": 4},
    "select.vip": {"n_components": 2, "n_segments": 3, "threshold": 0.5},
    "split.by_column": {"column": "set"},
    "split.by_group": {"test_groups": "g19"},
    "stats.correlation": {"y_target": "wavelength", "y_wavelength": 1109.1},
    "validate.grid_search": {"search_space": [[None, {"block_id": "preprocess.snv", "params": {}}]]},
    "validate.nested_cv": {
        "search_space": [[None]],
        "inner_folds": {"block_id": "validate.kfold", "params": {"k": 3}},
    },
    "validate.permutation": {"n_permutations": 19},
    "validate.repeated_kfold": {"k": 3, "repeats": 2},
    "validate.monte_carlo": {"n_splits": 3},
}  # fmt: skip


def _id(block_id: str) -> str:
    return f"nd_{block_id.replace('.', '').replace('_', '')}"


def _csv(path: Path) -> Path:
    """40 samples of two kinds with 12 wavelengths, an octane number, a batch and a replicate group."""
    rng = np.random.default_rng(3)
    axis = np.linspace(1000, 1300, 12)
    amount = rng.uniform(1, 3, 40)
    peak = np.exp(-(((axis - 1100) / 30) ** 2))
    other = np.exp(-(((axis - 1220) / 25) ** 2))
    kind = np.arange(40) % 2
    x = 0.5 + amount[:, None] * peak + (0.5 + kind)[:, None] * other
    x += rng.normal(0, 0.01, x.shape)
    lines = ["sample,octane,kind,batch,set,px,py,grp," + ",".join(f"{v:.1f}" for v in axis)]
    for i in range(40):
        cells = [f"s{i}", f"{80 + amount[i]:.3f}"]
        cells += [
            "AB"[kind[i]],
            f"b{i % 4}",
            "train" if i < 30 else "test",
            str(i % 8),
            str(i // 8),
            f"g{i // 2}",
            *(f"{v:.5f}" for v in x[i]),
        ]
        lines.append(",".join(cells))
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


@pytest.fixture(autouse=True)
def executor(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(runs_module, "make_executor", Executor)
    Executor.submitted, Executor.gate = 0, None


def _all_blocks(dataset_id: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """One pipeline with every block of the registry, each fed by the simplest source."""
    feeds = {
        "Spectra": ("nd_src", "spectra"),
        "Table": (_id("explore.pca"), "scores"),
        "Model": (_id("model.pls"), "model"),
        "Folds": (_id("validate.kfold"), "folds"),
        "Results": (_id("validate.cv"), "results"),
        "Figure": (_id("plot.spectra"), "figure"),
    }
    nodes = [node("nd_src", "data.dataset", {"dataset_id": dataset_id})]
    wires: list[dict[str, Any]] = []
    for meta in REGISTRY.metadata():
        if meta.block_id == "data.dataset":
            continue
        node_id = _id(meta.block_id)
        nodes.append(node(node_id, meta.block_id, PARAMS.get(meta.block_id)))
        ports = [p for p in meta.inputs if p.required] or [meta.inputs[0]]
        for port in ports:
            sources = [feeds[port.port_type]]
            if meta.block_id == "validate.compare":
                sources.append((_id("validate.nested_cv"), "results"))
            if meta.block_id == "validate.test_set":  # a model of the training rows only
                test = (_id("split.random"), "test")
                sources = [("nd_trained", "model") if port.port_type == "Model" else test]
            for source in sources:
                wires.append(
                    {
                        "edge_id": f"eg_{len(wires)}",
                        "from_node": source[0],
                        "from_port": source[1],
                        "to_node": node_id,
                        "to_port": port.port_id,
                    }
                )
    nodes.append(node("nd_trained", "model.pls", {"n_components": 2}))
    wires.append(
        {
            "edge_id": "eg_trained",
            "from_node": _id("split.random"),
            "from_port": "train",
            "to_node": "nd_trained",
            "to_port": "spectra",
        }
    )
    return nodes, wires


def test_every_block_has_a_report(client: Any, auth: dict[str, str], tmp_path: Path) -> None:
    project = Project(client, auth, tmp_path / "all.vibechem")
    inspected = project.inspect(_csv(tmp_path / "all.csv")).json()
    changes = {
        "y": ["octane"],
        "class_label": "kind",
        "group_id": "grp",
        "metadata": ["batch", "set", "px", "py"],
    }
    response = project.commit(inspected["import_id"], roles(inspected, **changes))
    assert response.status_code == 201, response.text
    doc = _make_pipeline(project, *_all_blocks(response.json()["dataset_id"]))
    snap = finished(project, started(project, doc))
    failed = {n["node_id"]: n for n in snap["nodes"] if n["state"] != "done"}
    assert failed == {}

    problems: list[str] = []
    for item in doc["nodes"]:
        keys = reference_keys(doc, item["node_id"], REGISTRY)
        expected = [references.format_reference(ref) for ref in references.get(keys)]
        # each file type and each language once; the two do not depend on each other
        for fmt, language in (("html", "en"), ("md", "ja"), ("txt", "vi"), ("html", "zh")):
            shown = project.client.post(
                f"{project.url}/exports/preview",
                json={
                    "pipeline_id": doc["pipeline_id"],
                    "node_id": item["node_id"],
                    "format": fmt,
                    "options": {"language": language, "include_plots": language == "en"},
                },
                headers=project.auth,
            )
            name = f"{item['block_id']} {fmt} {language}"
            if shown.status_code != 200:
                problems.append(f"{name}: {shown.status_code} {shown.text[:300]}")
                continue
            html = unescape(shown.json()["html"])
            if fmt == "txt":
                assert keys == [] or "@" in html  # the BibTeX entries
            missing = [text for text in expected if text not in html]
            if missing:
                problems.append(f"{name}: does not cite {missing}")
            if item["block_id"] != "data.dataset" and item["block_id"] not in html:
                problems.append(f"{name}: does not name the block")
    assert problems == []


def test_tuned_values_of_one_method_run_and_are_reported(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    """One method with its own values to try, as the app writes it, from the request to the report."""
    project = Project(client, auth, tmp_path / "tuned.vibechem")
    dataset_id = project.import_csv().json()["dataset_id"]
    base = node("nd_base", "preprocess.baseline")
    base["try"] = {"method": ["als"], "when": {"method": {"als": {"lam": [1e4, 1e5]}}}}
    val = node("nd_val", "validate.validation")
    val["tests"] = [{"id": "t1", "type": "kfold", "params": {"k": 3}}]
    doc = _make_pipeline(
        project,
        [
            node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
            base,
            node("nd_pls", "model.pls", {"n_components": 2}),
            val,
        ],
        edges(
            "src.spectra -> base.spectra", "base.spectra -> pls.spectra", "pls.model -> val.model"
        ),
    )
    assert finished(project, started(project, doc))["status"] == "succeeded"

    outputs = project.client.get(
        f"{project.url}/pipelines/{doc['pipeline_id']}/nodes/nd_val/outputs", headers=project.auth
    ).json()["outputs"]
    key = next(port["result_key"] for port in outputs if port["port_type"] == "Results")
    content = project.client.get(f"{project.url}/results/{key}", headers=project.auth).json()
    [model] = content["content"]["models"]
    assert model["n_combinations"] == 2
    chosen = model["upstream_steps"][0]["params"]
    assert chosen["method"] == "als"
    assert chosen["lam"] in (1e4, 1e5)

    shown = project.client.post(
        f"{project.url}/exports/preview",
        json={"pipeline_id": doc["pipeline_id"], "options": {"scope": "pipeline"}},
        headers=project.auth,
    )
    html = unescape(shown.json()["html"])
    assert "<td>lam (als)</td>" in html
    assert "10000, 100000 (compared)" in html
    assert f"baseline (method: als; lam: {chosen['lam']:.0f})" in html  # the one that won
    for cited, key in (
        (True, "eilers2005asls"),
        (False, "zhang2010airpls"),
        (False, "ryan1988snip"),
    ):
        assert (key in html) is cited
    for cited, key in (
        (True, "stone1974cv"),
        (False, "phipson2010permutation"),
        (False, "varma2006bias"),
    ):
        assert (key in html) is cited


def test_a_chosen_block_is_reported_with_its_own_output(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    """Also when a result further down the pipeline covers it."""
    project = Project(client, auth, tmp_path / "one.vibechem")
    doc = _cv_pipeline(project, project.import_csv().json()["dataset_id"])
    assert finished(project, started(project, doc))["status"] == "succeeded"
    shown = project.client.post(
        f"{project.url}/exports/preview",
        json={
            "pipeline_id": doc["pipeline_id"],
            "options": {"scope": "single_block", "node_id": "nd_snv"},
        },
        headers=project.auth,
    )
    assert shown.status_code == 200, shown.text
    assert "Representative spectra from snv." in shown.json()["html"]
