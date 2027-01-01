# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_figures.py
"""Figure specification, rendering to five formats and preflight (DATA_MODEL.md §2.9, T6.12a)."""

from __future__ import annotations

import importlib.metadata
import io
import json
import math
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

import matplotlib as mpl
import pytest
from matplotlib.figure import Figure
from PIL import Image
from pydantic import ValidationError

from vibechem_engine.figures import (
    ASPECT_RATIOS,
    FIGURE_FORMATS,
    PALETTE_NAMES,
    FigureSpec,
    Panel,
    Preflight,
    Series,
    _palette_colours,  # pyright: ignore[reportPrivateUsage]
    render_figure,
    write_figure,
)


def _panel(**changes: Any) -> dict[str, Any]:
    panel: dict[str, Any] = {
        "kind": "line",
        "x_label": "x",
        "y_label": "y",
        "series": [{"x": [0.0, 1.0, 2.0], "y": [0.0, 1.0, 0.5]}],
    }
    panel.update(changes)
    return panel


def _doc(**changes: Any) -> dict[str, Any]:
    doc: dict[str, Any] = {"template": "single", "panels": [_panel()]}
    doc.update(changes)
    return doc


def _spec(**changes: Any) -> FigureSpec:
    return FigureSpec.model_validate(_doc(**changes))


def _expected_px(spec: FigureSpec) -> tuple[int, int]:
    resolved = spec.resolved()
    return (
        round(resolved.width_mm / 25.4 * spec.dpi),
        round(resolved.height_mm / 25.4 * spec.dpi),
    )


def test_figure_formats_are_the_five_supported_ones() -> None:
    assert {"svg", "png", "pdf", "eps", "tiff"} == FIGURE_FORMATS


def test_resolved_template_widths_and_default_height() -> None:
    single = _spec()
    assert single.resolved().width_mm == 85.0
    assert (single.resolved().columns, single.resolved().rows) == (1, 1)
    assert single.resolved().height_mm == pytest.approx(1 * 85.0 * 0.75)
    assert _spec(template="one_and_half").resolved().width_mm == 130.0
    assert _spec(template="double").resolved().width_mm == 180.0

    # 3 panels: default columns = min(3, 2) = 2, rows = ceil(3/2) = 2
    three = _spec(panels=[_panel() for _ in range(3)])
    assert three.resolved().columns == 2
    assert three.resolved().rows == 2
    assert three.resolved().height_mm == pytest.approx(2 * (85.0 / 2) * 0.75)

    # explicit columns 1: rows 3, height = rows * (width / columns) * 0.75
    tall = _spec(panels=[_panel() for _ in range(3)], columns=1)
    assert (tall.resolved().columns, tall.resolved().rows) == (1, 3)
    assert tall.resolved().height_mm == pytest.approx(3 * 85.0 * 0.75)

    custom = _spec(
        template="custom", width_mm=100.0, columns=1, panels=[_panel() for _ in range(3)]
    )
    assert custom.resolved().width_mm == 100.0
    assert custom.resolved().height_mm == pytest.approx(3 * 100.0 * 0.75)


def test_png_matches_pixel_size_and_dpi_tag(tmp_path: Path) -> None:
    for changes, name in (
        ({}, "default.png"),
        (
            {"template": "custom", "width_mm": 100.0, "height_mm": 60.0, "dpi": 600},
            "custom.png",
        ),
    ):
        spec = _spec(**changes)
        data, preflight = render_figure(spec, "png")
        width_px, height_px = _expected_px(spec)
        with Image.open(io.BytesIO(data)) as img:
            assert img.format == "PNG"
            assert img.size == (width_px, height_px)
            dpi = img.info["dpi"]
        assert dpi[0] == pytest.approx(spec.dpi, abs=0.01)
        assert dpi[1] == pytest.approx(spec.dpi, abs=0.01)
        assert preflight.width_px == width_px
        assert preflight.height_px == height_px
        assert preflight.file_size_bytes == len(data)
        out = tmp_path / name
        out.write_bytes(data)
        assert out.stat().st_size == preflight.file_size_bytes


