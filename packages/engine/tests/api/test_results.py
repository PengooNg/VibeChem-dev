# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_results.py
"""Node outputs, results and cache routes (DATA_MODEL.md §2.6, §2.8, §2.11, T4.02c).
Runs use the in-process executor of ``test_runs``."""

from __future__ import annotations

import importlib
import threading
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

import vibechem_engine.api.results as results_module
import vibechem_engine.api.runs as runs_module
import vibechem_engine.cache as cache_module
from vibechem_core.block import State
from vibechem_core.blocks.model.pls import vip
from vibechem_core.data import FoldSet, Results, SpectralDataset
from vibechem_engine.api.records import Producer, Records, fingerprint
from vibechem_engine.project import cache_dir
from vibechem_engine.project.datasets import load_dataset
from vibechem_engine.runners import PipelineRun, run_pipeline

from . import test_runs
from .test_datasets import Project, check_error
from .test_pipelines import REGISTRY, Pipelines, edges, node
from .test_runs import Executor, finished, started

pa: Any = importlib.import_module("pyarrow")  # no type information
executor, project, pipeline = test_runs.executor, test_runs.project, test_runs.pipeline  # fixtures

NODES = ("nd_src", "nd_snv", "nd_kfold", "nd_pls", "nd_cv")


def get(project: Project, url: str, **params: Any) -> Any:
    return project.client.get(f"{project.url}/{url}", headers=project.auth, params=params)


def outputs(project: Project, doc: dict[str, Any], node_id: str) -> dict[str, Any]:
    response = get(project, f"pipelines/{doc['pipeline_id']}/nodes/{node_id}/outputs")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def ran(project: Project, doc: dict[str, Any], **body: Any) -> str:
    run_id = started(project, doc, **body)
    assert finished(project, run_id)["status"] == "succeeded"
    return run_id


def new_default_seed(project: Project) -> None:
    url = project.url.split("/projects/")[0] + "/settings"
    settings = project.client.get(url, headers=project.auth).json()
    body = {**settings, "default_seed": settings["default_seed"] + 1}
    assert project.client.put(url, json=body, headers=project.auth).status_code == 200


def edited(project: Project, doc: dict[str, Any], node_id: str, **params: Any) -> dict[str, Any]:
    nodes = [
        {**n, "params": {**n["params"], **params}} if n["node_id"] == node_id else n
        for n in doc["nodes"]
    ]
    response = Pipelines(project).put(doc, doc["revision"], nodes=nodes)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def test_a_runs_result_keys_are_listed_per_output_port(
    project: Project, pipeline: dict[str, Any]
) -> None:
    for node_id in NODES:  # nothing ran in this session
        assert outputs(project, pipeline, node_id) == {
            "node_id": node_id, "state": "idle", "outputs": []}  # fmt: skip
    ran(project, pipeline)
    found = {n: outputs(project, pipeline, n) for n in NODES}
    assert {n: o["state"] for n, o in found.items()} == dict.fromkeys(NODES, "done")
    ports = {n: {p["port_id"]: p["port_type"] for p in o["outputs"]} for n, o in found.items()}
    assert ports == {
        "nd_src": {"spectra": "Spectra"},
        "nd_snv": {"spectra": "Spectra"},
        "nd_kfold": {"folds": "Folds"},
        "nd_pls": {"model": "Model", "predictions": "Table"},
        "nd_cv": {"results": "Results", "model": "Model"},
    }
    for o in found.values():
        for port in o["outputs"]:
            assert port["result_key"].startswith("res_")
            assert port["summary"]
    assert found["nd_snv"]["outputs"][0]["summary"]["shape"] == [60, 401]


def test_an_edit_makes_the_node_and_what_depends_on_it_stale(
    project: Project, pipeline: dict[str, Any]
) -> None:
    ran(project, pipeline)
    changed = edited(project, pipeline, "nd_pls", n_components=2)
    states = {n: outputs(project, changed, n)["state"] for n in NODES}
    assert states == {"nd_src": "done", "nd_snv": "done", "nd_kfold": "done",
                      "nd_pls": "stale", "nd_cv": "stale"}  # fmt: skip
    response = Pipelines(project).validate(changed["pipeline_id"])
    assert sorted(response.json()["stale_nodes"]) == ["nd_cv", "nd_pls"]
    ran(project, changed)
    assert outputs(project, changed, "nd_cv")["state"] == "done"


