# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage8_reports.py
"""Report range, form, contents, number format, presets and file types (Stage 8.3)."""

from __future__ import annotations

import base64
import io
import re
import subprocess
import sys
from dataclasses import replace
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import unquote

import numpy as np
import pytest
from PIL import Image
from pydantic import ValidationError

from vibechem_core.blocks import default_registry
from vibechem_core.data import Results
from vibechem_core.errors import VibeChemWarning
from vibechem_engine import report as report_module
from vibechem_engine.report import (
    ReportDataset,
    ReportOptions,
    ReportRun,
    ReportSource,
    ReportStep,
    dump_presets,
    load_presets,
    render_markdown,
    render_preview,
    render_report,
    render_text,
    write_report,
)
from vibechem_engine.report_text import TEXT

EN = TEXT["en"]
SNV_KEY = default_registry().meta("preprocess.snv").references[0]
PLS_KEY = default_registry().meta("model.pls").references[0]
KEYS = [SNV_KEY, PLS_KEY]
LABELS = {
    "blocks.preprocess.snv.title": "SNV",
    "blocks.model.pls.title": "PLS regression",
    "blocks.model.pls.params.n_components": "Latent variables (LVs)",
    "blocks.model.pls.params.algorithm": "Algorithm",
    "blocks.model.pls.params.algorithm.options.nipals": "NIPALS",
    "metrics.names.rmsecv": "Prediction error (RMSECV)",
    "warnings.block.pls_components_capped": "{{from}} were asked for, {{to, number}} were used.",
}
EVIL = '<img src=x onerror=alert(1)>![p](http://evil.test/x.png)|"\n# h'


def _png() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (4, 3), "white").save(buffer, format="PNG")
    return buffer.getvalue()


def _source(**changes: Any) -> ReportSource:
    truth = np.array([1.0, 2.0, 3.0, 4.0])
    source = ReportSource(
        project_name="Demo project",
        pipeline_id="pl_1",
        pipeline_name="Gasoline",
        revision=2,
        node_id="nd_cv",
        node_label="CV result",
        results=Results(
            kind="cv",
            metrics={"rmsecv": 0.123456789, "r2": 0.5, "bias": -0.00001, "press": float("nan")},
            y_unit="%",
            predictions={
                "sample_id": np.array(["s1", "s2", "s3", "s4"]),
                "y_true_a": truth,
                "y_pred_a": truth + 0.125,
                "fold": np.array([1, 1, 2, 2]),
            },
            details={
                "outer": [
                    {"fold": 1, "repeat": 1, "chain": "snv", "n_lv": 2, "inner_rmsecv": 1234.5}
                ]
            },
        ),
        steps=(
            ReportStep("nd_snv", "SNV", "preprocess.snv", "1.2.3", {}),
            ReportStep("nd_pls", "PLS", "model.pls", "4.5.6", {"n_components": 3}),
        ),
        datasets=(ReportDataset("nd_src", "ds_1", "Gasoline NIR", 60, "res_abc123"),),
        run=ReportRun("run_1", 7421, "2026-01-01T00:00:00Z", "2026-01-01T00:01:00Z", 2),
        versions={"vibechem-engine": "9.8.7", "python": "3.12.0"},
        generated_at="2026-01-01T00:02:00Z",
    )
    return replace(source, **changes)


def _other(pipeline_id: str = "pl_2", node_id: str = "nd_other") -> ReportSource:
    return _source(
        pipeline_id=pipeline_id,
        pipeline_name="Olive oil",
        node_id=node_id,
        node_label="Other CV",
        steps=(ReportStep("nd_msc", "MSC", "preprocess.msc", "1.0.0", {}),),
    )


def _opts(**changes: Any) -> ReportOptions:
    return ReportOptions.model_validate(changes)


class _Loads(HTMLParser):
    """Collects every tag name and every attribute that can make a browser load something."""

    def __init__(self) -> None:
        super().__init__()
        self.tags: set[str] = set()
        self.urls: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.tags.add(tag)
        loading = {"src", "href", "srcset", "data", "poster", "background", "action"}
        self.urls += [value or "" for name, value in attrs if name in loading]


