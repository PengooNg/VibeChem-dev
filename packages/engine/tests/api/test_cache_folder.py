# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_cache_folder.py
"""The result cache is in the user's cache folder, not in the project (ADR-006)."""

from __future__ import annotations

import sys
import zipfile
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from vibechem_engine.project import cache_dir

from .test_datasets import Project
from .test_exports import _export, _wait_export  # pyright: ignore[reportPrivateUsage]
from .test_results import cache_info, edited, ran


@pytest.mark.parametrize(
    ("platform", "env", "expected"),
    [
        ("win32", {"LOCALAPPDATA": "{home}/local"}, "local/VibeChem/cache/prj_1"),
        ("win32", {}, "AppData/Local/VibeChem/cache/prj_1"),
        ("darwin", {}, "Library/Caches/VibeChem/prj_1"),
        ("linux", {}, ".cache/vibechem/prj_1"),
        ("linux", {"XDG_CACHE_HOME": "{home}/xdg"}, "xdg/vibechem/prj_1"),
        ("linux", {"XDG_CACHE_HOME": "relative"}, ".cache/vibechem/prj_1"),
        ("win32", {"VIBECHEM_CACHE_DIR": "{home}/mine"}, "mine/prj_1"),
        ("linux", {"VIBECHEM_CACHE_DIR": "{home}/mine"}, "mine/prj_1"),
    ],
)
def test_cache_dir_of_each_system(
    platform: str, env: dict[str, str], expected: str, tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:  # fmt: skip
    for name in ("VIBECHEM_CACHE_DIR", "LOCALAPPDATA", "XDG_CACHE_HOME"):
        monkeypatch.delenv(name, raising=False)
    for name, value in env.items():
        monkeypatch.setenv(name, value.format(home=tmp_path))
    monkeypatch.setattr(sys, "platform", platform)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    assert cache_dir("prj_1") == tmp_path / expected
    assert not list(tmp_path.iterdir())  # naming the folder does not make it


def _files(folder: Path) -> set[str]:
    return {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file()}


def test_a_run_writes_no_result_into_the_project_and_the_cap_holds(
    client: TestClient, auth: dict[str, str], tmp_path: Path
) -> None:
    project = Project(client, auth, tmp_path / "p.vibechem")
    dataset_id = project.import_csv().json()["dataset_id"]
    response = client.post(
        f"{project.url}/pipelines",
        json={"name": "PCA", "template_id": "tpl_explore_pca", "dataset_id": dataset_id},
        headers=auth,
    )
    assert response.status_code == 201, response.text
    pipeline: dict[str, Any] = response.json()
    before = _files(project.folder)
    ran(project, pipeline)
    stored = cache_info(project)
    assert stored["entries"] > 1
    assert (cache_dir(project.id) / "entries").is_dir()
    assert _files(project.folder) == before
    assert not (project.folder / "cache").exists()

    done = _wait_export(project, _export(project, tmp_path / "p.vcz").json()["export_id"])
    assert done["status"] == "succeeded"
    with zipfile.ZipFile(tmp_path / "p.vcz") as zf:
        assert set(zf.namelist()) == before

    # a cap below one entry keeps only the newest one
    settings = client.get("/api/v1/settings", headers=auth).json()
    settings["cache_cap_bytes"] = 1
    assert client.put("/api/v1/settings", json=settings, headers=auth).status_code == 200
    ran(project, edited(project, pipeline, "nd_pca", n_components=2))
    capped = cache_info(project)
    assert (capped["cap_bytes"], capped["entries"]) == (1, 1)
    assert len(list((cache_dir(project.id) / "entries").iterdir())) == 1
