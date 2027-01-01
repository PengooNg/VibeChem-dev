# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_stage6_live_preview.py
"""``POST …/nodes/{node_id}/preview``: the stateless live preview (DATA_MODEL.md §2.8, Stage 6.1).
Expected values come from calling the block directly, or from a real run of the pipeline."""

from __future__ import annotations

import threading
from collections.abc import Sequence
from itertools import pairwise
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import vibechem_engine.api.preview as preview_module
from vibechem_core.block import parse_params
from vibechem_core.data import SpectralDataset
from vibechem_engine.project.datasets import load_dataset, load_dataset_outputs
from vibechem_engine.runners import PipelineRun, execute_task, run_pipeline

from . import test_runs
from .test_datasets import CSV, Project, check_error, roles
from .test_pipelines import REGISTRY, Pipelines, _set, edges, node  # pyright: ignore[reportPrivateUsage]
from .test_runs import Executor, finished, started

executor, project = test_runs.executor, test_runs.project  # fixtures


def preview(project: Project, pipeline_id: str, node_id: str, **body: Any) -> Any:
    url = f"{project.url}/pipelines/{pipeline_id}/nodes/{node_id}/preview"
    return project.client.post(url, json=body, headers=project.auth)


def shown(project: Project, pipeline_id: str, node_id: str, **body: Any) -> dict[str, Any]:
    response = preview(project, pipeline_id, node_id, **body)
    assert response.status_code == 200, response.text
    found: dict[str, Any] = response.json()
    return found


def grouped_csv(tmp_path: Path) -> Path:
    """The gasoline CSV with a replicate column (20 groups of 3) and a class column."""
    head, *rows = CSV.read_text(encoding="utf-8").splitlines()
    out = [f"replicate,kind,{head}"]
    out += [f"R{i // 3},{'ab'[i // 3 % 2]},{row}" for i, row in enumerate(rows)]
    path = tmp_path / "grouped.csv"
    path.write_text("\n".join(out) + "\n", encoding="utf-8")
    return path


def grouped(project: Project, tmp_path: Path) -> str:
    changes = {"sample_id": "sample", "group_id": "replicate", "class_label": "kind",
               "y": ["octane"], "metadata": []}  # fmt: skip
    response = project.import_csv(grouped_csv(tmp_path), **changes)
    assert response.status_code == 201, response.text
    return str(response.json()["dataset_id"])


def chain(project: Project, dataset_id: str, *steps: tuple[str, dict[str, Any]]) -> str:
    """A pipeline ``src -> s0 -> s1 …`` over the ``spectra`` ports; returns its id."""
    nodes = [node("nd_src", "data.dataset", {"dataset_id": dataset_id})]
    nodes += [node(f"nd_s{i}", block, params) for i, (block, params) in enumerate(steps)]
    names = ["src", *(f"s{i}" for i in range(len(steps)))]
    wires = [f"{a}.spectra -> {b}.spectra" for a, b in pairwise(names)]
    return _set(Pipelines(project), nodes, edges(*wires))


def applied(block_id: str, data: SpectralDataset, **params: Any) -> SpectralDataset:
    block = REGISTRY.get(block_id)
    out = block().apply(spectra=data, params=parse_params(block.params_type, params))
    assert isinstance(out, SpectralDataset)
    return out


def files(project: Project) -> dict[str, int]:
    """Every file of the project with its modification time."""
    return {str(p): p.stat().st_mtime_ns for p in project.folder.rglob("*") if p.is_file()}


@pytest.fixture
def dataset_id(project: Project) -> str:
    return str(project.import_csv().json()["dataset_id"])


@pytest.fixture
def produced(monkeypatch: pytest.MonkeyPatch) -> list[PipelineRun]:
    """The ``PipelineRun`` of every run started through the API."""
    seen: list[PipelineRun] = []

    def spy(*args: Any, **kwargs: Any) -> PipelineRun:
        seen.append(run_pipeline(*args, **kwargs))
        return seen[-1]

    monkeypatch.setattr(test_runs.runs_module, "run_pipeline", spy)
    return seen


