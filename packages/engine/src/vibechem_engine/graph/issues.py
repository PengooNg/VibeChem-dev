# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/graph/issues.py
"""One problem of a pipeline graph, as ``POST …/validate`` reports it (DATA_MODEL.md §2.6)."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

from vibechem_core.errors import ErrorParam, message_key

__all__ = ["GraphIssue"]


@dataclass(frozen=True, slots=True)
class GraphIssue:
    """One ``issues`` entry of ``POST …/validate`` (DATA_MODEL.md §2.6)."""

    code: str
    node_id: str | None
    port_id: str | None = None
    params: Mapping[str, ErrorParam] = field(default_factory=dict[str, ErrorParam])
    severity: Literal["error", "warning"] = "error"

    def to_dict(self) -> dict[str, Any]:
        kind = "errors" if self.severity == "error" else "warnings"
        return {
            "severity": self.severity,
            "code": self.code,
            "node_id": self.node_id,
            "port_id": self.port_id,
            "message_key": message_key(self.code, kind),
            "params": dict(self.params),
        }