def _loads(html: str) -> _Loads:
    parser = _Loads()
    parser.feed(html)
    return parser


def _pictures(markdown: str) -> list[str]:
    return re.findall(r"(?<!\\)!\[[^\]]*\]\(([^)\s]+)\)", markdown)


# --- file types ---------------------------------------------------------------------------


def test_html_is_one_offline_file_with_every_picture_inside(tmp_path: Path) -> None:
    source = _source(canvas_png=_png(), project_name=EVIL, warnings=(EVIL,))
    out = tmp_path / "report.html"
    write_report(source, KEYS, _opts(include_canvas_image=True), "html", out)

    assert [path.name for path in tmp_path.iterdir()] == ["report.html"]
    loads = _loads(out.read_text(encoding="utf-8"))
    assert len(loads.urls) == 2  # the plot and the canvas
    plot, canvas = loads.urls
    assert canvas == f"data:image/png;base64,{base64.b64encode(_png()).decode()}"
    assert plot.startswith("data:image/svg+xml;base64,")
    assert b"<svg" in base64.b64decode(plot.split(",", 1)[1])
    assert not loads.tags & {"script", "link", "iframe", "object", "embed", "base", "a"}


def test_markdown_saves_pictures_beside_it_and_every_link_resolves(tmp_path: Path) -> None:
    out = tmp_path / "my report (1) 50% é.md"
    options = _opts(include_canvas_image=True)
    write_report(_source(canvas_png=_png()), KEYS, options, "md", out)

    links = _pictures(out.read_text(encoding="utf-8"))
    assert len(links) == 2
    folder = tmp_path / "my report (1) 50% é_assets"
    files = [tmp_path / unquote(link) for link in links]
    assert all(link.startswith("./") for link in links)
    assert {path.resolve() for path in files} == {path.resolve() for path in folder.iterdir()}
    assert b"<svg" in files[0].read_bytes()
    assert files[1].read_bytes() == _png()


def test_markdown_without_pictures_makes_no_folder(tmp_path: Path) -> None:
    write_report(_source(), KEYS, _opts(include_plots=False), "md", tmp_path / "r.md")
    assert [path.name for path in tmp_path.iterdir()] == ["r.md"]


def test_markdown_escapes_user_text_and_keeps_table_shape() -> None:
    source = _source(project_name=EVIL, warnings=(EVIL,))
    text, pictures = render_markdown(source, KEYS, _opts(), "r_assets")
    assert "<img" not in text
    assert _pictures(text) == [f"./r_assets/{name}" for name in pictures]
    row = next(line for line in text.splitlines() if line.startswith("| Project "))
    assert len(re.findall(r"(?<!\\)\|", row)) == 3
    assert "\n# h" not in text


@pytest.mark.parametrize("folder", ["", ".", "..", "../x", "a/b"])
def test_markdown_refuses_a_picture_folder_that_is_not_beside_the_file(folder: str) -> None:
    with pytest.raises(ValueError, match="folder"):
        render_markdown(_source(), KEYS, _opts(), folder)


def test_markdown_refuses_a_linked_picture_folder(tmp_path: Path) -> None:
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    link = tmp_path / "r_assets"
    if sys.platform == "win32":  # a junction needs no administrator rights
        subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link), str(elsewhere)],
            check=True,
            capture_output=True,
        )
    else:
        link.symlink_to(elsewhere, target_is_directory=True)
    with pytest.raises(ValueError, match="link"):
        write_report(_source(), KEYS, _opts(), "md", tmp_path / "r.md")
    assert list(elsewhere.iterdir()) == []
    assert not (tmp_path / "r.md").exists()


