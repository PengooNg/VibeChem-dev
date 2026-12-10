# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/tests/test_build_engine.py
"""Tests for the bundle pruning in scripts/build_engine.py (T5.02)."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import build_engine

# One name per platform spelling: Windows .dll/.pyd, Linux .so.N, macOS .N.dylib.
DROPPED = [
    "pyarrow/arrow_flight.dll",
    "pyarrow/libarrow_flight.so.2600",
    "pyarrow/libarrow_python_flight.2600.dylib",
    "pyarrow/_flight.cp314-win_amd64.pyd",
    "pyarrow/parquet.dll",
    "libarrow_s3.so.2600",
    "pyarrow/arrow_dataset.dll",
    "pyarrow/_parquet.cpython-314-darwin.so",
    "pyarrow/_dataset_parquet.cp314-win_amd64.pyd",
    "pyarrow/arrow_substrait.dll",
    "pyarrow/arrow_s3.dll",
    "pyarrow/_s3fs.cp314-win_amd64.pyd",
    "pyarrow/arrow.lib",
    "pyarrow/lib.pyx",
    "pyarrow/include/arrow/api.h",
    "pyarrow/tests/test_array.py",
    "sklearn/datasets/tests/data.csv",
]
KEPT = [
    "pyarrow/arrow.dll",
    "pyarrow/libarrow.so.2600",
    "pyarrow/libarrow_python.so.2600",
    "pyarrow/arrow_compute.dll",
    # pyarrow.lib links against these three on Linux and macOS.
    "libparquet.so.2600",
    "pyarrow/libarrow_substrait.so.2600",
    "pyarrow/libarrow_dataset.2600.dylib",
    "pyarrow/arrow_acero.dll",
    "pyarrow/lib.cp314-win_amd64.pyd",
    "pyarrow/_compute.cp314-win_amd64.pyd",
    "numpy-2.5.5.dist-info/licenses/numpy/_core/include/LICENSE.txt",
    "sklearn/utils/_dataset.cp314-win_amd64.pyd",
    "scipy/special/_ufuncs.cp314-win_amd64.pyd",
    "vibechem_core/validate/default_search_space.json",
]


def test_prune_drops_unused_parts_and_keeps_the_rest(tmp_path: Path) -> None:
    for name in DROPPED + KEPT:
        path = tmp_path / "_internal" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x")

    assert build_engine.prune(tmp_path) == len(DROPPED)

    left = {
        p.relative_to(tmp_path / "_internal").as_posix() for p in tmp_path.rglob("*") if p.is_file()
    }
    assert left == set(KEPT)
