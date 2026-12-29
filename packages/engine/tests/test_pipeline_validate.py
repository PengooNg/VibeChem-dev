# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_pipeline_validate.py
"""``Pipeline.validate``: unknown blocks (R50), block versions (R71 c) and implicit
conversions (R71 b) are issues, not exceptions."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest

from vibechem import Pipeline
from vibechem_core.block import Block, port
from vibechem_core.registry import Registry


class _Source(Block):
    block_id = "test.source"
    version = "1.2.3"
    icon = "glyph-dummy"
    fitted = False
    inputs = ()
    outputs = (port("spectra", "Spectra"),)

    def apply(self, **kwargs: Any) -> Any:  # noqa: ARG002
        return None


class _TableStep(Block):
    block_id = "test.table_step"
    version = "1.0.0"
    icon = "glyph-dummy"
    fitted = False
    inputs = (port("table", "Table"),)
    outputs = (port("table", "Table"),)

    def apply(self, **kwargs: Any) -> Any:  # noqa: ARG002
        return None


REGISTRY = Registry()
REGISTRY.register(_Source)
REGISTRY.register(_TableStep)


def _issues(version: str | None, *, to: str = "test.table_step") -> list[tuple[Any, ...]]:
    source: dict[str, Any] = {"node_id": "a", "block_id": "test.source", "params": {}}
    if version is not None:
        source["block_version"] = version
    doc: dict[str, Any] = {
        "nodes": [source, {"node_id": "b", "block_id": to, "params": {}}],
        "edges": [
            {"edge_id": "e", "from_node": "a", "from_port": "spectra", "to_node": "b",
             "to_port": "table"},
        ],
    }  # fmt: skip
    return [
        (i.code, i.severity, i.node_id, i.port_id, dict(i.params))
        for i in Pipeline(doc, REGISTRY).validate()
        if i.code != "PIPELINE_CONVERSION_UNSUPPORTED" or to == "test.table_step"
    ]


CONVERSION = (
    "PIPELINE_CONVERSION_UNSUPPORTED", "error", "b", "table",
    {"from_type": "Spectra", "to_type": "Table", "rule": "implicit_view"},
)  # fmt: skip


def test_an_implicit_view_is_an_error_until_it_is_executed() -> None:
    assert _issues(None) == [CONVERSION]
    assert _issues("1.2.3") == [CONVERSION]


@pytest.mark.parametrize(
    ("found", "code", "severity"),
    [
        ("2.0.0", "PIPELINE_BLOCK_VERSION_MISMATCH", "error"),
        ("0.9.0", "PIPELINE_BLOCK_VERSION_MISMATCH", "error"),
        ("1.3.0", "PIPELINE_BLOCK_VERSION_CHANGED", "warning"),
        ("1.2.0", "PIPELINE_BLOCK_VERSION_CHANGED", "warning"),
    ],
)
def test_block_version_is_compared_with_the_installed_block(
    found: str, code: str, severity: str
) -> None:
    params = {"block_id": "test.source", "found": found, "installed": "1.2.3"}
    assert _issues(found) == [(code, severity, "a", None, params), CONVERSION]


def test_a_version_that_changed_no_result_is_no_issue(monkeypatch: pytest.MonkeyPatch) -> None:
    meta = replace(REGISTRY.meta("test.source"), results_version="1.2.0")
    monkeypatch.setitem(REGISTRY._blocks, "test.source", (_Source, meta))  # pyright: ignore[reportPrivateUsage]
    assert _issues("1.2.0") == [CONVERSION]
    assert [i[0] for i in _issues("1.1.0")] == ["PIPELINE_BLOCK_VERSION_CHANGED", CONVERSION[0]]
    assert [i[0] for i in _issues("1.3.0")] == ["PIPELINE_BLOCK_VERSION_CHANGED", CONVERSION[0]]


def test_an_unknown_block_is_an_issue() -> None:
    issues = _issues(None, to="test.gone")
    assert issues == [("PIPELINE_BLOCK_UNKNOWN", "error", "b", None, {"block_id": "test.gone"})]
