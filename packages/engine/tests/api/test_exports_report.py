# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_exports_report.py
"""Report exports: one self-contained HTML file with stored results (DATA_MODEL.md §2.9,
TASKS.md T6.14a). Runs use the in-process executor of ``test_runs``."""

from __future__ import annotations

import importlib
import math
import re
from collections.abc import Iterator
from html import escape as html_escape
from html import unescape
from pathlib import Path
from typing import Any

import pytest

import vibechem_engine.api.runs as runs_module
from vibechem_core.blocks import default_registry
from vibechem_core.data import Results
from vibechem_engine import references
from vibechem_engine.cache import ResultCache
from vibechem_engine.figures import FigureSpec, render_figure
from vibechem_engine.project import cache_dir
from vibechem_engine.report import ReportOptions, _Names, reference_keys  # pyright: ignore[reportPrivateUsage]
from vibechem_engine.report_text import TEXT
from vibechem_engine.runners.cached import decode

from .test_datasets import CSV, Project, check_error
from .test_exports import _wait_export  # pyright: ignore[reportPrivateUsage]
from .test_pipelines import Pipelines, _set, edges, node  # pyright: ignore[reportPrivateUsage]
from .test_runs import Executor, finished, started

pa: Any = importlib.import_module("pyarrow")  # no type information

NESTED_BLOCKS = (
    "preprocess.snv",
    "model.pls",
    "validate.kfold",
    "validate.nested_cv",
    "validate.grid_search",
)


@pytest.fixture(scope="module", autouse=True)
def _warm_matplotlib() -> None:  # pyright: ignore[reportUnusedFunction]
    """Pay matplotlib's first-use font cache scan (many seconds on macOS) outside the 5 s export wait."""
    spec = FigureSpec.model_validate(
        {"panels": [{"kind": "line", "series": [{"x": [0.0, 1.0], "y": [0.0, 1.0]}]}]}
    )
    render_figure(spec, "png")


@pytest.fixture(autouse=True)
def executor(monkeypatch: pytest.MonkeyPatch) -> Iterator[type[Executor]]:
    monkeypatch.setattr(runs_module, "make_executor", Executor)
    Executor.submitted, Executor.gate = 0, None
    yield Executor
    if Executor.gate is not None:
        Executor.gate.set()


def _nested_pipeline(project: Project, dataset_id: str) -> dict[str, Any]:
    """src -> snv -> pls; src -> kfold; pls.model -> nested.model; kfold.folds -> nested.folds."""
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_snv", "preprocess.snv"),
        node("nd_pls", "model.pls", {"n_components": 3}),
        node("nd_kfold", "validate.kfold", {"k": 3}),
        node(
            "nd_nested",
            "validate.nested_cv",
            {
                "search_space": [[None]],
                "inner_folds": {"block_id": "validate.kfold", "params": {"k": 3}},
            },
        ),
    ]
    wires = edges(
        "src.spectra -> snv.spectra",
        "src.spectra -> kfold.spectra",
        "snv.spectra -> pls.spectra",
        "pls.model -> nested.model",
        "kfold.folds -> nested.folds",
    )
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, wires)
    doc: dict[str, Any] = project.client.get(
        f"{pipelines.url}/{pipeline_id}", headers=project.auth
    ).json()
    return doc


def _cv_pipeline(project: Project, dataset_id: str) -> dict[str, Any]:
    """A fast k-fold CV of PLS on SNV spectra."""
    nodes = [
        node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
        node("nd_snv", "preprocess.snv"),
        node("nd_kfold", "validate.kfold", {"k": 3}),
        node("nd_pls", "model.pls", {"n_components": 3}),
        node("nd_cv", "validate.cv"),
    ]
    wires = edges(
        "src.spectra -> kfold.spectra",
        "src.spectra -> snv.spectra",
        "snv.spectra -> pls.spectra",
        "pls.model -> cv.model",
        "kfold.folds -> cv.folds",
    )
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, wires)
    doc: dict[str, Any] = project.client.get(
        f"{pipelines.url}/{pipeline_id}", headers=project.auth
    ).json()
    return doc


def _ran(project: Project, doc: dict[str, Any]) -> None:
    assert finished(project, started(project, doc))["status"] == "succeeded"


