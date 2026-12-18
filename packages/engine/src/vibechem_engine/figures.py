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
import io
import json
import math
import os
import tempfile
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Any, Literal, cast

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator, model_validator

if TYPE_CHECKING:  # matplotlib and Pillow load lazily: importing them delays engine start-up
    from matplotlib.axes import Axes
    from matplotlib.figure import Figure
    from matplotlib.typing import RcKeyType

__all__ = [
    "FIGURE_FORMATS",
    "FigureSpec",
    "Panel",
    "Preflight",
    "ResolvedFigure",
    "Series",
    "render_figure",
    "write_atomic",
    "write_figure",
]

FIGURE_FORMATS: frozenset[str] = frozenset({"svg", "png", "pdf", "eps", "tiff"})
TEMPLATE_WIDTHS: dict[str, float] = {"single": 85.0, "one_and_half": 130.0, "double": 180.0}
MEGABYTE = 1048576

# matplotlib is not thread-safe: every rcParams change and render holds this lock.
_RENDER_LOCK = threading.Lock()

type Finite = Annotated[float, Field(strict=True, allow_inf_nan=False)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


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
    """One panel: a line or scatter plot of 1 to 12 series."""

    kind: Literal["line", "scatter"]
    series: list[Series] = Field(min_length=1, max_length=12)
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
    columns: int | None = Field(default=None, ge=1, le=4, strict=True)
    panel_labels: bool = True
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
        columns = self.columns if self.columns is not None else min(len(self.panels), 2)
        rows = math.ceil(len(self.panels) / columns)
        height_mm = (
            self.height_mm if self.height_mm is not None else rows * (width_mm / columns) * 0.75
        )
        return ResolvedFigure(float(width_mm), float(height_mm), columns, rows)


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

    def to_dict(self) -> dict[str, Any]:
        return {
            "width_mm": self.width_mm,
            "height_mm": self.height_mm,
            "width_px": self.width_px,
            "height_px": self.height_px,
            "dpi": self.dpi,
            "min_font_pt": self.min_font_pt,
            "file_size_bytes": self.file_size_bytes,
            "warnings": list(self.warnings),
        }


def _rc_params(spec: FigureSpec) -> dict[RcKeyType, Any]:
    return {
        "pdf.fonttype": 42,
        "ps.fonttype": 42,
        "svg.fonttype": "path",
        "font.family": "DejaVu Sans",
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
    }


def _draw_panel(
    ax: Axes, panel: Panel, *, font_pt: float, line_pt: float, label: str | None
) -> None:
    marker_area = (line_pt * 2.5) ** 2
    labelled = False
    for series in panel.series:
        text = series.label if series.label else None
        if panel.kind == "line":
            ax.plot(series.x, series.y, label=text)
        else:
            ax.scatter(series.x, series.y, s=marker_area, label=text)
        labelled = labelled or text is not None
    if labelled:
        ax.legend()
    if panel.invert_x:
        ax.invert_xaxis()
    if panel.x_label is not None:
        ax.set_xlabel(panel.x_label)
    if panel.y_label is not None:
        ax.set_ylabel(panel.y_label)
    if panel.title is not None:
        ax.set_title(panel.title)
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


def _encode(fig: Figure, spec: FigureSpec, fmt: str) -> bytes:
    from PIL import Image  # noqa: PLC0415 — lazy: slows engine start-up

    if fmt in ("svg", "png", "pdf", "eps"):
        buf = io.BytesIO()
        fig.savefig(buf, format=fmt, dpi=spec.dpi, facecolor="white")
        return buf.getvalue()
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


def render_figure(spec: FigureSpec, fmt: str) -> tuple[bytes, Preflight]:
    """Render ``spec`` to ``fmt`` (``svg``/``png``/``pdf``/``eps``/``tiff``) and preflight it."""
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
        try:
            grid = cast(
                "list[list[Axes]]",
                fig.subplots(resolved.rows, resolved.columns, squeeze=False),
            )
            for index, panel in enumerate(spec.panels):
                row, col = divmod(index, resolved.columns)
                letter = chr(ord("a") + index) if spec.panel_labels else None
                _draw_panel(
                    grid[row][col],
                    panel,
                    font_pt=spec.font_pt,
                    line_pt=spec.line_pt,
                    label=letter,
                )
            for index in range(len(spec.panels), resolved.rows * resolved.columns):
                row, col = divmod(index, resolved.columns)
                grid[row][col].set_axis_off()
            data = _encode(fig, spec, fmt)
        finally:
            fig.clear()

    warnings: list[str] = []
    if spec.font_pt < 6:
        warnings.append("FONT_BELOW_6PT")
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
    )
    return data, preflight


def write_atomic(path: Path, data: bytes) -> None:
    """Write ``data`` to ``path`` atomically (temporary file in the same folder, then replace)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}-", suffix=".tmp", dir=path.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        tmp_path.replace(path)
    except BaseException:
        tmp_path.unlink(missing_ok=True)
        raise


_write_atomic = write_atomic  # previous private name kept working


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
