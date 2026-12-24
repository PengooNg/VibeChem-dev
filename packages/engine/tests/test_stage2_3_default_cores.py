# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage2_3_default_cores.py
"""Default ``cores_to_use``: a third of the physical cores, 1 to 8, fewer when memory is short
(A10, Stage 2.3)."""

from __future__ import annotations

from types import SimpleNamespace

import psutil
import pytest

from vibechem_engine.api import routes
from vibechem_engine.api.routes import default_cores, default_settings

GIB = 1024**3


@pytest.mark.parametrize(
    ("physical", "expected"),
    [(1, 1), (2, 1), (4, 1), (6, 2), (8, 2), (12, 4), (24, 8), (64, 8)],
)
def test_a_third_of_the_physical_cores_from_1_to_8(physical: int, expected: int) -> None:
    assert default_cores(physical) == expected
    assert default_cores(physical, 64 * GIB, 48 * GIB) == expected


@pytest.mark.parametrize(
    ("total", "available", "expected"),
    [
        (32 * GIB, 4 * GIB, 8),  # exactly enough: 512 MiB for each
        (32 * GIB, 4 * GIB - 1, 7),  # little is free now
        (32 * GIB, 2 * GIB, 4),
        (32 * GIB, GIB // 4, 1),  # never below 1
        (32 * GIB, 0, 1),
        (8 * GIB, 7 * GIB, 2),  # a small machine
        (8 * GIB + 1, 8 * GIB, 8),
    ],
)
def test_fewer_cores_when_memory_is_short(total: int, available: int, expected: int) -> None:
    assert default_cores(24, total, available) == expected


def test_a_new_engine_uses_the_cores_and_memory_of_the_machine(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def memory(total: int, available: int) -> None:
        monkeypatch.setattr(
            psutil,
            "virtual_memory",
            lambda: SimpleNamespace(total=total, available=available),
        )

    monkeypatch.setattr(routes, "_cores", lambda: (32, 24))
    memory(64 * GIB, 48 * GIB)
    assert default_settings().cores_to_use == 8
    memory(64 * GIB, 2 * GIB)
    assert default_settings().cores_to_use == 4
