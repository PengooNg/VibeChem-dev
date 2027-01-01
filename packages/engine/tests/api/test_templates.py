# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_templates.py
"""Template routes: ``GET /templates``, create from a template, save-as-template
(DATA_MODEL.md §2.6, §6.7; T6.15)."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

import vibechem_engine.api.pipelines as pipelines_module
from vibechem_engine.formats import TemplateFile, load_template
from vibechem_engine.templates import builtin_templates

from .test_datasets import Project, check_error

V1 = "/api/v1"
BUILTINS: list[dict[str, Any]] = [
    {"template_id": "tpl_general_pls", "kind": "builtin",
     "title_key": "templates.general_pls.title", "name": None,
     "description_key": "templates.general_pls.description", "task": "regression",
     "n_nodes": 4},
    {"template_id": "tpl_nir_pls", "kind": "builtin", "title_key": "templates.nir_pls.title",
     "name": None, "description_key": "templates.nir_pls.description", "task": "regression",
     "n_nodes": 5},
    {"template_id": "tpl_explore_pca", "kind": "builtin",
     "title_key": "templates.explore_pca.title", "name": None,
     "description_key": "templates.explore_pca.description", "task": "exploration",
     "n_nodes": 3},
    {"template_id": "tpl_classification_plsda", "kind": "builtin",
     "title_key": "templates.classification_plsda.title", "name": None,
     "description_key": "templates.classification_plsda.description", "task": "classification",
     "n_nodes": 4},
]  # fmt: skip


def _builtin(template_id: str) -> TemplateFile:
    return next(t for t in builtin_templates() if t.template_id == template_id)


def user_doc(template_id: str, name: str) -> dict[str, Any]:
    return {
        "format_version": 1,
        "template_id": template_id,
        "title_key": None,
        "name": name,
        "description_key": None,
        "task": None,
        "nodes": [
            {
                "node_id": "nd_src",
                "block_id": "data.dataset",
                "block_version": "1.0.0",
                "params": {"dataset_id": "dataset"},
                "position": {"x": 40.0, "y": 120.0},
                "label": None,
            }
        ],
        "edges": [],
        "groups": [],
        "frames": [],
    }


def create_pipeline(
    project: Project,
    name: str,
    template_id: str | None = None,
    dataset_id: str | None = None,
) -> Any:
    body: dict[str, Any] = {"name": name, "template_id": template_id}
    if dataset_id is not None:
        body["dataset_id"] = dataset_id
    return project.client.post(f"{project.url}/pipelines", json=body, headers=project.auth)


@pytest.fixture
def project(client: TestClient, auth: dict[str, str], tmp_path: Path) -> Project:
    return Project(client, auth, tmp_path / "tpl.vibechem")


def test_list_without_project_shows_builtins(client: TestClient, auth: dict[str, str]) -> None:
    response = client.get(f"{V1}/templates", headers=auth)
    assert response.status_code == 200, response.text
    assert response.json() == {"templates": BUILTINS, "warnings": []}


def test_list_with_project_lists_user_templates_sorted_by_file_name(
    project: Project,
) -> None:
    folder = project.folder / "templates"
    folder.mkdir()
    for template_id, name in (("tpl_0B", "Second"), ("tpl_0A", "First")):
        file = folder / f"{template_id}.vct.json"
        file.write_text(json.dumps(user_doc(template_id, name)), encoding="utf-8")
    response = project.client.get(f"{V1}/templates", headers=project.auth)
    assert response.status_code == 200, response.text
    assert response.json()["templates"] == [
        *BUILTINS,
        {
            "template_id": "tpl_0A",
            "kind": "user",
            "title_key": None,
            "name": "First",
            "description_key": None,
            "task": None,
            "n_nodes": 1,
        },
        {
            "template_id": "tpl_0B",
            "kind": "user",
            "title_key": None,
            "name": "Second",
            "description_key": None,
            "task": None,
            "n_nodes": 1,
        },
    ]


def test_broken_user_template_is_skipped_and_logged(
    project: Project, caplog: pytest.LogCaptureFixture
) -> None:
    folder = project.folder / "templates"
    folder.mkdir()
    (folder / "tpl_badjson.vct.json").write_text("{", encoding="utf-8")
    bad = {**user_doc("tpl_badschema", "Bad"), "task": "nope"}
    (folder / "tpl_badschema.vct.json").write_text(json.dumps(bad), encoding="utf-8")
    good = folder / "tpl_good.vct.json"
    good.write_text(json.dumps(user_doc("tpl_good", "Good")), encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="vibechem_engine.api.templates"):
        response = project.client.get(f"{V1}/templates", headers=project.auth)
    assert response.status_code == 200, response.text
    ids = [t["template_id"] for t in response.json()["templates"]]
    assert ids == [
        "tpl_general_pls",
        "tpl_nir_pls",
        "tpl_explore_pca",
        "tpl_classification_plsda",
        "tpl_good",
    ]
    messages = " ".join(record.getMessage() for record in caplog.records)
    assert "tpl_badjson.vct.json" in messages
    assert "tpl_badschema.vct.json" in messages
    assert response.json()["warnings"] == [
        {"file": "tpl_badjson.vct.json", "reason": "json"},
        {"file": "tpl_badschema.vct.json", "reason": "schema"},
    ]


def test_create_from_template_without_dataset(project: Project) -> None:
    response = create_pipeline(project, "NIR PLS", template_id="tpl_nir_pls")
    assert response.status_code == 201, response.text
    doc = response.json()
    template = _builtin("tpl_nir_pls")
    assert doc["pipeline_id"].startswith("ppl_")
    assert (doc["format_version"], doc["revision"], doc["name"]) == (3, 0, "NIR PLS")
    assert doc["created_at"] == doc["updated_at"]
    assert doc["nodes"] == [n.model_dump(mode="json") for n in template.nodes]
    assert doc["edges"] == [e.model_dump(mode="json") for e in template.edges]
    assert doc["groups"] == []
    assert doc["frames"] == []
    assert doc["annotations"] == []
    source = next(n for n in doc["nodes"] if n["block_id"] == "data.dataset")
    assert source["params"] == {"dataset_id": "dataset"}
    file = project.folder / "pipelines" / f"{doc['pipeline_id']}.vcp.json"
    assert json.loads(file.read_text(encoding="utf-8")) == doc


def test_create_from_template_with_dataset_fills_every_dataset_node(project: Project) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    response = create_pipeline(project, "NIR PLS", template_id="tpl_nir_pls", dataset_id=dataset_id)
    assert response.status_code == 201, response.text
    doc = response.json()
    template = _builtin("tpl_nir_pls")
    assert [n["params"] for n in doc["nodes"] if n["block_id"] == "data.dataset"] == [
        {"dataset_id": dataset_id}
    ]
    assert [n for n in doc["nodes"] if n["block_id"] != "data.dataset"] == [
        n.model_dump(mode="json") for n in template.nodes if n.block_id != "data.dataset"
    ]
    validated = project.client.post(
        f"{project.url}/pipelines/{doc['pipeline_id']}/validate", headers=project.auth
    )
    assert validated.status_code == 200, validated.text
    assert validated.json()["valid"] is True


@pytest.mark.parametrize("template_id", ["tpl_nope", "tpl_../x"])
def test_unknown_template_is_404(project: Project, template_id: str) -> None:
    response = create_pipeline(project, "x", template_id=template_id)
    body = check_error(response, 404, "TEMPLATE_NOT_FOUND")
    assert body["params"] == {"template_id": template_id}


def test_unknown_dataset_is_404(project: Project) -> None:
    response = create_pipeline(project, "x", template_id="tpl_nir_pls", dataset_id="ds_nope")
    body = check_error(response, 404, "DATASET_NOT_FOUND")
    assert body["params"] == {"dataset_id": "ds_nope"}


@pytest.mark.parametrize("extra", [{}, {"template_id": None}])
def test_dataset_id_without_template_is_422(project: Project, extra: dict[str, Any]) -> None:
    response = project.client.post(
        f"{project.url}/pipelines",
        json={"name": "x", **extra, "dataset_id": "ds_x"},
        headers=project.auth,
    )
    body = check_error(response, 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.dataset_id"


def test_save_as_template_round_trip(project: Project) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    created = create_pipeline(project, "NIR PLS", template_id="tpl_nir_pls", dataset_id=dataset_id)
    assert created.status_code == 201, created.text
    pipeline = created.json()

    save = project.client.post(
        f"{project.url}/pipelines/{pipeline['pipeline_id']}/save-as-template",
        json={"name": "My PLS"},
        headers=project.auth,
    )
    assert save.status_code == 201, save.text
    entry = save.json()
    template_id = entry["template_id"]
    assert template_id.startswith("tpl_")
    assert entry == {
        "template_id": template_id,
        "kind": "user",
        "title_key": None,
        "name": "My PLS",
        "description_key": None,
        "task": None,
        "n_nodes": 5,
    }
    file = project.folder / "templates" / f"{template_id}.vct.json"
    assert file.is_file()
    template = load_template(file)
    assert (template.format_version, template.name, template.template_id) == (
        1,
        "My PLS",
        template_id,
    )
    assert (template.title_key, template.description_key, template.task) == (None, None, None)
    assert [n.params for n in template.nodes if n.block_id == "data.dataset"] == [
        {"dataset_id": "dataset"}
    ]
    assert [n.node_id for n in template.nodes] == [n["node_id"] for n in pipeline["nodes"]]
    assert [e.edge_id for e in template.edges] == [e["edge_id"] for e in pipeline["edges"]]

    listed = project.client.get(f"{V1}/templates", headers=project.auth).json()["templates"]
    assert listed == [*BUILTINS, entry]

    again = create_pipeline(project, "Again", template_id=template_id, dataset_id=dataset_id)
    assert again.status_code == 201, again.text
    doc = again.json()
    assert [n["node_id"] for n in doc["nodes"]] == [n["node_id"] for n in pipeline["nodes"]]
    assert [n["params"] for n in doc["nodes"] if n["block_id"] == "data.dataset"] == [
        {"dataset_id": dataset_id}
    ]
    assert [n["params"] for n in doc["nodes"] if n["block_id"] != "data.dataset"] == [
        n["params"] for n in pipeline["nodes"] if n["block_id"] != "data.dataset"
    ]


def test_save_as_template_copies_groups_and_frames(project: Project) -> None:
    created = create_pipeline(project, "Explore", template_id="tpl_explore_pca")
    assert created.status_code == 201, created.text
    doc = created.json()
    groups = [
        {
            "group_id": "grp_1",
            "label": "Prep",
            "node_ids": ["nd_snv"],
            "promoted_params": [],
            "collapsed": False,
        }
    ]
    frames = [
        {
            "frame_id": "frm_1",
            "label": "Input",
            "node_ids": ["nd_src", "nd_snv"],
            "color": "preprocess",
            "notes": None,
        }
    ]
    headers = {**project.auth, "If-Match": "0"}
    put = project.client.put(
        f"{project.url}/pipelines/{doc['pipeline_id']}",
        json={**doc, "groups": groups, "frames": frames},
        headers=headers,
    )
    assert put.status_code == 200, put.text
    saved_pipeline = put.json()
    response = project.client.post(
        f"{project.url}/pipelines/{doc['pipeline_id']}/save-as-template",
        json={"name": "Explore copy"},
        headers=project.auth,
    )
    assert response.status_code == 201, response.text
    template_id = response.json()["template_id"]
    template = load_template(project.folder / "templates" / f"{template_id}.vct.json")
    assert [g.model_dump(mode="json") for g in template.groups] == saved_pipeline["groups"]
    assert [f.model_dump(mode="json") for f in template.frames] == saved_pipeline["frames"]


def test_save_as_template_errors(project: Project, monkeypatch: pytest.MonkeyPatch) -> None:
    created = create_pipeline(project, "Explore", template_id="tpl_explore_pca")
    assert created.status_code == 201, created.text
    pipeline_id = created.json()["pipeline_id"]
    base = f"{project.url}/pipelines"
    missing = project.client.post(
        f"{base}/ppl_nope/save-as-template", json={"name": "x"}, headers=project.auth
    )
    body = check_error(missing, 404, "PIPELINE_NOT_FOUND")
    assert body["params"] == {"pipeline_id": "ppl_nope"}

    url = f"{base}/{pipeline_id}/save-as-template"
    body = check_error(
        project.client.post(url, json={"name": "x", "extra": 1}, headers=project.auth),
        422,
        "REQUEST_INVALID",
    )
    assert body["params"]["errors"][0]["location"] == "body.extra"
    body = check_error(
        project.client.post(url, json={"name": ""}, headers=project.auth),
        422,
        "REQUEST_INVALID",
    )
    assert body["params"]["errors"][0]["location"] == "body.name"

    def refuse(*_: object) -> None:
        raise PermissionError("denied")

    monkeypatch.setattr(pipelines_module, "save_template", refuse)
    body = check_error(
        project.client.post(url, json={"name": "x"}, headers=project.auth),
        422,
        "PROJECT_PATH_NOT_WRITABLE",
    )
    assert body["params"]["path"] == project.folder.as_posix()


def test_create_from_broken_user_template_is_template_file_invalid(project: Project) -> None:
    folder = project.folder / "templates"
    folder.mkdir()
    (folder / "tpl_broken.vct.json").write_text("{", encoding="utf-8")
    response = create_pipeline(project, "From broken", template_id="tpl_broken")
    check_error(response, 422, "TEMPLATE_FILE_INVALID")