def _export(
    project: Project,
    doc: dict[str, Any],
    out: Path,
    node_id: str,
    **options: Any,
) -> Any:
    body = {
        "kind": "report",
        "format": "html",
        "output_path": str(out),
        "pipeline_id": doc["pipeline_id"],
        "node_id": node_id,
        "options": options,
    }
    return project.client.post(f"{project.url}/exports", json=body, headers=project.auth)


def _exported_html(
    project: Project,
    doc: dict[str, Any],
    out: Path,
    node_id: str = "nd_nested",
    **options: Any,
) -> str:
    response = _export(project, doc, out, node_id, **options)
    assert response.status_code == 202, response.text
    done = _wait_export(project, response.json()["export_id"], timeout_s=60.0)
    assert done["status"] == "succeeded", done
    assert done["error"] is None
    assert out.is_file()
    return out.read_text(encoding="utf-8")


def _result_key(project: Project, doc: dict[str, Any], node_id: str) -> str:
    response = project.client.get(
        f"{project.url}/pipelines/{doc['pipeline_id']}/nodes/{node_id}/outputs",
        headers=project.auth,
    )
    assert response.status_code == 200, response.text
    ports = response.json()["outputs"]
    [found] = [port for port in ports if port["port_type"] == "Results"]
    return str(found["result_key"])


def _section(html: str, section_id: str) -> str:
    match = re.search(rf'<section id="{section_id}">(.*?)</section>', html, flags=re.DOTALL)
    assert match is not None, section_id
    return match.group(1)


def _cells(row: str) -> list[str]:
    return [unescape(cell).strip() for cell in re.findall(r"<td[^>]*>(.*?)</td>", row, re.DOTALL)]


def _format_cell(value: Any) -> str:
    if isinstance(value, float):
        if not math.isfinite(value):
            return TEXT["en"]["not_a_number"]
        return f"{value:.8g}"
    return str(value)


def _assert_self_contained(html: str) -> None:
    lowered = html.lower()
    for forbidden in ("http://", "https://", "<script", "<link", "@import", "url("):
        assert forbidden not in lowered
    meta = (
        '<meta http-equiv="Content-Security-Policy" '
        "content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\">"
    )
    assert meta in html
    found = re.findall(r"(?:src|href)\s*=\s*([\"'])(.*?)\1", html, re.IGNORECASE)
    assert found
    for _, value in found:
        assert value.startswith("data:image/svg+xml;base64,")


