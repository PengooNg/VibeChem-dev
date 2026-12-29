# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_pipelines.py
"""Pipeline create/list/read/replace/delete and validate (DATA_MODEL.md §2.6, §6.3).

Round trip of T4.01b "Done when": gasoline CSV → import → commit → pipeline → validate.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

import vibechem_engine.pipeline as pipeline_module
from vibechem_core.block import Block, port
from vibechem_core.blocks import default_registry

from .test_datasets import Project, check_error

REGISTRY = default_registry()


class _TableStep(Block):
    block_id = "test.table_step"
    version = "1.0.0"
    icon = "glyph-dummy"
    fitted = False
    inputs = (port("table", "Table"),)
    outputs = (port("table", "Table"),)

    def apply(self, **kwargs: Any) -> Any:  # noqa: ARG002
        return None


def node(node_id: str, block_id: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"node_id": node_id, "block_id": block_id,
            "block_version": REGISTRY.meta(block_id).version if block_id in REGISTRY else "1.0.0",
            "params": params or {}, "position": {"x": 0, "y": 0}, "label": None}  # fmt: skip


def edges(*wires: str) -> list[dict[str, Any]]:
    """``"a.port -> b.port"`` wires as edges ``eg_0`` …"""
    out: list[dict[str, Any]] = []
    for i, wire in enumerate(wires):
        (a, ap), (b, bp) = (side.strip().split(".") for side in wire.split("->"))
        out.append({"edge_id": f"eg_{i}", "from_node": f"nd_{a}", "from_port": ap,
                    "to_node": f"nd_{b}", "to_port": bp})  # fmt: skip
    return out


class Pipelines:
    def __init__(self, project: Project) -> None:
        self.p = project
        self.url = f"{project.url}/pipelines"

    def create(self, name: str = "NIR PLS") -> dict[str, Any]:
        response = self.p.client.post(self.url, json={"name": name, "template_id": None},
                                      headers=self.p.auth)  # fmt: skip
        assert response.status_code == 201, response.text
        body: dict[str, Any] = response.json()
        return body

    def put(self, doc: dict[str, Any], if_match: int | None = None, **changes: Any) -> Any:
        headers = dict(self.p.auth)
        if if_match is not None:
            headers["If-Match"] = str(if_match)
        return self.p.client.put(
            f"{self.url}/{doc['pipeline_id']}", json={**doc, **changes}, headers=headers
        )

    def validate(self, pipeline_id: str) -> Any:
        return self.p.client.post(f"{self.url}/{pipeline_id}/validate", headers=self.p.auth)


@pytest.fixture
def project(client: Any, auth: dict[str, str], tmp_path: Path) -> Project:
    return Project(client, auth, tmp_path / "gas.vibechem")


@pytest.fixture
def pipelines(project: Project) -> Pipelines:
    return Pipelines(project)


def _set(pipelines: Pipelines, nodes: list[dict[str, Any]], wires: list[dict[str, Any]]) -> str:
    doc = pipelines.create()
    response = pipelines.put(doc, 0, nodes=nodes, edges=wires)
    assert response.status_code == 200, response.text
    return str(doc["pipeline_id"])


def test_import_commit_pipeline_validate_round_trip(project: Project, pipelines: Pipelines) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_snv", "preprocess.snv"),
        node("nd_kfold", "validate.kfold", {"k": 5}),
        node("nd_pls", "model.pls", {"n_components": 3}),
        node("nd_cv", "validate.cv"),
    ]
    wires = edges("src.spectra -> kfold.spectra", "src.spectra -> snv.spectra",
                  "snv.spectra -> pls.spectra", "pls.model -> cv.model",
                  "kfold.folds -> cv.folds")  # fmt: skip
    pipeline_id = _set(pipelines, nodes, wires)
    response = pipelines.validate(pipeline_id)
    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is True
    assert body["issues"] == []
    assert body["leakage_safe"] is True
    assert body["stale_nodes"] == []
    assert set(body["est_s"]) == {"nd_src", "nd_snv", "nd_kfold", "nd_pls", "nd_cv"}
    assert body["est_s"]["nd_src"] == 0.0
    assert all(isinstance(v, float) and v >= 0.0 for v in body["est_s"].values())
    assert body["est_s"]["nd_cv"] > body["est_s"]["nd_pls"] > body["est_s"]["nd_snv"]
    # the dataset is now in use
    url = f"{project.url}/datasets/{dataset_id}"
    body = check_error(project.client.delete(url, headers=project.auth), 409, "DATASET_IN_USE")
    assert body["params"] == {"dataset_id": dataset_id, "pipeline_ids": [pipeline_id]}
    assert project.client.delete(f"{url}?force=true", headers=project.auth).status_code == 204


def test_a_leaky_pipeline_gives_pipeline_leakage_with_node_and_port(
    pipelines: Pipelines,
) -> None:
    # MSC reference from the raw data, upstream of the fold source (RISKS R39)
    nodes = [node("nd_src", "data.dataset", {"dataset_id": "ds_x"}), node("nd_snv", "preprocess.snv"),
             node("nd_kfold", "validate.kfold"), node("nd_msc", "preprocess.msc"),
             node("nd_pls", "model.pls"), node("nd_cv", "validate.cv")]  # fmt: skip
    wires = edges("src.spectra -> snv.spectra", "snv.spectra -> kfold.spectra",
                  "snv.spectra -> msc.spectra", "src.spectra -> msc.reference",
                  "msc.spectra -> pls.spectra", "pls.model -> cv.model",
                  "kfold.folds -> cv.folds")  # fmt: skip
    body = pipelines.validate(_set(pipelines, nodes, wires)).json()
    assert body["valid"] is False
    assert body["leakage_safe"] is False
    leaks = [i for i in body["issues"] if i["code"] == "PIPELINE_LEAKAGE"]
    assert [(i["node_id"], i["port_id"], i["severity"]) for i in leaks] == [
        ("nd_msc", "reference", "error")
    ]
    assert leaks[0]["message_key"] == "errors.pipeline.leakage"


def test_an_implicit_conversion_is_an_error_not_valid(
    pipelines: Pipelines, monkeypatch: pytest.MonkeyPatch
) -> None:
    # no built-in block has a Table input yet: add one to the registry the route uses
    registry = default_registry()
    registry.register(_TableStep)
    monkeypatch.setattr(pipeline_module, "default_registry", lambda: registry)
    nodes = [node("nd_src", "data.dataset", {"dataset_id": "ds_x"}),
             node("nd_t", "test.table_step")]  # fmt: skip
    body = pipelines.validate(_set(pipelines, nodes, edges("src.spectra -> t.table"))).json()
    assert body["valid"] is False
    assert [(i["code"], i["node_id"], i["port_id"], i["params"]) for i in body["issues"]] == [
        ("PIPELINE_CONVERSION_UNSUPPORTED", "nd_t", "table",
         {"from_type": "Spectra", "to_type": "Table", "rule": "implicit_view"}),
    ]  # fmt: skip


def test_graph_errors_mean_leakage_was_not_checked(pipelines: Pipelines) -> None:
    nodes = [node("nd_src", "data.dataset", {"dataset_id": "ds_x"}), node("nd_x", "plugin.gone")]
    body = pipelines.validate(_set(pipelines, nodes, [])).json()
    assert body["issues"] == [
        {"severity": "error", "code": "PIPELINE_BLOCK_UNKNOWN", "node_id": "nd_x", "port_id": None,
         "message_key": "errors.pipeline.block_unknown", "params": {"block_id": "plugin.gone"}},
    ]  # fmt: skip
    assert (body["valid"], body["leakage_safe"]) == (False, False)


def test_leakage_safe_is_false_when_group_error_prevents_leakage_check(
    project: Project, pipelines: Pipelines
) -> None:
    """R80: leakage_safe comes from CompiledPipeline.leakage_checked, not a hand code list."""
    ds_id = project.import_csv(y=["octane"]).json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": ds_id}),
        node("nd_pls", "model.pls", {"n_components": 0}),
        {
            **node("nd_val", "validate.validation", {}),
            "tests": [{"id": "t1", "type": "kfold", "params": {"k": 3}}],
        },
    ]
    nodes[1]["try"] = {"n_components": [2, 3]}
    wires = edges("src.spectra -> pls.spectra", "pls.model -> val.model")
    body = pipelines.validate(_set(pipelines, nodes, wires)).json()
    assert body["valid"] is False
    assert body["leakage_safe"] is False


def test_an_output_the_dataset_does_not_have_is_not_leakage_safe(
    project: Project, pipelines: Pipelines
) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id, "output_ports": "nir"}),
        node("nd_snv", "preprocess.snv"),
    ]
    body = pipelines.validate(_set(pipelines, nodes, edges("src.nir -> snv.spectra"))).json()
    assert [i["code"] for i in body["issues"]] == ["PIPELINE_PORT_UNKNOWN"]
    assert (body["valid"], body["leakage_safe"]) == (False, False)


def test_create_list_get_put_delete(project: Project, pipelines: Pipelines) -> None:
    doc = pipelines.create("First")
    assert doc["pipeline_id"].startswith("ppl_")
    assert (doc["revision"], doc["format_version"], doc["nodes"], doc["edges"]) == (0, 3, [], [])
    assert (doc["groups"], doc["frames"], doc["annotations"]) == ([], [], [])
    file = project.folder / "pipelines" / f"{doc['pipeline_id']}.vcp.json"
    assert file.is_file()
    get = project.client.get(f"{pipelines.url}/{doc['pipeline_id']}", headers=project.auth)
    assert get.json() == doc

    put = pipelines.put(doc, 0, name="Renamed", revision=99, created_at="2000-01-01T00:00:00Z")
    assert put.status_code == 200, put.text
    saved = put.json()
    assert (saved["name"], saved["revision"], saved["created_at"]) == (
        "Renamed", 1, doc["created_at"]
    )  # fmt: skip
    listed = project.client.get(pipelines.url, headers=project.auth).json()
    assert listed == {"pipelines": [{"pipeline_id": doc["pipeline_id"], "name": "Renamed",
                                     "revision": 1, "updated_at": saved["updated_at"]}]}  # fmt: skip
    manifest = project.client.get(project.url, headers=project.auth).json()
    assert manifest["pipelines"] == [doc["pipeline_id"]]

    url = f"{pipelines.url}/{doc['pipeline_id']}"
    assert project.client.delete(url, headers=project.auth).status_code == 204
    assert not file.exists()
    check_error(project.client.get(url, headers=project.auth), 404, "PIPELINE_NOT_FOUND")
    assert project.client.get(pipelines.url, headers=project.auth).json() == {"pipelines": []}


def test_put_needs_the_current_revision(pipelines: Pipelines) -> None:
    doc = pipelines.create()
    body = check_error(pipelines.put(doc), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "header.if-match"
    assert pipelines.put(doc, 0).status_code == 200
    body = check_error(pipelines.put(doc, 0), 409, "PIPELINE_REVISION_CONFLICT")
    assert body["params"] == {"pipeline_id": doc["pipeline_id"], "revision": 1}


@pytest.mark.parametrize(
    ("changes", "code", "location"),
    [
        ({"extra": 1}, "PIPELINE_FILE_INVALID", "extra"),
        ({"nodes": [node("nd_a", "data.dataset")] * 2}, "PIPELINE_FILE_INVALID", "nodes"),
        ({"edges": edges("a.spectra -> b.spectra")}, "PIPELINE_FILE_INVALID", ""),
        ({"pipeline_id": "ppl_OTHER"}, "REQUEST_INVALID", None),
    ],
)
def test_put_checks_the_document(
    pipelines: Pipelines, changes: dict[str, Any], code: str, location: str | None
) -> None:
    doc = pipelines.create()
    body = check_error(pipelines.put(doc, 0, **changes), 422, code)
    if location is not None:
        assert body["params"]["reason"] == "schema"
        assert body["params"]["location"] == location


def test_v1_pipeline_put_upgrades_to_v2_and_get_leaves_disk_unchanged(
    project: Project, pipelines: Pipelines
) -> None:
    doc = pipelines.create("Legacy")
    file = project.folder / "pipelines" / f"{doc['pipeline_id']}.vcp.json"
    v1 = {
        "format_version": 1,
        "pipeline_id": doc["pipeline_id"],
        "name": "Legacy",
        "revision": 0,
        "nodes": [node("nd_a", "data.dataset", {"dataset_id": "ds_1"})],
        "edges": [],
        "created_at": doc["created_at"],
        "updated_at": doc["updated_at"],
    }
    raw_v1 = json.dumps(v1)
    file.write_text(raw_v1, encoding="utf-8")

    # GET migrates in memory without touching the v1 file on disk
    got = project.client.get(f"{pipelines.url}/{doc['pipeline_id']}", headers=project.auth)
    assert got.status_code == 200
    assert got.json()["format_version"] == 3
    assert got.json()["groups"] == []
    assert got.json()["frames"] == []
    assert got.json()["annotations"] == []
    assert file.read_text(encoding="utf-8") == raw_v1

    # PUT accepts a v1 body and saves as v3 on disk
    put = pipelines.put(v1, 0, name="Edited")
    assert put.status_code == 200, put.text
    assert put.json()["format_version"] == 3
    assert json.loads(file.read_text(encoding="utf-8"))["format_version"] == 3


def test_put_refuses_a_non_decimal_if_match(pipelines: Pipelines) -> None:
    # "²".isdigit() is true but int("²") fails: must be 422, not 500 (latin-1 header bytes)
    doc = pipelines.create()
    headers = {k.encode(): v.encode() for k, v in pipelines.p.auth.items()}
    headers[b"If-Match"] = "²".encode("latin-1")
    response = pipelines.p.client.put(
        f"{pipelines.url}/{doc['pipeline_id']}", json=doc, headers=headers
    )
    body = check_error(response, 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "header.if-match"


def test_a_graph_the_compiler_cannot_read_is_a_typed_error(
    pipelines: Pipelines, monkeypatch: pytest.MonkeyPatch
) -> None:
    def malformed(self: Any, contents: Any) -> Any:  # noqa: ARG001
        raise ValueError("validation node 'nd_cv' has refit_per_fold but no folds edge")

    monkeypatch.setattr(pipeline_module.Pipeline, "validate_with_status", malformed)
    doc = pipelines.create()
    body = check_error(pipelines.validate(doc["pipeline_id"]), 422, "PIPELINE_FILE_INVALID")
    assert body["params"]["pipeline_id"] == doc["pipeline_id"]
    assert "no folds edge" in body["params"]["reason"]