def test_tiff_is_rgb_lzw_with_dpi_tag() -> None:
    spec = _spec(template="custom", width_mm=100.0, height_mm=60.0, dpi=600,
                 provenance=False)  # fmt: skip
    data, preflight = render_figure(spec, "tiff")
    width_px, height_px = _expected_px(spec)
    assert preflight.file_size_bytes == len(data)
    with Image.open(io.BytesIO(data)) as img:
        assert img.format == "TIFF"
        assert img.mode == "RGB"
        assert img.size == (width_px, height_px)
        assert img.info["compression"] == "tiff_lzw"
        dpi = img.info["dpi"]
    assert dpi[0] == pytest.approx(spec.dpi, abs=0.01)
    assert dpi[1] == pytest.approx(spec.dpi, abs=0.01)


def test_pdf_embeds_type42_fonts_and_has_the_right_media_box() -> None:
    spec = _spec(template="custom", width_mm=100.0, height_mm=60.0, dpi=300)
    data, _ = render_figure(spec, "pdf")
    assert data.startswith(b"%PDF")
    assert b"/Subtype /TrueType" in data or b"/FontFile2" in data
    assert b"/Type3" not in data
    match = re.search(rb"/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]", data)
    assert match is not None
    width_px, height_px = _expected_px(spec)
    assert float(match.group(1)) == pytest.approx(width_px / spec.dpi * 72, abs=0.01)
    assert float(match.group(2)) == pytest.approx(height_px / spec.dpi * 72, abs=0.01)


def test_eps_embeds_type42_fonts_and_has_the_right_bounding_box() -> None:
    spec = _spec(template="custom", width_mm=100.0, height_mm=60.0, dpi=300)
    data, _ = render_figure(spec, "eps")
    assert data.startswith(b"%!PS-Adobe")
    text = data.decode("latin1")
    assert "/FontType 42" in text
    assert "/FontType 3" not in text
    boxes = [
        line
        for line in text.splitlines()
        if line.startswith("%%BoundingBox:") and "(atend)" not in line
    ]
    assert boxes
    parts = boxes[-1].split()
    width_px, height_px = _expected_px(spec)
    assert abs(float(parts[3]) - width_px / spec.dpi * 72) <= 1.0
    assert abs(float(parts[4]) - height_px / spec.dpi * 72) <= 1.0


def test_svg_has_physical_width_and_height_in_mm() -> None:
    spec = _spec(template="custom", width_mm=100.0, height_mm=60.0, dpi=300)
    data, _ = render_figure(spec, "svg")
    root = ET.fromstring(data)
    width = root.attrib["width"]
    height = root.attrib["height"]
    assert width.endswith("mm")
    assert height.endswith("mm")
    width_px, height_px = _expected_px(spec)
    assert float(width[:-2]) == pytest.approx(width_px / spec.dpi * 25.4, abs=0.0035)
    assert float(height[:-2]) == pytest.approx(height_px / spec.dpi * 25.4, abs=0.0035)


def test_preflight_reports_physical_size_pixels_dpi_font_and_size() -> None:
    spec = _spec(template="custom", width_mm=100.0, height_mm=60.0, dpi=600, font_pt=7)
    data, preflight = render_figure(spec, "png")
    width_px, height_px = _expected_px(spec)
    assert isinstance(preflight, Preflight)
    assert preflight.width_px == width_px
    assert preflight.height_px == height_px
    assert preflight.width_mm == pytest.approx(width_px / 600 * 25.4)
    assert preflight.height_mm == pytest.approx(height_px / 600 * 25.4)
    assert preflight.dpi == 600
    assert preflight.min_font_pt == 7
    assert preflight.file_size_bytes == len(data)
    assert preflight.warnings == []
    assert preflight.to_dict() == {
        "width_mm": preflight.width_mm,
        "height_mm": preflight.height_mm,
        "width_px": width_px,
        "height_px": height_px,
        "dpi": 600,
        "min_font_pt": 7,
        "file_size_bytes": len(data),
        "warnings": [],
    }


