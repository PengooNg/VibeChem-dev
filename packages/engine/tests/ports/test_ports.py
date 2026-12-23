# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/ports/test_ports.py
"""``vibechem_engine.ports``: every compatibility rule of DATA_MODEL.md §4.4 (T2.01
"Done when"), written out by hand from the doc table."""

from __future__ import annotations

import itertools

import pytest

from vibechem_core.block import PORT_TYPES
from vibechem_engine.ports import (
    COMPATIBILITY,
    PORT_TYPE_REGISTRY,
    edge_rule,
    is_compatible,
    port_types_payload,
)

# The only valid edges between different types (§4.4 table).
ALLOWED = {
    ("Spectra", "Table"): "implicit_view",
    ("Results", "Table"): "implicit_view",
    ("ImageCube", "Spectra"): "implicit_unfold",
}

# §4.1 table: name -> (description_key, shape_icon).
REGISTRY = {
    "Spectra": ("ports.spectra", "circle"),
    "Table": ("ports.table", "circle"),
    "Model": ("ports.model", "diamond"),
    "Transform": ("ports.transform", "diamond_outline"),
    "Folds": ("ports.folds", "triangle"),
    "Results": ("ports.results", "square"),
    "ImageCube": ("ports.image_cube", "hexagon"),
    "Figure": ("ports.figure", "square_outline"),
}
NAMES = sorted(REGISTRY)


def test_registry_matches_doc_and_core_type_names() -> None:
    assert [(t.name, (t.description_key, t.shape_icon)) for t in PORT_TYPE_REGISTRY] == list(
        REGISTRY.items()
    )
    # ``Figure`` (Stage 8.0) is named here until core's PORT_TYPES lists it too
    assert set(REGISTRY) == PORT_TYPES | {"Figure"}


@pytest.mark.parametrize("pair", sorted(ALLOWED))
def test_listed_rules(pair: tuple[str, str]) -> None:
    assert edge_rule(*pair) == ALLOWED[pair]
    assert is_compatible(*pair)


@pytest.mark.parametrize("port_type", NAMES)
def test_equal_types_connect_without_conversion(port_type: str) -> None:
    assert is_compatible(port_type, port_type)
    assert edge_rule(port_type, port_type) is None


def test_every_other_pair_is_rejected() -> None:
    rejected = [(a, b) for a, b in itertools.permutations(NAMES, 2) if (a, b) not in ALLOWED]
    assert len(rejected) == 8 * 7 - len(ALLOWED)
    for a, b in rejected:
        assert not is_compatible(a, b), (a, b)
        with pytest.raises(ValueError, match="cannot feed"):
            edge_rule(a, b)


@pytest.mark.parametrize(
    "pair",
    [
        ("Model", "Transform"),
        ("Transform", "Model"),
        ("Spectra", "ImageCube"),
        ("Table", "Spectra"),
        ("Table", "Results"),
    ]
    + [(t, "Folds") for t in NAMES if t != "Folds"],
)
def test_named_refusals(pair: tuple[str, str]) -> None:
    # Spelled out in §4.4 "Not convertible, on purpose"; conversions are one-way.
    assert not is_compatible(*pair)


@pytest.mark.parametrize(
    "pair", [("Any", "Table"), ("Spectra", "spectra"), ("", "Model"), ("Any", "Any")]
)
def test_unknown_names_raise(pair: tuple[str, str]) -> None:
    with pytest.raises(ValueError, match="unknown port type"):
        is_compatible(*pair)
    with pytest.raises(ValueError, match="unknown port type"):
        edge_rule(*pair)


def test_payload_shape() -> None:
    payload = port_types_payload()
    assert payload["compatibility"] == [
        {"from": a, "to": b, "rule": r} for (a, b), r in ALLOWED.items()
    ]
    assert len(COMPATIBILITY) == len(ALLOWED)
    assert payload["port_types"] == [
        {"name": n, "description_key": k, "shape_icon": s} for n, (k, s) in REGISTRY.items()
    ]
