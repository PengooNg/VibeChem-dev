# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_exports.py
"""Project ``.vcz`` export routes (DATA_MODEL.md §2.9, §3; TASKS.md T4.09b)."""

from __future__ import annotations

import time
import zipfile
from pathlib import Path
from typing import Any

from .test_datasets import Project, check_error


def _wait_export(project: Project, export_id: str, timeout_s: float = 5.0) -> dict[str, Any]:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        res = project.client.get(f"{project.url}/exports/{export_id}", headers=project.auth)
        assert res.status_code == 200
        body: dict[str, Any] = res.json()
        if body["status"] in ("succeeded", "failed"):
            return body
        time.sleep(0.02)
    raise AssertionError(f"export {export_id} did not finish within {timeout_s}s")


def test_export_project_vcz_excludes_cache_by_default_and_includes_when_asked(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "demo.vibechem")
    cache_file = proj.folder / "cache" / "entry.bin"
    cache_file.parent.mkdir(parents=True, exist_ok=True)
    cache_file.write_bytes(b"cached")

    out_no_cache = tmp_path / "out_no_cache.vcz"
    res = client.post(
        f"{proj.url}/exports",
        json={
            "kind": "project",
            "format": "vcz",
            "output_path": str(out_no_cache),
            "options": {"include_cache": False},
        },
        headers=auth,
    )
    assert res.status_code == 202
    export_id = res.json()["export_id"]
    done = _wait_export(proj, export_id)
    assert done["status"] == "succeeded"
    assert done["error"] is None
    assert out_no_cache.is_file()

    with zipfile.ZipFile(out_no_cache, "r") as zf:
        names = set(zf.namelist())
    assert "project.json" in names
    assert "cache/entry.bin" not in names

    # With include_cache=True, cache/ is archived too.
    out_with_cache = tmp_path / "out_with_cache.vcz"
    res2 = client.post(
        f"{proj.url}/exports",
        json={
            "kind": "project",
            "format": "vcz",
            "output_path": str(out_with_cache),
            "options": {"include_cache": True},
        },
        headers=auth,
    )
    assert res2.status_code == 202
    done2 = _wait_export(proj, res2.json()["export_id"])
    assert done2["status"] == "succeeded"
    with zipfile.ZipFile(out_with_cache, "r") as zf:
        assert "cache/entry.bin" in set(zf.namelist())


def test_export_project_vcz_inside_project_dir_does_not_include_itself(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "self.vibechem")
    out_inside = proj.folder / "backup.vcz"
    res = client.post(
        f"{proj.url}/exports",
        json={"kind": "project", "format": "vcz", "output_path": str(out_inside)},
        headers=auth,
    )
    assert res.status_code == 202
    done = _wait_export(proj, res.json()["export_id"])
    assert done["status"] == "succeeded"
    with zipfile.ZipFile(out_inside, "r") as zf:
        assert "backup.vcz" not in set(zf.namelist())


def test_export_refuses_unavailable_format_and_unknown_export_id(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "err.vibechem")
    bad = client.post(
        f"{proj.url}/exports",
        json={"kind": "report", "format": "pdf", "output_path": str(tmp_path / "r.pdf")},
        headers=auth,
    )
    check_error(bad, 422, "EXPORT_FORMAT_UNAVAILABLE")

    missing = client.get(f"{proj.url}/exports/exp_nonexistent", headers=auth)
    check_error(missing, 404, "REQUEST_INVALID")