def test_preflight_warns_for_small_font_low_dpi_and_file_size_limit() -> None:
    # 8 pt, 300 dpi: no warnings
    _, clean = render_figure(_spec(template="single"), "png")
    assert clean.warnings == []

    # font_pt < 6
    _, small_font = render_figure(_spec(font_pt=5), "svg")
    assert small_font.warnings == ["FONT_BELOW_6PT"]

    # dpi < 300 warns for png and tiff only
    _, png_low = render_figure(_spec(dpi=150), "png")
    assert png_low.warnings == ["DPI_BELOW_300"]
    _, tiff_low = render_figure(_spec(dpi=150), "tiff")
    assert tiff_low.warnings == ["DPI_BELOW_300"]
    for fmt in ("svg", "pdf", "eps"):
        _, vector_low = render_figure(_spec(dpi=150), fmt)
        assert "DPI_BELOW_300" not in vector_low.warnings

    # max_file_mb tiny: file is above the limit
    _, limited = render_figure(_spec(max_file_mb=0.0001), "png")
    assert limited.warnings == ["FILE_SIZE_ABOVE_LIMIT"]

    # all three together, in the documented order
    _, all_three = render_figure(_spec(font_pt=5, dpi=150, max_file_mb=0.0001), "png")
    assert all_three.warnings == [
        "FONT_BELOW_6PT",
        "DPI_BELOW_300",
        "FILE_SIZE_ABOVE_LIMIT",
    ]


def test_all_formats_render_a_mixed_multi_panel_figure() -> None:
    panels = [
        _panel(
            kind="line",
            title="Spectrum",
            invert_x=True,
            series=[
                {"x": [4000.0, 3900.0, 3800.0], "y": [0.1, 0.3, 0.2], "label": "mean"},
                {"x": [4000.0, 3900.0, 3800.0], "y": [0.2, 0.4, 0.3], "label": "other"},
            ],
        ),
        {
            "kind": "scatter",
            "x_label": "Measured",
            "y_label": "Predicted",
            "series": [{"x": [1.0, 2.0, 3.0], "y": [1.1, 1.9, 3.2], "label": None}],
        },
        _panel(
            kind="scatter",
            title=None,
            x_label=None,
            y_label=None,
            series=[{"x": [0.0, 1.0], "y": [1.0, 0.0]}],
        ),
    ]
    spec = _spec(template="double", dpi=150, panel_labels=True, panels=panels)
    for fmt in sorted(FIGURE_FORMATS):
        data, preflight = render_figure(spec, fmt)
        assert len(data) == preflight.file_size_bytes > 0
        assert preflight.file_size_bytes > 0


def test_rendering_leaves_global_rc_params_unchanged() -> None:
    before = dict(mpl.rcParams)
    render_figure(_spec(font_pt=12, line_pt=2.0), "svg")
    assert dict(mpl.rcParams) == before


@pytest.mark.parametrize(
    ("changes", "match"),
    [
        ({"template": "custom"}, "width_mm"),
        ({"template": "single", "width_mm": 85.0}, "width_mm"),
        ({"template": "double", "width_mm": 180.0}, "width_mm"),
        ({"template": "custom", "width_mm": 19.9}, "greater than or equal to 20"),
        ({"template": "custom", "width_mm": 500.1}, "less than or equal to 500"),
        ({"height_mm": 19.9}, "greater than or equal to 20"),
        ({"height_mm": 600.1}, "less than or equal to 600"),
        ({"dpi": 71}, "greater than or equal to 72"),
        ({"dpi": 1201}, "less than or equal to 1200"),
        ({"font_pt": 3.9}, "greater than or equal to 4"),
        ({"font_pt": 24.1}, "less than or equal to 24"),
        ({"line_pt": 0.24}, "greater than or equal to 0.25"),
        ({"line_pt": 4.1}, "less than or equal to 4"),
        ({"columns": 0}, "greater than or equal to 1"),
        ({"columns": 5}, "less than or equal to 4"),
        ({"max_file_mb": 0}, "greater than 0"),
        ({"panels": []}, "at least 1 item"),
        ({"panels": [_panel() for _ in range(13)]}, "at most 12 items"),
        ({"bogus": 1}, "Extra inputs are not permitted"),
        ({"panels": [_panel(series=[])]}, "at least 1 item"),
        ({"panels": [_panel(series=[{"x": [0.0], "y": [0.0]}] * 501)]}, "at most 500 items"),
    ],
)
def test_figure_spec_validation_errors(changes: dict[str, Any], match: str) -> None:
    doc = _doc(**changes)
    with pytest.raises(ValidationError, match=match):
        FigureSpec.model_validate(doc)


