# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage8_figures.py
"""Stage 8.2: journal presets, exact physical size, small-text warning and combined plots."""

from __future__ import annotations

import io
import re
import warnings
import xml.etree.ElementTree as ET
from typing import Any

import pytest
from matplotlib.figure import Figure
from PIL import Image
from pydantic import ValidationError

from vibechem_engine import figures
from vibechem_engine.figures import (
    TEMPLATE_WIDTHS,
    FigureSpec,
    journal_presets,
    render_figure,
)

TOLERANCE_MM = 0.5


def _panel(*labels: str | None, **changes: Any) -> dict[str, Any]:
    series = [
        {"x": [0.0, 1.0, 2.0], "y": [float(i), i + 1.0, i + 0.5], "label": label}
        for i, label in enumerate(labels or (None,))
    ]
    return {"kind": "line", "x_label": "x", "y_label": "y", "series": series, **changes}


def _spec(**changes: Any) -> FigureSpec:
    return FigureSpec.model_validate({"panels": [_panel()], **changes})


def _drawn(monkeypatch: pytest.MonkeyPatch, spec: FigureSpec) -> Figure:
    """The matplotlib figure of ``spec``, laid out, as it is just before encoding."""
    seen: list[Figure] = []

    def keep(fig: Figure, _spec: FigureSpec, _fmt: str) -> bytes:
        seen.append(fig)
        monkeypatch.setattr(fig, "clear", lambda: None)  # keep it after the render
        return b""

    monkeypatch.setattr(figures, "_encode", keep)
    render_figure(spec, "png")
    seen[0].draw_without_rendering()
    return seen[0]


def _size_mm(data: bytes, fmt: str) -> tuple[float, float]:
    """The physical size read back from the file itself."""
    if fmt == "svg":
        root = ET.fromstring(data)
        sizes = [re.fullmatch(r"([\d.]+)mm", root.attrib[key]) for key in ("width", "height")]
        assert sizes[0] is not None
        assert sizes[1] is not None
        return float(sizes[0][1]), float(sizes[1][1])
    if fmt == "pdf":
        box = re.search(rb"/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]", data)
        assert box is not None
        return float(box[1]) / 72 * 25.4, float(box[2]) / 72 * 25.4
    with Image.open(io.BytesIO(data)) as image:
        dpi = image.info["dpi"]
        return image.width / dpi[0] * 25.4, image.height / dpi[1] * 25.4


SIZES = [
    (journal, width, dpi)
    for journal, preset in journal_presets().items()
    for width in preset.widths_mm.values()
    if width is not None
    for dpi in (72, 300)
]


@pytest.mark.parametrize("fmt", ["svg", "pdf", "png", "tiff"])
@pytest.mark.parametrize(("journal", "width", "dpi"), SIZES)
def test_exported_size_is_exact_for_every_journal_width(
    journal: str, width: float, dpi: int, fmt: str
) -> None:
    spec = _spec(template="custom", width_mm=width, height_mm=61.3, dpi=dpi, journal=journal)
    data, preflight = render_figure(spec, fmt)
    width_mm, height_mm = _size_mm(data, fmt)
    assert width_mm == pytest.approx(width, abs=TOLERANCE_MM)
    assert height_mm == pytest.approx(61.3, abs=TOLERANCE_MM)
    # a PNG stores whole pixels per metre, so its tag reads back up to 0.03 mm off
    assert preflight.width_mm == pytest.approx(width_mm, abs=0.05)


def test_presets_carry_a_source_and_date_unless_unconfirmed() -> None:
    presets = journal_presets()
    assert set(presets) == {
        *("generic", "elsevier", "acs", "rsc", "nature", "wiley", "mdpi"),
        *("springer", "sage", "taylor_francis"),
    }
    for name, preset in presets.items():
        if name in {"springer", "sage", "taylor_francis"}:
            assert preset.unconfirmed
            assert preset.note == "check the journal's guide"
            assert set(preset.widths_mm.values()) == {None}
        else:
            assert not preset.unconfirmed
            assert preset.source
            assert preset.verified_date == "2026-12-22"


def test_preset_values() -> None:
    presets = journal_presets()
    widths = {name: tuple(preset.widths_mm.values()) for name, preset in presets.items()}
    assert widths["elsevier"] == (90, 140, 190)
    assert widths["acs"] == (84.7, None, 177.8)
    assert widths["rsc"] == (83, None, 171)
    assert widths["nature"] == (89, 120, 183)
    assert widths["wiley"] == (80, None, 180)
    assert widths["mdpi"] == (None, None, None)
    assert presets["mdpi"].fonts_embedded
    assert presets["acs"].dpi == {"colour": 300, "grey": 600, "lines": 1200}
    # the built-in templates stay the generic row
    assert widths["generic"] == tuple(TEMPLATE_WIDTHS.values())


