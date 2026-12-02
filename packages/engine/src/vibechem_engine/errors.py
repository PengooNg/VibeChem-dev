# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/errors.py
"""Coded engine errors that carry their HTTP status (the "HTTP" column of DATA_MODEL.md §7)."""

from __future__ import annotations

from collections.abc import Mapping

from vibechem_core.errors import ErrorParam, VibeChemError

__all__ = ["ApiError"]


class ApiError(VibeChemError):
    """A request the engine refuses with ``status`` and an English ``title`` fallback."""

    def __init__(
        self, status: int, code: str, title: str, params: Mapping[str, ErrorParam] | None = None
    ) -> None:
        super().__init__(code, params)
        self.status = status
        self.title = title