def test_series_length_mismatch_nan_and_unknown_fields_are_rejected() -> None:
    mismatch = _doc(panels=[_panel(series=[{"x": [0.0, 1.0], "y": [0.0]}])])
    with pytest.raises(ValidationError, match="same length"):
        FigureSpec.model_validate(mismatch)
    nan = _doc(panels=[_panel(series=[{"x": [0.0, math.nan], "y": [0.0, 1.0]}])])
    with pytest.raises(ValidationError, match="finite"):
        FigureSpec.model_validate(nan)
    inf = _doc(panels=[_panel(series=[{"x": [0.0, 1.0], "y": [0.0, math.inf]}])])
    with pytest.raises(ValidationError, match="finite"):
        FigureSpec.model_validate(inf)
    unknown_series = _doc(panels=[_panel(series=[{"x": [0.0], "y": [0.0], "colour": "red"}])])
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        FigureSpec.model_validate(unknown_series)
    bad_kind = _doc(panels=[_panel(kind="bar")])
    with pytest.raises(ValidationError):
        FigureSpec.model_validate(bad_kind)


def test_custom_width_error_points_at_width_mm() -> None:
    with pytest.raises(ValidationError) as info:
        FigureSpec.model_validate(_doc(template="custom"))
    assert info.value.errors()[0]["loc"] == ("width_mm",)
    with pytest.raises(ValidationError) as info2:
        FigureSpec.model_validate(_doc(template="single", width_mm=85.0))
    assert info2.value.errors()[0]["loc"] == ("width_mm",)


def test_models_are_constructible_directly() -> None:
    series = Series(x=[0.0, 1.0], y=[1.0, 2.0], label="s")
    panel = Panel(kind="line", series=[series])
    spec = FigureSpec(panels=[panel])
    assert spec.template == "single"
    assert spec.dpi == 300
    assert spec.font_pt == 8.0
    assert spec.line_pt == 1.0
    assert spec.panel_labels is True
    assert spec.provenance is False
    assert spec.max_file_mb is None
    assert panel.invert_x is False


