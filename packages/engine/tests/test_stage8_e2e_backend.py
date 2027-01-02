# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage8_e2e_backend.py
"""Stage 8 from the pipeline to the file: the plot blocks in a run, in the cache and in the
API, brushed spectra on their way into a model, and report exports of several results."""

from __future__ import annotations

import json
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import vibechem_engine.api.runs as runs_module
from vibechem_core.block import parse_params
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.model.pls import PLS, PLSParams
from vibechem_core.blocks.plot._common import FigureSpec
from vibechem_core.data import Axis, Results, Spatial, SpectralDataset
from vibechem_core.errors import VibeChemWarning
from vibechem_core.testing import assert_close
from vibechem_engine.api import exports as exports_module
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.graph import PIPELINE_PORT_TYPE_MISMATCH
from vibechem_engine.pipeline import Pipeline, PipelineInvalid
from vibechem_engine.report_text import TEXT
from vibechem_engine.runners import run_pipeline
from vibechem_engine.runners.cached import decode, encode

from .api.conftest import _client  # pyright: ignore[reportPrivateUsage]
from .api.test_datasets import Project, check_error
from .api.test_exports import _wait_export  # pyright: ignore[reportPrivateUsage]
from .api.test_pipelines import Pipelines, _set, edges, node  # pyright: ignore[reportPrivateUsage]
from .api.test_runs import Executor, finished, started
from .runners.test_runners import ThreadExecutor

TABLE_PLOTS = (
    *("scatter", "box", "violin", "distribution", "bar", "line", "heatmap"),
    "linear_projection",
)
PLOTS = ("spectra", "spectral_map", *TABLE_PLOTS)
FLAT = ("spectra", *TABLE_PLOTS)  # those that need no image positions, which the CSV lacks
N, P = 24, 12
KEPT = [0, 1, 2, 3, 5, 8, 9, 11, 12, 14, 17, 18, 20, 21, 23]
KEPT_TEXT = ",".join(map(str, KEPT))
LEAK = TEXT["en"]["leakage_warning"]