def test_text_holds_tables_numbers_and_references_only(tmp_path: Path) -> None:
    out = tmp_path / "r.txt"
    source = _source(canvas_png=_png())
    write_report(source, KEYS, _opts(include_canvas_image=True), "txt", out)
    assert [path.name for path in tmp_path.iterdir()] == ["r.txt"]
    text = out.read_text(encoding="utf-8")
    assert re.search(r"^RMSECV +0\.12345679$", text, re.MULTILINE)
    assert "Gasoline NIR" in text
    assert re.search(r"^s4 +3 +4 +4\.125$", text, re.MULTILINE)
    assert not re.search(r"<[a-zA-Z/!]", text)
    assert "![" not in text
    for absent in ("plot_caption", "canvas_alt", "section_methods"):
        assert EN[absent] not in text
    assert EN["section_bibliography"] in text  # every file type cites its methods (T7.12)


def test_text_columns_line_up_with_wide_japanese_characters() -> None:
    text = render_text(_source(), KEYS, _opts(language="ja", form="summary"))
    lines = text.splitlines()
    index = next(i for i, line in enumerate(lines) if line.startswith("データセット  "))
    # The header is 12 cells wide, as is the ASCII name below it: both columns end together
    assert lines[index].startswith("データセット  サンプル数")
    assert lines[index + 2].startswith("Gasoline NIR  ")


def test_an_unknown_format_is_refused(tmp_path: Path) -> None:
    fmt: Any = "docx"
    with pytest.raises(ValueError, match="docx"):
        write_report(_source(), KEYS, _opts(), fmt, tmp_path / "r.docx")
    assert list(tmp_path.iterdir()) == []


def test_preview_is_the_html_of_what_the_chosen_file_type_holds() -> None:
    # An SVG carries its creation time and random ids, so compare without the plot.
    bare = _opts(form="summary", include_plots=False)
    assert render_preview(_source(), KEYS, bare) == render_report(_source(), KEYS, bare)
    assert "<img" in render_preview(_source(), KEYS, _opts(form="summary"))
    as_text = render_preview(_source(), KEYS, _opts(), "txt")
    assert "<table>" in as_text
    assert "<img" not in as_text
    assert f"<h2>{EN['section_methods']}</h2>" not in as_text


# --- numbers ------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("changes", "rmsecv", "r2", "bias", "inner", "y_pred"),
    [
        ({}, "0.12345679", "0.5", "-1e-05", "1234.5", "1.125"),
        ({"decimal_sign": ","}, "0,12345679", "0,5", "-1e-05", "1234,5", "1,125"),
        ({"number_format": "decimals"}, "0.1235", "0.5000", "0.0000", "1234.5000", "1.1250"),
        (
            {"number_format": "decimals", "precision": 2, "decimal_sign": ","},
            "0,12",
            "0,50",
            "0,00",
            "1234,50",
            "1,12",
        ),
        ({"number_format": "decimals", "precision": 0}, "0", "0", "0", "1234", "1"),
        (
            {"number_format": "sigfigs", "precision": 3},
            "0.123",
            "0.500",
            "-1.00e-05",
            "1234",
            "1.12",
        ),
        (
            {"number_format": "sigfigs", "precision": 4, "decimal_sign": ","},
            "0,1235",
            "0,5000",
            "-1,000e-05",
            "1234",
            "1,125",
        ),
    ],
)
def test_numbers_are_formatted_the_same_way_in_every_format(
    changes: dict[str, Any], rmsecv: str, r2: str, bias: str, inner: str, y_pred: str
) -> None:
    options = _opts(include_plots=False, **changes)
    html = render_report(_source(), KEYS, options)
    markdown, _ = render_markdown(_source(), KEYS, options, "r_assets")
    text = render_text(_source(), KEYS, options)
    shown = {"RMSECV": rmsecv, "r2": r2, "bias": bias, "PRESS": EN["not_a_number"]}
    for name, value in shown.items():
        assert f'<tr><td>{name}</td><td class="num">{value}</td></tr>' in html
        assert f"| {name} | {value} |" in markdown
        assert re.search(rf"^{name} +{re.escape(value)}$", text, re.MULTILINE)
    for value in (inner, y_pred):
        assert f">{value}<" in html
        assert f"| {value} |" in markdown
        assert re.search(rf"(?<!\S){re.escape(value)}(?!\S)", text)
    assert ">s1<" in html  # text and whole numbers stay as they are
    assert ">60<" in html


