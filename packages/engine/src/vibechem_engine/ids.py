# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/ids.py
"""Prefixed ULIDs (DATA_MODEL.md §1 "IDs"): ``prj_01JD8P…``, ``tr_01JD8R…``."""

from __future__ import annotations

import secrets
import time

__all__ = ["new_id"]

_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def new_id(prefix: str) -> str:
    """``prefix`` + ``_`` + a ULID: 48-bit millisecond time and 80 random bits, 26
    Crockford base-32 characters, so ids sort by creation time."""
    value = (time.time_ns() // 1_000_000) << 80 | secrets.randbits(80)
    return f"{prefix}_" + "".join(_CROCKFORD[(value >> shift) & 31] for shift in range(125, -1, -5))