def test_write_figure_writes_file_and_provenance_atomically(tmp_path: Path) -> None:
    spec = _spec(
        template="custom",
        width_mm=100.0,
        height_mm=60.0,
        dpi=600,
        provenance=True,
        panels=[_panel(title="A")],
    )
    out = tmp_path / "nested" / "dir" / "figure.png"
    preflight = write_figure(spec, "png", out)

    assert out.is_file()
    data = out.read_bytes()
    assert len(data) == preflight.file_size_bytes
    with Image.open(out) as img:
        assert img.size == (preflight.width_px, preflight.height_px)
        assert img.info["dpi"][0] == pytest.approx(600, abs=0.01)
    # no temp files left behind
    assert sorted(p.name for p in out.parent.iterdir()) == ["figure.png", "figure.png.vcp.json"]

    sidecar = tmp_path / "nested" / "dir" / "figure.png.vcp.json"
    raw = sidecar.read_text(encoding="utf-8")
    assert raw.endswith("\n")
    body = json.loads(raw)
    assert body == {
        "kind": "figure",
        "format": "png",
        "vibechem_version": importlib.metadata.version("vibechem-engine"),
        "spec": spec.model_dump(mode="json"),
        "preflight": preflight.to_dict(),
    }
    # sorted keys, indent 2
    assert raw == json.dumps(body, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def test_write_figure_without_provenance_writes_only_the_figure(tmp_path: Path) -> None:
    out = tmp_path / "plain.svg"
    preflight = write_figure(_spec(), "svg", out)
    assert out.is_file()
    assert len(out.read_bytes()) == preflight.file_size_bytes
    assert [p.name for p in tmp_path.iterdir()] == ["plain.svg"]


def test_write_figure_removes_the_temp_file_when_the_replace_fails(tmp_path: Path) -> None:
    out = tmp_path / "target.png"
    out.mkdir()  # a directory cannot be replaced by a file
    with pytest.raises((IsADirectoryError, PermissionError)):
        write_figure(_spec(), "png", out)
    assert [p.name for p in tmp_path.iterdir()] == ["target.png"]


def test_many_spectra_all_draw_and_legend_is_only_up_to_12_outside_data(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """U7 item 4(a): >12 spectra all render; legend only up to 12 distinct names, placed outside."""
    captured: list[tuple[int, list[str] | None, float | None]] = []

    real_savefig: Any = Figure.savefig  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]

    def spy(self: Any, *args: Any, **kwargs: Any) -> Any:
        ax = self.axes[0]
        legend = ax.get_legend()
        texts = None if legend is None else [t.get_text() for t in legend.get_texts()]
        x0 = (
            None
            if legend is None
            else float(legend.get_bbox_to_anchor().transformed(ax.transAxes.inverted()).x0)
        )
        captured.append((len(ax.get_lines()), texts, x0))
        return real_savefig(self, *args, **kwargs)

    monkeypatch.setattr(Figure, "savefig", spy)

    # 60 individually named spectra: all 60 lines drawn, legend omitted (>12 distinct labels)
    sixty = [{"x": [0.0, 1.0], "y": [float(i), float(i + 1)], "label": f"s{i}"} for i in range(60)]
    spec60 = _spec(panels=[_panel(series=sixty)], dpi=72)
    data, _ = render_figure(spec60, "svg")
    assert data
    assert captured[-1] == (60, None, None)

    # 30 spectra in 3 groups: all 30 lines drawn, legend has 3 deduplicated entries outside data
    grouped = [
        {"x": [0.0, 1.0], "y": [float(i), float(i + 1)], "label": f"G{i % 3}"} for i in range(30)
    ]
    spec30 = _spec(panels=[_panel(series=grouped)], dpi=72)
    render_figure(spec30, "svg")
    n_lines, texts, x0 = captured[-1]
    assert n_lines == 30
    assert texts == ["G0", "G1", "G2"]
    assert x0 is not None
    assert x0 >= 1.0


@pytest.mark.parametrize(
    ("aspect_ratio", "expected_factor"),
    [
        ("auto", 0.75),
        ("4:3", 0.75),
        ("16:9", 9.0 / 16.0),
        ("3:2", 2.0 / 3.0),
        ("1:1", 1.0),
        ("golden", 2.0 / (1.0 + math.sqrt(5.0))),
    ],
)
def test_aspect_ratio_sets_default_panel_height_and_renders(
    aspect_ratio: str, expected_factor: float
) -> None:
    spec = _spec(template="single", aspect_ratio=aspect_ratio, dpi=72)
    resolved = spec.resolved()
    assert resolved.width_mm == 85.0
    assert resolved.height_mm == pytest.approx(85.0 * expected_factor)
    assert ASPECT_RATIOS[aspect_ratio] == pytest.approx(expected_factor)
    data, preflight = render_figure(spec, "svg")
    assert data
    assert preflight.height_mm == pytest.approx(resolved.height_mm, abs=0.5)

    # Explicit height_mm still overrides aspect_ratio
    override = _spec(template="single", aspect_ratio=aspect_ratio, height_mm=50.0, dpi=72)
    assert override.resolved().height_mm == 50.0


def test_frame_style_tick_direction_grid_and_panel_spacing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: list[dict[str, Any]] = []
    real_savefig: Any = Figure.savefig  # pyright: ignore[reportUnknownMemberType, reportUnknownVariableType]

    def spy(self: Any, *args: Any, **kwargs: Any) -> Any:
        ax = self.axes[0]
        captured.append(
            {
                "top": ax.spines["top"].get_visible(),
                "right": ax.spines["right"].get_visible(),
                "grid": ax.xaxis._major_tick_kw.get("gridOn", False),
                "tick_dir": mpl.rcParams["xtick.direction"],
            }
        )
        return real_savefig(self, *args, **kwargs)

    monkeypatch.setattr(Figure, "savefig", spy)

    # Default: open frame, ticks out, grid off
    render_figure(_spec(dpi=72), "svg")
    assert captured[-1] == {"top": False, "right": False, "grid": False, "tick_dir": "out"}

    # Box frame, ticks in, grid on, tight & wide spacing
    for spacing in ("tight", "normal", "wide"):
        spec = _spec(
            panels=[_panel(), _panel()],
            frame_style="box",
            tick_direction="in",
            show_grid=True,
            panel_spacing=spacing,
            dpi=72,
        )
        data, _ = render_figure(spec, "svg")
        assert data
        assert captured[-1] == {"top": True, "right": True, "grid": True, "tick_dir": "in"}


@pytest.mark.parametrize("palette", PALETTE_NAMES)
def test_every_journal_palette_renders_and_explicit_colours_win(palette: str) -> None:
    series = [{"x": [0.0, 1.0], "y": [float(i), float(i + 1)], "label": f"s{i}"} for i in range(4)]
    spec = _spec(panels=[_panel(series=series)], palette=palette, dpi=72)
    svg = render_figure(spec, "svg")[0].decode("utf-8")
    assert "<svg" in svg
    # Explicit colours take precedence over palette
    explicit = _spec(panels=[_panel(series=series)], palette=palette, colours=["#112233"], dpi=72)
    explicit_svg = render_figure(explicit, "svg")[0].decode("utf-8")
    assert "stroke: #112233" in explicit_svg


@pytest.mark.parametrize("palette", ["viridis", "plasma", "cividis", "rdbu", "greys"])
@pytest.mark.parametrize("n", [1, 2, 3, 8, 12])
def test_lines_in_a_colour_ramp_can_be_seen_and_told_apart(palette: str, n: int) -> None:
    series = [{"x": [0.0, 1.0], "y": [0.0, 1.0], "label": f"s{i}"} for i in range(n)]
    colours = _palette_colours(_spec(panels=[_panel(series=series)], palette=palette))
    assert len(set(colours)) == n
    rgb = [tuple(int(c[i : i + 2], 16) for i in (1, 3, 5)) for c in colours]
    assert all(min(colour) < 190 for colour in rgb)  # none is nearly white
    if n == 2:  # the two ends, not two neighbours of a longer list
        assert math.dist(*rgb) > 100


@pytest.mark.parametrize(
    "bad",
    [
        {"aspect_ratio": "21:9"},
        {"frame_style": "closed"},
        {"tick_direction": "both"},
        {"panel_spacing": "huge"},
        {"palette": "rainbow"},
    ],
)
def test_invalid_journal_figure_options_are_rejected(bad: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        _spec(**bad)


def test_a_dollar_sign_is_text_not_a_formula() -> None:
    label = "$\\bad{$"  # matplotlib refuses it as a formula
    spec = FigureSpec.model_validate(
        {
            "panels": [
                {
                    "kind": "line",
                    "title": label,
                    "series": [{"x": [0.0, 1.0], "y": [0.0, 1.0], "label": label}],
                }
            ]
        }
    )
    data, _ = render_figure(spec, "png")
    assert data.startswith(b"\x89PNG")
