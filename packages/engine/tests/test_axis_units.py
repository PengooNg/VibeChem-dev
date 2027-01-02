# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_axis_units.py
"""Axis units in figures, reports and model packages (DATA_MODEL.md §4.2, Stage 13)."""
# pyright: reportPrivateUsage=false

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import State
from vibechem_core.blocks.plot.spectra import SpectraPlot, SpectraPlotParams
from vibechem_core.data import AXIS_UNITS, Axis, AxisUnit, SpectralDataset
from vibechem_engine.api.exports import _coefficients_panel, _figure_panels, _spectra_panel
from vibechem_engine.figures import AXIS_UNIT_LABELS, FigureSpec, axis_unit_label, render_figure
from vibechem_engine.formats.model import AxisSpec
from vibechem_engine.report import (
    ReportNodeSummary,
    ReportOptions,
    ReportRun,
    ReportSource,
    render_text,
)

UP = np.linspace(10.0, 80.0, 8)
DIRECTIONS = [("cm-1", True), ("ppm", True), ("raman_cm-1", False), ("2theta", False)]


def spectra(unit: AxisUnit, values: Any = UP) -> SpectralDataset:
    return SpectralDataset(
        np.arange(16.0).reshape(2, 8),
        Axis(values, unit),
        signal_unit="arbitrary",
        sample_ids=["a", "b"],
        row_index=np.arange(2),
        source_id="ds_test",
    )


def test_every_unit_has_a_label() -> None:
    assert tuple(AXIS_UNIT_LABELS) == AXIS_UNITS
    assert AXIS_UNIT_LABELS["raman_cm-1"] == "Δcm⁻¹"
    assert AXIS_UNIT_LABELS["2theta"] == "2θ (°)"
    assert AXIS_UNIT_LABELS["degC"] == "°C"
    assert AXIS_UNIT_LABELS["mz"] == "m/z"
    assert axis_unit_label(None) is None
    assert axis_unit_label("furlong") == "furlong"


@pytest.mark.parametrize("values", [UP, UP[::-1]], ids=["stored-up", "stored-down"])
@pytest.mark.parametrize(("unit", "descending"), DIRECTIONS)
def test_report_plots_follow_the_convention_of_the_unit(
    unit: AxisUnit, descending: bool, values: Any
) -> None:
    data = spectra(unit, values)
    state = State({"axis_unit": unit}, {"axis": data.axis.values, "coefficients": np.arange(8.0)})
    plot = SpectraPlot().apply(data, SpectraPlotParams())["figure"]
    for panel in (_spectra_panel(data), _coefficients_panel(state), *_figure_panels(plot)):
        assert panel is not None
        assert panel["x_label"] == AXIS_UNIT_LABELS[unit]
        assert panel["invert_x"] is descending


def test_every_unit_is_drawn() -> None:
    panels = [_spectra_panel(spectra(unit)) for unit in AXIS_UNITS]
    spec = FigureSpec.model_validate({"panels": panels, "template": "double", "columns": 4})
    content, _ = render_figure(spec, "svg")
    assert content.lstrip().startswith(b"<?xml")


@pytest.mark.parametrize(
    ("unit", "shown"),
    [
        ("index", "10 – 80"),
        ("cm-1", "10 – 80 cm⁻¹"),
        ("raman_cm-1", "10 – 80 Δcm⁻¹"),
        ("ppm", "10 – 80 ppm"),
        ("mz", "10 – 80 m/z"),
        ("2theta", "10 – 80 ° 2θ"),
        ("degC", "10 – 80 °C"),
    ],
)
def test_the_report_writes_the_range_with_its_unit(unit: str, shown: str) -> None:
    summary = ReportNodeSummary(
        block_id="preprocess.cut", axis_unit=unit, axis_min=10.0, axis_max=80.0
    )
    source = ReportSource(
        project_name="Demo",
        pipeline_id="pl_1",
        pipeline_name="Cut",
        revision=1,
        node_id="nd_cut",
        node_label="Cut",
        results=None,
        steps=(),
        datasets=(),
        run=ReportRun("run_1", 7, "2026-01-01T00:00:00Z", "2026-01-01T00:01:00Z", 2),
        versions={},
        generated_at="2026-01-01T00:02:00Z",
        node_summary=summary,
    )
    lines = [line.rstrip() for line in render_text(source, [], ReportOptions()).splitlines()]
    assert any(line.endswith(shown) for line in lines), lines


@pytest.mark.parametrize("unit", AXIS_UNITS)
def test_a_model_package_stores_every_unit(unit: AxisUnit) -> None:
    assert AxisSpec.model_validate({"unit": unit, "values": (1.0, 2.0)}).unit == unit
