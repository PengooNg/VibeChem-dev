# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_report.py
"""Report rendering, escaping, language text and reference keys (T6.14a)."""

from __future__ import annotations

import re
from dataclasses import replace
from string import Formatter
from typing import Any, get_args

import numpy as np
import pytest
from pydantic import ValidationError

from vibechem_core.blocks import default_registry
from vibechem_core.data import Results
from vibechem_engine import figures, report
from vibechem_engine.api.routes import Settings
from vibechem_engine.figures import FigureSpec, render_figure
from vibechem_engine.report import (
    ReportDataset,
    ReportNodeSummary,
    ReportOptions,
    ReportRun,
    ReportSource,
    ReportStep,
    reference_keys,
    render_markdown,
    render_report,
    render_text,
)
from vibechem_engine.report_text import TEXT

# Every language the app offers: a report is written in the language of the app.
LANGUAGES: tuple[str, ...] = get_args(Settings.model_fields["language"].annotation)


@pytest.fixture(scope="module", autouse=True)
def _warm_matplotlib() -> None:  # pyright: ignore[reportUnusedFunction]
    """Pay matplotlib's first-use font cache scan (many seconds on macOS) outside tests."""
    spec = FigureSpec.model_validate(
        {"panels": [{"kind": "line", "series": [{"x": [0.0, 1.0], "y": [0.0, 1.0]}]}]}
    )
    render_figure(spec, "png")


def _options(**changes: Any) -> ReportOptions:
    values: dict[str, Any] = {
        "language": "en",
        "include_methods_paragraph": True,
        "include_bibliography": True,
        "bib_format": "bibtex",
    }
    values.update(changes)
    return ReportOptions.model_validate(values)


def _results() -> Results:
    return Results(
        kind="nested_cv",
        metrics={
            "rmsecv": 0.123456789012,
            "r2": 0.987654321098,
            "press": float("inf"),
        },
        y_unit="%",
        predictions={
            "sample_id": np.array(["s1", "s2", "s3", "s4", "s5", "s6"]),
            "y_true_a": np.array([1.0, 2.0, 3.0, 4.0, 5.0, 6.0]),
            "y_pred_a": np.array([1.1, 1.9, 3.2, 3.8, 5.1, 5.9]),
            "fold": np.array([1, 1, 2, 2, 3, 3]),
        },
        details={
            "outer": [
                {
                    "fold": 1,
                    "repeat": 1,
                    "chain": '["preprocess.snv"]',
                    "n_lv": 2,
                    "inner_rmsecv": 0.123,
                },
                {
                    "fold": 2,
                    "repeat": 1,
                    "chain": '["preprocess.snv"]',
                    "n_lv": 3,
                    "inner_rmsecv": 0.234,
                },
                {
                    "fold": 3,
                    "repeat": 1,
                    "chain": '["preprocess.snv"]',
                    "n_lv": 2,
                    "inner_rmsecv": 0.345,
                },
            ]
        },
    )


def _source() -> ReportSource:
    return ReportSource(
        project_name="Demo project",
        pipeline_id="pl_1",
        pipeline_name="SNV PLS nested CV",
        revision=2,
        node_id="nd_nested",
        node_label="Nested CV",
        results=_results(),
        steps=(
            ReportStep("nd_snv", "SNV", "preprocess.snv", "1.0.0", {"a": 1}),
            ReportStep("nd_pls", "PLS", "model.pls", "1.0.0", {"n_components": 3}),
            ReportStep("nd_nested", "Nested", "validate.nested_cv", "1.0.0", {"k": 3}),
        ),
        datasets=(ReportDataset("nd_src", "ds_1", "Gasoline NIR", 60, "res_abc123"),),
        run=ReportRun("run_1", 7, "2026-01-01T00:00:00Z", "2026-01-01T00:01:00Z", 2),
        versions={
            "vibechem-engine": "0.1.0",
            "vibechem-core": "0.1.0",
            "python": "3.12.0",
            "numpy": "2.5.0",
        },
        generated_at="2026-01-01T00:02:00Z",
    )