def test_savgol_shows_the_candidate_window_without_a_run_or_a_write(
    project: Project, dataset_id: str
) -> None:
    pipeline_id = chain(project, dataset_id, ("preprocess.savgol", {"window": 11, "polyorder": 2}))
    before_files = files(project)
    narrow = shown(project, pipeline_id, "nd_s0", params={"window": 7}, width=2000)
    wide = shown(project, pipeline_id, "nd_s0", params={"window": 15}, width=2000)

    data = load_dataset(project.folder, dataset_id)
    rows = np.linspace(0, 59, 20, dtype=int)
    sample = data.subset(rows)
    assert narrow["kind"] == "spectra_before_after"
    assert (narrow["n_total_rows"], narrow["n_shown_rows"]) == (60, 20)
    assert narrow["axis_unit"] == "index"
    assert narrow["axis"] == data.axis.values.tolist()
    assert narrow["after_axis"] is None  # the block kept the axis
    assert narrow["sample_ids"] == list(sample.sample_ids)
    assert narrow["before"] == sample.X.tolist()
    # polyorder comes from the stored params, window from the request
    for found, window in ((narrow, 7), (wide, 15)):
        expected = applied("preprocess.savgol", sample, window=window, polyorder=2)
        np.testing.assert_allclose(found["after"], expected.X, rtol=0, atol=1e-12)
    assert narrow["after"] != narrow["before"]
    assert narrow["after"] != wide["after"]
    assert narrow["warnings"] == []

    # width: every curve is decimated to about that many points
    small = shown(project, pipeline_id, "nd_s0", params={"window": 7}, width=64)
    assert len(small["axis"]) == 64
    assert {len(line) for line in small["before"] + small["after"]} == {64}
    # fast enough for a slider (the best of a few: the first call imports SciPy)
    times = [shown(project, pipeline_id, "nd_s0")["elapsed_ms"] for _ in range(5)]
    assert min(times) < 100
    # nothing was stored, and no node became done
    assert files(project) == before_files
    url = f"{project.url}/pipelines/{pipeline_id}/nodes/nd_s0/outputs"
    assert project.client.get(url, headers=project.auth).json()["state"] == "idle"


def test_max_rows_null_uses_every_row(project: Project, dataset_id: str) -> None:
    pipeline_id = chain(project, dataset_id, ("preprocess.snv", {}))
    found = shown(project, pipeline_id, "nd_s0", max_rows=None)
    assert found["n_shown_rows"] == found["n_total_rows"] == 60
    assert len(found["before"]) == len(found["after"]) == 60


def many_rows(project: Project, tmp_path: Path) -> str:
    """The gasoline spectra five times over (300 rows, 100 replicates of 3), octane + block no."""
    head, *rows = CSV.read_text(encoding="utf-8").splitlines()
    out = [f"replicate,{head}"]
    for i in range(300):
        _, octane, spectrum = rows[i % 60].split(",", 2)
        out.append(f"R{i // 3},{i + 1},{float(octane) + i // 60},{spectrum}")
    path = tmp_path / "many.csv"
    path.write_text("\n".join(out) + "\n", encoding="utf-8")
    changes = {"sample_id": "sample", "group_id": "replicate", "y": ["octane"], "metadata": []}
    response = project.import_csv(path, **changes)
    assert response.status_code == 201, response.text
    return str(response.json()["dataset_id"])