def test_during_a_run_the_node_state_is_the_live_one_without_keys(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    ran(project, pipeline)
    executor.gate = threading.Event()
    run_id = started(project, pipeline, mode="full")
    live = outputs(project, pipeline, "nd_cv")
    assert live["state"] in ("queued", "running")
    assert live["outputs"] == []
    executor.gate.set()
    finished(project, run_id)
    assert outputs(project, pipeline, "nd_cv")["state"] == "done"


def test_a_cancelled_run_keeps_the_earlier_results(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    ran(project, pipeline)
    before = outputs(project, pipeline, "nd_cv")
    executor.gate = threading.Event()
    run_id = started(project, pipeline, mode="full")
    project.client.delete(f"{project.url}/runs/{run_id}", headers=project.auth)
    executor.gate.set()
    assert finished(project, run_id)["status"] == "cancelled"
    assert outputs(project, pipeline, "nd_cv") == before


def test_outputs_refusals(project: Project, pipeline: dict[str, Any]) -> None:
    pipeline_id = pipeline["pipeline_id"]
    body = check_error(
        get(project, f"pipelines/{pipeline_id}/nodes/nd_gone/outputs"), 422, "REQUEST_INVALID"
    )
    assert body["params"]["errors"][0]["location"] == "path.node_id"
    check_error(get(project, "pipelines/ppl_0/nodes/nd_src/outputs"), 404, "PIPELINE_NOT_FOUND")


@pytest.fixture
def produced(monkeypatch: pytest.MonkeyPatch) -> list[PipelineRun]:
    """The ``PipelineRun`` of every run started through the API."""
    seen: list[PipelineRun] = []

    def spy(*args: Any, **kwargs: Any) -> PipelineRun:
        seen.append(run_pipeline(*args, **kwargs))
        return seen[-1]

    monkeypatch.setattr(runs_module, "run_pipeline", spy)
    return seen


def key_of(project: Project, doc: dict[str, Any], node_id: str, port_id: str) -> str:
    ports = {p["port_id"]: p["result_key"] for p in outputs(project, doc, node_id)["outputs"]}
    return str(ports[port_id])


def read_summary(project: Project, key: str) -> dict[str, Any]:
    response = get(project, f"results/{key}")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def table(project: Project, key: str, **params: Any) -> Any:
    response = get(project, f"results/{key}/data", **params)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/vnd.apache.arrow.stream"
    return pa.ipc.open_stream(response.content).read_all()


def column(found: Any, name: str) -> Any:
    return found.column(name).to_numpy(zero_copy_only=False)


def spectra_equal(found: Any, data: SpectralDataset) -> None:
    names = [str(float(v)) for v in data.axis.values]
    assert found.column_names == ["sample_id", *data.y_columns, *(data.metadata or {}),
                                  *names, "row_index"]  # fmt: skip
    assert column(found, "sample_id").tolist() == list(data.sample_ids)
    assert np.array_equal(column(found, "row_index"), data.row_index)
    assert np.array_equal(np.column_stack([column(found, n) for n in names]), data.X)
    assert data.y is not None
    for i, name in enumerate(data.y_columns):
        assert np.array_equal(column(found, name), data.y[:, i])


def test_summary_and_data_read_back_equal_to_the_runs_outputs(
    project: Project, pipeline: dict[str, Any], produced: list[PipelineRun]
) -> None:
    ran(project, pipeline)
    run = produced[0]

    key = key_of(project, pipeline, "nd_snv", "spectra")
    snv = run.output("nd_snv", "spectra")
    assert isinstance(snv, SpectralDataset)
    body = read_summary(project, key)
    assert set(body) == {"result_key", "port_type", "producer", "created_at", "size_bytes",
                         "content"}  # fmt: skip
    assert body["port_type"] == "Spectra"
    assert body["producer"]["node_id"] == "nd_snv"
    assert body["producer"]["block_id"] == "preprocess.snv"
    assert body["size_bytes"] > snv.X.nbytes
    assert body["created_at"].endswith("Z")
    assert body["content"]["shape"] == [60, 401]
    assert body["content"]["axis"] == {"unit": "index", "min": snv.axis.values.min(),
                                       "max": snv.axis.values.max()}  # fmt: skip
    assert body["content"]["y_columns"] == list(snv.y_columns)
    spectra_equal(table(project, key), snv)

    key = key_of(project, pipeline, "nd_cv", "results")
    cv = run.output("nd_cv", "results")
    assert isinstance(cv, Results)
    assert cv.predictions is not None
    content = read_summary(project, key)["content"]
    assert content["kind"] == "cv"
    assert content["leakage_safe"] is True
    assert content["confusion"] is None
    assert content["metrics"]["rmsecv"] == cv.metrics["rmsecv"]
    found = table(project, key)
    assert found.column_names == list(cv.predictions)
    for name, values in cv.predictions.items():
        assert column(found, name).tolist() == values.tolist(), name

    key = key_of(project, pipeline, "nd_kfold", "folds")
    folds = run.output("nd_kfold", "folds")
    assert isinstance(folds, FoldSet)
    assert read_summary(project, key)["content"] == {
        "scheme": "kfold", "n_folds": 4, "n_repeats": 1, "n_samples": 60,
        "groups_respected": True}  # fmt: skip
    found = table(project, key)
    assert found.column_names == ["fold", "repeat", "part", "row_index"]
    for fold in folds.folds:
        for part, rows in (("train", fold.train), ("validation", fold.validation)):
            mine = (column(found, "fold") == fold.fold) & (column(found, "part") == part)
            assert np.array_equal(column(found, "row_index")[mine], rows)

    key = key_of(project, pipeline, "nd_pls", "predictions")
    predictions: Any = run.output("nd_pls", "predictions")
    assert read_summary(project, key)["content"]["shape"] == [60, len(predictions)]
    found = table(project, key)
    for name, values in predictions.items():
        assert column(found, name).tolist() == values.tolist(), name


def test_a_classification_summary_has_the_pooled_confusion_matrix() -> None:
    # 3-class example: rows true, columns predicted, classes a < b < c.
    # Confusion by hand: a -> [2, 1, 0]; b -> [0, 1, 1]; c -> [1, 0, 2].
    truth = np.array(["a", "a", "a", "b", "b", "c", "c", "c"])
    pred = np.array(["a", "a", "b", "b", "c", "c", "c", "a"])
    classes = ["a", "b", "c"]
    scores = (pred[:, None] == np.array(classes)[None, :]).astype(float)
    value = Results(
        kind="cv",
        metrics={},
        predictions={
            "class_true": truth,
            "class_pred": pred,
            **{f"score_{c}": scores[:, g] for g, c in enumerate(classes)},
        },
    )
    producer = Producer(
        node_id="nd_cv", block_id="validate.cv", block_version="1.0.0",
        port_type="Results", params={},
    )  # fmt: skip
    content = results_module.summary(value, producer)
    assert content["confusion"] == {"classes": classes, "matrix": [[2, 1, 0], [0, 1, 1], [1, 0, 2]]}


def test_a_pca_model_summary_exposes_projection_and_loadings(
    project: Project, produced: list[PipelineRun]
) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_snv", "preprocess.snv"),
        node("nd_pca", "explore.pca", {"n_components": 2}),
    ]
    wires = edges("src.spectra -> snv.spectra", "snv.spectra -> pca.spectra")
    pipelines = Pipelines(project)
    created = pipelines.create()
    reply = pipelines.put(created, created["revision"], nodes=nodes, edges=wires)
    assert reply.status_code == 200, reply.text
    doc: dict[str, Any] = reply.json()
    ran(project, doc)
    state = produced[0].state("nd_pca")
    assert isinstance(state, State)
    key = key_of(project, doc, "nd_pca", "model")

    content = read_summary(project, key)["content"]
    assert content["model_spectra"] is None
    projection = content["projection"]
    assert projection["n_components"] == 2
    assert projection["axis_unit"] == state.values["axis_unit"]
    assert projection["explained_variance_ratio"] == pytest.approx(
        state.arrays["explained_variance_ratio"].tolist()
    )
    assert projection["eigenvalues"] == pytest.approx(state.arrays["eigenvalues"].tolist())
    for name in ("t2_limit_calibration", "t2_limit_new", "q_limit"):
        assert projection[name] == pytest.approx(state.values[name])

    loadings = state.arrays["loadings"]
    axis = state.arrays["axis"]
    found = table(project, key, table="loadings")
    assert found.column_names == ["axis", "pc_1", "pc_2"]
    assert column(found, "axis").tolist() == pytest.approx(axis.tolist())
    for i in range(loadings.shape[1]):
        assert column(found, f"pc_{i + 1}").tolist() == pytest.approx(loadings[:, i].tolist())
    body = check_error(get(project, f"results/{key}/data"), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "path.result_key"
    body = check_error(get(project, f"results/{key}/data", table="model_spectra"), 422,
                       "REQUEST_INVALID")  # fmt: skip
    assert body["params"]["errors"][0]["location"] == "query.table"


def test_a_data_nodes_result_is_the_dataset(project: Project, pipeline: dict[str, Any]) -> None:
    ran(project, pipeline)
    key = key_of(project, pipeline, "nd_src", "spectra")
    dataset_id = pipeline["nodes"][0]["params"]["dataset_id"]
    body = read_summary(project, key)
    assert body["producer"]["block_id"] == "data.dataset"
    assert body["content"]["shape"] == [60, 401]
    spectra_equal(table(project, key), load_dataset(project.folder, dataset_id))


def test_result_refusals(
    project: Project, pipeline: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    for key in ("res_" + "0" * 64, "res_nonsense"):
        body = check_error(get(project, f"results/{key}"), 404, "RESULT_NOT_FOUND")
        assert body["params"] == {"result_key": key}
        check_error(get(project, f"results/{key}/data"), 404, "RESULT_NOT_FOUND")
    ran(project, pipeline)
    model = key_of(project, pipeline, "nd_pls", "model")
    summary = read_summary(project, model)["content"]
    assert summary["producer"]["params"] == {"n_components": 3}
    assert summary["projection"] is None
    check_error(get(project, f"results/{model}/data"), 422, "REQUEST_INVALID")
    body = check_error(get(project, f"results/{model}/data", table="loadings"), 422,
                       "REQUEST_INVALID")  # fmt: skip
    assert body["params"]["errors"][0]["location"] == "query.table"
    cv = key_of(project, pipeline, "nd_cv", "results")
    body = check_error(get(project, f"results/{cv}/data", table="candidates"), 422,
                       "REQUEST_INVALID")  # fmt: skip
    assert body["params"]["errors"][0]["location"] == "query.table"
    body = check_error(get(project, f"results/{cv}/data", table="loadings"), 422,
                       "REQUEST_INVALID")  # fmt: skip
    assert body["params"]["errors"][0]["location"] == "query.table"
    snv = key_of(project, pipeline, "nd_snv", "spectra")
    check_error(get(project, f"results/{snv}/data", table="predictions"), 422, "REQUEST_INVALID")
    monkeypatch.setattr(results_module, "MAX_DATA_BYTES", 1000)
    for node_id in ("nd_snv", "nd_src"):
        key = key_of(project, pipeline, node_id, "spectra")
        check_error(get(project, f"results/{key}/data"), 413, "RESULT_TOO_LARGE_USE_EXPORT")


def test_a_damaged_entry_is_gone_not_served(project: Project, pipeline: dict[str, Any]) -> None:
    ran(project, pipeline)
    key = key_of(project, pipeline, "nd_snv", "spectra")
    array = next((cache_dir(project.id) / "entries" / key[4:] / "arrays").glob("*.npy"))
    array.write_bytes(array.read_bytes()[:-8])
    check_error(get(project, f"results/{key}/data"), 404, "RESULT_NOT_FOUND")
    assert outputs(project, pipeline, "nd_snv") == {
        "node_id": "nd_snv", "state": "stale", "outputs": []}  # fmt: skip


def cache_info(project: Project) -> dict[str, Any]:
    response = get(project, "cache")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def clear(project: Project, scope: str) -> Any:
    url = f"{project.url}/cache/clear"
    return project.client.post(url, json={"scope": scope}, headers=project.auth)


def freed(project: Project, scope: str) -> int:
    response = clear(project, scope)
    assert response.status_code == 200, response.text
    return int(response.json()["freed_bytes"])


def reopen(project: Project) -> None:
    assert project.client.post(f"{project.url}/close", headers=project.auth).status_code == 204
    response = project.client.post(
        "/api/v1/projects/open", json={"path": str(project.folder)}, headers=project.auth
    )
    assert response.status_code == 200, response.text


def test_cache_size_and_clear(project: Project, pipeline: dict[str, Any]) -> None:
    assert cache_info(project) == {"size_bytes": 0, "cap_bytes": 5 * 1024**3, "entries": 0}
    ran(project, pipeline)
    full = cache_info(project)
    assert full["entries"] > 0
    assert full["size_bytes"] > 0
    assert freed(project, "unused") == 0  # every entry was stored by a run of this session

    reopen(project)
    assert freed(project, "unused") == 0  # no run yet: never a surprise full wipe
    assert cache_info(project) == full
    assert outputs(project, pipeline, "nd_cv")["state"] == "idle"  # session-only

    # opening the project turned K-fold + CV into one Validation node
    pipeline = get(project, f"pipelines/{pipeline['pipeline_id']}").json()
    assert "nd_folds" not in {n["node_id"] for n in pipeline["nodes"]}
    changed = edited(project, pipeline, "nd_pls", n_components=2)
    ran(project, changed)  # snv is loaded; pls and the validation run anew
    both = cache_info(project)
    removed = freed(project, "unused")  # the old pls and cv entries
    assert 0 < removed < full["size_bytes"]
    assert cache_info(project)["size_bytes"] == both["size_bytes"] - removed
    assert outputs(project, changed, "nd_cv")["state"] == "done"
    assert outputs(project, changed, "nd_snv")["state"] == "done"

    left = cache_info(project)["size_bytes"]
    assert freed(project, "all") == left
    assert cache_info(project) == {"size_bytes": 0, "cap_bytes": 5 * 1024**3, "entries": 0}
    assert outputs(project, changed, "nd_cv") == {
        "node_id": "nd_cv", "state": "stale", "outputs": []}  # fmt: skip
    assert outputs(project, changed, "nd_src")["state"] == "done"  # the dataset is not cache


def test_clear_all_is_refused_during_a_run(
    project: Project, pipeline: dict[str, Any], executor: type[Executor]
) -> None:
    ran(project, pipeline)
    before = cache_info(project)
    executor.gate = threading.Event()
    run_id = started(project, pipeline, mode="full")
    check_error(clear(project, "all"), 409, "RUN_ALREADY_ACTIVE")
    assert cache_info(project) == before
    assert freed(project, "unused") == 0
    executor.gate.set()
    finished(project, run_id)
    check_error(clear(project, "some"), 422, "REQUEST_INVALID")


def test_a_clear_that_cannot_delete_says_so(
    project: Project, pipeline: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    ran(project, pipeline)
    before = cache_info(project)

    def locked(path: Path) -> None:
        raise PermissionError(f"locked: {path}")

    monkeypatch.setattr(cache_module, "_remove", locked)
    check_error(clear(project, "all"), 422, "PROJECT_PATH_NOT_WRITABLE")
    assert cache_info(project) == before


def test_a_node_whose_upstream_was_recomputed_differently_is_stale(
    project: Project, pipeline: dict[str, Any]
) -> None:
    ran(project, pipeline)
    ran(project, pipeline, seed=2, targets=["nd_snv"])  # SNV draws nothing: the same result
    assert outputs(project, pipeline, "nd_cv")["state"] == "done"
    mc = [*pipeline["nodes"]]
    mc[2] = {**mc[2], "block_id": "validate.repeated_kfold", "params": {}}
    mc[2]["block_version"] = REGISTRY.meta("validate.repeated_kfold").version
    doc = Pipelines(project).put(pipeline, pipeline["revision"], nodes=mc).json()
    ran(project, doc)
    assert outputs(project, doc, "nd_cv")["state"] == "done"
    new_default_seed(project)  # node states follow the next run's seed (R105 c)
    ran(project, doc, targets=["nd_kfold"])  # new folds; nd_cv was not computed
    assert outputs(project, doc, "nd_kfold")["state"] == "done"
    assert outputs(project, doc, "nd_cv")["state"] == "stale"
    assert outputs(project, doc, "nd_snv")["state"] == "done"


def test_a_fitted_node_whose_apply_never_ran_keeps_its_earlier_results(
    project: Project, pipeline: dict[str, Any], produced: list[PipelineRun]
) -> None:
    ran(project, pipeline)
    full = produced[0]
    records = Records()
    doc = dict(pipeline)
    partial = replace(
        full,
        status="cancelled",
        outputs={t: o for t, o in full.outputs.items() if t != "nd_pls:apply"},
    )
    states: dict[str, str] = dict.fromkeys(NODES, "done")
    datasets = {"nd_src": ("ds_x", "res_" + "1" * 64)}
    records.add("ppl", doc, REGISTRY, states, full, datasets, 1)
    before = records.nodes["ppl", "nd_pls"]
    records.add("ppl", doc, REGISTRY, states, partial, datasets, 1)
    assert records.nodes["ppl", "nd_pls"] == before


def test_a_force_deleted_dataset_makes_its_descendants_stale(
    project: Project, pipeline: dict[str, Any]
) -> None:
    ran(project, pipeline)
    dataset_id = pipeline["nodes"][0]["params"]["dataset_id"]
    url = f"{project.url}/datasets/{dataset_id}"
    response = project.client.delete(url, headers=project.auth, params={"force": True})
    assert response.status_code == 204, response.text
    assert {outputs(project, pipeline, n)["state"] for n in NODES} == {"stale"}


def test_a_seed_change_makes_the_random_nodes_stale(
    project: Project, pipeline: dict[str, Any]
) -> None:
    # R105 (c): the record ignored the seed, so a random split kept reading "done"
    ran(project, pipeline)
    new_default_seed(project)
    states = {n: outputs(project, pipeline, n)["state"] for n in NODES}
    assert states == {"nd_src": "done", "nd_snv": "done", "nd_kfold": "stale",
                      "nd_pls": "done", "nd_cv": "stale"}  # fmt: skip
    response = Pipelines(project).validate(pipeline["pipeline_id"])
    assert sorted(response.json()["stale_nodes"]) == ["nd_cv", "nd_kfold"]
    ran(project, pipeline)  # with the new default seed
    assert outputs(project, pipeline, "nd_cv")["state"] == "done"


def test_a_nested_cv_node_fingerprint_follows_the_seed() -> None:
    # R105 (c): its inner folds are a param, not an ancestor node that takes rng
    doc: dict[str, Any] = {"nodes": [{"node_id": "nd_n", "block_id": "validate.nested_cv", "params": {}},
                     {"node_id": "nd_s", "block_id": "preprocess.snv", "params": {}}],
           "edges": []}  # fmt: skip
    assert fingerprint(doc, "nd_n", REGISTRY, 1) != fingerprint(doc, "nd_n", REGISTRY, 2)
    assert fingerprint(doc, "nd_s", REGISTRY, 1) == fingerprint(doc, "nd_s", REGISTRY, 2)


def custom_pipeline(
    project: Project, nodes: list[dict[str, Any]], wires: list[dict[str, Any]]
) -> dict[str, Any]:
    pipelines = Pipelines(project)
    created = pipelines.create()
    reply = pipelines.put(created, created["revision"], nodes=nodes, edges=wires)
    assert reply.status_code == 200, reply.text
    body: dict[str, Any] = reply.json()
    return body


def test_a_cv_summary_has_the_rmsecv_curve(
    project: Project, pipeline: dict[str, Any], produced: list[PipelineRun]
) -> None:
    ran(project, pipeline)
    value = produced[0].output("nd_cv", "results")
    assert isinstance(value, Results)
    key = key_of(project, pipeline, "nd_cv", "results")
    content = read_summary(project, key)["content"]
    curve = content["cv_curve"]
    assert curve["lv"] == [int(x) for x in value.details["lv"]]
    assert curve["rmsecv"] == pytest.approx(value.details["rmsecv"])
    assert curve["rmsecv_fold_se"] == pytest.approx(value.details["rmsecv_fold_se"])
    assert curve["n_lv"] == int(value.metrics["n_lv"])
    assert curve["n_lv_global_min"] == int(value.details["n_lv_global_min"])
    assert curve["lv_rule"] == value.details["lv_rule"] == "global_min"
    assert content["outer"] is None
    assert content["permutation"] is None
    assert content["selections"] is None


def test_a_nested_cv_summary_has_outer_choices_and_selections(
    project: Project, produced: list[PipelineRun]
) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_sel", "select.vip", {"n_components": 2, "n_components_mode": "fixed",
                                      "threshold": 1.0}),
        node("nd_kfold", "validate.kfold", {"k": 3}),
        node("nd_pls", "model.pls", {"n_components": 2}),
        node("nd_ncv", "validate.nested_cv", {
            "n_jobs": 1, "inner_folds": {"block_id": "validate.contiguous_blocks",
                                          "params": {"k": 2}}}),
    ]  # fmt: skip
    wires = edges("src.spectra -> kfold.spectra", "src.spectra -> sel.spectra",
                  "sel.spectra -> pls.spectra", "pls.model -> ncv.model",
                  "kfold.folds -> ncv.folds")  # fmt: skip
    doc = custom_pipeline(project, nodes, wires)
    ran(project, doc)
    value = produced[0].output("nd_ncv", "results")
    assert isinstance(value, Results)
    content = read_summary(project, key_of(project, doc, "nd_ncv", "results"))["content"]
    assert content["cv_curve"] is None
    expected_outer = value.details["outer"]
    assert len(content["outer"]) == len(expected_outer) == 3
    for found, expected in zip(content["outer"], expected_outer, strict=True):
        for name in ("fold", "repeat", "candidate", "chain", "n_lv"):
            assert found[name] == expected[name], name
        assert found["inner_rmsecv"] == pytest.approx(expected["inner_rmsecv"])
    expected_selections = value.details["selections"]
    assert content["selections"] == [
        {"node_id": e["node_id"], "block_id": e["block_id"], "fold": e["fold"],
         "repeat": e["repeat"], "selected": [float(x) for x in e["selected"]]}
        for e in expected_selections
    ]  # fmt: skip
    assert content["selections"]
    assert {e["node_id"] for e in content["selections"]} == {"nd_sel"}


def test_a_permutation_summary_has_the_null_distribution(
    project: Project, produced: list[PipelineRun]
) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_kfold", "validate.kfold", {"k": 3}),
        node("nd_pls", "model.pls", {"n_components": 2}),
        node("nd_perm", "validate.permutation", {"n_permutations": 8, "seed": 7}),
    ]
    wires = edges("src.spectra -> kfold.spectra", "src.spectra -> pls.spectra",
                  "pls.model -> perm.model", "kfold.folds -> perm.folds")  # fmt: skip
    doc = custom_pipeline(project, nodes, wires)
    ran(project, doc)
    value = produced[0].output("nd_perm", "results")
    assert isinstance(value, Results)
    content = read_summary(project, key_of(project, doc, "nd_perm", "results"))["content"]
    assert content["kind"] == "permutation"
    perm = content["permutation"]
    details = value.details
    assert perm["score_name"] == details["score_name"]
    assert perm["n_permutations"] == 8 == details["n_permutations"]
    assert perm["n_lv"] == int(details["n_lv"])
    assert perm["correlations"] == pytest.approx(details["correlations"])
    assert perm["scores_train"] == pytest.approx(details["scores_train"])
    assert perm["scores_cv"] == pytest.approx(details["scores_cv"])
    for name in ("intercept_train", "slope_train", "intercept_cv", "slope_cv",
                 "p_value", "p_value_train"):  # fmt: skip
        assert perm[name] == pytest.approx(details[name])
    assert content["cv_curve"] is None
    assert content["outer"] is None
    assert content["selections"] is None