def make_data(n: int = N, p: int = P) -> SpectralDataset:
    """``n`` spectra of a 2-column image that follow one y column, with two classes."""
    rng = np.random.default_rng(8)
    y = rng.normal(size=(n, 1)) + 10.0
    return SpectralDataset(
        rng.normal(scale=0.05, size=(n, p)) + y * np.linspace(0.5, 1.0, p) ** 2,
        Axis(np.linspace(1000, 1500, p), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds",
        y=y,
        y_columns=["protein"],
        y_units=["%"],
        classes=["a" if i % 2 else "b" for i in range(n)],
        class_column="kind",
        metadata={"farm": np.array(["north", "south"] * (n // 2))},
        spatial=Spatial(n // 2, 2, np.arange(n), "cube"),
    )


DATA = make_data()


def pipeline(nodes: Mapping[str, tuple[str, dict[str, Any]]], *wires: str) -> Pipeline:
    """The nodes after the data node ``d``; a wire is ``"a.port b.port"``."""
    blocks = {"d": ("data.dataset", dict[str, Any]()), **nodes}
    ends = [[end.split(".") for end in wire.split()] for wire in wires]
    return Pipeline({
        "nodes": [{"node_id": n, "block_id": b, "params": p} for n, (b, p) in blocks.items()],
        "edges": [
            {"edge_id": f"e{i}", "from_node": a[0], "from_port": a[1],
             "to_node": b[0], "to_port": b[1]}
            for i, (a, b) in enumerate(ends)
        ],
    })  # fmt: skip


def run(found: Pipeline) -> Any:
    out = found.run({"dataset": DATA}, executor=ThreadExecutor())
    assert out.status == "succeeded", out.errors
    return out


def all_plots() -> Pipeline:
    """Every plot on the dataset, and all their figures combined."""
    nodes = {name: (f"plot.{name}", dict[str, Any]()) for name in PLOTS}
    return pipeline(
        {**nodes, "all": ("plot.combine", {})},
        *(f"d.spectra {name}.spectra" for name in PLOTS),
        *(f"{name}.figure all.figures" for name in PLOTS),
    )


# ---- Registry, run and cache --------------------------------------------------------


def test_every_plot_is_registered() -> None:
    registry = default_registry()
    assert len(registry) == 88
    assert {b.block_id for b in registry if b.block_id.startswith("plot.")} == {
        *(f"plot.{name}" for name in PLOTS),
        "plot.combine",
    }


def test_every_plot_runs_and_comes_back_from_the_cache_as_it_was(tmp_path: Path) -> None:
    found = all_plots()
    compiled = compile_pipeline(found.document, found.registry)

    def again() -> Any:
        return run_pipeline(
            compiled, found.document, found.registry, {"d": {"spectra": DATA}}, ThreadExecutor(),
            root_seed=0, cache=ResultCache(tmp_path / "cache", 1 << 30),
            source_keys={"d": {"spectra": "res_" + "0" * 64}},
        )  # fmt: skip

    first, second = again(), again()
    assert first.status == second.status == "succeeded", first.errors
    assert not first.cached
    assert second.cached >= {f"{name}:run" for name in (*PLOTS, "all")}
    for name in (*PLOTS, "all"):
        old, new = first.output(name, "figure"), second.output(name, "figure")
        assert isinstance(new, FigureSpec)
        assert old is not new
        assert new.to_dict() == old.to_dict()
        assert (type(new.series), type(new.selected_indices)) == (tuple, tuple)


def test_numbers_of_a_figure_are_arrays_and_not_json() -> None:
    big = make_data(400, 700)
    figure = parse_and_apply("plot.spectra", spectra=big)["figure"]
    state = encode(figure)
    assert sum(a.size for a in state.arrays.values()) >= big.X.size
    assert len(json.dumps(dict(state.values))) < 20_000
    assert decode(state)[0].to_dict() == figure.to_dict()  # type: ignore[attr-defined]


def test_a_plot_with_a_series_per_sample_is_a_few_files() -> None:
    figure = parse_and_apply("plot.scatter", {"color_by": "sample_id"}, spectra=DATA)["figure"]
    assert len(figure.series) == N
    state = encode(figure)
    assert len(state.arrays) <= 4  # one per dtype, not one per series and field
    assert decode(state)[0].to_dict() == figure.to_dict()  # type: ignore[attr-defined]


def test_figure_codec_keeps_missing_numbers_dtypes_shapes_and_warnings() -> None:
    series: dict[str, Any] = {
        "type": "points", "x": np.array([1.0, np.nan]), "z": np.arange(6).reshape(2, 3),
        "none": np.empty((0, 2)), "names": np.array(["a", "bcd"]), "one": np.float64(np.inf),
        "flags": np.array([True, False]),
    }  # fmt: skip
    warned = VibeChemWarning("BLOCK_MISSING_VALUES", {"count": 1})
    figure = FigureSpec("k", "t", (series,), {}, {}, {}, (4, 2), {}, ({"code": "C", "params": {}},))
    value, found = decode(encode(figure, [warned]))
    assert isinstance(value, FigureSpec)
    assert (value.selected_indices, value.warnings) == ((4, 2), figure.warnings)
    [back] = value.series
    for name in ("x", "z", "none", "names", "flags"):
        assert back[name].dtype == series[name].dtype
        np.testing.assert_array_equal(back[name], series[name])
    assert back["one"] == np.inf
    assert [str(w) for w in found] == [str(warned)]


def parse_and_apply(block_id: str, params: dict[str, Any] | None = None, **inputs: Any) -> Any:
    block = default_registry().get(block_id)
    parsed: Any = parse_params(block.params_type, params or {})  # pyright: ignore[reportUnknownVariableType]
    return block().apply(**inputs, params=parsed)


# ---- Brushed rows on their way (option B) -------------------------------------------


@pytest.mark.parametrize("name", TABLE_PLOTS)
def test_brushed_spectra_feed_a_model(name: str) -> None:
    out = run(
        pipeline(
            {
                "plot": (f"plot.{name}", {"selected_rows": KEPT_TEXT}),
                "snv": ("preprocess.snv", {}),
                "pls": ("model.pls", {"n_components": 2}),
            },
            "d.spectra plot.spectra", "plot.selected snv.spectra", "snv.spectra pls.spectra",
        )
    )  # fmt: skip
    selected = out.output("plot", "selected")
    assert isinstance(selected, SpectralDataset)
    assert selected.row_index.tolist() == KEPT
    assert selected.metadata is not None

    # by hand: the same rows of the dataset, SNV, PLS
    rows = DATA.subset(KEPT)
    centred = rows.X - rows.X.mean(axis=1, keepdims=True)
    snv = centred / rows.X.std(axis=1, ddof=1, keepdims=True)
    assert_close(out.output("snv", "spectra").X, snv, rtol=1e-12, atol=1e-12)
    treated = parse_and_apply("preprocess.snv", spectra=rows)
    expected = PLS().fit(treated, PLSParams(n_components=2))
    state = out.state("pls")
    assert_close(state.arrays["coefficients"], expected.arrays["coefficients"], rtol=1e-12, atol=1e-12)  # fmt: skip
    assert state.fitted_rows.row_index.tolist() == KEPT


def test_brushed_rows_pass_from_plot_to_plot_by_either_input() -> None:
    out = run(
        pipeline(
            {
                "a": ("plot.scatter", {"selected_rows": KEPT_TEXT}),
                "b": ("plot.box", {}),  # by its table input: still spectra
                "c": ("plot.bar", {"selected_rows": "5,8,9"}),
                "snv": ("preprocess.snv", {}),
            },
            "d.spectra a.spectra", "a.selected b.table", "b.selected c.table",
            "c.selected snv.spectra",
        )
    )  # fmt: skip
    assert out.output("b", "selected").row_index.tolist() == KEPT
    assert out.output("snv", "spectra").row_index.tolist() == [5, 8, 9]


def test_a_brushed_model_is_cross_validated_on_the_brushed_rows() -> None:
    out = run(
        pipeline(
            {
                "plot": ("plot.scatter", {"selected_rows": KEPT_TEXT}),
                "snv": ("preprocess.snv", {}),
                "folds": ("validate.kfold", {"k": 3}),
                "pls": ("model.pls", {"n_components": 2}),
                "cv": ("validate.cv", {}),
            },
            "d.spectra plot.spectra", "plot.selected snv.spectra", "plot.selected folds.spectra",
            "snv.spectra pls.spectra", "pls.model cv.model", "folds.folds cv.folds",
        )
    )  # fmt: skip
    results = out.output("cv", "results")
    assert results.leakage_safe
    assert sorted(results.predictions["row_index"].tolist()) == KEPT


SCORES: dict[str, tuple[str, dict[str, Any]]] = {
    "pca": ("explore.pca", {"n_components": 2}),
    "plot": ("plot.scatter", {"preset": "pca_scores", "selected_rows": "5,8,9"}),
}


def test_a_brushed_table_goes_on_as_a_table() -> None:
    out = run(
        pipeline(
            {**SCORES, "next": ("plot.box", {})},
            "d.spectra pca.spectra", "pca.scores plot.table", "plot.selected next.table",
        )
    )  # fmt: skip
    for name in ("plot", "next"):
        assert out.output(name, "selected")["row_index"].tolist() == [5, 8, 9]


@pytest.mark.parametrize("block_id", ["preprocess.snv", "model.pls", "plot.spectra"])
def test_a_brushed_table_is_refused_where_spectra_are_needed(block_id: str) -> None:
    found = pipeline(
        {**SCORES, "next": (block_id, {})},
        "d.spectra pca.spectra", "pca.scores plot.table", "plot.selected next.spectra",
    )  # fmt: skip
    with pytest.raises(PipelineInvalid) as caught:
        found.run({"dataset": DATA}, executor=ThreadExecutor())
    assert caught.value.code == PIPELINE_PORT_TYPE_MISMATCH
    assert dict(caught.value.params) == {
        "from_port": "selected", "to_port": "spectra", "from_type": "Table", "to_type": "Spectra",
    }  # fmt: skip


# ---- API ----------------------------------------------------------------------------

AUTH = {"Authorization": "Bearer test-token"}  # the client of tests/api/conftest.py


@dataclass
class Ran:
    """A project whose pipelines ran: ``plots``, and ``models`` with two cross-validations."""

    project: Project
    plots: str
    models: str

    def get(self, path: str) -> Any:
        return self.project.client.get(f"{self.project.url}{path}", headers=AUTH)

    def post(self, path: str, body: dict[str, Any]) -> Any:
        return self.project.client.post(f"{self.project.url}{path}", json=body, headers=AUTH)

    def outputs(self, node_id: str) -> dict[str, Any]:
        response = self.get(f"/pipelines/{self.plots}/nodes/{node_id}/outputs")
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["state"] == "done"
        return {o["port_id"]: o for o in body["outputs"]}

    def report(self, out: Path, fmt: str, of: str | None = None, **options: Any) -> str:
        body = {"kind": "report", "format": fmt, "output_path": str(out), "node_id": of,
                "pipeline_id": self.models, "options": options}  # fmt: skip
        response = self.post("/exports", body)
        assert response.status_code == 202, response.text
        done = _wait_export(self.project, response.json()["export_id"], timeout_s=60.0)
        assert done["status"] == "succeeded", done
        return out.read_text(encoding="utf-8")


def _put_and_run(project: Project, nodes: list[dict[str, Any]], wires: Sequence[str]) -> str:
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, edges(*wires))
    doc = project.client.get(f"{pipelines.url}/{pipeline_id}", headers=AUTH).json()
    assert finished(project, started(project, doc))["status"] == "succeeded"
    return pipeline_id


@pytest.fixture(scope="module")
def ran(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Ran]:
    patch = pytest.MonkeyPatch()
    patch.setattr(runs_module, "make_executor", Executor)
    with _client(dev=False) as client:
        project = Project(client, AUTH, tmp_path_factory.mktemp("stage8") / "gas.vibechem")
        source = node("nd_d", "data.dataset", {"dataset_id": project.import_csv().json()["dataset_id"]})  # fmt: skip
        flat = {p.replace("_", ""): p for p in FLAT}  # a node id has no other underscore
        plots = _put_and_run(
            project,
            [
                source,
                node("nd_pca", "explore.pca", {"n_components": 2}),
                *(node(f"nd_{i}", f"plot.{p}", {"selected_rows": "0,3,4"}) for i, p in flat.items()),
                node("nd_scores", "plot.scatter", {"preset": "pca_scores"}),
                node("nd_all", "plot.combine"),
                node("nd_snv", "preprocess.snv"),
            ],
            [
                "d.spectra -> pca.spectra", "pca.scores -> scores.table",
                "scatter.selected -> snv.spectra",
                *(f"d.spectra -> {p}.spectra" for p in flat),
                *(f"{p}.figure -> all.figures" for p in flat),
            ],
        )  # fmt: skip
        models = _put_and_run(
            project,
            [
                source,
                node("nd_snv", "preprocess.snv"),
                node("nd_folds", "validate.kfold", {"k": 3}),
                node("nd_pls", "model.pls", {"n_components": 2}),
                node("nd_ridge", "model.ridge"),
                node("nd_cv", "validate.cv"),
                node("nd_cvr", "validate.cv"),
            ],
            [
                "d.spectra -> snv.spectra", "d.spectra -> folds.spectra",
                "snv.spectra -> pls.spectra", "d.spectra -> ridge.spectra",
                "pls.model -> cv.model", "folds.folds -> cv.folds",
                "ridge.model -> cvr.model", "folds.folds -> cvr.folds",
            ],
        )  # fmt: skip
        yield Ran(project, plots, models)
    patch.undo()


@pytest.mark.parametrize("name", FLAT)
def test_outputs_and_summary_of_a_plot(ran: Ran, name: str) -> None:
    found = ran.outputs(f"nd_{name.replace('_', '')}")
    assert {k: v["port_type"] for k, v in found.items()} == {
        "figure": "Figure",
        "selected": "Spectra",
    }
    summary = found["figure"]["summary"]
    assert (summary["kind"], summary["n_selected"]) == (name, 3)
    assert summary["n_series"] >= 1
    assert found["selected"]["summary"]["shape"][0] == 3
    result = ran.get(f"/results/{found['figure']['result_key']}").json()
    assert (result["port_type"], result["content"]) == ("Figure", summary)


def test_spectral_map_summary() -> None:
    figure = parse_and_apply("plot.spectral_map", spectra=DATA)["figure"]
    producer: Any = None  # only a Model's summary names it
    from vibechem_engine.api.models import FigureSummary  # noqa: PLC0415
    from vibechem_engine.api.results import summary  # noqa: PLC0415

    FigureSummary.model_validate_json(json.dumps(summary(figure, producer)), strict=True)


def test_combined_figure_has_a_summary_and_no_table(ran: Ran) -> None:
    [figure] = ran.outputs("nd_all").values()
    assert figure["summary"]["kind"] == "combined"
    assert figure["summary"]["n_series"] == len(FLAT)
    for route in ("data", "preview", "preview?view=table"):
        check_error(ran.get(f"/results/{figure['result_key']}/{route}"), 422, "REQUEST_INVALID")


def test_selected_rows_are_shown_as_what_they_are(ran: Ran) -> None:
    brushed, table = ran.outputs("nd_scatter")["selected"], ran.outputs("nd_scores")["selected"]
    assert (brushed["port_type"], table["port_type"]) == ("Spectra", "Table")
    assert ran.outputs("nd_snv")["spectra"]["summary"]["shape"][0] == 3
    for output, mode in ((brushed, "lines"), (table, "table")):
        assert ran.get(f"/results/{output['result_key']}").json()["port_type"] == output["port_type"]  # fmt: skip
        preview = ran.get(f"/results/{output['result_key']}/preview")
        assert preview.status_code == 200, preview.text
        assert preview.headers["X-VibeChem-Preview-Mode"] == mode


# ---- Reports ------------------------------------------------------------------------


def test_report_files_of_one_result(ran: Ran, tmp_path: Path) -> None:
    html = ran.report(tmp_path / "r.html", "html", "nd_cv")
    assert "http://" not in html
    assert "https://" not in html
    assert "data:image/svg+xml;base64," in html

    markdown = ran.report(tmp_path / "r.md", "md", "nd_cv")
    pictures = sorted(p.name for p in (tmp_path / "r_assets").iterdir())
    assert pictures == ["fig_01.svg"]
    assert "](./r_assets/fig_01.svg)" in markdown

    text = ran.report(tmp_path / "r.txt", "txt", "nd_cv")
    assert "RMSECV" in text
    assert "<" not in text
    assert sorted(p.name for p in tmp_path.iterdir()) == ["r.html", "r.md", "r.txt", "r_assets"]
    # without a scope: the named result alone, as before Stage 8
    for report in (html, markdown, text):
        assert "nd_cvr" not in report.replace("\\", "")


def test_report_scopes_collect_the_results(ran: Ran, tmp_path: Path) -> None:
    whole = ran.report(tmp_path / "a.txt", "txt", scope="pipeline")
    assert "(nd_cv)" in whole
    assert "(nd_cvr)" in whole
    first = ran.report(tmp_path / "b.txt", "txt", "nd_cvr", scope="project")
    assert -1 < first.index("(nd_cvr)") < first.index("(nd_cv)")

    # a block without results of its own is found upstream of one
    single = ran.report(tmp_path / "c.html", "html", scope="single_block", node_id="nd_ridge")
    assert "model.ridge" in single
    assert "model.pls" not in single
    chosen = ran.report(
        tmp_path / "d.html", "html", scope="selected_blocks", node_ids=["nd_snv", "nd_cvr"]
    )
    assert "preprocess.snv" in chosen
    assert "model.pls" not in chosen


def test_report_refusals(ran: Ran, tmp_path: Path) -> None:
    def refused(location: str, **changes: Any) -> None:
        body: dict[str, Any] = {"kind": "report", "format": "txt", "output_path": str(tmp_path / "x.txt"),
                "pipeline_id": ran.models, "options": {}, **changes}  # fmt: skip
        error = check_error(ran.post("/exports", body), 422, "REQUEST_INVALID")
        assert error["params"]["errors"][0]["location"] == location

    refused("body.output_path", format="md")
    refused("body.node_id")
    refused("body.node_id", node_id="nd_gone", options={"scope": "pipeline"})
    refused("body.options.node_id", options={"scope": "single_block"})
    refused("body.options.node_id", options={"scope": "single_block", "node_id": "nd_gone"})
    refused("body.options.node_ids", options={"scope": "selected_blocks", "node_ids": ["nd_cv", "nd_gone"]})  # fmt: skip
    refused("body.pipeline_id", pipeline_id=None, options={"scope": "pipeline"})
    assert not list(tmp_path.iterdir())

    # plots alone are a report too (T7.12: any finished pipeline exports)
    body = {"pipeline_id": ran.plots, "options": {"scope": "pipeline"}}
    shown = ran.post("/exports/preview", body)
    assert shown.status_code == 200, shown.text
    assert "data:image/" in shown.json()["html"]


def test_report_preview_is_the_html_and_writes_nothing(ran: Ran, tmp_path: Path) -> None:
    body: dict[str, Any] = {"pipeline_id": ran.models, "node_id": "nd_cv", "options": {}}
    response = ran.post("/exports/preview", body)
    assert response.status_code == 200, response.text
    html = response.json()["html"]
    assert html.lower().startswith("<!doctype html>")
    assert "data:image" in html
    plain = ran.post("/exports/preview", {**body, "format": "txt"}).json()["html"]
    assert "data:image" not in plain
    for changes in ({"format": "pdf"}, {"node_id": None}, {"options": {"nope": 1}}):
        check_error(ran.post("/exports/preview", {**body, **changes}), 422, "REQUEST_INVALID")
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("fmt", ["html", "md", "txt"])
def test_leak_alert_stays_in_the_file_when_warnings_are_left_out(
    ran: Ran, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fmt: str
) -> None:
    def leaky(*args: Any) -> Any:
        value, _ = decode(*args)
        assert isinstance(value, Results)
        return replace(value, leakage_safe=False), (VibeChemWarning("SOME_WARNING"),)

    monkeypatch.setattr(exports_module, "decode", leaky)
    with_all = ran.report(tmp_path / f"a.{fmt}", fmt, "nd_cv")
    without = ran.report(tmp_path / f"b.{fmt}", fmt, "nd_cv", include_warnings=False)
    assert TEXT["en"]["section_warnings"] in with_all
    assert TEXT["en"]["section_warnings"] not in without
    for report in (with_all, without):
        assert LEAK in report.replace("\\", "")
