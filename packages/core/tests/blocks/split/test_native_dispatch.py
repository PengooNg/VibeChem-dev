# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/blocks/split/test_native_dispatch.py
"""T3.04: the split blocks use the native Kennard-Stone kernel when it is built and fall
back to the NumPy reference otherwise, or when the kernel raises (logged)."""

from __future__ import annotations

import json
import logging
import subprocess
import sys

import numpy as np
import pytest

import vibechem_native
from vibechem_core.block import Block
from vibechem_core.blocks.split.kennard_stone import KennardStone, KennardStoneParams
from vibechem_core.blocks.split.spxy import SPXY
from vibechem_core.data import Axis, SpectralDataset


def select(block: Block) -> list[int]:
    """Test rows chosen by ``block`` on fixed random data with y."""
    rng = np.random.default_rng(3)
    data = SpectralDataset(
        rng.normal(size=(60, 7)),
        Axis(np.arange(1.0, 8.0), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(60)],
        row_index=np.arange(60),
        source_id="ds_test",
        y=rng.normal(size=(60, 1)),
        y_columns=["c"],
        y_units=["%"],
    )
    out = block.apply(data, KennardStoneParams())
    return sorted(int(r) for r in out["folds"].folds[0].validation)


@pytest.mark.parametrize("block", [KennardStone(), SPXY()], ids=["ks", "spxy"])
def test_kernel_failure_falls_back_with_a_warning(
    block: Block, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    expected = select(block)

    def boom(*_: object, **__: object) -> None:
        raise RuntimeError("kernel failure")

    monkeypatch.setattr(vibechem_native, "ks_order", boom)
    monkeypatch.setattr(vibechem_native, "ks_farthest", boom)
    with caplog.at_level(logging.WARNING):
        assert select(block) == expected
    assert "using the NumPy reference" in caplog.text


def test_fallback_when_extension_hidden() -> None:
    # This file run in a fresh interpreter with the compiled module hidden
    assert vibechem_native.BACKEND == "native"
    code = (
        "import json, runpy, sys\n"
        "sys.modules['vibechem_native._core'] = None\n"
        f"ns = runpy.run_path({__file__!r})\n"
        "import vibechem_native\n"
        "from vibechem_core.blocks.split.kennard_stone import KennardStone\n"
        "from vibechem_core.blocks.split.spxy import SPXY\n"
        "print(json.dumps([vibechem_native.BACKEND,"
        " ns['select'](KennardStone()), ns['select'](SPXY())]))\n"
    )
    proc = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, check=True, timeout=120
    )
    assert json.loads(proc.stdout) == ["python", select(KennardStone()), select(SPXY())]
