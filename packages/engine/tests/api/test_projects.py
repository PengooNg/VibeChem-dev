# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_projects.py
"""Project create/open/get/close (DATA_MODEL.md §2.4, §6.2)."""

from __future__ import annotations

import json
import time
import zipfile
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import vibechem_engine.api.projects as projects_api
import vibechem_engine.formats.migrations as mig
import vibechem_engine.project as project_module
from vibechem_engine.api.projects import Session
from vibechem_engine.project import SUBFOLDERS

V1 = "/api/v1"


def check_error(response: Any, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status
    body: dict[str, Any] = response.json()
    assert body["code"] == code
    assert body["message_key"].startswith("errors.")
    return body


def create(client: TestClient, auth: dict[str, str], path: Path, name: str = "Honey NIR") -> Any:
    return client.post(f"{V1}/projects", json={"path": str(path), "name": name}, headers=auth)


def test_create_returns_the_manifest_and_writes_the_folder(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    path = tmp_path / "HoneyNIR.vibechem"
    response = create(client, auth, path)
    assert response.status_code == 201
    body = response.json()
    assert set(body) == {
        "project_id", "name", "path", "format_version", "created_at", "updated_at",
        "datasets", "pipelines",
    }  # fmt: skip
    assert body["project_id"].startswith("prj_")
    assert body["name"] == "Honey NIR"
    assert body["path"] == path.as_posix()
    assert body["format_version"] == 1
    assert body["created_at"] == body["updated_at"]
    assert body["created_at"].endswith("Z")
    assert body["datasets"] == body["pipelines"] == []
    assert all((path / sub).is_dir() for sub in SUBFOLDERS)
    saved = json.loads((path / "project.json").read_text(encoding="utf-8"))
    assert saved["project_id"] == body["project_id"]
    assert "path" not in saved  # ADR-006: no absolute path in the file
    assert client.get(f"{V1}/projects/{body['project_id']}", headers=auth).json() == body


def test_create_into_an_empty_existing_folder(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    assert create(client, auth, tmp_path).status_code == 201


def test_create_into_a_non_empty_folder_is_409(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    (tmp_path / "other.txt").write_text("x")
    check_error(create(client, auth, tmp_path), 409, "PROJECT_PATH_NOT_EMPTY")
    assert not (tmp_path / "project.json").exists()


def test_create_where_nothing_can_be_written_is_422(
    client: TestClient, auth: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refuse(*_: object) -> None:
        raise PermissionError("denied")

    monkeypatch.setattr(project_module, "save_project", refuse)
    body = check_error(create(client, auth, tmp_path / "p"), 422, "PROJECT_PATH_NOT_WRITABLE")
    assert body["params"]["path"] == (tmp_path / "p").as_posix()


def test_relative_path_is_rejected(client: TestClient, auth: dict[str, str]) -> None:
    body = check_error(create(client, auth, Path("rel/p")), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.path"


def test_only_one_project_open(client: TestClient, auth: dict[str, str], tmp_path: Path) -> None:
    first = create(client, auth, tmp_path / "a").json()
    check_error(create(client, auth, tmp_path / "b"), 409, "PROJECT_ALREADY_OPEN")
    response = client.post(f"{V1}/projects/open", json={"path": str(tmp_path / "a")}, headers=auth)
    check_error(response, 409, "PROJECT_ALREADY_OPEN")
    assert not (tmp_path / "b").exists()

    close = client.post(f"{V1}/projects/{first['project_id']}/close", headers=auth)
    assert close.status_code == 204
    check_error(
        client.get(f"{V1}/projects/{first['project_id']}", headers=auth), 404, "PROJECT_NOT_FOUND"
    )
    opened = client.post(f"{V1}/projects/open", json={"path": str(tmp_path / "a")}, headers=auth)
    assert opened.status_code == 200
    assert opened.json() == first


def test_rename_changes_the_name_and_nothing_else(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    before = create(client, auth, tmp_path / "a").json()
    url = f"{V1}/projects/{before['project_id']}"
    renamed = client.patch(url, json={"name": "  Honey 2026 "}, headers=auth)
    assert renamed.status_code == 200
    after = renamed.json()
    assert after["name"] == "Honey 2026"
    assert {**after, "name": 0, "updated_at": 0} == {**before, "name": 0, "updated_at": 0}
    client.post(f"{url}/close", headers=auth)
    opened = client.post(f"{V1}/projects/open", json={"path": str(tmp_path / "a")}, headers=auth)
    assert opened.json() == after


@pytest.mark.parametrize("name", ["", "   ", "x" * 201])
def test_rename_refuses_an_empty_or_endless_name(
    client: TestClient, auth: dict[str, str], tmp_path: Path, name: str
) -> None:
    project = create(client, auth, tmp_path / "a").json()
    url = f"{V1}/projects/{project['project_id']}"
    check_error(client.patch(url, json={"name": name}, headers=auth), 422, "REQUEST_INVALID")
    assert client.get(url, headers=auth).json() == project


def test_unknown_project_id_is_404(client: TestClient, auth: dict[str, str]) -> None:
    check_error(client.get(f"{V1}/projects/prj_X", headers=auth), 404, "PROJECT_NOT_FOUND")
    check_error(client.post(f"{V1}/projects/prj_X/close", headers=auth), 404, "PROJECT_NOT_FOUND")


def test_open_a_folder_without_project_json_is_422(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    response = client.post(f"{V1}/projects/open", json={"path": str(tmp_path)}, headers=auth)
    check_error(response, 422, "PROJECT_PATH_NOT_FOUND")


def test_open_an_invalid_project_json_is_422(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    (tmp_path / "project.json").write_text("{", encoding="utf-8")
    response = client.post(f"{V1}/projects/open", json={"path": str(tmp_path)}, headers=auth)
    body = check_error(response, 422, "PROJECT_FILE_INVALID")
    assert body["params"]["reason"] == "json"
    assert not list(tmp_path.glob("project.json.bak-*"))


def test_open_an_older_format_backs_up_then_migrates(
    client: TestClient, auth: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    old: dict[str, Any] = {
        "format_version": 0,
        "project_id": "prj_01JD8P",
        "title": "Old",  # format 0 called it "title"
        "created_at": "2026-11-17T05:40:12Z",
        "updated_at": "2026-11-17T05:40:12Z",
        "datasets": [],
        "pipelines": [],
    }
    old_text = json.dumps(old)
    (tmp_path / "project.json").write_text(old_text, encoding="utf-8")

    def zero_to_one(doc: dict[str, Any]) -> dict[str, Any]:
        doc = dict(doc)
        doc["name"] = doc.pop("title")
        doc["format_version"] = 1
        return doc

    monkeypatch.setattr(mig, "MIGRATIONS", {("project", 0): zero_to_one})
    response = client.post(f"{V1}/projects/open", json={"path": str(tmp_path)}, headers=auth)
    assert response.status_code == 200
    assert response.json()["name"] == "Old"
    (backup,) = tmp_path.glob("project.json.bak-*")
    assert backup.read_text(encoding="utf-8") == old_text
    saved = json.loads((tmp_path / "project.json").read_text(encoding="utf-8"))
    assert saved["format_version"] == 1
    assert saved["name"] == "Old"


def test_open_a_current_format_writes_nothing(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    project_id = create(client, auth, tmp_path).json()["project_id"]
    client.post(f"{V1}/projects/{project_id}/close", headers=auth)
    before = (tmp_path / "project.json").read_bytes()
    assert client.post(f"{V1}/projects/open", json={"path": str(tmp_path)}, headers=auth).is_success
    assert (tmp_path / "project.json").read_bytes() == before
    assert not list(tmp_path.glob("project.json.bak-*"))


def test_failed_migration_write_is_422_and_keeps_the_original(
    client: TestClient, auth: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    text = json.dumps({**_OLD, "format_version": 0})
    (tmp_path / "project.json").write_text(text, encoding="utf-8")

    def refuse(*_: object) -> None:
        raise PermissionError("read-only")

    def zero_to_one(doc: dict[str, Any]) -> dict[str, Any]:
        return {**doc, "format_version": 1}

    monkeypatch.setattr(mig, "MIGRATIONS", {("project", 0): zero_to_one})
    monkeypatch.setattr(project_module, "save_project", refuse)
    response = client.post(f"{V1}/projects/open", json={"path": str(tmp_path)}, headers=auth)
    check_error(response, 422, "PROJECT_PATH_NOT_WRITABLE")
    assert (tmp_path / "project.json").read_text(encoding="utf-8") == text


_OLD: dict[str, Any] = {
    "format_version": 1,
    "project_id": "prj_01JD8P",
    "name": "Old",
    "created_at": "2026-11-17T05:40:12Z",
    "updated_at": "2026-11-17T05:40:12Z",
    "datasets": [],
    "pipelines": [],
}


def test_a_mistyped_parent_folder_is_not_created(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    """U14: only the project folder itself may be new."""
    path = tmp_path / "Dokuments" / "mine.vibechem"
    body = {"path": str(path), "name": "mine"}
    response = client.post("/api/v1/projects", json=body, headers=auth)
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "PROJECT_PATH_NOT_FOUND"
    assert not path.parent.exists()


def export_vcz(client: TestClient, auth: dict[str, str], project: dict[str, Any], to: Path) -> None:
    """Export the open project as the app does, and wait for the file."""
    exports = f"{V1}/projects/{project['project_id']}/exports"
    body = {"kind": "project", "format": "vcz", "output_path": str(to)}
    export_id = client.post(exports, json=body, headers=auth).json()["export_id"]
    status = "queued"
    for _ in range(500):
        status = client.get(f"{exports}/{export_id}", headers=auth).json()["status"]
        if status not in ("queued", "running"):
            break
        time.sleep(0.01)
    assert status == "succeeded"


def unpack(client: TestClient, auth: dict[str, str], archive: Path, path: Path) -> Any:
    body = {"archive_path": str(archive), "path": str(path)}
    return client.post(f"{V1}/projects/unpack", json=body, headers=auth)


def test_an_exported_project_unpacks_into_a_new_folder_and_opens(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    project = create(client, auth, tmp_path / "Honey").json()
    archive = tmp_path / "Honey.vcz"
    export_vcz(client, auth, project, archive)

    # "Honey" is taken, by the open project itself: that one stays untouched and open
    before = (tmp_path / "Honey" / "project.json").read_bytes()
    response = unpack(client, auth, archive, tmp_path)
    assert response.status_code == 201
    assert response.json() == {"path": (tmp_path / "Honey 2").as_posix()}
    assert (tmp_path / "Honey" / "project.json").read_bytes() == before
    at = f"{V1}/projects/{project['project_id']}"
    assert client.get(at, headers=auth).json()["path"] == project["path"]

    client.post(f"{at}/close", headers=auth)
    opened = client.post(f"{V1}/projects/open", json=response.json(), headers=auth)
    assert opened.json() == {**project, "path": response.json()["path"]}
    # a zip stores no empty folder, and the first pipeline needs one
    body = {"name": "p", "template_id": None}
    assert client.post(f"{at}/pipelines", json=body, headers=auth).status_code == 201


def test_unpack_holds_no_session_lock(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Every other request needs these locks: a long unpacking would stall them all."""
    session = Session()
    held: list[bool] = []

    def look(*_: object) -> None:
        held.append(session.files.locked() or session.lock.locked())

    monkeypatch.setattr(projects_api, "unpack_project", look)
    app = FastAPI()
    app.include_router(projects_api.make_projects_router(session))
    (tmp_path / "a.vcz").write_bytes(b"")
    body = {"archive_path": str(tmp_path / "a.vcz"), "path": str(tmp_path)}
    with TestClient(app) as client:
        assert client.post("/projects/unpack", json=body).status_code == 201
    assert held == [False]


def test_unpack_refuses_a_hostile_archive_and_leaves_no_folder(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    archive = tmp_path / "in" / "a.vcz"
    archive.parent.mkdir()
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("project.json", "{}")
        zf.writestr("data/../../evil.txt", "x")
    out = tmp_path / "out"
    out.mkdir()
    body = check_error(unpack(client, auth, archive, out), 422, "PROJECT_FILE_INVALID")
    assert body["params"] == {"reason": "entry", "entry": "data/../../evil.txt"}
    assert not list(out.iterdir())
    assert sorted(p.name for p in tmp_path.iterdir()) == ["in", "out"]


def test_unpack_checks_its_paths(
    client: TestClient, auth: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    archive = tmp_path / "a.vcz"
    archive.write_bytes(b"no zip")
    for source, path, location in (
        (Path("a.vcz"), tmp_path, "body.archive_path"),
        (tmp_path / "none.vcz", tmp_path, "body.archive_path"),
        (tmp_path, tmp_path, "body.archive_path"),
        (archive, Path("out"), "body.path"),
    ):
        body = check_error(unpack(client, auth, source, path), 422, "REQUEST_INVALID")
        assert body["params"]["errors"][0]["location"] == location
    missing = tmp_path / "none"
    body = check_error(unpack(client, auth, archive, missing), 422, "PROJECT_PATH_NOT_FOUND")
    assert body["params"]["path"] == missing.as_posix()
    assert not missing.exists()

    def full(*_: object) -> None:
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(projects_api, "unpack_project", full)
    body = check_error(unpack(client, auth, archive, tmp_path), 422, "PROJECT_PATH_NOT_WRITABLE")
    assert "No space left" in body["params"]["detail"]


def test_unpack_names_an_archive_that_cannot_be_read(
    client: TestClient, auth: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    archive = tmp_path / "a.vcz"
    archive.write_bytes(b"no zip")
    real: Any = Path.open

    def locked(self: Path, *args: Any, **kwargs: Any) -> Any:
        if self == archive:
            raise PermissionError(13, "Permission denied")
        return real(self, *args, **kwargs)

    monkeypatch.setattr(Path, "open", locked)
    body = check_error(unpack(client, auth, archive, tmp_path), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.archive_path"
    assert [p.name for p in tmp_path.iterdir()] == ["a.vcz"]