def test_number_options_are_checked() -> None:
    for bad in (
        {"precision": -1},
        {"precision": 16},
        {"precision": True},
        {"number_format": "sigfigs", "precision": 0},
        {"decimal_sign": ";"},
        {"number_format": "scientific"},
    ):
        with pytest.raises(ValidationError):
            _opts(**bad)


# --- range --------------------------------------------------------------------------------


def test_project_range_holds_every_source_and_pipeline_range_the_first_pipeline() -> None:
    sources = [_source(), _other("pl_1", "nd_cv2"), _other()]
    whole = render_report(sources, KEYS, _opts(scope="project", include_plots=False))
    assert whole.count('<section id="results') == 3
    ids = _section_ids(whole)
    assert len(ids) == len(set(ids))
    assert f"{EN['section_results']}: Olive oil, Other CV" in whole

    pipeline = render_report(sources, KEYS, _opts(scope="pipeline", include_plots=False))
    assert pipeline.count('<section id="results') == 2
    assert "pl_2" not in pipeline


def test_the_range_defaults_to_the_pipeline() -> None:
    assert _opts().scope == "pipeline"
    assert _opts().form == "full"


def test_single_block_shows_that_block_and_cites_only_it() -> None:
    options = _opts(scope="single_block", node_id="nd_snv")
    html = render_report(_source(), KEYS, options)
    assert "preprocess.snv 1.2.3" in html
    assert "model.pls" not in html
    assert f"{{{SNV_KEY}," in html
    assert f"{{{PLS_KEY}," not in html
    assert '<section id="results"' not in html
    assert "RMSECV" not in html
    # One block is not the whole pipeline, and no result is shown: the text must not claim either
    assert EN["methods_steps"].split("{")[0] not in html
    assert EN["methods_validation_cv"].split("{")[0] not in html


def test_selected_blocks_keep_the_results_of_a_selected_result_block() -> None:
    options = _opts(scope="selected_blocks", node_ids=["nd_pls", "nd_cv"])
    html = render_report(_source(), KEYS, options)
    assert "RMSECV" in html
    assert "model.pls" in html
    assert "preprocess.snv" not in html


def test_a_block_shared_by_two_results_is_listed_once() -> None:
    second = _source(node_id="nd_cv2", node_label="Second")
    options = _opts(scope="single_block", node_id="nd_snv")
    text = render_text([_source(), second], KEYS, options)
    assert text.count("preprocess.snv") == 1


def test_a_range_that_names_a_missing_block_is_refused() -> None:
    options = _opts(scope="selected_blocks", node_ids=["nd_pls", "nd_gone"])
    with pytest.raises(ValueError, match="nd_gone"):
        render_report(_source(), KEYS, options)
    with pytest.raises(ValueError, match="at least one"):
        render_report([], KEYS, _opts())


@pytest.mark.parametrize(
    ("changes", "field"),
    [({"scope": "selected_blocks"}, "node_ids"), ({"scope": "single_block"}, "node_id")],
)
def test_a_block_range_needs_its_blocks(changes: dict[str, Any], field: str) -> None:
    with pytest.raises(ValidationError) as caught:
        _opts(**changes)
    assert caught.value.errors()[0]["loc"] == (field,)


# --- form and contents --------------------------------------------------------------------


def _section_ids(html: str) -> list[str]:
    return re.findall(r'<section id="([^"]+)"', html)


def test_forms_pick_their_sections() -> None:
    full = render_report(_source(), KEYS, _opts(form="full"))
    assert _section_ids(full) == [
        "results",
        "data",
        "steps",
        "metrics",
        "diagnostics",
        "methods",
        "bibliography",
        "repeat",
    ]
    summary = render_report(_source(), KEYS, _opts(form="summary"))
    assert _section_ids(summary) == ["results", "data", "repeat"]
    assert "RMSECV" in summary
    assert "<img" in summary
    assert EN["section_steps"] not in summary
    assert EN["section_outer_folds"] not in summary