def test_a_pls_model_summary_and_table_expose_its_spectral_profiles(
    project: Project, pipeline: dict[str, Any], produced: list[PipelineRun]
) -> None:
    ran(project, pipeline)
    state = produced[0].state("nd_pls")
    assert isinstance(state, State)
    key = key_of(project, pipeline, "nd_pls", "model")
    y_columns = [str(c) for c in cast(list[Any], state.values["y_columns"])]
    assert read_summary(project, key)["content"]["model_spectra"] == {
        "axis_unit": str(state.values["axis_unit"]),
        "n_components": 3,
        "y_columns": y_columns,
        "has_coefficients": True,
        "has_vip": True,
        "has_loadings": True,
    }
    found = table(project, key, table="model_spectra")
    assert found.column_names == ["axis", *(f"coef_{c}" for c in y_columns), "vip",
                                  "loading_1", "loading_2", "loading_3"]  # fmt: skip
    assert column(found, "axis").tolist() == pytest.approx(state.arrays["axis"].tolist())
    coefficients = state.arrays["coefficients"]
    for i, name in enumerate(y_columns):
        assert column(found, f"coef_{name}").tolist() == pytest.approx(coefficients[:, i].tolist())
    assert column(found, "vip").tolist() == pytest.approx(vip(state).tolist())
    for i in range(3):
        assert column(found, f"loading_{i + 1}").tolist() == pytest.approx(
            state.arrays["loadings"][:, i].tolist()
        )


