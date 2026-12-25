# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_damaged_dataset.py
"""A stored dataset with missing or damaged files ends in ``DATASET_DAMAGED``, which names it, and
leaves the other datasets usable (DATA_MODEL.md §2.5, §6.2, §7)."""

from __future__ import annotations

import io
import json
import os
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import vibechem_engine.api.runs as runs_module
from vibechem_engine.project.datasets import DatasetDamaged, load_dataset

from .test_datasets import Project, check_error, metadata_table
from .test_exports import _wait_export  # pyright: ignore[reportPrivateUsage]
from .test_pipelines import Pipelines, _set, edges, node  # pyright: ignore[reportPrivateUsage]
from .test_runs import Executor, finished, started

NAME = "Gasoline NIR"


def _state(change: Callable[[dict[str, Any]], object]) -> Callable[[Path], None]:
    def damage(folder: Path) -> None:
        file = folder / "state.json"
        doc = json.loads(file.read_text(encoding="utf-8"))
        change(doc["values"])
        file.write_text(json.dumps(doc), encoding="utf-8")

    return damage


def _array(name: str, change: Callable[[Any], Any]) -> Callable[[Path], None]:
    def damage(folder: Path) -> None:
        names = json.loads((folder / "state.json").read_text(encoding="utf-8"))["arrays"]
        file = folder / "arrays" / f"{names.index(name)}.npy"
        np.save(file, change(np.load(file)))

    return damage


def _huge(folder: Path) -> None:
    """X says it has more numbers than fit in the memory."""
    file = io.BytesIO()
    header = {"descr": "<f8", "fortran_order": False, "shape": (60, 10**13)}
    np.lib.format.write_array_header_1_0(file, header)
    (folder / "arrays" / "0.npy").write_bytes(file.getvalue() + bytes(96))


def _cut(file: str) -> Callable[[Path], None]:
    def damage(folder: Path) -> None:
        (folder / file).write_bytes((folder / file).read_bytes()[:200])

    return damage


UNREADABLE_STATE: dict[str, Callable[[Path], object]] = {
    "state cut off": _cut("state.json"),
    "state gone": lambda folder: (folder / "state.json").unlink(),
    "folder gone": shutil.rmtree,
    "state no object": lambda folder: (folder / "state.json").write_bytes(b"[]"),
    "state not utf-8": lambda folder: (folder / "state.json").write_bytes(b"\xff\xfe\x00"),
    "state nested": lambda folder: (folder / "state.json").write_bytes(b"[" * 200_000),
}
DAMAGED_STATE: dict[str, Callable[[Path], object]] = {
    "no unit": _state(lambda v: v.pop("signal_unit")),
    "no axis": _state(lambda v: v.pop("axis")),
    "axis no object": _state(lambda v: v.update(axis=3)),
    "outputs no list": _state(lambda v: v.update(outputs=5)),
    "no result key": _state(lambda v: v.pop("result_key")),
    "another output": _state(lambda v: v["outputs"].append({**v["outputs"][0], "port_id": "nir"})),
}
DAMAGED_ARRAYS: dict[str, Callable[[Path], object]] = {
    "array cut off": _cut("arrays/0.npy"),
    "array gone": lambda folder: (folder / "arrays" / "0.npy").unlink(),
    "array empty": lambda folder: (folder / "arrays" / "0.npy").write_bytes(b""),
    "array huge": _huge,
    "X too short": _array("X", lambda x: x[:-1]),
    "X no matrix": _array("X", lambda x: x[0, 0]),
    "X of text": _array("X", lambda x: x.astype(str)),
    "axis too long": _array("axis", lambda x: np.append(x, x[-1] + 1)),
    "ids too short": _array("sample_ids", lambda x: x[:-1]),
    "ids of numbers": _array("sample_ids", lambda x: np.arange(len(x))),
    "y too short": _array("y", lambda x: x[:-1]),
}
DAMAGES = UNREADABLE_STATE | DAMAGED_STATE | DAMAGED_ARRAYS


@pytest.fixture(autouse=True)
def executor(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(runs_module, "make_executor", Executor)
    Executor.submitted, Executor.gate = 0, None


@pytest.fixture
def project(client: Any, auth: dict[str, str], tmp_path: Path) -> Project:
    return Project(client, auth, tmp_path / "gas.vibechem")


def _imported(project: Project) -> str:
    return str(project.import_csv(y=["octane"]).json()["dataset_id"])


def _get(project: Project, url: str) -> Any:
    return project.client.get(f"{project.url}{url}", headers=project.auth)


def _export(project: Project, dataset_id: str, to: Path) -> dict[str, Any]:
    body = {"kind": "data", "format": "csv", "output_path": str(to),
            "options": {"dataset_id": dataset_id}}  # fmt: skip
    response = project.client.post(f"{project.url}/exports", json=body, headers=project.auth)
    assert response.status_code == 202, response.text
    return _wait_export(project, response.json()["export_id"])


def _pipeline(project: Project, dataset_id: str) -> dict[str, Any]:
    nodes = [node("nd_src", "data.dataset", {"dataset_id": dataset_id}), node("nd_snv", "preprocess.snv")]  # fmt: skip
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, edges("src.spectra -> snv.spectra"))
    doc: dict[str, Any] = _get(project, f"/pipelines/{pipeline_id}").json()
    return doc


@pytest.mark.parametrize("damage", DAMAGES)
def test_loading_names_the_damaged_dataset(project: Project, damage: str) -> None:
    dataset_id = _imported(project)
    DAMAGES[damage](project.folder / "data" / dataset_id)
    with pytest.raises(DatasetDamaged) as info:
        load_dataset(project.folder, dataset_id)
    assert info.value.code == "DATASET_DAMAGED"
    name = dataset_id if damage in UNREADABLE_STATE else NAME
    assert (info.value.params["dataset_id"], info.value.params["name"]) == (dataset_id, name)
    assert info.value.params["detail"]