def test_report_export_matches_stored_results_and_is_self_contained(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "golden.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    doc = _nested_pipeline(proj, dataset_id)
    _ran(proj, doc)

    result_key = _result_key(proj, doc, "nd_nested")
    summary_response = proj.client.get(f"{proj.url}/results/{result_key}", headers=proj.auth)
    assert summary_response.status_code == 200, summary_response.text
    metrics: dict[str, Any] = summary_response.json()["content"]["metrics"]
    assert metrics
    assert metrics["rmsecv"] is not None

    data_response = proj.client.get(f"{proj.url}/results/{result_key}/data", headers=proj.auth)
    assert data_response.status_code == 200, data_response.text
    stored: Any = pa.ipc.open_stream(data_response.content).read_all()
    assert int(stored.num_rows) == 60

    state = ResultCache(cache_dir(proj.id), 1 << 30).peek(result_key)
    assert state is not None
    stored_value = decode(state)[0]
    assert isinstance(stored_value, Results)
    outer = stored_value.details["outer"]
    assert len(outer) == 3

    html = _exported_html(proj, doc, tmp_path / "report.html")
    _assert_self_contained(html)

    # Metrics: every stored metric appears with its stored value (relative 1e-7).
    metric_table = _section(html, "metrics")
    for name, value in metrics.items():
        title = _Names(ReportOptions()).metric(name)
        match = re.search(
            rf'<tr><td>{re.escape(title)}</td><td class="num">([^<]+)</td></tr>', metric_table
        )
        assert match is not None, name
        if value is None:
            assert match.group(1) == TEXT["en"]["not_a_number"]
        else:
            assert float(match.group(1)) == pytest.approx(float(value), rel=1e-7)

    # Outer-fold table: one row per stored outer fold with the stored details values.
    outer_body = re.search(
        r"<thead><tr>\s*<th>Fold</th>\s*<th>Preprocessing</th>.*?</thead>\s*<tbody>(.*?)</tbody>",
        html,
        re.DOTALL,
    )
    assert outer_body is not None
    outer_rows = re.findall(r"<tr>(.*?)</tr>", outer_body.group(1), re.DOTALL)
    assert len(outer_rows) == len(outer)
    for row, entry in zip(outer_rows, outer, strict=True):
        cells = _cells(row)
        assert len(cells) == 4
        assert int(cells[0]) == entry["fold"] + 1  # counted from 1, as in the app
        assert (entry["chain"], cells[1]) == ("[]", TEXT["en"]["no_preprocessing"])
        assert int(cells[2]) == entry["n_lv"]
        assert float(cells[3]) == pytest.approx(entry["inner_rmsecv"], rel=1e-7)

    # Predictions table: columns in stored order and every row equal to the stored data. The row
    # number, the one repeat and the outer LVs (in the table above) are left out.
    predictions = _section(html, "diagnostics").partition("<h3>Predictions</h3>")[2]
    left_out = ("row_index", "repeat", "n_lv")
    stored_columns = [name for name in stored.column_names if name not in left_out]
    headers = [unescape(name) for name in re.findall(r"<th(?: [^>]*)?>(.*?)</th>", predictions)]
    names = _Names(ReportOptions())
    assert headers == ["Sample", *(names.column(name) for name in stored_columns[1:])]
    body = re.search(r"<tbody>(.*?)</tbody>", predictions, re.DOTALL)
    assert body is not None
    rows = re.findall(r"<tr>(.*?)</tr>", body.group(1), re.DOTALL)
    assert len(rows) == stored.num_rows
    columns = {name: stored.column(name).to_pylist() for name in stored_columns}
    columns["fold"] = [fold + 1 for fold in columns["fold"]]
    for index, row in enumerate(rows):
        assert _cells(row) == [_format_cell(column[index]) for column in columns.values()], index

    # Bibliography: exactly the cited blocks' references, formatted list + BibTeX block.
    registry = default_registry()
    expected_keys = reference_keys(doc, "nd_nested", registry)
    union: set[str] = set()
    for block_id in NESTED_BLOCKS:
        union.update(registry.meta(block_id).references)
    assert set(expected_keys) == union
    assert len(expected_keys) == len(set(expected_keys))

    bibliography = _section(html, "bibliography")
    items = [
        unescape(item).strip() for item in re.findall(r"<li>(.*?)</li>", bibliography, re.DOTALL)
    ]
    assert items == [references.format_reference(ref) for ref in references.get(expected_keys)]
    pre_match = re.search(r"<pre>(.*?)</pre>", bibliography, re.DOTALL)
    assert pre_match is not None
    bibtex = unescape(pre_match.group(1))
    assert TEXT["en"]["section_bibtex"] in bibliography
    assert re.findall(r"@\w+\{([^,]+),", bibtex) == expected_keys
    assert "TY  - " not in bibtex

    # RIS variant: same keys as RIS records, no BibTeX.
    ris_html = _exported_html(proj, doc, tmp_path / "report-ris.html", bib_format="ris")
    ris_bibliography = _section(ris_html, "bibliography")
    ris_pre_match = re.search(r"<pre>(.*?)</pre>", ris_bibliography, re.DOTALL)
    assert ris_pre_match is not None
    ris_text = unescape(ris_pre_match.group(1))
    assert TEXT["en"]["section_ris"] in ris_bibliography
    assert "@article{" not in ris_text
    assert ris_text.count("TY  - ") == len(expected_keys)
    assert ris_text.count("ER  - ") == len(expected_keys)

    # JA, VI and ZH render complete localized documents that differ from EN.
    rendered = {html}
    for language in ("ja", "vi", "zh"):
        localized = _exported_html(
            proj, doc, tmp_path / f"report-{language}.html", language=language
        )
        assert f'<html lang="{language}">' in localized
        assert TEXT[language]["title"].partition("{date}")[0] in localized
        assert TEXT[language]["section_repeat"] in localized
        assert TEXT[language]["section_methods"] in localized
        assert localized not in rendered
        rendered.add(localized)


def test_report_export_escapes_malicious_sample_id(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "xss.vibechem")
    attack = "<img src=x onerror=alert(1)>&"
    lines = CSV.read_text(encoding="utf-8").splitlines()
    cells = lines[1].split(",")
    cells[0] = attack
    lines[1] = ",".join(cells)
    evil_csv = tmp_path / "evil.csv"
    evil_csv.write_text("\n".join(lines) + "\n", encoding="utf-8")
    dataset_id = proj.import_csv(evil_csv).json()["dataset_id"]
    doc = _nested_pipeline(proj, dataset_id)
    _ran(proj, doc)

    html = _exported_html(proj, doc, tmp_path / "report.html")
    assert attack not in html
    assert html_escape(attack, quote=True) in html


def test_report_export_of_cv_node_has_no_network_references_links_or_scripts(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    proj = Project(client, auth, tmp_path / "cv.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    doc = _cv_pipeline(proj, dataset_id)
    _ran(proj, doc)
    html = _exported_html(proj, doc, tmp_path / "cv.html", node_id="nd_cv")
    _assert_self_contained(html)
    bibliography = _section(html, "bibliography")
    pre_match = re.search(r"<pre>(.*?)</pre>", bibliography, re.DOTALL)
    assert pre_match is not None
    keys = re.findall(r"@\w+\{([^,]+),", unescape(pre_match.group(1)))
    # The nested-CV-only blocks are not cited by a plain CV pipeline.
    registry = default_registry()
    assert "varma2006bias" not in keys
    assert set(keys) == set(reference_keys(doc, "nd_cv", registry))


def test_report_export_refusals(client: Any, auth: dict[str, str], tmp_path: Path) -> None:
    proj = Project(client, auth, tmp_path / "refuse.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    doc = _cv_pipeline(proj, dataset_id)
    out = tmp_path / "report.html"

    def post(**changes: Any) -> Any:
        body: dict[str, Any] = {
            "kind": "report",
            "format": "html",
            "output_path": str(out),
            "pipeline_id": doc["pipeline_id"],
            "node_id": "nd_cv",
            "options": {},
        }
        body.update(changes)
        return proj.client.post(f"{proj.url}/exports", json=body, headers=proj.auth)

    # Unavailable format stays unavailable.
    check_error(post(format="pdf"), 422, "EXPORT_FORMAT_UNAVAILABLE")

    # Wrong suffix, inside the project folder, and invalid pipeline/node/options.
    cases: list[tuple[dict[str, Any], str]] = [
        ({"output_path": str(tmp_path / "report.txt")}, "body.output_path"),
        ({"output_path": str(proj.folder / "report.html")}, "body.output_path"),
        ({"pipeline_id": "ppl_nope"}, "body.pipeline_id"),
        ({"node_id": None}, "body.node_id"),
        ({"node_id": "nd_nope"}, "body.node_id"),
        ({"options": {"unknown_field": True}}, "body.options.unknown_field"),
    ]
    for changes, location in cases:
        body = check_error(post(**changes), 422, "REQUEST_INVALID")
        assert body["params"]["errors"][0]["location"] == location, changes
    assert not out.exists()
    assert not (proj.folder / "report.html").exists()

    # A node that was never run is refused at body.node_id.
    body = check_error(post(), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.node_id"

    _ran(proj, doc)

    # A finished non-Results node (the model node) now exports cleanly!
    pls_html = _exported_html(proj, doc, tmp_path / "pls.html", node_id="nd_pls")
    assert "model.pls" in pls_html

    # Editing a param after the run makes the node stale: refused.
    edited_doc = proj.client.get(
        f"{proj.url}/pipelines/{doc['pipeline_id']}", headers=proj.auth
    ).json()
    nodes = [
        {**item, "params": {**item["params"], "n_components": 2}}
        if item["node_id"] == "nd_pls"
        else item
        for item in edited_doc["nodes"]
    ]
    response = Pipelines(proj).put(edited_doc, edited_doc["revision"], nodes=nodes)
    assert response.status_code == 200, response.text
    body = check_error(post(), 422, "REQUEST_INVALID")
    assert body["params"]["errors"][0]["location"] == "body.node_id"
    assert "Run the pipeline first" in body["params"]["errors"][0]["detail"]
    assert not out.exists()


@pytest.mark.parametrize("language", ["en", "ja", "vi", "zh"])
def test_preview_before_any_run_is_a_notice_and_the_export_is_refused(
    client: Any, auth: dict[str, str], tmp_path: Path, language: str
) -> None:
    """The report dialog opens on a pipeline that never ran: nothing to show is no bad request."""
    proj = Project(client, auth, tmp_path / "new.vibechem")
    doc = _cv_pipeline(proj, proj.import_csv().json()["dataset_id"])
    out = tmp_path / "report.html"

    def post(route: str, options: dict[str, Any], **extra: Any) -> Any:
        body = {"pipeline_id": doc["pipeline_id"], "options": options, **extra}
        return proj.client.post(f"{proj.url}/{route}", json=body, headers=proj.auth)

    ranges: list[tuple[dict[str, Any], dict[str, Any], str]] = [
        ({"scope": "pipeline"}, {}, "body.options.scope"),
        ({"scope": "project"}, {}, "body.options.scope"),
        ({"scope": "project"}, {"pipeline_id": None}, "body.options.scope"),
        ({"scope": "single_block", "node_id": "nd_cv"}, {}, "body.options.node_id"),
        ({"scope": "selected_blocks", "node_ids": ["nd_pls", "nd_cv"]}, {}, "body.options.node_ids"),
        ({}, {"node_id": "nd_cv"}, "body.node_id"),
    ]  # fmt: skip
    for options, extra, location in ranges:
        for fmt in ("html", "md", "txt"):
            shown = post("exports/preview", {**options, "language": language}, format=fmt, **extra)
            assert shown.status_code == 200, shown.text
            html = shown.json()["html"]
            assert TEXT[language]["no_results"] in unescape(html)
            assert "<table" not in html
            assert "<script" not in html
        # a file without results is still refused
        kind = {"kind": "report", "format": "html", "output_path": str(out)}
        body = check_error(post("exports", options, **kind, **extra), 422, "REQUEST_INVALID")
        assert body["params"]["errors"][0]["location"] == location, options

    # a request that is wrong stays wrong
    for options, extra in (
        ({"scope": "single_block", "node_id": "nd_gone"}, {}),
        ({"scope": "selected_blocks", "node_ids": ["nd_cv", "nd_gone"]}, {}),
        ({"scope": "pipeline"}, {"node_id": "nd_gone"}),
        ({"scope": "pipeline"}, {"pipeline_id": "ppl_gone"}),
        ({"scope": "nope"}, {}),
    ):
        check_error(post("exports/preview", options, **extra), 422, "REQUEST_INVALID")
    assert not out.exists()


def _make_pipeline(
    project: Project, nodes: list[dict[str, Any]], wires: list[dict[str, Any]]
) -> dict[str, Any]:
    pipelines = Pipelines(project)
    pipeline_id = _set(pipelines, nodes, wires)
    doc: dict[str, Any] = project.client.get(
        f"{pipelines.url}/{pipeline_id}", headers=project.auth
    ).json()
    return doc


def _assert_preview_and_exports_succeed(
    project: Project,
    doc: dict[str, Any],
    out_dir: Path,
    *,
    expected_ref_keys: set[str],
    expected_substrings: tuple[str, ...] = (),
) -> str:
    """Verify preview + file export succeed in html, md, and txt for scope='pipeline'."""
    html_preview = ""
    for fmt in ("html", "md", "txt"):
        preview = project.client.post(
            f"{project.url}/exports/preview",
            json={
                "pipeline_id": doc["pipeline_id"],
                "format": fmt,
                "options": {
                    "scope": "pipeline",
                    "include_bibliography": True,
                    "bib_format": "bibtex",
                },
            },
            headers=project.auth,
        )
        assert preview.status_code == 200, preview.text
        body = preview.json()["html"]
        assert TEXT["en"]["no_results"] not in unescape(body)
        if fmt == "html":
            html_preview = body

        out = out_dir / f"report.{fmt}"
        exported = project.client.post(
            f"{project.url}/exports",
            json={
                "kind": "report",
                "format": fmt,
                "output_path": str(out),
                "pipeline_id": doc["pipeline_id"],
                "options": {
                    "scope": "pipeline",
                    "include_bibliography": True,
                    "bib_format": "bibtex",
                },
            },
            headers=project.auth,
        )
        assert exported.status_code == 202, exported.text
        done = _wait_export(project, exported.json()["export_id"], timeout_s=60.0)
        assert done["status"] == "succeeded", done
        assert out.is_file()
        content = out.read_text(encoding="utf-8")
        assert content.strip()
        if fmt in ("html", "md"):
            for key in expected_ref_keys:
                assert key in content

    for text in expected_substrings:
        assert text in html_preview
    return html_preview


def test_report_export_and_preview_for_preprocess_only_pipeline(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    """(a) Dataset -> Baseline correction (preprocess-only pipeline)."""
    proj = Project(client, auth, tmp_path / "baseline.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    doc = _make_pipeline(
        proj,
        [
            node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
            node("nd_base", "preprocess.baseline", {"method": "als", "lam": 1e5}),
        ],
        edges("src.spectra -> base.spectra"),
    )
    _ran(proj, doc)

    expected_keys = {"eilers2005asls"}  # the paper of the method that ran
    html = _assert_preview_and_exports_succeed(
        proj,
        doc,
        tmp_path / "out_base",
        expected_ref_keys=expected_keys,
        expected_substrings=("preprocess.baseline", "data:image/svg+xml;base64,"),
    )
    _assert_self_contained(html)

    # Also test RIS format & all 4 languages on a non-Results pipeline
    for lang in ("en", "ja", "vi", "zh"):
        res = proj.client.post(
            f"{proj.url}/exports/preview",
            json={
                "pipeline_id": doc["pipeline_id"],
                "format": "html",
                "options": {
                    "scope": "pipeline",
                    "language": lang,
                    "include_bibliography": True,
                    "bib_format": "ris",
                },
            },
            headers=proj.auth,
        )
        assert res.status_code == 200, res.text
        assert "TY  - " in unescape(res.json()["html"])


def test_report_export_and_preview_for_pca_explore_pipeline(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    """(b) Dataset -> PCA (explore pipeline)."""
    proj = Project(client, auth, tmp_path / "pca.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    doc = _make_pipeline(
        proj,
        [
            node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
            node("nd_pca", "explore.pca", {"n_components": 3}),
        ],
        edges("src.spectra -> pca.spectra"),
    )
    _ran(proj, doc)

    expected_keys = set(default_registry().meta("explore.pca").references)
    html = _assert_preview_and_exports_succeed(
        proj,
        doc,
        tmp_path / "out_pca",
        expected_ref_keys=expected_keys,
        expected_substrings=("explore.pca", "PC 1", "data:image/svg+xml;base64,"),
    )
    _assert_self_contained(html)
    assert '<section id="metrics">' in html
    assert '<section id="diagnostics">' in html
    assert "<td>PC 3</td>" in html
    assert "<td>PC 4</td>" not in html  # three were kept, and their variance is the total


def test_report_export_and_preview_for_model_without_validation(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    """(c) Dataset -> SNV -> PLS (model without Validation)."""
    proj = Project(client, auth, tmp_path / "pls.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    doc = _make_pipeline(
        proj,
        [
            node("nd_src", "data.dataset", {"dataset_id": dataset_id}),
            node("nd_snv", "preprocess.snv"),
            node("nd_pls", "model.pls", {"n_components": 3}),
        ],
        edges("src.spectra -> snv.spectra", "snv.spectra -> pls.spectra"),
    )
    _ran(proj, doc)

    registry = default_registry()
    expected_keys = set(registry.meta("preprocess.snv").references) | set(
        registry.meta("model.pls").references
    )
    html = _assert_preview_and_exports_succeed(
        proj,
        doc,
        tmp_path / "out_pls",
        expected_ref_keys=expected_keys,
        expected_substrings=("preprocess.snv", "model.pls", "data:image/svg+xml;base64,"),
    )
    _assert_self_contained(html)


def test_report_export_and_preview_for_full_cv_pipeline_preserves_behavior(
    client: Any, auth: dict[str, str], tmp_path: Path
) -> None:
    """(d) Dataset -> SNV -> PLS -> Cross-validation (full validation pipeline)."""
    proj = Project(client, auth, tmp_path / "cv_full.vibechem")
    dataset_id = proj.import_csv().json()["dataset_id"]
    doc = _cv_pipeline(proj, dataset_id)
    _ran(proj, doc)

    expected_keys = set(reference_keys(doc, "nd_cv", default_registry()))
    html = _assert_preview_and_exports_succeed(
        proj,
        doc,
        tmp_path / "out_cv",
        expected_ref_keys=expected_keys,
        expected_substrings=("RMSECV",),
    )
    # Exactly one results section (nd_cv covers all upstream nodes; no duplicate non-Results sections).
    assert html.count('<section id="results"') == 1
