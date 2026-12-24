# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/errors.py
"""Coded engine errors that carry their HTTP status (the "HTTP" column of DATA_MODEL.md §7)."""

from __future__ import annotations

import threading
from collections.abc import Mapping
from typing import Any

from vibechem_core.errors import ErrorParam, VibeChemError

__all__ = ["WARNINGS_LOCK", "ApiError"]

WARNINGS_LOCK = threading.RLock()
"""Held while a block's warnings are recorded: ``warnings.catch_warnings`` swaps process-wide
state, so two threads (a run, a preview, an export) recording at once would lose warnings."""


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
