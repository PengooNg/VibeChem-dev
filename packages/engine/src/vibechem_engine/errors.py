# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/errors.py
"""Coded engine errors that carry their HTTP status (the "HTTP" column of DATA_MODEL.md §7)."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from vibechem_core.errors import WARNINGS_LOCK, ErrorParam, VibeChemError

__all__ = ["WARNINGS_LOCK", "ApiError"]


class ApiError(VibeChemError):
    """A request the engine refuses with ``status`` and an English ``title`` fallback;
    ``extra`` adds top-level members to the problem body (e.g. ``issues``)."""

    def __init__(
        self,
        status: int,
        code: str,
        title: str,
        params: Mapping[str, ErrorParam] | None = None,
        *,
        extra: Mapping[str, Any] | None = None,
    ) -> None:
        super().__init__(code, params)
        self.status = status
        self.title = title
        self.extra = dict(extra or {})