def test_full_data_is_fitted_on_every_row_and_draws_at_most_200(
    project: Project, tmp_path: Path
) -> None:
    dataset = many_rows(project, tmp_path)
    data = load_dataset(project.folder, dataset)
    rows = np.linspace(0, 299, 200, dtype=int)

    pipeline_id = chain(project, dataset, ("preprocess.scale", {}))
    found = shown(project, pipeline_id, "nd_s0", max_rows=None, width=2000)
    assert (found["n_total_rows"], found["n_shown_rows"]) == (300, 200)
    assert [len(found[k]) for k in ("before", "after", "sample_ids")] == [200, 200, 200]
    assert found["sample_ids"] == [data.sample_ids[i] for i in rows]
    assert found["before"] == data.X[rows].tolist()
    scaled = (data.X - data.X.mean(axis=0)) / data.X.std(axis=0, ddof=1)  # mean and SD of all 300
    np.testing.assert_allclose(found["after"], scaled[rows], rtol=0, atol=1e-10)
    # a drag may ask for more lines by name
    assert shown(project, pipeline_id, "nd_s0", max_rows=250)["n_shown_rows"] == 250

    split = shown(project, chain(project, dataset, ("split.random", {})), "nd_s0", max_rows=None)
    assert (split["n_total_rows"], split["split_counts"]["n_total"]) == (300, 300)

    average = shown(
        project, chain(project, dataset, ("data.average", {})), "nd_s0", max_rows=None, width=2000
    )
    assert (average["n_total_rows"], average["n_shown_rows"]) == (300, 100)  # 100 averages drawn
    assert (len(average["before"]), len(average["after"])) == (200, 100)
    np.testing.assert_allclose(
        average["after"], data.X.reshape(100, 3, -1).mean(axis=1), rtol=0, atol=1e-12
    )


def test_scale_shows_the_candidate_method(project: Project, dataset_id: str) -> None:
    pipeline_id = chain(project, dataset_id, ("preprocess.scale", {}))
    X = load_dataset(project.folder, dataset_id).X[np.linspace(0, 59, 20, dtype=int)]
    centred = X - X.mean(axis=0)
    for params, expected in (
        ({}, centred / X.std(axis=0, ddof=1)),
        ({"method": "mean_centre"}, centred),
        ({"method": "pareto"}, centred / np.sqrt(X.std(axis=0, ddof=1))),
        ({"method": "range_scale"}, centred / np.ptp(X, axis=0)),
        ({"method": "shift_scale", "offset": 1.0, "scale": -2.0}, 1.0 - 2.0 * X),
    ):
        found = shown(project, pipeline_id, "nd_s0", params=params, width=2000)
        assert found["kind"] == "spectra_before_after"
        assert (found["n_total_rows"], found["n_shown_rows"]) == (60, 20)
        np.testing.assert_allclose(found["after"], expected, rtol=0, atol=1e-9, err_msg=str(params))
    bad = {"method": "shift_scale", "target": "y", "scale": 0.0}
    body = check_error(
        preview(project, pipeline_id, "nd_s0", params=bad), 422, "BLOCK_PARAM_INVALID"
    )
    assert body["params"]["param_id"] == "scale"


def table_rows(ids: Sequence[str], *columns: Any) -> list[list[str]]:
    """Table rows with every number at 4 significant figures and NaN as an empty cell."""
    return [
        [name, *("" if np.isnan(v) else f"{v:.4g}" for v in row)]
        for name, *row in zip(ids, *columns, strict=True)
    ]


def dosed(project: Project, tmp_path: Path) -> str:
    """The gasoline CSV with a numeric ``dose`` metadata column (2, 3, ... 60; the first missing)."""
    head, *rows = CSV.read_text(encoding="utf-8").splitlines()
    out = [f"dose,{head}", *(f"{i + 1 if i else ''},{row}" for i, row in enumerate(rows))]
    path = tmp_path / "dosed.csv"
    path.write_text("\n".join(out) + "\n", encoding="utf-8")
    response = project.import_csv(path, sample_id="sample", y=["octane"], metadata=["dose"])
    assert response.status_code == 201, response.text
    return str(response.json()["dataset_id"])


@pytest.mark.parametrize("overwrite", [True, False])
def test_transform_columns_of_metadata_shows_the_values_before_and_after(
    project: Project, tmp_path: Path, overwrite: bool
) -> None:
    dataset = dosed(project, tmp_path)
    params = {"target": "metadata", "columns": "dose", "method": "sqrt", "overwrite": overwrite}
    pipeline_id = chain(project, dataset, ("data.transform_columns", params))
    found = shown(project, pipeline_id, "nd_s0")
    assert found["kind"] == "table"
    assert found["before"] is None
    after = "dose" if overwrite else "dose_sqrt"
    assert found["table"]["columns"] == ["Sample", "Before (dose)", f"After ({after})"]
    rows = np.linspace(0, 59, 20, dtype=int)
    dose = np.where(rows == 0, np.nan, rows + 1.0)
    ids = load_dataset(project.folder, dataset).subset(rows).sample_ids
    assert found["table"]["rows"] == table_rows(ids, dose, np.sqrt(dose))
    assert found["table"]["rows"][0][1:] == ["", ""]