def test_methods_text_is_prose_and_references_in_every_format() -> None:
    options = _opts(form="methods_text", include_methods_paragraph=False)
    html = render_report(_source(), KEYS, options)
    assert _section_ids(html) == ["methods", "bibliography"]
    markdown, pictures = render_markdown(_source(), KEYS, options, "r_assets")
    assert pictures == {}
    text = render_text(_source(), KEYS, options)
    for rendered in (html, markdown, text):
        assert "60 samples in total" in rendered
        assert "Geladi" in rendered


@pytest.mark.parametrize(
    ("toggle", "needle"),
    [
        ("include_settings", "n components: 3"),
        ("include_tables", "a, predicted"),
        ("include_plots", "<img"),
        ("include_warnings", "Kept 59 of 60 rows"),
        ("include_versions", "9.8.7"),
        ("include_versions", "4.5.6"),
        ("include_seed", "7421"),
    ],
)
def test_each_contents_choice_removes_its_part_everywhere(toggle: str, needle: str) -> None:
    source = _source(warnings=("Kept 59 of 60 rows",))
    assert needle in render_report(source, KEYS, _opts())
    assert needle not in render_report(source, KEYS, _opts(**{toggle: False}))


def test_seed_and_version_sentences_split_when_only_one_is_wanted() -> None:
    no_seed = render_text(_source(), [], _opts(form="methods_text", include_seed=False))
    assert "9.8.7" in no_seed
    assert "7421" not in no_seed
    no_version = render_text(_source(), [], _opts(form="methods_text", include_versions=False))
    assert "7421" in no_version
    assert "9.8.7" not in no_version


def test_a_leaky_result_warns_in_every_form_and_format() -> None:
    base_results = _source().results
    assert base_results is not None
    leaky = _source(results=replace(base_results, leakage_safe=False))
    for form in ("summary", "full", "methods_text"):
        options = _opts(form=form)
        assert EN["leakage_warning"] in render_report(leaky, KEYS, options)
        assert EN["leakage_warning"] in render_text(leaky, KEYS, options)
        markdown, _ = render_markdown(leaky, KEYS, options, "r_assets")
        assert EN["leakage_warning"] in markdown


def test_the_leak_alert_stays_when_the_other_warnings_are_left_out() -> None:
    base_results = _source().results
    assert base_results is not None
    results = replace(base_results, leakage_safe=False)
    leaky = _source(results=results, warnings=("Kept 59 of 60 rows",))
    for form in ("summary", "full", "methods_text"):
        options = _opts(form=form, include_warnings=False)
        markdown, _ = render_markdown(leaky, KEYS, options, "r_assets")
        for text in (
            render_report(leaky, KEYS, options), render_text(leaky, KEYS, options), markdown,
        ):  # fmt: skip
            assert EN["leakage_warning"] in text
            assert "Kept 59 of 60 rows" not in text


def test_an_asked_for_canvas_picture_that_is_missing_is_said_not_hidden() -> None:
    assert EN["canvas_missing"] in render_report(_source(), KEYS, _opts(include_canvas_image=True))
    assert EN["canvas_missing"] not in render_report(_source(), KEYS, _opts())


def test_a_canvas_picture_must_be_a_png() -> None:
    source = _source(canvas_png=b"<svg onload='alert(1)'/>")
    with pytest.raises(ValueError, match="PNG"):
        render_report(source, KEYS, _opts(include_canvas_image=True))


# --- the reader first -----------------------------------------------------------------------


def _visible(html: str) -> str:
    return re.sub(r"<[^>]+>", " ", re.sub(r"<(style|pre)>.*?</\1>", " ", html, flags=re.DOTALL))


def test_ids_versions_and_times_only_come_at_the_end() -> None:
    html = render_report(_source(), KEYS, _opts(labels=LABELS))
    before, _, record = html.partition('<section id="repeat">')
    exact = ("run_1", "pl_1", "nd_cv", "res_abc123", "2026-01-01T00:00:00Z", "model.pls 4.5.6")
    for text in exact:
        assert text not in _visible(before)
        assert text in record
    assert not re.search(r"\b(n_components|sample_id|y_true|rmsecv|preprocess\.)", _visible(before))


