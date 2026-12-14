# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_exports_data.py
"""Data exports: a dataset or a node's table to CSV and Excel (DATA_MODEL.md §2.9, T6.03b)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pytest

from vibechem_core.io import read_table
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine.project.datasets import load_dataset

from . import test_runs
from .test_datasets import Project, check_error, roles
from .test_exports import _wait_export  # pyright: ignore[reportPrivateUsage]

executor, project, pipeline = test_runs.executor, test_runs.project, test_runs.pipeline


def export(proj: Project, fmt: str, out: Path, **options: Any) -> Any:
    body = {"kind": "data", "format": fmt, "output_path": str(out), "options": options}
    return proj.client.post(f"{proj.url}/exports", json=body, headers=proj.auth)


def exported(proj: Project, fmt: str, out: Path, **options: Any) -> Path:
    response = export(proj, fmt, out, **options)
    assert response.status_code == 202, response.text
    done = _wait_export(proj, response.json()["export_id"])
    assert done["status"] == "succeeded", done
    assert done["error"] is None
    return out


@pytest.mark.parametrize(("fmt", "name"), [("csv", "data.csv"), ("xlsx", "data.xlsx")])
def test_a_dataset_exports_and_reads_back_the_same_values(
    client: Any, auth: dict[str, str], tmp_path: Path, fmt: str, name: str
) -> None:
    proj = Project(client, auth, tmp_path / "export.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    out = exported(proj, fmt, tmp_path / name, dataset_id=dataset_id)

    table = read_table(out)
    names = list(table.columns)
    assert names[:2] == ["sample_id", "octane"]
    assert names[-1] == "row_index"
    reference = load_reference_dataset("gasoline_nir")
    assert table.n_rows == 60
    np.testing.assert_array_equal(
        table.columns["sample_id"], np.array([str(i) for i in range(1, 61)])
    )
    np.testing.assert_array_equal(table.columns["octane"], reference.target)
    np.testing.assert_array_equal(table.columns["row_index"], np.arange(60))
    axis_names = names[2:-1]
    assert [float(n) for n in axis_names] == reference.axis.tolist()
    for j, axis_name in enumerate(axis_names):
        np.testing.assert_array_equal(table.columns[axis_name], reference.spectra[:, j])


def test_a_node_table_exports_its_own_columns(project: Project, pipeline: dict[str, Any]) -> None:
    run_id = test_runs.started(project, pipeline)
    assert test_runs.finished(project, run_id)["status"] == "succeeded"
    response = project.client.get(
        f"{project.url}/pipelines/{pipeline['pipeline_id']}/nodes/nd_pls/outputs",
        headers=project.auth,
    )
    ports = {p["port_type"]: p["result_key"] for p in response.json()["outputs"]}
    key = ports["Table"]

    out = exported(project, "csv", project.folder.parent / "predictions.csv", result_key=key)
    summary = project.client.get(f"{project.url}/results/{key}", headers=project.auth).json()
    expected = [column["name"] for column in summary["content"]["columns"]]
    table = read_table(out)
    assert list(table.columns) == expected
    assert table.n_rows == 60


def test_a_model_result_has_no_table_to_export(project: Project, pipeline: dict[str, Any]) -> None:
    run_id = test_runs.started(project, pipeline)
    assert test_runs.finished(project, run_id)["status"] == "succeeded"
    response = project.client.get(
        f"{project.url}/pipelines/{pipeline['pipeline_id']}/nodes/nd_pls/outputs",
        headers=project.auth,
    )
    ports = {p["port_type"]: p["result_key"] for p in response.json()["outputs"]}
    body = check_error(
        export(project, "csv", project.folder.parent / "m.csv", result_key=ports["Model"]),
        422,
        "REQUEST_INVALID",
    )
    assert body["params"]["errors"][0]["location"] == "body.options.result_key"


def test_data_export_refuses_bad_sources_formats_and_paths(project: Project) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    out = project.folder.parent / "x.csv"
    for options in ({}, {"dataset_id": dataset_id, "result_key": "res_0"}):
        body = check_error(export(project, "csv", out, **options), 422, "REQUEST_INVALID")
        assert body["params"]["errors"][0]["location"] == "body.options"
    check_error(export(project, "csv", out, dataset_id="ds_0"), 404, "DATASET_NOT_FOUND")
    check_error(export(project, "csv", out, result_key="res_0"), 404, "RESULT_NOT_FOUND")
    body = check_error(export(project, "csv", out, dataset_id=5), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.options.dataset_id"
    body = check_error(export(project, "pdf", project.folder.parent / "x.pdf", dataset_id=dataset_id),
                       422, "EXPORT_FORMAT_UNAVAILABLE")  # fmt: skip
    assert body["code"] == "EXPORT_FORMAT_UNAVAILABLE"
    body = check_error(export(project, "csv", project.folder / "x.csv", dataset_id=dataset_id),
                       422, "REQUEST_INVALID")  # fmt: skip
    assert body["params"]["errors"][0]["location"] == "body.output_path"
    body = check_error(export(project, "xlsx", out, dataset_id=dataset_id), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.output_path"


JCAMP = """##TITLE={title}
##JCAMP-DX=4.24
##DATA TYPE=INFRARED SPECTRUM
##XUNITS=1/CM
##YUNITS=ABSORBANCE
##XFACTOR=1.0
##YFACTOR=1.0
##FIRSTX={first}
##LASTX={last}
##DELTAX=2
##NPOINTS=3
##XYDATA=(X++(Y..Y))
{first} {a} {b} {c}
##END=
"""


def test_several_spectral_files_import_as_one_dataset_with_a_file_name_column(
    project: Project, tmp_path: Path
) -> None:
    first = tmp_path / "first.jdx"
    first.write_text(JCAMP.format(title="first", first=1000, last=1004, a=0.1, b=0.2, c=0.3),
                     encoding="utf-8")  # fmt: skip
    second = tmp_path / "second.jdx"
    second.write_text(JCAMP.format(title="second", first=1000, last=1004, a=0.4, b=0.5, c=0.6),
                      encoding="utf-8")  # fmt: skip
    inspected = project.inspect(first, second).json()
    assert inspected["n_rows"] == 2
    assert inspected["columns"][0] == "source_file"
    assert "title" in inspected["columns"]
    axes = [float(c) for c in inspected["columns"] if c not in ("source_file", "title")]
    assert axes == [1000, 1002, 1004]
    assert inspected["needs_interpolation"] is False  # one shared axis
    # one file is one spectrum: its file name is the suggested sample ID (T1.06b)
    assert inspected["suggested_roles"]["sample_id"] == "source_file"

    response = project.commit(
        inspected["import_id"],
        roles(inspected, sample_id=None, metadata=["source_file", "title"]),
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["n_samples"] == 2
    assert body["n_variables"] == 3
    data = load_dataset(project.folder, body["dataset_id"])
    assert data.sample_ids == ("s1", "s2")
    assert data.metadata is not None
    assert data.metadata["source_file"].tolist() == ["first.jdx", "second.jdx"]
    np.testing.assert_array_equal(data.X, [[0.1, 0.2, 0.3], [0.4, 0.5, 0.6]])