@pytest.mark.parametrize(
    ("block_id", "params"),
    [
        ("preprocess.scale", {}),
        ("preprocess.scale", {"method": "shift_scale", "offset": 1.0, "scale": -2.0}),
        ("preprocess.mean_centre", {}),
        ("preprocess.autoscale", {}),
        ("preprocess.pareto", {}),
        ("preprocess.range_scale", {}),
    ],
)
def test_scaling_y_shows_the_values_of_a_run(
    project: Project, dataset_id: str, block_id: str, params: dict[str, Any]
) -> None:
    pipeline_id = chain(project, dataset_id, (block_id, {**params, "target": "y"}))
    data = load_dataset(project.folder, dataset_id)
    assert data.y is not None
    y = data.y[:, 0]
    centred, sd = y - y.mean(), y.std(ddof=1)  # of all 60 rows, not of the 20 in the table
    expected = {
        "preprocess.scale": 1.0 - 2.0 * y if params else centred / sd,
        "preprocess.mean_centre": centred,
        "preprocess.autoscale": centred / sd,
        "preprocess.pareto": centred / np.sqrt(sd),
        "preprocess.range_scale": centred / np.ptp(y),
    }[block_id]
    for max_rows, n in ((20, 20), (5, 5), (None, 20)):
        found = shown(project, pipeline_id, "nd_s0", max_rows=max_rows)
        rows = np.linspace(0, 59, n, dtype=int)
        assert found["kind"] == "table"
        assert (found["n_total_rows"], found["n_shown_rows"]) == (60, n)
        assert found["table"]["columns"] == ["Sample", "Before (octane)", "After (octane)"]
        ids = data.subset(rows).sample_ids
        assert found["table"]["rows"] == table_rows(ids, y[rows], expected[rows])


def test_a_denoise_with_more_components_than_drawn_rows_still_previews(
    project: Project, tmp_path: Path
) -> None:
    head, *rows = CSV.read_text(encoding="utf-8").splitlines()
    noise = np.random.default_rng(0).normal(scale=1e-3, size=(100, head.count(",") - 1))
    out = [head]
    for i in range(100):
        _, octane, *cells = rows[i % 60].split(",")
        spectrum = np.array(cells, dtype=float) + noise[i]
        out.append(",".join([str(i + 1), octane, *map(repr, spectrum.tolist())]))
    path = tmp_path / "hundred.csv"
    path.write_text("\n".join(out) + "\n", encoding="utf-8")
    dataset = str(project.import_csv(path).json()["dataset_id"])
    steps = (("preprocess.pca_denoise", {"n_components": 25}), ("preprocess.savgol", {"window": 7}))
    pipeline_id = chain(project, dataset, *steps)

    data = load_dataset(project.folder, dataset)
    drawn = np.linspace(0, 99, 20, dtype=int)
    mean = data.X.mean(axis=0)
    u, s, vt = np.linalg.svd(data.X - mean, full_matrices=False)
    denoised = (mean + (u[:, :25] * s[:25]) @ vt[:25])[drawn]  # fitted on all 100 rows
    for node_id, key in (("nd_s0", "after"), ("nd_s1", "before")):
        found = shown(project, pipeline_id, node_id, max_rows=20, width=2000)
        assert (found["n_total_rows"], found["n_shown_rows"]) == (100, 20)
        np.testing.assert_allclose(found[key], denoised, rtol=0, atol=1e-10)


