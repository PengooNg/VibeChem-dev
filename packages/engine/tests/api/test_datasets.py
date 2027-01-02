# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_datasets.py
"""Two-step import, dataset list/get/delete (DATA_MODEL.md §2.5, §6.2; R74)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from fastapi.testclient import TestClient

from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine.project.datasets import load_dataset

V1 = "/api/v1"
CSV = Path(__file__).parents[4] / "testdata" / "datasets" / "gasoline_nir.csv"


def check_error(response: Any, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status, response.text
    body: dict[str, Any] = response.json()
    assert body["code"] == code
    assert body["message_key"].startswith("errors.")
    return body


class Project:
    """An open project in a fresh folder, with helpers for the §2.5 routes."""

    def __init__(self, client: TestClient, auth: dict[str, str], folder: Path) -> None:
        self.client, self.auth, self.folder = client, auth, folder
        body = client.post(
            f"{V1}/projects", json={"path": str(folder), "name": "Gasoline"}, headers=auth
        ).json()
        self.id: str = body["project_id"]
        self.url = f"{V1}/projects/{self.id}"

    def inspect(self, *paths: Path, **extra: Any) -> Any:
        body = {"paths": [str(p) for p in paths], **extra}
        return self.client.post(f"{self.url}/imports", json=body, headers=self.auth)

    def commit(
        self, import_id: str, roles: dict[str, Any], name: str = "Gasoline NIR", **extra: Any
    ) -> Any:
        body = {"name": name, "roles": roles, "interpolate_to": None, **extra}
        return self.client.post(
            f"{self.url}/imports/{import_id}/commit", json=body, headers=self.auth
        )

    def import_csv(self, path: Path = CSV, **changes: Any) -> Any:
        inspected = self.inspect(path).json()
        return self.commit(inspected["import_id"], roles(inspected, **changes))

    def merge(self, dataset_id: str, table: Path, **extra: Any) -> Any:
        body = {"paths": [str(table)], "name": "Merged", **extra}
        return self.client.post(
            f"{self.url}/datasets/{dataset_id}/metadata", json=body, headers=self.auth
        )


def roles(inspected: dict[str, Any], **changes: Any) -> dict[str, Any]:
    """The suggested roles as a commit body (axis unit and signal unit confirmed)."""
    suggested = dict(inspected["suggested_roles"])
    spectral = suggested.pop("spectral_columns")
    return {
        **suggested,
        "spectral_columns": {"from": spectral["from"], "to": spectral["to"]},
        "axis_unit": spectral["axis_unit"],
        "signal_unit": "absorbance",
        **changes,
    }


@pytest.fixture
def project(client: TestClient, auth: dict[str, str], tmp_path: Path) -> Project:
    return Project(client, auth, tmp_path / "gas.vibechem")


@pytest.mark.parametrize("unit", ["ppm", "raman_cm-1", "2theta", "eV"])
def test_commit_accepts_the_axis_units_of_other_techniques(project: Project, unit: str) -> None:
    response = project.import_csv(axis_unit=unit)
    assert response.status_code == 201, response.text
    assert response.json()["axis"]["unit"] == unit


def test_inspect_previews_the_file_and_suggests_roles(project: Project) -> None:
    response = project.inspect(CSV)
    assert response.status_code == 200
    body = response.json()
    assert body["import_id"].startswith("imp_")
    assert (body["detected_format"], body["n_rows"], body["n_columns"]) == ("csv", 60, 403)
    assert len(body["preview_rows"]) == 20
    assert body["preview_rows"][0][:2] == ["1", "85.3"]  # numeric cells written back as text
    assert body["columns"][:2] == ["sample", "octane"]
    assert len(body["columns"]) == body["n_columns"]
    assert all(len(row) == len(body["columns"]) for row in body["preview_rows"])
    assert body["suggested_roles"] == {
        "sample_id": "sample", "group_id": None, "y": ["octane"], "class_label": None,
        "metadata": [],
        "spectral_columns": {"from": "900", "to": "1700", "count": 401, "axis_unit": "index"},
    }  # fmt: skip
    assert body["warnings"] == []
    assert body["needs_interpolation"] is False


def test_commit_writes_the_dataset_and_lists_it(project: Project) -> None:
    response = project.import_csv()
    assert response.status_code == 201, response.text
    ds = response.json()
    dataset_id = ds["dataset_id"]
    assert dataset_id.startswith("ds_")
    assert ds["result_key"].startswith("res_")
    assert len(ds["result_key"]) == 68
    assert {k: ds[k] for k in ("name", "n_samples", "n_variables", "signal_unit", "y_columns",
                               "class_columns", "metadata_columns", "has_groups", "n_groups",
                               "column_types")} == {
        "name": "Gasoline NIR", "n_samples": 60, "n_variables": 401, "signal_unit": "absorbance",
        "y_columns": ["octane"], "class_columns": [], "metadata_columns": [],
        "has_groups": False, "n_groups": 0, "column_types": {},
    }  # fmt: skip
    assert ds["axis"] == {"unit": "index", "min": 900.0, "max": 1700.0, "step": 2.0}
    [source] = ds["source_files"]
    assert source["path"] == CSV.as_posix()
    assert len(source["sha256"]) == 64

    url = f"{project.url}/datasets"
    assert project.client.get(f"{url}/{dataset_id}", headers=project.auth).json() == ds
    assert project.client.get(url, headers=project.auth).json() == {"datasets": [ds], "damaged": []}
    manifest = project.client.get(project.url, headers=project.auth).json()
    assert manifest["datasets"] == [dataset_id]
    saved = json.loads((project.folder / "project.json").read_text(encoding="utf-8"))
    assert saved["datasets"] == [dataset_id]

    # the stored folder rebuilds the dataset (independent values: the R reference loader)
    data = load_dataset(project.folder, dataset_id)
    reference = load_reference_dataset("gasoline_nir")
    np.testing.assert_array_equal(data.X, reference.spectra)
    np.testing.assert_array_equal(data.axis.values, reference.axis)
    assert data.y is not None
    np.testing.assert_array_equal(data.y[:, 0], reference.target)
    assert data.sample_ids[:3] == ("1", "2", "3")
    assert data.source_id == dataset_id
    assert not (project.folder / "data" / f"tmp-{dataset_id}").exists()


def test_column_types_are_kept_and_old_datasets_read_them_as_empty(
    project: Project, tmp_path: Path
) -> None:
    path = tmp_path / "typed.csv"
    path.write_text(
        "sample,site,octane,1100,1102\nS1,North,85.3,0.1,0.2\nS2,South,86.1,0.3,0.4\n",
        encoding="utf-8",
    )
    inspected = project.inspect(path).json()
    types = {"site": "categorical", "octane": "ordinal"}
    response = project.commit(
        inspected["import_id"],
        roles(inspected, metadata=["site"]),
        name="Typed",
        column_types=types,
    )
    assert response.status_code == 201, response.text
    ds = response.json()
    assert ds["column_types"] == types
    dataset_id = ds["dataset_id"]
    assert (
        project.client.get(f"{project.url}/datasets/{dataset_id}", headers=project.auth).json()
        == ds
    )
    loaded = load_dataset(project.folder, dataset_id)
    assert dict(loaded.column_types) == types
    state_file = project.folder / "data" / dataset_id / "state.json"
    assert json.loads(state_file.read_text(encoding="utf-8"))["values"]["column_types"] == types

    # a dataset written before column_types existed still loads and answers {}
    doc = json.loads(state_file.read_text(encoding="utf-8"))
    doc["values"].pop("column_types")
    state_file.write_text(json.dumps(doc), encoding="utf-8")
    old = project.client.get(f"{project.url}/datasets/{dataset_id}", headers=project.auth).json()
    assert old["column_types"] == {}
    assert dict(load_dataset(project.folder, dataset_id).column_types) == {}


def test_bad_column_types_are_request_errors(project: Project) -> None:
    inspected = project.inspect(CSV).json()
    for types, location in [
        ({"nope": "categorical"}, "body.column_types.nope"),
        ({"octane": "numeric"}, "body.column_types.octane"),
    ]:
        response = project.commit(inspected["import_id"], roles(inspected), column_types=types)
        assert response.status_code == 422, response.text
        body = response.json()
        assert body["code"] == "REQUEST_INVALID"
        assert body["params"]["errors"][0]["location"] == location
    assert project.commit(inspected["import_id"], roles(inspected)).status_code == 201


def test_the_same_data_gives_the_same_result_key(project: Project) -> None:
    first, second = project.import_csv().json(), project.import_csv().json()
    assert first["dataset_id"] != second["dataset_id"]
    assert first["result_key"] == second["result_key"]
    # same numbers, other axis unit: another dataset (a cache on the key must not mix them)
    other = project.import_csv(axis_unit="nm").json()
    assert other["result_key"] != first["result_key"]


def metadata_table(
    tmp_path: Path, rows: list[tuple[str, ...]], header: str = "sample,origin,batch"
) -> Path:
    table = tmp_path / "lab.csv"
    table.write_text("\n".join([header, *(",".join(row) for row in rows)]) + "\n", encoding="utf-8")
    return table


def test_merge_adds_metadata_by_sample_id_and_keeps_the_source(
    project: Project, tmp_path: Path
) -> None:
    source = project.import_csv().json()
    table = metadata_table(tmp_path, [("60", "FR", "A"), ("1", "DE", "B"), ("999", "XX", "C")])
    response = project.merge(
        source["dataset_id"],
        table,
        name="Gasoline NIR + lab",
        options={"metadata": ["origin", "batch"]},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["dataset_id"] != source["dataset_id"]
    assert body["name"] == "Gasoline NIR + lab"
    assert body["metadata_columns"] == ["origin", "batch"]
    assert body["merge"] == {
        "matched": 2,
        "unmatched_dataset": [str(i) for i in range(2, 60)],
        "unmatched_table": ["999"],
        "leading_zero_matches": 0,
        "columns": ["origin", "batch"],
    }
    assert [f["path"] for f in body["source_files"]] == [CSV.as_posix(), table.as_posix()]

    merged = load_dataset(project.folder, body["dataset_id"])
    assert merged.metadata is not None
    assert merged.metadata["origin"].tolist()[0] == "DE"  # sample 1 → DE, by ID
    assert merged.metadata["origin"].tolist()[59] == "FR"  # sample 60 → FR, never by position
    assert merged.metadata["batch"].tolist()[0] == "B"
    assert merged.metadata["batch"].tolist()[59] == "A"
    assert list(merged.metadata["origin"][1:59]) == [""] * 58
    # the source dataset is unchanged, and both are listed
    assert load_dataset(project.folder, source["dataset_id"]).metadata is None
    listed = project.client.get(f"{project.url}/datasets", headers=project.auth).json()
    assert [d["dataset_id"] for d in listed["datasets"]] == [
        source["dataset_id"],
        body["dataset_id"],
    ]


def test_merge_takes_the_suggested_sample_id_and_metadata_columns(
    project: Project, tmp_path: Path
) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    table = metadata_table(tmp_path, [("1", "FR")], header="sample,origin")
    body = project.merge(dataset_id, table).json()
    assert body["metadata_columns"] == ["origin"]
    assert body["merge"]["matched"] == 1

    # Numeric-only metadata CSVs also merge cleanly when options.metadata is omitted.
    numeric_table = tmp_path / "num_meta.csv"
    numeric_table.write_text("sample,temp,batch_num\n1,22.5,10\n2,23.1,20\n", encoding="utf-8")
    body_num = project.merge(dataset_id, numeric_table).json()
    assert body_num["metadata_columns"] == ["temp", "batch_num"]
    assert body_num["merge"]["matched"] == 2


def test_merge_refuses_bad_tables_and_unknown_datasets(project: Project, tmp_path: Path) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    duplicate = metadata_table(tmp_path, [("1", "FR", "A"), ("1", "DE", "B")])
    body = check_error(
        project.merge(dataset_id, duplicate, options={"metadata": ["origin"]}),
        422,
        "REQUEST_INVALID",
    )
    assert body["params"]["errors"][0]["location"] == "body.options"
    assert "Duplicate sample IDs" in body["params"]["errors"][0]["detail"]
    one = metadata_table(tmp_path, [("1", "FR", "A")])
    cases: list[dict[str, Any]] = [
        {"metadata": ["nope"]},
        {"sample_id": "nope"},
        {"metadata": []},
        {"metadata": ["origin", "origin"]},
    ]
    for options in cases:
        body = check_error(project.merge(dataset_id, one, options=options), 422, "REQUEST_INVALID")
        assert body["params"]["errors"][0]["location"].startswith("body.options")
    check_error(
        project.merge("ds_0", one, options={"metadata": ["origin"]}), 404, "DATASET_NOT_FOUND"
    )


def _with_gap(tmp_path: Path, column: int) -> Path:
    lines = CSV.read_text(encoding="utf-8").splitlines()
    for row in (3, 7):
        cells = lines[row].split(",")
        cells[column] = ""  # an empty cell is read as NaN, in spectral and Y columns
        lines[row] = ",".join(cells)
    path = tmp_path / "gap.csv"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def test_empty_cells_commit_in_x_and_in_y(project: Project, tmp_path: Path) -> None:
    # D4 / N1 (Quan 2026-12-14): NaN in X commits cleanly so data.impute / data.interpolate can run.
    ok = project.import_csv(_with_gap(tmp_path, 12))
    assert ok.status_code == 201
    loaded = load_dataset(project.folder, ok.json()["dataset_id"])
    assert int(np.isnan(loaded.X).sum()) == 2

    # Quan 2026-12-25: so do rows without a reference value; data.select leaves them out.
    ok = project.import_csv(_with_gap(tmp_path, 1))
    assert ok.status_code == 201
    loaded = load_dataset(project.folder, ok.json()["dataset_id"])
    assert loaded.y is not None
    assert int(np.isnan(loaded.y).sum()) == 2
    assert loaded.n_samples == ok.json()["n_samples"]


def test_a_y_column_without_any_value_is_refused(project: Project, tmp_path: Path) -> None:
    lines = (_with_gap(tmp_path, 1)).read_text(encoding="utf-8").splitlines()
    rows = [line.split(",") for line in lines]
    path = tmp_path / "no_y.csv"
    path.write_text(
        "\n".join(",".join([r[0], r[1] if i == 0 else "", *r[2:]]) for i, r in enumerate(rows)),
        encoding="utf-8",
    )
    body = check_error(project.import_csv(path, y=["octane"], metadata=[]), 422, "REQUEST_INVALID")
    assert [e["location"] for e in body["params"]["errors"]] == ["body.roles.y"]


@pytest.mark.parametrize(
    ("changes", "location"),
    [
        ({"y": ["nope"]}, "body.roles.y"),
        ({"sample_id": None, "y": ["sample"]}, "body.roles.y"),  # text column as Y
        ({"metadata": ["octane"]}, "body.roles"),  # one column, two roles
        ({"spectral_columns": {"from": "sample", "to": "900"}}, "body.roles.spectral_columns"),
        ({"spectral_columns": {"from": "1700", "to": "900"}}, "body.roles.spectral_columns"),
        ({"axis_unit": "furlong"}, "body.roles.axis_unit"),
        ({"sample_id": None, "group_id": "nope"}, "body.roles.group_id"),
    ],
)
def test_bad_roles_are_request_errors(
    project: Project, changes: dict[str, Any], location: str
) -> None:
    body = check_error(project.import_csv(**changes), 422, "REQUEST_INVALID")
    assert [e["location"] for e in body["params"]["errors"]] == [location]


def test_non_numeric_feature_headers_commit_with_an_index_axis(
    project: Project, tmp_path: Path
) -> None:
    path = tmp_path / "features.csv"
    path.write_text(
        "sample,octane,Peak1,Peak2,Peak3\ns1,1.0,0.1,0.2,0.3\ns2,2.0,0.4,0.5,0.6\n",
        encoding="utf-8",
    )
    inspected = project.inspect(path).json()
    response = project.commit(
        inspected["import_id"],
        {
            "sample_id": "sample",
            "group_id": None,
            "y": ["octane"],
            "class_label": None,
            "metadata": [],
            "spectral_columns": {"from": "Peak1", "to": "Peak3"},
            "axis_unit": "nm",
            "signal_unit": "absorbance",
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["axis"] == {"unit": "index", "min": 1.0, "max": 3.0, "step": 1.0}
    loaded = load_dataset(project.folder, body["dataset_id"])
    assert loaded.axis.unit == "index"
    np.testing.assert_array_equal(loaded.axis.values, [1.0, 2.0, 3.0])


def test_out_of_order_numeric_feature_headers_are_still_refused(
    project: Project, tmp_path: Path
) -> None:
    path = tmp_path / "unordered.csv"
    path.write_text(
        "sample,900,1300,1100,1400\ns1,1,2,3,4\ns2,5,6,7,8\n",
        encoding="utf-8",
    )
    body = check_error(project.inspect(path), 422, "IMPORT_FILE_INVALID")
    assert body["params"]["reason"] == "axis"
    assert body["params"]["column"] == "1100"


def test_repeated_sample_ids_are_refused(project: Project, tmp_path: Path) -> None:
    lines = CSV.read_text(encoding="utf-8").splitlines()
    lines[2] = "1" + lines[2][lines[2].index(",") :]
    path = tmp_path / "dup.csv"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    inspected = project.inspect(path).json()
    assert inspected["warnings"] == [
        {"code": "IMPORT_DUPLICATE_SAMPLE_IDS", "params": {"count": 1}}
    ]
    body = check_error(
        project.commit(inspected["import_id"], roles(inspected)), 422, "REQUEST_INVALID"
    )
    assert "unique" in body["params"]["errors"][0]["detail"]


def test_inspect_needs_absolute_readable_paths(project: Project, tmp_path: Path) -> None:
    body = check_error(project.inspect(Path("gasoline.csv")), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.paths.0"
    body = check_error(project.inspect(tmp_path / "missing.csv"), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.paths"
    check_error(project.inspect(tmp_path / "x.unknown"), 422, "IMPORT_FORMAT_UNKNOWN")


def test_an_import_commits_once_and_dies_with_the_project(
    project: Project, client: TestClient, auth: dict[str, str]
) -> None:
    inspected = project.inspect(CSV).json()
    assert project.commit(inspected["import_id"], roles(inspected)).status_code == 201
    check_error(project.commit(inspected["import_id"], roles(inspected)), 404, "IMPORT_NOT_FOUND")
    pending = project.inspect(CSV).json()["import_id"]
    assert client.post(f"{project.url}/close", headers=auth).status_code == 204
    client.post(f"{V1}/projects/open", json={"path": str(project.folder)}, headers=auth)
    check_error(project.commit(pending, roles(inspected)), 404, "IMPORT_NOT_FOUND")


def test_delete_removes_the_dataset(project: Project) -> None:
    dataset_id = project.import_csv().json()["dataset_id"]
    url = f"{project.url}/datasets/{dataset_id}"
    assert project.client.delete(url, headers=project.auth).status_code == 204
    assert not (project.folder / "data" / dataset_id).exists()
    assert project.client.get(f"{project.url}/datasets", headers=project.auth).json() == {
        "datasets": [],
        "damaged": [],
    }
    check_error(project.client.get(url, headers=project.auth), 404, "DATASET_NOT_FOUND")
    check_error(project.client.delete(url, headers=project.auth), 404, "DATASET_NOT_FOUND")


def test_force_delete_skips_corrupt_pipeline_scan(project: Project) -> None:
    """R80: DELETE /datasets/{id}?force=true works even when a pipeline file is unreadable."""
    dataset_id = project.import_csv().json()["dataset_id"]
    created = project.client.post(
        f"{project.url}/pipelines", json={"name": "Broken"}, headers=project.auth
    )
    assert created.status_code == 201
    pipeline_id = created.json()["pipeline_id"]
    (project.folder / "pipelines" / f"{pipeline_id}.vcp.json").write_text(
        "{not json", encoding="utf-8"
    )
    deleted = project.client.delete(
        f"{project.url}/datasets/{dataset_id}", params={"force": "true"}, headers=project.auth
    )
    assert deleted.status_code == 204
    assert (
        project.client.get(f"{project.url}/datasets", headers=project.auth).json()["datasets"] == []
    )


def test_dataset_routes_need_the_open_project(project: Project) -> None:
    check_error(
        project.client.get(f"{V1}/projects/prj_0/datasets", headers=project.auth),
        404,
        "PROJECT_NOT_FOUND",
    )
