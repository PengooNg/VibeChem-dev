# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_exports.py
"""Project ``.vcz`` export routes (DATA_MODEL.md §2.9, §3; TASKS.md T4.09b)."""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path
from typing import Any, Literal

import numpy as np
import pytest

import vibechem_engine.api.exports as exports_module
import vibechem_engine.formats.archive as archive_module
from vibechem_core.data import Results
from vibechem_core.errors import message_key
from vibechem_engine.api.events import EventHub
from vibechem_engine.api.results import data_columns
from vibechem_engine.errors import ApiError
from vibechem_engine.project import SUBFOLDERS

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
    # a folder an older version left behind: today's cache is outside the project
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


def _export(proj: Project, output_path: Path, **options: Any) -> Any:
    body = {"kind": "project", "format": "vcz", "output_path": str(output_path), "options": options}
    return proj.client.post(f"{proj.url}/exports", json=body, headers=proj.auth)


def test_export_path_inside_the_project_folder_is_refused(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    # R103 (b): an archive written into the project could replace project.json
    proj = Project(client, auth, tmp_path / "self.vibechem")
    for inside in (proj.folder / "backup.vcz", proj.folder / "project.json", proj.folder):
        body = check_error(_export(proj, inside), 422, "REQUEST_INVALID")
        assert body["params"]["errors"][0]["location"] == "body.output_path"
    assert not (proj.folder / "backup.vcz").exists()


@pytest.mark.parametrize("value", ["false", 0, None, "yes"])
def test_include_cache_must_be_a_boolean(
    client: Any, auth: dict[str, str], tmp_path: Path, value: object
) -> None:
    # R103 (c): bool("false") is True, so a string used to include the cache
    proj = Project(client, auth, tmp_path / "opt.vibechem")
    body = check_error(
        _export(proj, tmp_path / "o.vcz", include_cache=value), 422, "REQUEST_INVALID"
    )
    assert body["params"]["errors"][0]["location"] == "body.options.include_cache"


def test_an_unreadable_folder_fails_the_export(
    client: Any, auth: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # R103 (a): os.walk used to skip a folder it could not list and report success
    proj = Project(client, auth, tmp_path / "locked.vibechem")
    locked = proj.folder / "data" / "locked"
    locked.mkdir(parents=True)
    real_scandir = os.scandir

    def scandir(path: Any = ".") -> Any:
        if Path(path) == locked:
            raise PermissionError(13, "Permission denied", str(path))
        return real_scandir(path)

    monkeypatch.setattr(os, "scandir", scandir)
    out = tmp_path / "locked.vcz"
    res = _export(proj, out)
    assert res.status_code == 202
    done = _wait_export(proj, res.json()["export_id"])
    assert done["status"] == "failed"
    assert done["error"]["code"] == "PROJECT_PATH_NOT_WRITABLE"
    assert Path(done["error"]["params"]["path"]) == locked.resolve()
    assert not out.exists()


def test_an_unexpected_export_error_has_the_internal_message_key(
    client: Any, auth: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # R103 (g): the key comes from message_key(code), not a hand-written string
    def boom(*_: object, **__: object) -> None:
        raise RuntimeError("bug")

    monkeypatch.setattr(exports_module, "_write_project_vcz", boom)
    proj = Project(client, auth, tmp_path / "bug.vibechem")
    done = _wait_export(proj, _export(proj, tmp_path / "bug.vcz").json()["export_id"])
    assert done["status"] == "failed"
    assert done["error"]["code"] == "ENGINE_INTERNAL_ERROR"
    assert done["error"]["message_key"] == message_key("ENGINE_INTERNAL_ERROR")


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


def test_data_export_accepts_uppercase_suffix_and_isolates_projects(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj_a = Project(client, auth, tmp_path / "a.vibechem")
    ds_id = proj_a.import_csv().json()["dataset_id"]

    # Uppercase .CSV suffix is accepted on Windows/macOS.
    out_csv = tmp_path / "UPPER.CSV"
    res = client.post(
        f"{proj_a.url}/exports",
        json={
            "kind": "data",
            "format": "csv",
            "output_path": str(out_csv),
            "options": {"dataset_id": ds_id, "result_key": None},
        },
        headers=auth,
    )
    assert res.status_code == 202
    done = _wait_export(proj_a, res.json()["export_id"])
    assert done["status"] == "succeeded"
    assert out_csv.is_file()

    # Cross-project result_key isolation: project B cannot export project A's result_key.
    created = client.post(f"{proj_a.url}/pipelines", json={"name": "p"}, headers=auth).json()
    ppl = client.put(
        f"{proj_a.url}/pipelines/{created['pipeline_id']}",
        json={
            **created,
            "nodes": [
                {
                    "node_id": "nd_in",
                    "block_id": "data.dataset",
                    "block_version": "1.0.0",
                    "params": {"dataset_id": ds_id},
                    "position": {"x": 0.0, "y": 0.0},
                    "label": None,
                },
                {
                    "node_id": "nd_snv",
                    "block_id": "preprocess.snv",
                    "block_version": "1.0.0",
                    "params": {},
                    "position": {"x": 100.0, "y": 0.0},
                    "label": None,
                },
            ],
            "edges": [
                {
                    "edge_id": "eg_1",
                    "from_node": "nd_in",
                    "from_port": "spectra",
                    "to_node": "nd_snv",
                    "to_port": "spectra",
                },
            ],
        },
        headers={**auth, "If-Match": str(created["revision"])},
    ).json()
    run = client.post(
        f"{proj_a.url}/runs",
        json={"pipeline_id": ppl["pipeline_id"], "revision": ppl["revision"]},
        headers=auth,
    ).json()
    st: dict[str, Any] = {}
    for _ in range(200):
        st = client.get(f"{proj_a.url}/runs/{run['run_id']}", headers=auth).json()
        if st["status"] in ("succeeded", "failed", "cancelled"):
            break
        time.sleep(0.02)
    assert st["status"] == "succeeded"
    node_res = client.get(
        f"{proj_a.url}/pipelines/{ppl['pipeline_id']}/nodes/nd_snv/outputs", headers=auth
    ).json()
    res_key = node_res["outputs"][0]["result_key"]

    assert client.post(f"{proj_a.url}/close", headers=auth).status_code == 204
    proj_b = Project(client, auth, tmp_path / "b.vibechem")
    stolen = client.post(
        f"{proj_b.url}/exports",
        json={
            "kind": "data",
            "format": "csv",
            "output_path": str(tmp_path / "stolen.csv"),
            "options": {"dataset_id": None, "result_key": res_key},
        },
        headers=auth,
    )
    check_error(stolen, 404, "RESULT_NOT_FOUND")


def _link(link: Path, target: Path) -> None:
    if os.name == "nt" and target.is_dir():  # a junction needs no administrator rights
        subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link), str(target)], check=True, capture_output=True
        )
        return
    try:
        link.symlink_to(target, target_is_directory=target.is_dir())
    except OSError:
        pytest.skip("this user cannot create file links")


@pytest.mark.parametrize("folder", [True, False], ids=["folder", "file"])
def test_linked_entries_are_left_out_with_a_warning(
    client: Any, auth: dict[str, str], tmp_path: Path, folder: bool
) -> None:
    """U14 / R144 (d): the archive holds no linked file, and the finished export says which."""
    proj = Project(client, auth, tmp_path / "linked.vibechem")
    secret = tmp_path / "outside" / "secret.txt"
    secret.parent.mkdir()
    secret.write_text("private", encoding="utf-8")
    _link(proj.folder / "data" / "elsewhere", secret.parent if folder else secret)
    out = tmp_path / "linked.vcz"
    done = _wait_export(proj, _export(proj, out).json()["export_id"])
    assert done["status"] == "succeeded"
    assert done["preflight"] == {
        "warnings": ["LINKED_FILES_SKIPPED"],
        "warning_details": [
            {"code": "LINKED_FILES_SKIPPED", "value": "data/elsewhere", "limit": None}
        ],
    }
    with zipfile.ZipFile(out) as zf:
        assert not [name for name in zf.namelist() if "elsewhere" in name]


def test_an_export_without_links_has_no_warning(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "plain.vibechem")
    done = _wait_export(proj, _export(proj, tmp_path / "plain.vcz").json()["export_id"])
    assert done["preflight"] is None


def test_a_mistyped_export_folder_is_not_created(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "typo.vibechem")
    out = tmp_path / "Dokuments" / "typo.vcz"
    done = _wait_export(proj, _export(proj, out).json()["export_id"])
    assert (done["status"], done["error"]["code"]) == ("failed", "PROJECT_PATH_NOT_WRITABLE")
    assert not out.parent.exists()


def test_a_project_no_archive_can_hold_is_refused(
    client: Any, auth: dict[str, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # the limits of opening a copy (§6.6): an export over them could never be opened again
    proj = Project(client, auth, tmp_path / "big.vibechem")
    (proj.folder / "reports" / "old" / "2026").mkdir(parents=True)
    (proj.folder / "reports" / "old" / "2026" / "a.html").write_bytes(b"x" * 1000)
    files = [f for f in proj.folder.rglob("*") if f.is_file()]
    folders = [f for f in proj.folder.rglob("*") if f.is_dir()]
    entries, size = len(files) + len(folders), sum(f.stat().st_size for f in files)
    out = tmp_path / "big.vcz"

    def export(max_entries: int, max_bytes: int) -> dict[str, Any]:
        monkeypatch.setattr(archive_module, "MAX_ARCHIVE_ENTRIES", max_entries)
        monkeypatch.setattr(archive_module, "MAX_ARCHIVE_BYTES", max_bytes)
        return _wait_export(proj, _export(proj, out).json()["export_id"])

    for limits in ((entries - 1, size), (entries, size - 1)):
        done = export(*limits)
        assert done["status"] == "failed", limits
        error = done["error"]
        assert (error["status"], error["code"]) == (422, "EXPORT_TOO_LARGE")
        assert error["message_key"] == "errors.export.too_large"
        assert error["params"] == {
            "entries": entries, "max_entries": limits[0],
            "gigabytes": round(size / 1024**3, 1), "max_gigabytes": round(limits[1] / 1024**3, 1),
        }  # fmt: skip
        assert not [f for f in tmp_path.iterdir() if f.suffix in (".vcz", ".tmp")]

    assert export(entries, size)["status"] == "succeeded"  # exactly at both limits: it opens again
    copy = tmp_path / "copy"
    copy.mkdir()
    archive_module.unpack_project(out, copy, SUBFOLDERS)
    assert (copy / "reports" / "old" / "2026" / "a.html").is_file()


def test_files_of_the_system_stay_out_of_the_archive(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    # the reader refuses "Icon\r", which macOS makes for a custom folder icon (audit 2, R11)
    proj = Project(client, auth, tmp_path / "mac.vibechem")
    junk: list[str] = [
        ".DS_Store",
        "Thumbs.db",
        "Desktop.ini",
        *(["Icon\r"] if os.name != "nt" else []),
    ]
    for folder in (proj.folder, proj.folder / "reports"):
        for name in junk:
            (folder / name).write_bytes(b"x")
    out = tmp_path / "mac.vcz"
    done = _wait_export(proj, _export(proj, out).json()["export_id"])
    assert (done["status"], done["preflight"]) == ("succeeded", None)
    with zipfile.ZipFile(out) as zf:
        assert zf.namelist() == ["project.json"]
    assert exports_module.is_system_file("Icon\r")


@pytest.mark.skipif(sys.platform == "darwin", reason="its file system joins the two names")
def test_an_export_names_a_file_that_no_copy_can_hold(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "odd.vibechem")
    reports = proj.folder / "reports"
    # one name in two Unicode forms (one file on macOS), or a character Windows does not allow
    names = ["\u00e9.html", "e\u0301.html"] if os.name == "nt" else ["a?.html"]
    for name in names:
        (reports / name).write_bytes(b"x")
    out = tmp_path / "odd.vcz"
    done = _wait_export(proj, _export(proj, out).json()["export_id"])
    assert done["status"] == "failed"
    assert (done["error"]["status"], done["error"]["code"]) == (422, "EXPORT_FILE_NAME_INVALID")
    assert done["error"]["params"]["file"] in [f"reports/{name}" for name in names]
    assert not [f for f in tmp_path.iterdir() if f.suffix in (".vcz", ".tmp")]

    (reports / names[0]).unlink()
    if os.name == "nt":
        assert _wait_export(proj, _export(proj, out).json()["export_id"])["status"] == "succeeded"


def test_an_export_without_project_json_does_not_blame_a_file_name(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "gone.vibechem")
    (proj.folder / "project.json").unlink()
    done = _wait_export(proj, _export(proj, tmp_path / "gone.vcz").json()["export_id"])
    assert done["status"] == "failed"
    assert (done["error"]["status"], done["error"]["code"]) == (422, "PROJECT_FILE_INVALID")
    assert done["error"]["params"] == {"reason": "entry", "entry": "project.json"}
    assert not [f for f in tmp_path.iterdir() if f.suffix in (".vcz", ".tmp")]


# --- R144: bounded export list, typed table errors --------------------------------------------


def _finish(exports: exports_module.Exports, export_id: str) -> dict[str, Any]:
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        job = exports.get("prj", export_id)
        if job["status"] in ("succeeded", "failed"):
            return job
        time.sleep(0.002)
    raise AssertionError(f"export {export_id} did not finish")


def test_old_finished_exports_are_forgotten_and_running_ones_are_not(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(exports_module, "MAX_FINISHED", 3)
    exports = exports_module.Exports(EventHub())
    go = threading.Event()

    def slow() -> None:
        assert go.wait(10)

    running = exports.start("prj", tmp_path / "slow", slow)["export_id"]
    done: list[str] = []
    for i in range(6):
        done.append(exports.start("prj", tmp_path / str(i), lambda: None)["export_id"])
        _finish(exports, done[-1])

    assert exports.get("prj", running)["status"] in ("queued", "running")  # the oldest of all
    for old in done[:3]:
        with pytest.raises(ApiError) as raised:
            exports.get("prj", old)
        assert raised.value.status == 404
    assert [exports.get("prj", new)["status"] for new in done[3:]] == ["succeeded"] * 3
    go.set()
    assert _finish(exports, running)["status"] == "succeeded"  # it has just finished: kept
    assert len(exports._jobs) == 3  # pyright: ignore[reportPrivateUsage]


@pytest.mark.parametrize(
    ("columns", "fmt", "detail"),
    [
        ([("a", np.arange(2)), ("a", np.arange(2))], "csv", "Duplicate column names"),
        ([("a", np.array(["x\x01"]))], "xlsx", "cannot be used in worksheets"),
        ([(str(i), np.arange(1)) for i in range(16_385)], "xlsx", "at most 16,384 columns"),
    ],
    ids=["duplicate-names", "control-character", "too-wide"],
)
def test_a_table_the_file_cannot_hold_is_a_coded_error(
    columns: Any, fmt: Literal["csv", "xlsx"], detail: str, tmp_path: Path
) -> None:
    exports = exports_module.Exports(EventHub())
    out = tmp_path / f"t.{fmt}"

    def write() -> None:
        exports_module._write_columns(out, columns, fmt)  # pyright: ignore[reportPrivateUsage]

    job = _finish(exports, exports.start("prj", out, write)["export_id"])
    assert job["status"] == "failed"
    assert (job["error"]["status"], job["error"]["code"]) == (422, "REQUEST_INVALID")
    assert detail in job["error"]["params"]["detail"]
    assert list(tmp_path.iterdir()) == []  # no half-written file


def test_a_result_without_a_table_is_a_coded_error(tmp_path: Path) -> None:
    exports = exports_module.Exports(EventHub())

    def write() -> None:
        data_columns(Results(kind="statistics", metrics={}), None)

    job = _finish(exports, exports.start("prj", tmp_path / "r.csv", write)["export_id"])
    assert (job["error"]["status"], job["error"]["code"]) == (422, "REQUEST_INVALID")
    assert "no predictions table" in job["error"]["params"]["detail"]
