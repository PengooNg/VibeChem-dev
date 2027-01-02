# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/figures.py
"""Publication figure specification, rendering and preflight (DATA_MODEL.md §2.9, T6.12a).

A figure is a strict :class:`FigureSpec` (journal template or custom size, DPI, font and
line sizes, 1 to 12 line/scatter panels) rendered without pyplot to SVG, PNG, PDF, EPS or
TIFF. :func:`render_figure` returns the file bytes and a :class:`Preflight`; writing the
file and its optional ``.vcp.json`` provenance is :func:`write_figure`'s job.
"""
# matplotlib types **kwargs as Unknown on its drawing and saving methods.
# pyright: reportUnknownMemberType=false

from __future__ import annotations

import importlib.metadata
import importlib.resources
import io
import json
import math
import re
import threading
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from functools import cache
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Any, Literal, cast

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    TypeAdapter,
    ValidationInfo,
    field_validator,
    model_validator,
)

from vibechem_core.data import AxisUnit
from vibechem_engine.formats import _files

if TYPE_CHECKING:  # matplotlib and Pillow load lazily: importing them delays engine start-up
    from matplotlib.axes import Axes
    from matplotlib.figure import Figure
    from matplotlib.typing import RcKeyType

__all__ = [
    "ASPECT_RATIOS",
    "AXIS_UNIT_LABELS",
    "FIGURE_FORMATS",
    "MAX_LEGEND_ENTRIES",
    "MAX_PANEL_SERIES",
    "PALETTE_NAMES",
    "FigureSpec",
    "FigureWarning",
    "JournalPreset",
    "Panel",
    "Preflight",
    "ResolvedFigure",
    "Series",
    "axis_unit_label",
    "journal_presets",
    "render_figure",
    "write_atomic",
    "write_figure",
]

FIGURE_FORMATS: frozenset[str] = frozenset({"svg", "png", "pdf", "eps", "tiff"})
TEMPLATE_WIDTHS: dict[str, float] = {"single": 85.0, "one_and_half": 130.0, "double": 180.0}
ASPECT_RATIOS: dict[str, float] = {
    "auto": 0.75,
    "4:3": 3.0 / 4.0,
    "16:9": 9.0 / 16.0,
    "3:2": 2.0 / 3.0,
    "1:1": 1.0,
    "golden": 2.0 / (1.0 + math.sqrt(5.0)),
}
PALETTE_NAMES: tuple[str, ...] = (
    "okabe_ito",
    "tableau10",
    "viridis",
    "plasma",
    "cividis",
    "rdbu",
    "greys",
)
_CATEGORICAL_PALETTES: dict[str, tuple[str, ...]] = {
    "okabe_ito": (
        "#0072B2",
        "#E69F00",
        "#009E73",
        "#D55E00",
        "#CC79A7",
        "#56B4E9",
        "#F0E442",
        "#6E675C",
    ),
    "tableau10": (
        "#4E79A7",
        "#F28E2B",
        "#E15759",
        "#76B7B2",
        "#59A14F",
        "#EDC948",
        "#B07AA1",
        "#FF9DA7",
        "#9C755F",
        "#BAB0AC",
    ),
}
# Colour map, first and last place in it: the palest ends are left out, lines must be seen
_CMAP_PALETTES: dict[str, tuple[str, float, float]] = {
    "viridis": ("viridis", 0.15, 0.85),
    "plasma": ("plasma", 0.12, 0.88),
    "cividis": ("cividis", 0.12, 0.88),
    "rdbu": ("RdBu_r", 0.05, 0.95),
    "greys": ("Greys", 0.90, 0.45),
}
_PANEL_SPACING: dict[str, tuple[float, float, float, float]] = {
    "tight": (0.02, 0.02, 0.02, 0.02),
    "wide": (0.10, 0.10, 0.12, 0.12),
}
# How a spectral axis unit (DATA_MODEL.md §4.2) is written in figures and reports
AXIS_UNIT_LABELS: dict[AxisUnit, str] = {
    "index": "Index",
    "cm-1": "cm⁻¹",
    "ppm": "ppm",
    "raman_cm-1": "Δcm⁻¹",
    "nm": "nm",
    "um": "µm",
    "min": "min",
    "s": "s",
    "mz": "m/z",
    "2theta": "2θ (°)",
    "degC": "°C",
    "eV": "eV",
}
MEGABYTE = 1048576
DEFAULT_TEXT_PT_MIN = 6.0
MAX_COLUMNS = 4
MAX_PANEL_SERIES = 500
MAX_LEGEND_ENTRIES = 12

