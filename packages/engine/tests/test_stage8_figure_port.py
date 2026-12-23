# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage8_figure_port.py
"""The ``Figure`` port type in graphs (Stage 8.0): plots into ``plot.combine``, nowhere else."""

from __future__ import annotations

from typing import Any

import pytest

from vibechem_core import block as block_module
from vibechem_core.blocks.data.dataset import Dataset
from vibechem_core.registry import Registry
from vibechem_engine.graph import validate_graph
from vibechem_engine.ports import edge_rule, is_compatible, port_types_payload

# See test_stage8_plot_blocks.py: does nothing once core's PORT_TYPES lists ``Figure``.
WITH_FIGURE = block_module.PORT_TYPES | {"Figure"}
with pytest.MonkeyPatch.context() as patch:
    patch.setattr(block_module, "PORT_TYPES", WITH_FIGURE)
    from vibechem_core.blocks.plot.combine import CombinePlots
    from vibechem_core.blocks.plot.scatter import ScatterPlot
    from vibechem_core.blocks.plot.spectra import SpectraPlot


@pytest.fixture
def registry(monkeypatch: pytest.MonkeyPatch) -> Registry:
    monkeypatch.setattr(block_module, "PORT_TYPES", WITH_FIGURE)
    found = Registry()
    for block in (Dataset, SpectraPlot, ScatterPlot, CombinePlots):
        found.register(block)
    return found


def issues(registry: Registry, *extra: tuple[str, str, str, str]) -> list[tuple[str, str | None]]:
    """``(code, node)`` problems of data -> two plots -> combine, plus ``extra`` edges."""
    blocks = {"d": "data.dataset", "a": "plot.spectra", "b": "plot.scatter", "c": "plot.combine"}
    edges = [
        ("d", "spectra", "a", "spectra"),
        ("d", "spectra", "b", "spectra"),
        ("a", "figure", "c", "figures"),
        ("b", "figure", "c", "figures"),
        *extra,
    ]
    keys = ("from_node", "from_port", "to_node", "to_port")
    document: dict[str, Any] = {
        "nodes": [{"node_id": n, "block_id": b, "params": {}} for n, b in blocks.items()],
        "edges": [dict(zip(keys, e, strict=True)) for e in edges],
    }
    return [(i.code, i.node_id) for i in validate_graph(document, registry)]


def test_figure_port_is_listed_and_converts_to_nothing() -> None:
    assert port_types_payload()["port_types"][-1] == {
        "name": "Figure", "description_key": "ports.figure", "shape_icon": "square_outline",
    }  # fmt: skip
    assert is_compatible("Figure", "Figure")
    assert edge_rule("Figure", "Figure") is None
    for name in block_module.PORT_TYPES - {"Figure"}:
        assert not is_compatible("Figure", name)
        assert not is_compatible(name, "Figure")


def test_an_image_cube_reaches_the_spectral_map_port() -> None:
    assert edge_rule("ImageCube", "Spectra") == "implicit_unfold"


def test_plots_feed_combine(registry: Registry) -> None:
    assert issues(registry) == []


def test_figure_does_not_feed_a_table(registry: Registry) -> None:
    found = issues(registry, ("a", "figure", "b", "table"))
    assert found == [("PIPELINE_PORT_TYPE_MISMATCH", "b")]