def test_unknown_journal_is_refused() -> None:
    with pytest.raises(ValidationError) as info:
        _spec(journal="nope")
    assert info.value.errors()[0]["loc"] == ("journal",)


@pytest.mark.parametrize(
    ("journal", "font_pt", "limit"),
    [("elsevier", 5.5, 6), ("acs", 4.4, 4.5), ("nature", 4.5, 5), ("rsc", 5.5, 6)],
)
def test_small_text_warns_below_the_journal_minimum(
    journal: str, font_pt: float, limit: float
) -> None:
    width = journal_presets()[journal].widths_mm["one"]
    spec = _spec(template="custom", width_mm=width, journal=journal, font_pt=font_pt)
    preflight = render_figure(spec, "svg")[1]
    assert preflight.warnings == ["TEXT_BELOW_MIN"]
    assert preflight.to_dict()["warning_details"] == [
        {"code": "TEXT_BELOW_MIN", "value": font_pt, "limit": limit}
    ]
    at_limit = spec.model_copy(update={"font_pt": float(limit)})
    clean = render_figure(at_limit, "svg")[1]
    assert clean.warnings == []
    assert "warning_details" not in clean.to_dict()


def test_a_page_wider_than_the_journal_is_checked_at_the_width_it_prints() -> None:
    # 380 mm shrinks to Elsevier's 190 mm: 8 pt text prints at 4 pt
    spec = _spec(template="custom", width_mm=380, height_mm=100, journal="elsevier")
    details = render_figure(spec, "svg")[1].to_dict()["warning_details"]
    assert details == [{"code": "TEXT_BELOW_MIN", "value": 4.0, "limit": 6}]


def test_height_above_the_journal_maximum_warns() -> None:
    spec = _spec(template="custom", width_mm=89, height_mm=171, journal="nature")
    preflight = render_figure(spec, "svg")[1]
    assert preflight.warnings == ["HEIGHT_ABOVE_MAX"]
    assert preflight.to_dict()["warning_details"] == [
        {"code": "HEIGHT_ABOVE_MAX", "value": 171.0, "limit": 170}
    ]
    fits = _spec(template="custom", width_mm=89, height_mm=170, journal="nature")
    assert render_figure(fits, "svg")[1].warnings == []


def test_grid_rows_and_columns() -> None:
    panels = [_panel() for _ in range(3)]
    resolved = _spec(panels=panels, rows=3, columns=2).resolved()
    assert (resolved.rows, resolved.columns) == (3, 2)
    resolved = _spec(panels=panels, rows=1).resolved()
    assert (resolved.rows, resolved.columns) == (1, 3)
    with pytest.raises(ValidationError, match="hold every panel"):
        _spec(panels=panels, rows=1, columns=2)
    with pytest.raises(ValidationError, match="more than 4 columns"):
        _spec(panels=[_panel() for _ in range(5)], rows=1)


@pytest.mark.parametrize(
    ("style", "letters"), [("a", ["a", "b"]), ("A", ["A", "B"]), ("(a)", ["(a)", "(b)"])]
)
def test_panel_letters(monkeypatch: pytest.MonkeyPatch, style: str, letters: list[str]) -> None:
    fig = _drawn(monkeypatch, _spec(panels=[_panel(), _panel()], panel_label_style=style))
    assert [ax.texts[0].get_text() for ax in fig.axes] == letters