# matplotlib is not thread-safe: every rcParams change and render holds this lock.
_RENDER_LOCK = threading.Lock()

type Finite = Annotated[float, Field(strict=True, allow_inf_nan=False)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class JournalPreset(_Strict):
    """One publisher of ``journal_presets.json``; ``None`` = the publisher states no value."""

    label: str
    unconfirmed: bool
    note: str | None
    source: str | None
    verified_date: str | None
    widths_mm: dict[Literal["one", "middle", "two"], float | None]
    width_ranges_mm: dict[Literal["one", "middle", "two"], tuple[float, float]]
    max_height_mm: float | None
    text_pt_min: float | None
    text_pt_recommended: float | None
    line_pt_min: float | None
    line_pt_max: float | None
    font: str | None
    fonts_embedded: bool
    dpi: dict[str, int]


def axis_unit_label(unit: str | None) -> str | None:
    """The written form of a spectral axis unit; ``None`` when there is none."""
    return cast("dict[str, str]", AXIS_UNIT_LABELS).get(unit, unit) if unit else None


@cache
def journal_presets() -> dict[str, JournalPreset]:
    """The publisher table (also imported by the app's figure composer)."""
    resource = importlib.resources.files("vibechem_engine") / "journal_presets.json"
    return TypeAdapter(dict[str, JournalPreset]).validate_json(resource.read_bytes())


class Series(_Strict):
    """One x/y series (1 to 1 000 000 finite points, equal lengths)."""

    x: Annotated[list[Finite], Field(min_length=1, max_length=1_000_000)]
    y: Annotated[list[Finite], Field(min_length=1, max_length=1_000_000)]
    label: str | None = None

    @field_validator("y")
    @classmethod
    def _same_length(cls, value: list[float], info: ValidationInfo) -> list[float]:
        x = info.data.get("x")
        if isinstance(x, list) and len(cast("list[float]", x)) != len(value):
            raise ValueError("x and y must have the same length")
        return value


class Panel(_Strict):
    """One panel: a line or scatter plot of 1 to 500 series."""

    kind: Literal["line", "scatter"]
    series: list[Series] = Field(min_length=1, max_length=MAX_PANEL_SERIES)
    x_label: str | None = None
    y_label: str | None = None
    title: str | None = None
    invert_x: bool = False


@dataclass(frozen=True)
class ResolvedFigure:
    """The effective page size and grid of a :class:`FigureSpec`."""

    width_mm: float
    height_mm: float
    columns: int
    rows: int


class FigureSpec(_Strict):
    """The ``options`` of a ``kind: figure`` export (DATA_MODEL.md §2.9)."""

    template: Literal["single", "one_and_half", "double", "custom"] = "single"
    width_mm: float | None = Field(default=None, ge=20, le=500, strict=True, validate_default=True)
    height_mm: float | None = Field(default=None, ge=20, le=600, strict=True)
    dpi: int = Field(default=300, ge=72, le=1200, strict=True)
    font_pt: float = Field(default=8.0, ge=4, le=24, strict=True)
    line_pt: float = Field(default=1.0, ge=0.25, le=4, strict=True)
    columns: int | None = Field(default=None, ge=1, le=MAX_COLUMNS, strict=True)
    rows: int | None = Field(default=None, ge=1, le=12, strict=True)
    panel_labels: bool = True
    panel_label_style: Literal["a", "A", "(a)"] = "a"
    share_x: bool = False
    share_y: bool = False
    shared_legend: bool = False
    colours: list[Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{6}$")]] | None = Field(
        default=None, min_length=1, max_length=12
    )
    palette: (
        Literal["okabe_ito", "tableau10", "viridis", "plasma", "cividis", "rdbu", "greys"] | None
    ) = None
    aspect_ratio: Literal["auto", "4:3", "16:9", "3:2", "1:1", "golden"] = "auto"
    frame_style: Literal["open", "box"] = "open"
    tick_direction: Literal["out", "in"] = "out"
    show_grid: bool = False
    panel_spacing: Literal["tight", "normal", "wide"] = "normal"
    journal: str | None = None
    panels: list[Panel] = Field(min_length=1, max_length=12)
    provenance: bool = False
    max_file_mb: float | None = Field(default=None, gt=0, strict=True)

    @field_validator("width_mm")
    @classmethod
    def _width_matches_template(cls, value: float | None, info: ValidationInfo) -> float | None:
        template = info.data.get("template")
        if template == "custom":
            if value is None:
                raise ValueError("width_mm is required when template is custom")
        elif value is not None:
            raise ValueError("width_mm is only allowed when template is custom")
        return value

    @field_validator("journal")
    @classmethod
    def _known_journal(cls, value: str | None) -> str | None:
        if value is not None and value not in journal_presets():
            raise ValueError(f"journal must be one of {', '.join(journal_presets())}")
        return value

    @model_validator(mode="after")
    def _check_grid(self) -> FigureSpec:
        if self.rows is not None:
            if self.columns is None and math.ceil(len(self.panels) / self.rows) > MAX_COLUMNS:
                raise ValueError(f"rows needs more than {MAX_COLUMNS} columns for these panels")
            if self.columns is not None and self.rows * self.columns < len(self.panels):
                raise ValueError("rows x columns must hold every panel")
        return self

    @model_validator(mode="after")
    def _check_default_height(self) -> FigureSpec:
        if self.template == "custom" and self.width_mm is None:
            return self  # the width_mm field validator already reported the error
        if self.height_mm is None and not 20 <= self.resolved().height_mm <= 600:
            raise ValueError("height_mm must be between 20 and 600")
        return self

    def resolved(self) -> ResolvedFigure:
        """The page size in millimetres and the panel grid (``rows`` from ``columns``)."""
        if self.template == "custom":
            if self.width_mm is None:
                raise ValueError("width_mm is required when template is custom")
            width_mm = self.width_mm
        else:
            width_mm = TEMPLATE_WIDTHS[self.template]
        count = len(self.panels)
        if self.columns is not None:
            columns = self.columns
        else:
            columns = min(count, 2) if self.rows is None else math.ceil(count / self.rows)
        rows = self.rows if self.rows is not None else math.ceil(count / columns)
        ratio = ASPECT_RATIOS[self.aspect_ratio]
        height_mm = (
            self.height_mm if self.height_mm is not None else rows * (width_mm / columns) * ratio
        )
        return ResolvedFigure(float(width_mm), float(height_mm), columns, rows)


@dataclass(frozen=True)
class FigureWarning:
    """A size warning with the printed value and the limit it breaks (pt or mm)."""

    code: Literal["FONT_BELOW_6PT", "TEXT_BELOW_MIN", "HEIGHT_ABOVE_MAX"]
    value: float
    limit: float


@dataclass(frozen=True)
class Preflight:
    """What the renderer reports about the file it produced (advisory warnings only)."""

    width_mm: float
    height_mm: float
    width_px: int
    height_px: int
    dpi: int
    min_font_pt: float
    file_size_bytes: int
    warnings: list[str] = field(default_factory=list[str])
    warning_details: list[FigureWarning] = field(default_factory=list[FigureWarning])

    def to_dict(self) -> dict[str, Any]:
        """The wire form; ``warning_details`` is present only when there are any."""
        document: dict[str, Any] = {
            "width_mm": self.width_mm,
            "height_mm": self.height_mm,
            "width_px": self.width_px,
            "height_px": self.height_px,
            "dpi": self.dpi,
            "min_font_pt": self.min_font_pt,
            "file_size_bytes": self.file_size_bytes,
            "warnings": list(self.warnings),
        }
        if self.warning_details:
            document["warning_details"] = [asdict(detail) for detail in self.warning_details]
        return document


def _size_warnings(spec: FigureSpec, resolved: ResolvedFigure) -> list[FigureWarning]:
    """Text and height limits at the size the journal prints.

    A page wider than the journal's widest column is shrunk to it, and its text with it.
    """
    if spec.journal is None:
        if spec.font_pt < DEFAULT_TEXT_PT_MIN:
            return [FigureWarning("FONT_BELOW_6PT", spec.font_pt, DEFAULT_TEXT_PT_MIN)]
        return []
    preset = journal_presets()[spec.journal]
    widths = [width for width in preset.widths_mm.values() if width is not None]
    scale = min(1.0, max(widths) / resolved.width_mm) if widths else 1.0
    text_pt = spec.font_pt * scale
    height_mm = resolved.height_mm * scale
    text_min = preset.text_pt_min if preset.text_pt_min is not None else DEFAULT_TEXT_PT_MIN
    found: list[FigureWarning] = []
    if text_pt < text_min:
        found.append(FigureWarning("TEXT_BELOW_MIN", text_pt, text_min))
    if preset.max_height_mm is not None and height_mm > preset.max_height_mm:
        found.append(FigureWarning("HEIGHT_ABOVE_MAX", height_mm, preset.max_height_mm))
    return found


# Japanese and Chinese text (DejaVu Sans has none): the first installed font of each system.
_CJK_FONTS = (
    ("Yu Gothic", "Hiragino Sans", "Noto Sans CJK JP", "Noto Sans JP"),
    ("Microsoft YaHei", "PingFang SC", "Heiti SC", "Noto Sans CJK SC", "Noto Sans SC"),
)


@cache
def _cjk_fonts() -> list[str]:
    from matplotlib.font_manager import get_font_names  # noqa: PLC0415 — lazy: slow

    installed = set(get_font_names())
    found = [next((name for name in names if name in installed), None) for names in _CJK_FONTS]
    return [name for name in found if name is not None]


def can_draw(text: str) -> bool:
    """Whether a font of this computer has every letter of ``text`` (else a figure shows boxes)."""
    from matplotlib.font_manager import (  # noqa: PLC0415 — lazy: slow
        findfont,  # pyright: ignore[reportUnknownVariableType]
        get_font,  # pyright: ignore[reportUnknownVariableType]
    )

    fonts = [get_font(findfont(name)) for name in ("DejaVu Sans", *_cjk_fonts())]
    return all(any(font.get_char_index(ord(c)) for font in fonts) for c in text if c.strip())


def _rc_params(spec: FigureSpec) -> dict[RcKeyType, Any]:
    return {
        "pdf.fonttype": 42,
        "ps.fonttype": 42,
        "svg.fonttype": "path",
        "font.family": ["DejaVu Sans", *_cjk_fonts()],  # the next one draws what one lacks
        "font.size": spec.font_pt,
        "axes.titlesize": spec.font_pt,
        "axes.labelsize": spec.font_pt,
        "xtick.labelsize": spec.font_pt,
        "ytick.labelsize": spec.font_pt,
        "legend.fontsize": spec.font_pt,
        "legend.title_fontsize": spec.font_pt,
        "figure.titlesize": spec.font_pt,
        "lines.linewidth": spec.line_pt,
        "axes.linewidth": spec.line_pt * 0.8,
        "text.parse_math": False,  # a "$" in a sample name is a "$"
        "xtick.direction": spec.tick_direction,
        "ytick.direction": spec.tick_direction,
    }


def _palette_colours(spec: FigureSpec) -> list[str]:
    """Series colours: explicit ``colours`` win, then ``palette``, then matplotlib's cycle."""
    if spec.colours is not None:
        return list(spec.colours)
    if spec.palette is None:
        return [f"C{number}" for number in range(10)]
    if spec.palette in _CATEGORICAL_PALETTES:
        return list(_CATEGORICAL_PALETTES[spec.palette])
    import matplotlib as mpl  # noqa: PLC0415 — lazy: slows engine start-up
    from matplotlib import colors as mpl_colors  # noqa: PLC0415

    cmap_name, lo, hi = _CMAP_PALETTES[spec.palette]
    cmap = mpl.colormaps[cmap_name]
    names = [{s.label for s in panel.series if s.label} for panel in spec.panels]
    needed = [len(found) or len(p.series) for found, p in zip(names, spec.panels, strict=True)]
    if spec.shared_legend:
        needed.append(len(set[str]().union(*names)))
    # as far apart as the number of names allows: two neighbours of eight look the same
    count = min(max(needed), MAX_LEGEND_ENTRIES)
    steps = [i / max(count - 1, 1) for i in range(count)]
    if spec.palette == "rdbu":  # its middle is white
        steps = [0.56 * step if step < 0.5 else 0.44 + 0.56 * step for step in steps]
    stops = [lo + (hi - lo) * step for step in steps]
    return [mpl_colors.to_hex(cmap(stop)) for stop in stops]


_DASHES = ("-", "--", ":", "-.")
_MARKERS = ("o", "s", "^", "D")


def _shared_styles(spec: FigureSpec) -> dict[str, int]:
    """Series label → style number, so one shared-legend entry looks the same in every panel."""
    labels = (series.label for panel in spec.panels for series in panel.series if series.label)
    return {label: index for index, label in enumerate(dict.fromkeys(labels))}


def _fitted_name(name: str, room: float) -> str:
    """``name`` in at most ``room`` font sizes of width, cut in the middle: names of a group often
    differ at the end only."""

    def width(text: str) -> float:  # Japanese and Chinese characters are square
        return sum(1.0 if ord(char) > 0x2E80 else 0.62 for char in text)

    kept = len(name)
    short = name
    while width(short) > room and kept > 2:
        kept -= 1
        short = f"{name[: kept - kept // 2].rstrip()}…{name[len(name) - kept // 2 :].lstrip()}"
    return short


def _panel_legend(ax: Axes, *, font_pt: float, cell_pt: tuple[float, float]) -> None:
    """The legend right of the plot, in at most 40 % of the panel's width and in its height, so
    that the plot keeps its room; "…" stands for the names that do not fit."""
    from matplotlib.lines import Line2D  # noqa: PLC0415 — lazy: slow

    handles, labels = ax.get_legend_handles_labels()
    rows = max(2, int((cell_pt[1] / font_pt - 2.5) / 1.35))
    if len(labels) > rows:
        handles, labels = (
            [*handles[: rows - 1], Line2D([], [], linestyle="")],
            [*labels[: rows - 1], "…"],
        )
    width = cell_pt[0] / font_pt
    sample = 2.0 if width > 25 else 1.0  # the length of the line beside a name
    room = max(3.0, 0.4 * width - sample - 1.6)
    ax.legend(
        handles,
        [_fitted_name(label, room) for label in labels],
        loc="upper left",
        bbox_to_anchor=(1.02, 1.0),
        borderaxespad=0.0,
        labelspacing=0.3,
        handlelength=sample,
    )


def _draw_panel(
    ax: Axes,
    panel: Panel,
    *,
    font_pt: float,
    line_pt: float,
    label: str | None,
    invert_x: bool,
    shared_styles: dict[str, int],
    colours: Sequence[str],
    cell_pt: tuple[float, float],
    frame_style: Literal["open", "box"] = "open",
    show_grid: bool = False,
) -> None:
    marker_area = (line_pt * 2.5) ** 2
    labels = [series.label for series in panel.series if series.label]
    names = {label: number for number, label in enumerate(dict.fromkeys(labels))}
    show_legend = 1 <= len(names) <= MAX_LEGEND_ENTRIES
    # One colour per name when a legend explains it: lines with the same name are one group.
    styles = shared_styles or (names if show_legend and len(names) < len(labels) else {})
    listed: set[str] = set()
    for index, series in enumerate(panel.series):
        name = series.label or None
        number = styles.get(name or "", index)
        # A series that the legend does not name is grey: it must not pass for a named one.
        colour = "0.6" if styles and name is None else colours[number % len(colours)]
        dash = number // len(colours) if styles else 0  # a second cue once the colours repeat
        text = name if show_legend and name not in listed else None
        listed.add(name or "")
        if panel.kind == "line":
            ax.plot(series.x, series.y, label=text, color=colour, linestyle=_DASHES[dash % 4])
        else:
            ax.scatter(
                series.x,
                series.y,
                s=marker_area,
                label=text,
                color=colour,
                marker=_MARKERS[dash % 4],
            )
    if show_legend and not shared_styles:
        _panel_legend(ax, font_pt=font_pt, cell_pt=cell_pt)
    ax.xaxis.set_inverted(invert_x)  # not invert_xaxis(): on a shared axis that toggles
    if panel.x_label is not None:
        ax.set_xlabel(panel.x_label)
    if panel.y_label is not None:
        ax.set_ylabel(panel.y_label)
    if panel.title is not None:
        ax.set_title(panel.title)
    if frame_style == "open":
        ax.spines["top"].set_visible(False)
        ax.spines["right"].set_visible(False)
    else:
        ax.spines["top"].set_visible(True)
        ax.spines["right"].set_visible(True)
    if show_grid:
        ax.set_axisbelow(True)
        ax.grid(
            True,
            which="major",
            linestyle=":",
            linewidth=max(0.4, line_pt * 0.5),
            color="#cccccc",
            alpha=0.8,
        )
    else:
        ax.grid(False)
    if label is not None:
        ax.text(
            0.0,
            1.0,
            label,
            transform=ax.transAxes,
            fontsize=font_pt,
            fontweight="bold",
            ha="left",
            va="bottom",
            clip_on=False,
        )


def _outer_labels_only(axes: list[Axes], columns: int, spec: FigureSpec) -> None:
    """Shared axes: tick labels, and axis labels that only repeat, stay on the outer panels."""
    for index, ax in enumerate(axes):
        if spec.share_x:
            column = axes[index % columns :: columns]
            if ax is column[-1]:  # may have an empty cell below, so matplotlib hid its ticks
                ax.xaxis.set_tick_params(which="both", labelbottom=True)
                ax.xaxis.offsetText.set_visible(True)
            elif ax.get_xlabel() == column[-1].get_xlabel():
                ax.set_xlabel("")
        if spec.share_y:
            first = axes[index - index % columns]
            if ax is not first and ax.get_ylabel() == first.get_ylabel():
                ax.set_ylabel("")


def _shared_legend(fig: Figure, axes: list[Axes]) -> None:
    entries: dict[str, Any] = {}
    for ax in axes:
        for handle, label in zip(*ax.get_legend_handles_labels(), strict=True):
            entries.setdefault(label, handle)
    if entries:
        fig.legend(
            list(entries.values()),
            list(entries),
            loc="outside lower center",
            ncols=min(len(entries), 4),
        )


def _svg_in_mm(data: bytes, fig: Figure) -> bytes:
    """Write the page size in mm; matplotlib writes the same size in pt."""
    width, height = (inches * 25.4 for inches in fig.get_size_inches())
    size = f'width="{width:.4f}mm" height="{height:.4f}mm"'.encode()
    out, count = re.subn(rb'width="[\d.]+pt" height="[\d.]+pt"', size, data, count=1)
    if count != 1:
        raise RuntimeError("matplotlib wrote an SVG without a page size in pt")
    return out


def _encode(fig: Figure, spec: FigureSpec, fmt: str) -> bytes:
    from PIL import Image  # noqa: PLC0415 — lazy: slows engine start-up

    if fmt in ("svg", "png", "pdf", "eps"):
        buf = io.BytesIO()
        fig.savefig(buf, format=fmt, dpi=spec.dpi, facecolor="white")
        return _svg_in_mm(buf.getvalue(), fig) if fmt == "svg" else buf.getvalue()
    if fmt == "tiff":
        png = io.BytesIO()
        fig.savefig(png, format="png", dpi=spec.dpi, facecolor="white")
        png.seek(0)
        tiff = io.BytesIO()
        with Image.open(png) as image:
            rgb = image.convert("RGB")
            rgb.save(
                tiff,
                format="TIFF",
                compression="tiff_lzw",
                dpi=(spec.dpi, spec.dpi),
            )
        return tiff.getvalue()
    raise ValueError(f"Unknown figure format: {fmt}")


def render_figure(
    spec: FigureSpec, fmt: str, *, equal_line: bool = False
) -> tuple[bytes, Preflight]:
    """Render ``spec`` to ``fmt`` (``svg``/``png``/``pdf``/``eps``/``tiff``) and preflight it.

    ``equal_line`` draws the line y = x in every panel (predicted against measured values).
    """
    if fmt not in FIGURE_FORMATS:
        raise ValueError(f"Unknown figure format: {fmt}")
    import matplotlib as mpl  # noqa: PLC0415 — lazy: slows engine start-up
    from matplotlib.figure import Figure  # noqa: PLC0415

    resolved = spec.resolved()
    width_px = round(resolved.width_mm / 25.4 * spec.dpi)
    height_px = round(resolved.height_mm / 25.4 * spec.dpi)
    with _RENDER_LOCK, mpl.rc_context(_rc_params(spec)):
        fig = Figure(
            figsize=(width_px / spec.dpi, height_px / spec.dpi),
            dpi=spec.dpi,
            layout="constrained",
        )
        if spec.panel_spacing in _PANEL_SPACING:
            from matplotlib.layout_engine import ConstrainedLayoutEngine  # noqa: PLC0415

            engine = fig.get_layout_engine()
            if isinstance(engine, ConstrainedLayoutEngine):
                w_pad, h_pad, wspace, hspace = _PANEL_SPACING[spec.panel_spacing]
                engine.set(w_pad=w_pad, h_pad=h_pad, wspace=wspace, hspace=hspace)
        try:
            grid = cast(
                "list[list[Axes]]",
                fig.subplots(
                    resolved.rows,
                    resolved.columns,
                    squeeze=False,
                    sharex=spec.share_x,
                    sharey=spec.share_y,
                ),
            )
            styles = _shared_styles(spec) if spec.shared_legend else {}
            if len(styles) > MAX_LEGEND_ENTRIES:
                styles = {}  # too many names for one legend: each panel keeps its own
            colours = _palette_colours(spec)
            drawn: list[Axes] = []
            for index, panel in enumerate(spec.panels):
                row, col = divmod(index, resolved.columns)
                letter = chr(ord("a") + index)
                if spec.panel_label_style != "a":
                    letter = letter.upper() if spec.panel_label_style == "A" else f"({letter})"
                _draw_panel(
                    grid[row][col],
                    panel,
                    font_pt=spec.font_pt,
                    line_pt=spec.line_pt,
                    label=letter if spec.panel_labels else None,
                    # one shared axis has one direction: the first panel's
                    invert_x=(spec.panels[0] if spec.share_x else panel).invert_x,
                    shared_styles=styles,
                    colours=colours,
                    cell_pt=(
                        resolved.width_mm / resolved.columns / 25.4 * 72,
                        resolved.height_mm / resolved.rows / 25.4 * 72,
                    ),
                    frame_style=spec.frame_style,
                    show_grid=spec.show_grid,
                )
                if equal_line:
                    ax = grid[row][col]
                    start = max(ax.get_xlim()[0], ax.get_ylim()[0])
                    ax.axline((start, start), slope=1, color="0.6", zorder=0)
                drawn.append(grid[row][col])
            _outer_labels_only(drawn, resolved.columns, spec)
            if styles:
                _shared_legend(fig, drawn)
            for index in range(len(spec.panels), resolved.rows * resolved.columns):
                row, col = divmod(index, resolved.columns)
                grid[row][col].set_axis_off()
            data = _encode(fig, spec, fmt)
        finally:
            fig.clear()

    details = _size_warnings(spec, resolved)
    warnings: list[str] = [detail.code for detail in details]
    if fmt in ("tiff", "png") and spec.dpi < 300:
        warnings.append("DPI_BELOW_300")
    size = len(data)
    if spec.max_file_mb is not None and size > spec.max_file_mb * MEGABYTE:
        warnings.append("FILE_SIZE_ABOVE_LIMIT")
    preflight = Preflight(
        width_mm=width_px / spec.dpi * 25.4,
        height_mm=height_px / spec.dpi * 25.4,
        width_px=width_px,
        height_px=height_px,
        dpi=spec.dpi,
        min_font_pt=spec.font_pt,
        file_size_bytes=size,
        warnings=warnings,
        warning_details=details,
    )
    return data, preflight


def write_atomic(path: Path, data: bytes) -> None:
    """``formats._files.write_atomic``, after making the folder of ``path`` if it is missing."""
    path.parent.mkdir(parents=True, exist_ok=True)
    _files.write_atomic(path, data)


def write_figure(spec: FigureSpec, fmt: str, out_path: Path) -> Preflight:
    """Render ``spec`` and write it to ``out_path`` atomically; add provenance if asked."""
    data, preflight = render_figure(spec, fmt)
    write_atomic(out_path, data)
    if spec.provenance:
        document = {
            "kind": "figure",
            "format": fmt,
            "vibechem_version": importlib.metadata.version("vibechem-engine"),
            "spec": spec.model_dump(mode="json"),
            "preflight": preflight.to_dict(),
        }
        text = json.dumps(document, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
        write_atomic(Path(str(out_path) + ".vcp.json"), text.encode("utf-8"))
    return preflight