def test_the_summary_says_what_was_predicted_on_what_and_how_well() -> None:
    html = render_report(_source(), KEYS, _opts(labels=LABELS))
    results = html.partition('<section id="results">')[2].partition("</section>")[0]
    rows = dict(re.findall(r"<tr><th>(.*?)</th><td>(.*?)</td></tr>", results))
    assert rows == {
        EN["label_predicted"]: "a (%)",
        EN["label_model"]: "PLS",
        EN["label_samples"]: "60 from Gasoline NIR",
        EN["label_checked"]: "Cross-validation, 1 folds",
        "Prediction error (RMSECV)": "0.123 %",
    }


def test_steps_show_the_changed_settings_and_the_record_shows_all() -> None:
    step = ReportStep("nd_pls", "", "model.pls", "1", {"n_components": 3, "algorithm": "simpls"})
    html = render_report(_source(steps=(step,)), KEYS, _opts(labels=LABELS))
    steps, _, rest = html.partition('<section id="steps">')[2].partition("</section>")
    assert "1. PLS regression" in steps
    assert "Latent variables (LVs)" in steps
    assert "Algorithm" not in steps
    assert "Algorithm: simpls" in rest
    changed = replace(step, params={"algorithm": "nipals"})
    html = render_report(_source(steps=(changed,)), KEYS, _opts(labels=LABELS))
    assert "<td>Algorithm</td><td>NIPALS</td>" in html


def test_warnings_use_the_text_of_the_app() -> None:
    warning = VibeChemWarning("BLOCK_PLS_COMPONENTS_CAPPED", {"from": 20, "to": 8})
    source = _source(warnings=(warning,))
    labelled = render_report(source, KEYS, _opts(labels=LABELS))
    assert "20 were asked for, 8 were used." in labelled
    plain = render_report(source, KEYS, _opts())
    assert "Pls components capped (from: 20, to: 8)" in plain
    assert "BLOCK_PLS" not in labelled + plain


def test_a_wide_table_is_split_and_every_part_names_its_samples() -> None:
    results = _source().results
    assert results is not None
    more = {f"score_{name}": np.zeros(4) for name in "abcdefgh"}
    source = _source(results=replace(results, predictions={**(results.predictions or {}), **more}))
    text = render_text(source, KEYS, _opts())
    heads = [line for line in text.splitlines() if line.startswith("Sample  ")]
    assert len(heads) == 2
    assert "Score, h" in heads[1]


def test_every_tested_model_has_its_metrics() -> None:
    def entry(node_id: str, error: float) -> dict[str, Any]:
        test = {"metrics": {"rmsecv": error, "r2cv": 0.9}, "details": {}}
        return {"node_id": node_id, "block_id": "model.pls", "status": "succeeded", "n_lv": 2,
                "tests": [test]}  # fmt: skip

    failed: dict[str, Any] = {
        "node_id": "nd_c",
        "block_id": "model.pcr",
        "status": "failed",
        "tests": [],
    }
    tests = [{"id": "t1", "type": "kfold", "params": {"k": 5}}]
    models = [entry("nd_pls", 0.25), entry("nd_b", 0.5), failed]
    base_results = _source().results
    assert base_results is not None
    results = replace(base_results, details={"tests": tests, "models": models})
    html = render_report(_source(results=results), KEYS, _opts())
    first = html.partition('<section id="data">')[0]
    for row in (("PLS", "2", "0.250 %"), ("pls", "2", "0.500 %"), ("pcr", "", EN["failed"])):
        assert f'<tr><td>{row[0]}</td><td class="num">{row[1]}</td>' in first
        assert f">{row[2]}<" in first


def test_the_references_hold_no_remarks_of_ours() -> None:
    registry = default_registry()
    every = {key for item in registry.block_ids() for key in registry.meta(item).references}
    html = render_report(_source(), sorted(every), _opts(form="methods_text"))
    assert not re.search(r"Quan\b|added T\d|note +=", html)


# --- presets ------------------------------------------------------------------------------