def test_shared_axes_use_one_range_and_label_the_outer_panels(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    far = _panel(series=[{"x": [5.0, 9.0], "y": [50.0, 90.0]}])
    panels = [_panel(), far, _panel()]  # 2 x 2 with an empty cell under panel 2
    fig = _drawn(monkeypatch, _spec(panels=panels, share_x=True, share_y=True))
    axes = fig.axes[:3]
    assert len({ax.get_xlim() for ax in axes}) == 1
    assert len({ax.get_ylim() for ax in axes}) == 1
    assert axes[0].get_xlim()[1] >= 9.0
    assert [ax.get_xlabel() for ax in axes] == ["", "x", "x"]
    assert [ax.get_ylabel() for ax in axes] == ["y", "", "y"]

    def shows_x_ticks(index: int) -> bool:
        return any(label.get_visible() for label in axes[index].get_xticklabels())

    assert [shows_x_ticks(i) for i in range(3)] == [False, True, True]


def test_shared_axes_keep_a_label_that_differs(monkeypatch: pytest.MonkeyPatch) -> None:
    panels = [_panel(x_label="top"), _panel(x_label="bottom")]
    fig = _drawn(monkeypatch, _spec(panels=panels, columns=1, share_x=True))
    assert [ax.get_xlabel() for ax in fig.axes] == ["top", "bottom"]


def test_two_inverted_panels_on_a_shared_axis_stay_inverted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    panels = [_panel(invert_x=True), _panel(invert_x=True)]
    fig = _drawn(monkeypatch, _spec(panels=panels, share_x=True))
    assert all(ax.xaxis_inverted() for ax in fig.axes)


def test_shared_legend_lists_each_label_once_in_one_colour(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    panels = [_panel("mean", "raw"), _panel("raw", None)]
    fig = _drawn(monkeypatch, _spec(panels=panels, shared_legend=True))
    assert [ax.get_legend() for ax in fig.axes] == [None, None]
    assert len(fig.legends) == 1
    assert [text.get_text() for text in fig.legends[0].get_texts()] == ["mean", "raw"]
    first, second = (ax.get_lines() for ax in fig.axes)
    assert first[1].get_color() == second[0].get_color()
    assert second[1].get_color() not in {line.get_color() for line in first}


def test_a_line_without_a_name_is_not_drawn_like_a_named_group(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fig = _drawn(monkeypatch, _spec(panels=[_panel(None, "A", "A", "B")]))
    unnamed, first, second, other = (line.get_color() for line in fig.axes[0].get_lines())
    assert first == second
    assert len({unnamed, first, other}) == 3


def test_names_that_do_not_repeat_leave_every_line_its_own_colour(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fig = _drawn(monkeypatch, _spec(panels=[_panel(None, "A", None)]))
    assert len({line.get_color() for line in fig.axes[0].get_lines()}) == 3


def test_too_many_names_for_one_legend_keep_the_legend_of_each_panel(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    names = [f"s{i}" for i in range(14)]
    fig = _drawn(
        monkeypatch,
        _spec(
            panels=[_panel(*names[:7]), _panel(*names[7:])], template="double", shared_legend=True
        ),
    )
    assert fig.legends == []
    legends = [ax.get_legend() for ax in fig.axes]
    assert [[t.get_text() for t in x.get_texts()] for x in legends if x] == [names[:7], names[7:]]


@pytest.mark.parametrize(("panels", "entries"), [(1, 12), (4, 6)])
def test_a_legend_with_long_names_stays_on_the_page(
    monkeypatch: pytest.MonkeyPatch, panels: int, entries: int
) -> None:
    names = [f"Sample lot 2026, Acacia honey from the north, {i}" for i in range(12)]
    with warnings.catch_warnings():
        warnings.simplefilter("error")  # matplotlib warns when nothing is left for the plot
        fig = _drawn(monkeypatch, _spec(panels=[_panel(*names)] * panels))
    page = fig.bbox
    for ax in fig.axes:
        legend = ax.get_legend()
        assert legend is not None
        shown = [text.get_text() for text in legend.get_texts()]
        assert len(set(shown)) == entries  # cut in the middle: the ends tell them apart
        assert (shown[-1] == "…") == (entries < 12)  # small panels have no room for all
        for box in (legend.get_window_extent(), ax.xaxis.label.get_window_extent()):
            assert box.x1 <= page.x1 + 1
            assert box.y0 >= page.y0 - 1
        assert ax.get_window_extent().width > 0.25 * page.width / min(panels, 2)


def test_combined_figure_renders_in_every_format() -> None:
    panels = [_panel("a"), _panel("b", kind="scatter"), _panel("a")]
    spec = _spec(panels=panels, share_x=True, share_y=True, shared_legend=True, dpi=72)
    for fmt in ("svg", "pdf", "eps", "png", "tiff"):
        assert render_figure(spec, fmt)[0]


def test_colours_are_used_in_order_and_checked() -> None:
    series = [{"x": [0.0, 1.0], "y": [0.0, float(i)]} for i in range(3)]
    options = {"panels": [{"kind": "line", "series": series}], "colours": ["#123456", "#abcdef"]}
    data = render_figure(FigureSpec.model_validate(options), "svg")[0].decode()
    assert data.count("stroke: #123456") == 2  # the third series starts again
    assert data.count("stroke: #abcdef") == 1
    for bad in ([], ["red"], ["#12345"], ["#123456"] * 13):
        with pytest.raises(ValidationError):
            FigureSpec.model_validate({**options, "colours": bad})


def test_text_the_main_font_lacks_is_drawn_with_an_installed_font() -> None:
    if not figures._cjk_fonts():  # pyright: ignore[reportPrivateUsage]
        pytest.skip("no Japanese or Chinese font on this computer")
    panel = {"kind": "line", "title": "水分", "series": [{"x": [0.0, 1.0], "y": [0.0, 1.0]}]}
    with warnings.catch_warnings():
        warnings.simplefilter("error")  # matplotlib warns about a missing glyph
        for fmt in ("svg", "pdf", "png"):
            assert render_figure(FigureSpec.model_validate({"panels": [panel]}), fmt)[0]