def test_a_ridge_model_summary_and_table_expose_coefficients(
    project: Project, produced: list[PipelineRun]
) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_ridge", "model.ridge", {}),
    ]
    wires = edges("src.spectra -> ridge.spectra")
    doc = custom_pipeline(project, nodes, wires)
    ran(project, doc)
    state = produced[0].state("nd_ridge")
    assert isinstance(state, State)
    key = key_of(project, doc, "nd_ridge", "model")
    y_columns = [str(c) for c in cast(list[Any], state.values["y_columns"])]
    assert read_summary(project, key)["content"]["model_spectra"] == {
        "axis_unit": str(state.values["axis_unit"]),
        "n_components": 1,
        "y_columns": y_columns,
        "has_coefficients": True,
        "has_vip": False,
        "has_loadings": False,
    }
    found = table(project, key, table="model_spectra")
    assert found.column_names == ["axis", *(f"coef_{c}" for c in y_columns)]
    assert column(found, "axis").tolist() == pytest.approx(state.arrays["axis"].tolist())
    coefficients = state.arrays["coefficients"]
    for i, name in enumerate(y_columns):
        assert column(found, f"coef_{name}").tolist() == pytest.approx(coefficients[:, i].tolist())


def test_a_non_model_state_has_no_model_spectra_table(project: Project) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_scale", "preprocess.mean_centre", {}),
    ]
    wires = edges("src.spectra -> scale.spectra")
    doc = custom_pipeline(project, nodes, wires)
    ran(project, doc)
    key = key_of(project, doc, "nd_scale", "transform")
    assert read_summary(project, key)["content"]["model_spectra"] is None
    body = check_error(get(project, f"results/{key}/data", table="model_spectra"), 422,
                       "REQUEST_INVALID")  # fmt: skip
    assert body["params"]["errors"][0]["location"] == "query.table"


def test_dataset_result_is_readable_before_any_run(project: Project) -> None:
    ds = project.import_csv(y=["octane"]).json()
    key = ds["result_key"]
    body = read_summary(project, key)
    assert body["result_key"] == key
    assert body["port_type"] == "Spectra"
    assert body["producer"]["block_id"] == "data.dataset"
    assert body["content"]["shape"] == [60, 401]
    assert body["content"]["y_columns"] == ["octane"]
    found = table(project, key)
    assert "sample_id" in found.column_names
    assert "octane" in found.column_names
    assert len(column(found, "sample_id")) == 60
    # deleted dataset is no longer readable
    assert (
        project.client.delete(
            f"{project.url}/datasets/{ds['dataset_id']}", headers=project.auth
        ).status_code
        == 204
    )
    check_error(get(project, f"results/{key}"), 404, "RESULT_NOT_FOUND")
    check_error(get(project, f"results/{key}/data"), 404, "RESULT_NOT_FOUND")