def test_presets_round_trip_through_json() -> None:
    presets = {
        "Paper 日本": _opts(language="ja", number_format="sigfigs", precision=3),
        "One block": _opts(scope="single_block", node_id="nd_1", decimal_sign=","),
    }
    assert load_presets(dump_presets(presets)) == presets
    assert load_presets("{}") == {}


@pytest.mark.parametrize(
    "text", ["", "[]", '{"a": {"unknown": 1}}', '{" ": {}}', '{"a": {"precision": "4"}}']
)
def test_damaged_presets_are_refused(text: str) -> None:
    with pytest.raises(ValidationError):
        load_presets(text)


def test_report_can_be_imported_before_the_api() -> None:
    code = "import vibechem_engine.report"
    subprocess.run([sys.executable, "-c", code], check=True, capture_output=True)


# --- Chinese, and charts that are left out (R144) -----------------------------------------


_SAME_IN_CHINESE = {"label_vibechem_version", "label_python", "label_numpy"}  # names


def test_every_chinese_text_is_translated() -> None:
    zh = TEXT["zh"]
    assert set(zh) == set(EN)
    assert {key for key in EN if zh[key] == EN[key]} == _SAME_IN_CHINESE
    for key in EN:
        assert set(re.findall(r"{\w+}", zh[key])) == set(re.findall(r"{\w+}", EN[key])), key
    han = re.compile(r"[\u4e00-\u9fff]")
    assert {key for key in EN if not han.search(zh[key])} == _SAME_IN_CHINESE
    kana = re.compile(r"[\u3040-\u30ff]")
    assert not [key for key in zh if kana.search(zh[key])]


def test_a_chinese_report_has_no_english_heading_or_label() -> None:
    options = _opts(language="zh")
    html = render_report(_source(), KEYS, options)
    markdown, _ = render_markdown(_source(), KEYS, options, "x_assets")
    text = render_text(_source(), KEYS, options)
    assert '<html lang="zh"' in html
    assert "2026年1月1日" in html
    for page in (html, markdown, text):
        for key in ("section_results", "section_data", "section_steps", "section_repeat"):
            assert TEXT["zh"][key] in page
    headings = re.findall(r"<h[23][^>]*>([^<]+)</h[23]>", html)
    assert headings
    english = {value for key, value in EN.items() if key not in _SAME_IN_CHINESE}
    assert not english & {heading.strip() for heading in headings}
    cells = {c.strip() for c in re.findall(r"<t[hd][^>]*>([^<]+)</t[hd]>", html)}
    assert not english & cells


def _columns_source(n: int, bad: tuple[str, ...] = ()) -> ReportSource:
    truth = np.array([1.0, 2.0, 3.0])
    predictions: dict[str, Any] = {}
    for name in (*(f"y{i}" for i in range(n)), *bad):
        predictions[f"y_true_{name}"] = truth
        predictions[f"y_pred_{name}"] = truth * np.nan if name in bad else truth + 0.1
    return _source(results=Results(kind="cv", metrics={"rmsecv": 0.1}, predictions=predictions))


@pytest.mark.parametrize("language", ["en", "ja", "vi", "zh"])
def test_a_column_without_a_chart_is_said_not_hidden(language: str) -> None:
    notes = report_module._PLOT_NOTES  # pyright: ignore[reportPrivateUsage]
    assert set(notes) == set(TEXT)
    options = _opts(language=language)
    lost = notes[language]["left_out"].format(columns="gone")
    html = render_report(_columns_source(1, ("gone",)), KEYS, options)
    assert lost in html
    assert "<img" in html  # the other column has its chart
    alone = render_report(_columns_source(0, ("gone",)), KEYS, options)
    assert lost in alone
    assert "<img" not in alone
    first = notes[language]["first"].format(shown=4, total=6)
    assert first in render_report(_columns_source(6), KEYS, options)
    quiet = render_report(_columns_source(4), KEYS, options)
    assert first not in quiet
    assert lost not in quiet
    off = _opts(language=language, include_plots=False)
    assert lost not in render_report(_columns_source(1, ("gone",)), KEYS, off)