KEYS = ["barnes1989snv", "geladi1985msc"]


def _placeholders(text: str) -> set[str]:
    return {name for _, name, _, _ in Formatter().parse(text) if name is not None}


def test_text_languages_have_identical_keys_and_real_translations() -> None:
    assert {"en", "ja", "vi", "zh"} <= set(LANGUAGES)
    assert set(TEXT) == set(LANGUAGES)
    assert set(get_args(ReportOptions.model_fields["language"].annotation)) == set(LANGUAGES)
    keys = set(TEXT["en"])
    for language, table in TEXT.items():
        assert set(table) == keys, language
        for key, value in table.items():
            assert isinstance(value, str), (language, key)
            assert value.strip(), (language, key)
            assert _placeholders(value) == _placeholders(TEXT["en"][key]), (language, key)
    for language in set(LANGUAGES) - {"en"}:
        assert TEXT[language]["title"] != TEXT["en"]["title"]
        assert TEXT[language]["section_repeat"] != TEXT["en"]["section_repeat"]
        assert TEXT[language]["not_a_number"] != TEXT["en"]["not_a_number"]


def test_metrics_outer_table_and_predictions_render_stored_values() -> None:
    html = render_report(_source(), KEYS, _options())
    source = _source()
    assert source.results is not None
    titles = {"rmsecv": "RMSECV", "r2": "r2", "press": "PRESS"}
    for name, value in source.results.metrics.items():
        match = re.search(
            rf"<tr><td>{re.escape(titles[name])}</td><td[^>]*>([^<]+)</td></tr>", html
        )
        assert match is not None, name
        if np.isfinite(value):
            assert float(match.group(1)) == pytest.approx(value, rel=1e-7)
        else:
            assert match.group(1) == TEXT["en"]["not_a_number"]
    assert "%" in html
    assert TEXT["en"]["showing_rows"].split("{")[0] not in html  # every row is there
    assert all(f">s{number}<" in html for number in range(1, 7))
    # outer-fold table: 3 rows with stored inner_rmsecv values
    outer = source.results.details["outer"]
    assert len(outer) == 3
    for entry in outer:
        assert f">{entry['inner_rmsecv']:.8g}<" in html


def test_html_escapes_user_strings_everywhere() -> None:
    attack = "<script>alert(1)</script>"
    base = _source()
    assert base.results is not None
    predictions = dict(base.results.predictions or {})
    sample_ids = predictions["sample_id"].astype(str)
    sample_ids[0] = attack
    predictions["sample_id"] = sample_ids
    source = replace(
        base,
        pipeline_name=attack,
        node_label=attack,
        results=replace(base.results, predictions=predictions),
        datasets=(replace(base.datasets[0], name=attack),),
        steps=(ReportStep("nd_snv", "SNV", "preprocess.snv", "1.0.0", {"bad": attack}),),
    )
    html = render_report(source, KEYS, _options())
    escaped = "&lt;script&gt;alert(1)&lt;/script&gt;"
    assert attack not in html
    assert "<script" not in html
    assert html.count(escaped) >= 5


def test_report_has_no_network_references_links_or_scripts() -> None:
    html = render_report(_source(), KEYS, _options())
    lowered = html.lower()
    for forbidden in ("http://", "https://", "<script", "<link", "@import", "url("):
        assert forbidden not in lowered
    meta = (
        '<meta http-equiv="Content-Security-Policy" '
        "content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\">"
    )
    assert meta in html
    found = re.findall(r"(?:src|href)\s*=\s*([\"'])(.*?)\1", html, re.IGNORECASE)
    references_found = [item[1] for item in found]
    assert references_found
    for value in references_found:
        assert value.startswith("data:image/svg+xml;base64,")


def test_every_language_renders_and_differs() -> None:
    rendered: set[str] = set()
    for language in LANGUAGES:
        html = render_report(_source(), KEYS, _options(language=language))
        assert f'<html lang="{language}">' in html
        assert TEXT[language]["section_repeat"] in html
        assert TEXT[language]["title"].partition("{date}")[0] in html
        rendered.add(html)
    assert len(rendered) == len(LANGUAGES)