def test_transform_columns_shows_y_before_and_after_and_feeds_the_next_block(
    project: Project, tmp_path: Path
) -> None:
    dataset = grouped(project, tmp_path)
    tests = ("stats.group_tests", {"test": "ttest_ind"})
    pipeline_id = chain(project, dataset, ("data.transform_columns", {}), tests)
    data = load_dataset(project.folder, dataset)
    assert data.y is not None
    octane = data.y[:, 0]
    rows = np.linspace(0, 59, 20, dtype=int)

    found = shown(project, pipeline_id, "nd_s0")
    assert found["kind"] == "table"
    assert (found["n_total_rows"], found["n_shown_rows"]) == (60, 20)
    assert found["before"] is found["after"] is None
    assert found["table"]["columns"] == ["Sample", "Before (octane)", "After (octane)"]
    ids = data.subset(rows).sample_ids
    assert found["table"]["rows"] == table_rows(ids, octane[rows], np.log10(octane[rows]))

    box = shown(project, pipeline_id, "nd_s1")["stats"]["groups"][0]
    np.testing.assert_allclose(box["values"], np.log10(octane[np.asarray(data.classes) == "a"]))

    # the lowest octane number is in no drawn row, but its logarithm still does not exist
    drawn = np.linspace(0, 59, 2, dtype=int)
    assert int(octane.argmin()) not in drawn
    body = check_error(
        preview(project, pipeline_id, "nd_s0", params={"offset": -octane.min()}, max_rows=2),
        422,
        "BLOCK_PARAM_INVALID",
    )
    assert body["params"]["param_id"] == "method"


def test_cut_gives_the_new_axis_next_to_the_full_one(project: Project, dataset_id: str) -> None:
    pipeline_id = chain(project, dataset_id, ("preprocess.cut", {}))
    found = shown(project, pipeline_id, "nd_s0", params={"ranges": [[1000.0, 1100.0]]}, width=2000)
    assert (found["axis"][0], found["axis"][-1], len(found["axis"])) == (900.0, 1700.0, 401)
    after = found["after_axis"]
    assert (after[0], after[-1], len(after)) == (1000.0, 1100.0, 51)
    assert {len(line) for line in found["before"]} == {401}
    assert {len(line) for line in found["after"]} == {51}


def test_msc_is_fitted_on_the_previewed_rows(project: Project, dataset_id: str) -> None:
    pipeline_id = chain(project, dataset_id, ("preprocess.msc", {}))
    found = shown(project, pipeline_id, "nd_s0", width=2000)
    X = np.asarray(found["before"])
    reference = X.mean(axis=0)
    expected = np.empty_like(X)
    for i, row in enumerate(X):  # x = a + b * reference (independent least squares)
        b = float(np.dot(reference - reference.mean(), row)) / (reference.size * reference.var())
        expected[i] = (row - row.mean()) / b + reference.mean()
    np.testing.assert_allclose(found["after"], expected, rtol=0, atol=1e-9)