@pytest.mark.parametrize("damage", DAMAGES)
def test_a_run_of_a_damaged_dataset_fails_with_its_name(
    project: Project, damage: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    dataset_id = _imported(project)
    doc = _pipeline(project, dataset_id)
    DAMAGES[damage](project.folder / "data" / dataset_id)
    failures: list[BaseException | None] = []
    fail = runs_module.Runs.fail

    def noted(self: Any, run: Any, message: str, cause: BaseException | None = None) -> None:
        failures.append(cause)
        fail(self, run, message, cause)

    monkeypatch.setattr(runs_module.Runs, "fail", noted)
    assert finished(project, started(project, doc))["status"] == "failed"
    [cause] = failures
    assert isinstance(cause, DatasetDamaged)
    assert cause.params["dataset_id"] == dataset_id


@pytest.mark.parametrize("damage", [*UNREADABLE_STATE, *DAMAGED_STATE])
def test_the_other_datasets_stay_usable(project: Project, tmp_path: Path, damage: str) -> None:
    broken, whole = _imported(project), _imported(project)
    DAMAGES[damage](project.folder / "data" / broken)
    client, auth = project.client, project.auth
    client.post(f"{project.url}/close", headers=auth)
    opened = client.post("/api/v1/projects/open", json={"path": str(project.folder)}, headers=auth)
    assert opened.status_code == 200, opened.text
    assert opened.json()["datasets"] == [broken, whole]

    body = _get(project, "/datasets").json()
    listed = [d["dataset_id"] for d in body["datasets"]]
    own = damage in ("no unit", "no axis", "axis no object", "outputs no list", "no result key")
    assert listed == ([whole] if own or damage in UNREADABLE_STATE else [broken, whole])
    # what is left out of ``datasets`` is named, so the user can delete it
    name = broken if damage in UNREADABLE_STATE else NAME
    missing = [] if broken in listed else [{"dataset_id": broken, "name": name}]
    assert body["damaged"] == missing
    assert _get(project, f"/datasets/{whole}").status_code == 200
    if listed == [whole]:
        body = check_error(_get(project, f"/datasets/{broken}"), 422, "DATASET_DAMAGED")
        assert body["params"]["dataset_id"] == broken
    assert _export(project, whole, tmp_path / "whole.csv")["status"] == "succeeded"
    assert finished(project, started(project, _pipeline(project, whole)))["status"] == "succeeded"

    gone = client.delete(f"{project.url}/datasets/{broken}", headers=auth)
    assert gone.status_code == 204
    assert _get(project, "").json()["datasets"] == [whole]
    assert _get(project, "/datasets").json()["damaged"] == []


@pytest.mark.parametrize("damage", ["state cut off", "no axis", "outputs no list", "X too short"])
def test_every_other_route_names_the_damaged_dataset(
    project: Project, tmp_path: Path, damage: str
) -> None:
    dataset_id = _imported(project)
    pipeline_id = _pipeline(project, dataset_id)["pipeline_id"]
    DAMAGES[damage](project.folder / "data" / dataset_id)
    at = f"/pipelines/{pipeline_id}"
    client, url, auth = project.client, project.url, project.auth

    error = _export(project, dataset_id, tmp_path / "d.csv")["error"]
    assert (error["code"], error["message_key"]) == ("DATASET_DAMAGED", "errors.dataset.damaged")
    merged = project.merge(dataset_id, metadata_table(tmp_path, [("1", "JP", "a")]))
    assert check_error(merged, 422, "DATASET_DAMAGED")["params"]["dataset_id"] == dataset_id
    shown = client.post(f"{url}{at}/nodes/nd_snv/preview", json={}, headers=auth)
    check_error(shown, 422, "DATASET_DAMAGED")
    # drawing goes on: the pipeline and its checks do not need the numbers
    assert _get(project, at).status_code == 200
    assert client.post(f"{url}{at}/validate", headers=auth).status_code == 200


def test_delete_goes_on_after_a_file_that_is_in_use(
    project: Project, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    dataset_id = _imported(project)
    folder = project.folder / "data" / dataset_id
    remove = os.unlink

    def locked(path: Any, **options: Any) -> None:
        if Path(path).name == "0.npy":
            raise PermissionError(13, "in use", str(path))
        remove(path, **options)

    monkeypatch.setattr(os, "unlink", locked)
    with caplog.at_level("WARNING"):
        gone = project.client.delete(f"{project.url}/datasets/{dataset_id}", headers=project.auth)
    assert gone.status_code == 204
    assert [file.name for file in folder.rglob("*") if file.is_file()] == ["0.npy"]
    assert any("could not remove" in record.message for record in caplog.records)


def test_a_result_of_a_dataset_without_its_date_is_damaged(project: Project) -> None:
    dataset = project.import_csv(y=["octane"]).json()
    _state(lambda v: v.pop("created_at"))(project.folder / "data" / dataset["dataset_id"])
    error = check_error(_get(project, f"/results/{dataset['result_key']}"), 422, "DATASET_DAMAGED")
    assert error["params"]["dataset_id"] == dataset["dataset_id"]


def test_the_same_data_imported_again_is_read_when_the_first_copy_is_damaged(
    project: Project,
) -> None:
    first, second = (project.import_csv(y=["octane"]).json() for _ in range(2))
    assert first["result_key"] == second["result_key"]
    _state(lambda v: v.pop("axis"))(project.folder / "data" / first["dataset_id"])
    assert _get(project, f"/results/{second['result_key']}").status_code == 200