def test_a_computer_without_east_asian_fonts_labels_the_chart_in_english(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """As on a plain Linux: a missing letter is a warning (an error here) and an empty box."""
    monkeypatch.setattr(figures, "_cjk_fonts", list)
    drawn: list[FigureSpec] = []

    def spy(spec: FigureSpec, fmt: Any, **kwargs: Any) -> Any:
        drawn.append(spec)
        return render_figure(spec, fmt, **kwargs)

    monkeypatch.setattr(report, "render_figure", spy)
    for language in ("ja", "zh", "vi"):
        html = render_report(_source(), KEYS, _options(language=language))
        assert TEXT[language]["section_repeat"] in html
    labels = [spec.panels[0].x_label or "" for spec in drawn]
    english = TEXT["en"]["col_measured"].partition("{column}")[2]
    assert [english in label for label in labels] == [
        True,
        True,
        False,
    ]  # Vietnamese letters are in the font we ship


def test_a_chinese_report_asks_for_fonts_with_chinese_letter_shapes() -> None:
    """``system-ui`` is a Japanese font on a Japanese computer: many letters would look wrong."""
    html = render_report(_source(), KEYS, _options(language="zh"))
    rule = re.search(r":lang\(zh\) body \{([^}]*)\}", html)
    assert rule is not None
    for font in ("Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC"):
        assert font in rule.group(1)


def test_options_can_drop_methods_and_bibliography() -> None:
    html = render_report(
        _source(),
        KEYS,
        _options(include_methods_paragraph=False, include_bibliography=False),
    )
    assert f"<h2>{TEXT['en']['section_methods']}</h2>" not in html
    assert TEXT["en"]["section_bibliography"] not in html
    assert "<pre>" not in html
    assert TEXT["en"]["methods_data"].split("{")[0] not in html


def test_bibliography_bibtex_and_ris_variants() -> None:
    bibtex = render_report(_source(), ["barnes1989snv"], _options(bib_format="bibtex"))
    assert "@article{barnes1989snv," in bibtex
    assert "TY  - JOUR" not in bibtex
    assert TEXT["en"]["section_bibtex"] in bibtex
    assert "Barnes, R. J." in bibtex

    ris = render_report(_source(), ["barnes1989snv"], _options(bib_format="ris"))
    assert "TY  - JOUR" in ris
    assert "AU  - Barnes, R. J." in ris
    assert "@article{" not in ris
    assert TEXT["en"]["section_ris"] in ris
    assert "Barnes, R. J." in ris


def _node(nid: str, block_id: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"node_id": nid, "block_id": block_id, "params": params or {}}


def _edge(source: str, from_port: str, target: str, to_port: str) -> dict[str, str]:
    return {
        "from_node": source,
        "from_port": from_port,
        "to_node": target,
        "to_port": to_port,
    }


def test_reference_keys_include_implied_blocks_and_order() -> None:
    registry = default_registry()
    doc = {
        "nodes": [_node("nd_nested", "validate.nested_cv")],
        "edges": [],
    }
    keys = reference_keys(doc, "nd_nested", registry)
    expected = [
        *registry.meta("validate.nested_cv").references,
        *registry.meta("validate.grid_search").references,
        *registry.meta("validate.kfold").references,
    ]
    deduped: list[str] = []
    for key in expected:
        if key not in deduped:
            deduped.append(key)
    assert keys == deduped
    assert keys[:3] == list(registry.meta("validate.nested_cv").references)
    assert "engel2013preprocessing" in keys
    assert "pedregosa2011sklearn" in keys


def test_reference_keys_for_snv_pls_nested_cv_union() -> None:
    registry = default_registry()
    doc = {
        "nodes": [
            _node("nd_src", "data.dataset", {"dataset_id": "ds"}),
            _node("nd_snv", "preprocess.snv"),
            _node("nd_pls", "model.pls", {"n_components": 3}),
            _node("nd_loo", "validate.loo"),
            _node("nd_nested", "validate.nested_cv", {"aggregation": "pooled"}),
        ],
        "edges": [
            _edge("nd_src", "spectra", "nd_snv", "spectra"),
            _edge("nd_snv", "spectra", "nd_pls", "spectra"),
            _edge("nd_src", "spectra", "nd_loo", "spectra"),
            _edge("nd_pls", "model", "nd_nested", "model"),
            _edge("nd_loo", "folds", "nd_nested", "folds"),
        ],
    }
    keys = reference_keys(doc, "nd_nested", registry)
    blocks = [
        "preprocess.snv",
        "model.pls",
        "validate.loo",
        "validate.nested_cv",
        "validate.grid_search",
        "validate.kfold",
    ]
    expected: set[str] = set()
    for block_id in blocks:
        expected.update(registry.meta(block_id).references)
    assert set(keys) == expected
    assert len(keys) == len(set(keys))


def test_reference_keys_without_nested_cv_does_not_add_stone() -> None:
    registry = default_registry()
    doc = {
        "nodes": [
            _node("nd_src", "data.dataset", {"dataset_id": "ds"}),
            _node("nd_snv", "preprocess.snv"),
            _node("nd_pls", "model.pls", {"n_components": 3}),
        ],
        "edges": [
            _edge("nd_src", "spectra", "nd_snv", "spectra"),
            _edge("nd_snv", "spectra", "nd_pls", "spectra"),
        ],
    }
    keys = reference_keys(doc, "nd_pls", registry)
    assert "stone1974cv" not in keys
    assert {"barnes1989snv", "geladi1986pls"} <= set(keys)
    assert keys == reference_keys(doc, "nd_pls", registry)


def test_plot_skips_nonfinite_points_and_renders_when_none_finite() -> None:
    base = _source()
    assert base.results is not None
    nan_pred = np.array([1.1, np.nan, 3.2, 3.8, 5.1, 5.9])
    predictions = dict(base.results.predictions or {})
    predictions["y_pred_a"] = nan_pred
    source = replace(base, results=replace(base.results, predictions=predictions))
    html = render_report(source, [], _options(include_bibliography=False))
    assert "data:image/svg+xml;base64," in html

    all_nan = np.full(6, np.nan)
    predictions["y_pred_a"] = all_nan
    source = replace(base, results=replace(base.results, predictions=predictions))
    html_no_plot = render_report(source, [], _options(include_bibliography=False))
    assert "data:image/svg+xml;base64," not in html_no_plot
    assert TEXT["en"]["plot_caption"] not in html_no_plot


def test_predictions_table_caps_rows_at_200() -> None:
    base = _source()
    assert base.results is not None
    n_rows = 205
    predictions = {
        "sample_id": np.array([f"s{i}" for i in range(n_rows)]),
        "y_true_a": np.arange(n_rows, dtype=float),
        "y_pred_a": np.arange(n_rows, dtype=float),
    }
    source = replace(
        base,
        results=replace(base.results, kind="cv", predictions=predictions, details={}),
    )
    html = render_report(source, [], _options(include_bibliography=False))
    assert TEXT["en"]["showing_rows"].format(shown=200, total=n_rows) in html
    assert ">s199<" in html
    assert ">s200<" not in html


def test_report_options_are_strict() -> None:
    with pytest.raises(ValidationError):
        ReportOptions.model_validate({"language": "en", "unknown": True})
    with pytest.raises(ValidationError):
        ReportOptions.model_validate({"include_methods_paragraph": "yes"})


def test_language_literal_options_accepted() -> None:
    for language in LANGUAGES:
        assert _options(language=language).language == language


def test_a_large_plot_is_embedded_as_png_not_svg() -> None:
    base = _source()
    assert base.results is not None
    n_rows = 6000
    values = np.linspace(0.0, 1.0, n_rows)
    predictions = {"y_true_a": values, "y_pred_a": values + 0.01}
    source = replace(base, results=replace(base.results, predictions=predictions))
    html = render_report(source, [], _options(include_bibliography=False))
    assert "data:image/png;base64," in html
    assert "data:image/svg+xml" not in html


def test_a_result_that_is_not_leakage_safe_shows_a_warning_in_every_language() -> None:
    base = _source()
    assert base.results is not None
    leaky = replace(base, results=replace(base.results, leakage_safe=False))
    for lang in LANGUAGES:
        options = _options(language=lang, include_bibliography=False)
        assert TEXT[lang]["leakage_warning"] in render_report(leaky, [], options)
        assert TEXT[lang]["leakage_warning"] not in render_report(base, [], options)


def test_empty_bibliography_does_not_crash_in_any_format_or_language() -> None:
    node_source = ReportSource(
        project_name="Demo project",
        pipeline_id="pl_1",
        pipeline_name="Cut only",
        revision=1,
        node_id="nd_cut",
        node_label="Cut",
        results=None,
        steps=(ReportStep("nd_cut", "Cut", "preprocess.cut", "1.0.0", {}),),
        datasets=(ReportDataset("nd_src", "ds_1", "Gasoline NIR", 60, "res_abc123"),),
        run=ReportRun("run_1", 7, "2026-01-01T00:00:00Z", "2026-01-01T00:01:00Z", 2),
        versions={"vibechem-engine": "0.1.0", "python": "3.12.0"},
        generated_at="2026-01-01T00:02:00Z",
        node_summary=ReportNodeSummary(
            block_id="preprocess.cut",
            n_samples=60,
            n_variables=200,
            axis_unit="nm",
            axis_min=900.0,
            axis_max=1700.0,
            signal_unit="absorbance",
        ),
    )
    for lang in LANGUAGES:
        for bib_format in ("bibtex", "ris"):
            opts = _options(language=lang, include_bibliography=True, bib_format=bib_format)
            html = render_report(node_source, [], opts)
            md, _ = render_markdown(node_source, [], opts, "assets")
            txt = render_text(node_source, [], opts)
            assert TEXT[lang]["section_results"] in html
            assert TEXT[lang]["section_bibliography"] not in html
            assert TEXT[lang]["section_results"] in md
            assert TEXT[lang]["section_results"] in txt


def test_reference_keys_collect_across_all_block_classes() -> None:
    registry = default_registry()
    doc = {
        "nodes": [
            _node("nd_src", "data.dataset", {"dataset_id": "ds"}),
            _node("nd_base", "preprocess.baseline", {"method": "als"}),
            _node("nd_ks", "split.kennard_stone"),
            _node("nd_vip", "select.vip"),
            _node("nd_pca", "explore.pca"),
        ],
        "edges": [
            _edge("nd_src", "spectra", "nd_base", "spectra"),
            _edge("nd_base", "spectra", "nd_ks", "spectra"),
            _edge("nd_ks", "train", "nd_vip", "spectra"),
            _edge("nd_vip", "spectra", "nd_pca", "spectra"),
        ],
    }
    keys = reference_keys(doc, "nd_pca", registry)
    for block_id in ("preprocess.baseline", "split.kennard_stone", "select.vip", "explore.pca"):
        for ref in registry.meta(block_id).references:
            # of the methods of a block, the one that ran
            other = ref in ("zhang2010airpls", "ryan1988snip", "morhac2008snip")
            assert (ref in keys) is not other
    assert len(keys) == len(set(keys))


def test_names_in_the_report_of_a_node_are_text_in_every_format() -> None:
    attack = "<img src=x onerror=alert(1)>"
    source = replace(
        _source(),
        results=None,
        node_label=attack,
        node_summary=ReportNodeSummary(
            block_id="model.pls",
            y_columns=(attack,),
            split_counts=((attack, 3),),
            signal_unit=attack,
            table_columns={"sample_id": np.array([attack]), attack: np.array([1.0])},
            plot_kind="coefficients",
            plot_panels=(
                {"kind": "line", "series": [{"x": [0.0, 1.0], "y": [0.0, 1.0], "label": attack}]},
            ),
        ),
    )
    html = render_report(source, [], _options())
    markdown, _ = render_markdown(source, [], _options(), "r_assets")
    assert "<img src=x" not in html
    assert "<img" not in markdown
    assert "&lt;img src=x" in html