def test_an_uncached_chain_is_evaluated_and_a_cached_one_is_read(
    project: Project, dataset_id: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    pipeline_id = chain(
        project, dataset_id, ("preprocess.snv", {}), ("preprocess.savgol", {"window": 7})
    )
    evaluated = shown(project, pipeline_id, "nd_s1", width=2000)
    data = load_dataset(project.folder, dataset_id).subset(np.linspace(0, 59, 20, dtype=int))
    np.testing.assert_allclose(
        evaluated["before"], applied("preprocess.snv", data).X, rtol=0, atol=1e-12
    )

    doc = project.client.get(
        f"{project.url}/pipelines/{pipeline_id}", headers=project.auth
    ).json()  # fmt: skip
    assert finished(project, started(project, doc))["status"] == "succeeded"
    ran: list[Any] = []

    def spy(seed: int, spec: Any, *deps: Any) -> Any:
        ran.append(spec.block.block_id)
        return execute_task(seed, spec, *deps)

    monkeypatch.setattr(preview_module, "execute_task", spy)
    stored = files(project)
    cached = shown(project, pipeline_id, "nd_s1", width=2000)
    assert ran == ["preprocess.savgol"]  # SNV came from the cache
    np.testing.assert_allclose(cached["after"], evaluated["after"], rtol=0, atol=1e-12)
    assert files(project) == stored  # reading it is not a use, and nothing is added


def test_a_split_shows_the_rows_the_run_will_pick(
    project: Project, dataset_id: str, produced: list[PipelineRun]
) -> None:
    pipeline_id = chain(project, dataset_id, ("split.random", {"seed": 3}))
    found = shown(project, pipeline_id, "nd_s0")
    counts = found["split_counts"]
    assert found["kind"] == "split"
    assert found["n_shown_rows"] == 60  # counted on all rows, whatever max_rows is
    assert counts["n_train"] + counts["n_test"] == counts["n_total"] == 60
    assert found["before"] is None
    assert not set(counts["train_ids"]) & set(counts["test_ids"])

    doc = project.client.get(
        f"{project.url}/pipelines/{pipeline_id}", headers=project.auth
    ).json()  # fmt: skip
    assert finished(project, started(project, doc))["status"] == "succeeded"
    test = produced[0].output("nd_s0", "test")
    assert isinstance(test, SpectralDataset)
    assert counts["test_ids"] == list(test.sample_ids)
    # another seed draws other rows; at most 50 ids of each part are listed
    other = shown(project, pipeline_id, "nd_s0", params={"seed": 4, "test_fraction": 0.1})
    assert other["split_counts"]["test_ids"] != counts["test_ids"]
    assert other["split_counts"]["n_train"] == 54
    assert len(other["split_counts"]["train_ids"]) == 50


def test_a_block_after_a_split_sees_the_split_of_all_rows(
    project: Project, dataset_id: str
) -> None:
    nodes = [node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
             node("nd_split", "split.random"), node("nd_snv", "preprocess.snv")]  # fmt: skip
    wires = edges("src.spectra -> split.spectra", "split.train -> snv.spectra")
    pipeline_id = _set(Pipelines(project), nodes, wires)
    counts = shown(project, pipeline_id, "nd_split")["split_counts"]
    found = shown(project, pipeline_id, "nd_snv", max_rows=5)
    assert (found["n_total_rows"], found["n_shown_rows"]) == (counts["n_train"], 5)
    assert set(found["sample_ids"]) <= set(counts["train_ids"])


def test_group_tests_give_boxes_metrics_and_the_table(project: Project, tmp_path: Path) -> None:
    dataset = grouped(project, tmp_path)
    pipeline_id = chain(project, dataset, ("stats.group_tests", {"test": "ttest_ind"}))
    found = shown(project, pipeline_id, "nd_s0", max_rows=5)
    stats = found["stats"]
    assert found["kind"] == "stats"
    assert found["n_shown_rows"] == 60  # a p-value of 5 rows would be another test

    data = load_dataset(project.folder, dataset)
    assert data.y is not None
    kinds = np.asarray(data.classes)
    a, b = (data.y[kinds == k, 0] for k in "ab")
    welch = (a.mean() - b.mean()) / np.sqrt(a.var(ddof=1) / a.size + b.var(ddof=1) / b.size)
    assert stats["metrics"]["statistic"] == pytest.approx(welch, rel=1e-10)
    assert stats["summary"].startswith("ttest_ind(octane)")
    box = stats["groups"][0]
    assert [g["label"] for g in stats["groups"]] == ["a", "b"]
    assert box["n"] == a.size
    assert box["median"] == pytest.approx(np.median(a))
    assert (box["min"], box["max"]) == (a.min(), a.max())
    assert box["values"] == a.tolist()
    assert found["table"]["columns"][:3] == ["test", "group_a", "group_b"]
    assert found["table"]["rows"][0][:3] == ["ttest_ind", "a", "b"]


@pytest.mark.parametrize(
    ("block_id", "params", "labels"),
    [
        ("stats.group_tests", {"test": "ttest_1samp"}, ["all"]),  # takes no groups
        ("stats.describe", {"group_by": "classes"}, ["a", "b"]),  # a table, no results
        ("stats.correlation", {"y_target": "wavelength", "y_wavelength": 1200.0}, []),
    ],
)
def test_other_statistics_have_a_summary(
    project: Project, tmp_path: Path, block_id: str, params: dict[str, Any], labels: list[str]
) -> None:
    pipeline_id = chain(project, grouped(project, tmp_path), (block_id, params))
    found = shown(project, pipeline_id, "nd_s0")
    assert found["kind"] == "stats"
    assert found["stats"]["summary"]
    assert [g["label"] for g in found["stats"]["groups"]] == labels
    assert found["table"]["rows"]


def test_average_combines_whole_groups_not_sampled_ones(project: Project, tmp_path: Path) -> None:
    dataset = grouped(project, tmp_path)
    pipeline_id = chain(project, dataset, ("data.average", {}))
    found = shown(project, pipeline_id, "nd_s0", max_rows=20, width=2000)
    assert found["kind"] == "spectra_before_after"
    assert (len(found["before"]), len(found["after"])) == (20, 20)  # 60 rows, 20 groups
    X = load_dataset(project.folder, dataset).X
    np.testing.assert_allclose(
        found["after"], X.reshape(20, 3, -1).mean(axis=1), rtol=0, atol=1e-12
    )


def test_select_finds_a_sample_the_drawn_rows_leave_out(project: Project, dataset_id: str) -> None:
    pipeline_id = chain(project, dataset_id, ("data.select", {}))
    found = shown(project, pipeline_id, "nd_s0", params={"row_sample_ids": "2"}, max_rows=2)
    assert "2" not in found["sample_ids"]
    assert len(found["after"]) == 1


def test_missing_values_are_null_and_dropped_as_in_a_run(project: Project, tmp_path: Path) -> None:
    head, first, *rows = CSV.read_text(encoding="utf-8").splitlines()
    cells = first.split(",")
    cells[12] = ""
    path = tmp_path / "gap.csv"
    path.write_text("\n".join([head, ",".join(cells), *rows]) + "\n", encoding="utf-8")
    dataset = str(project.import_csv(path).json()["dataset_id"])
    impute = chain(project, dataset, ("data.impute", {}))
    found = shown(project, impute, "nd_s0", width=2000)
    assert found["before"][0][10] is None
    assert None not in found["after"][0]
    # METHODS.md N1: other blocks never see the row with the gap
    snv = shown(project, chain(project, dataset, ("preprocess.snv", {})), "nd_s0", max_rows=None)
    assert snv["n_total_rows"] == 59


def test_a_named_output_of_a_multi_range_dataset(project: Project) -> None:
    inspected = project.inspect(CSV).json()
    named = [{"name": "short", "from": "900", "to": "1100"},
             {"name": "long", "from": "1200", "to": "1700"}]  # fmt: skip
    body = roles(inspected, ranges=named)
    del body["spectral_columns"]
    committed = project.commit(inspected["import_id"], body)
    assert committed.status_code == 201, committed.text
    dataset = committed.json()["dataset_id"]
    nodes = [node("nd_src", "data.dataset", {"dataset_id": dataset, "output_ports": "short,long"}),
             node("nd_snv", "preprocess.snv")]  # fmt: skip
    pipeline_id = _set(Pipelines(project), nodes, edges("src.long -> snv.spectra"))
    found = shown(project, pipeline_id, "nd_snv", width=2000)
    long = load_dataset_outputs(project.folder, dataset)["long"]
    assert found["axis"] == long.axis.values.tolist()
    assert found["axis"][0] == 1200.0


def test_block_warnings_are_listed_once(project: Project, dataset_id: str) -> None:
    steps = ("preprocess.convert", {"conversion": "transmittance_to_absorbance"})
    # the offset keeps the values positive; the signal unit still says absorbance
    pipeline_id = chain(project, dataset_id, ("preprocess.shift_scale", {"offset": 5.0}), steps)
    codes = [w["code"] for w in shown(project, pipeline_id, "nd_s1")["warnings"]]
    assert codes == ["MODEL_SIGNAL_UNIT_MISMATCH"]


@pytest.mark.parametrize("node_id", ["nd_pls", "nd_cv", "nd_kfold", "nd_src", "nd_pca", "nd_vip"])
def test_models_validation_and_sources_have_no_live_preview(
    project: Project, dataset_id: str, node_id: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    def never(*_: Any, **__: Any) -> Any:
        raise AssertionError("a refused preview must not run a block")

    monkeypatch.setattr(preview_module, "execute_task", never)
    nodes = [node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
             node("nd_kfold", "validate.kfold"), node("nd_pls", "model.pls"),
             node("nd_cv", "validate.cv"), node("nd_pca", "explore.pca"),
             node("nd_vip", "select.vip")]  # fmt: skip
    wires = edges("src.spectra -> kfold.spectra", "src.spectra -> pls.spectra",
                  "pls.model -> cv.model", "kfold.folds -> cv.folds",
                  "src.spectra -> pca.spectra", "src.spectra -> vip.spectra")  # fmt: skip
    pipeline_id = _set(Pipelines(project), nodes, wires)
    body = check_error(preview(project, pipeline_id, node_id), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "path.node_id"


def test_an_upstream_model_step_that_has_not_run_is_not_fitted(
    project: Project, dataset_id: str
) -> None:
    pipeline_id = chain(project, dataset_id, ("select.vip", {}), ("preprocess.snv", {}))
    body = check_error(preview(project, pipeline_id, "nd_s1"), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "path.node_id"


@pytest.mark.parametrize(
    ("params", "reason"),
    [({"window": 10}, "not_odd"), ({"window": "7"}, "type"), ({"nope": 1}, "unknown")],
)
def test_an_invalid_candidate_value_is_refused(
    project: Project, dataset_id: str, params: dict[str, Any], reason: str
) -> None:
    pipeline_id = chain(project, dataset_id, ("preprocess.savgol", {}))
    body = check_error(
        preview(project, pipeline_id, "nd_s0", params=params), 422, "BLOCK_PARAM_INVALID"
    )
    assert body["params"]["reason"] == reason


def test_request_refusals(project: Project, dataset_id: str) -> None:
    pipeline_id = chain(project, dataset_id, ("preprocess.snv", {}))
    check_error(preview(project, "ppl_0", "nd_s0"), 404, "PIPELINE_NOT_FOUND")
    check_error(preview(project, pipeline_id, "nd_gone"), 404, "REQUEST_INVALID")
    for bad in ({"max_rows": 0}, {"max_rows": 2001}, {"width": 63}, {"width": 2001}, {"rows": 1}):
        check_error(preview(project, pipeline_id, "nd_s0", **bad), 422, "REQUEST_INVALID")
    lonely = _set(Pipelines(project), [node("nd_snv", "preprocess.snv")], [])
    body = check_error(preview(project, lonely, "nd_snv"), 422, "RUN_PIPELINE_INVALID")
    assert [i["code"] for i in body["issues"]] == ["PIPELINE_REQUIRED_INPUT_MISSING"]
    unknown = chain(project, "ds_gone", ("preprocess.snv", {}))
    check_error(preview(project, unknown, "nd_s0"), 404, "DATASET_NOT_FOUND")


def test_it_answers_while_a_run_is_active_and_does_not_block_health(
    project: Project,
    dataset_id: str,
    executor: type[Executor],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pipeline_id = chain(project, dataset_id, ("preprocess.snv", {}))
    doc = project.client.get(
        f"{project.url}/pipelines/{pipeline_id}", headers=project.auth
    ).json()  # fmt: skip
    executor.gate = threading.Event()
    run_id = started(project, doc)
    assert shown(project, pipeline_id, "nd_s0")["n_shown_rows"] == 20
    executor.gate.set()
    finished(project, run_id)

    entered, release = threading.Event(), threading.Event()

    def slow(seed: int, spec: Any, *deps: Any) -> Any:
        entered.set()
        assert release.wait(30)
        return execute_task(seed, spec, *deps)

    monkeypatch.setattr(preview_module, "execute_task", slow)
    found: list[Any] = []
    worker = threading.Thread(target=lambda: found.append(preview(project, pipeline_id, "nd_s0")))
    worker.start()
    try:
        assert entered.wait(30)
        base = project.url.split("/projects/")[0]
        assert project.client.get(f"{base}/health", headers=project.auth).status_code == 200
        # a route that needs the session lock answers too
        assert project.client.get(project.url, headers=project.auth).status_code == 200
    finally:
        release.set()
        worker.join(30)
    assert found[0].status_code == 200
