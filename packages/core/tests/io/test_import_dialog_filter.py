# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/io/test_import_dialog_filter.py
"""The file filter of the app's Import dialog lists the file types that ``read_file`` reads."""

from __future__ import annotations

import re
from pathlib import Path

from vibechem_core.io.multifile import _READERS  # pyright: ignore[reportPrivateUsage]
from vibechem_core.io.opus import is_opus_extension
from vibechem_core.io.table import (
    _EXCEL_EXTENSIONS,  # pyright: ignore[reportPrivateUsage]
    _TEXT_EXTENSIONS,  # pyright: ignore[reportPrivateUsage]
)

MAIN = Path(__file__).parents[4] / "app" / "main" / "index.ts"
SOURCES = Path(__file__).parents[4] / "app" / "main" / "importSources.ts"


def test_the_import_dialog_filter_lists_what_the_readers_accept() -> None:
    # audit F14: .dpt, .tab and .xlsm were readable but hidden in the dialog
    main_source = MAIN.read_text(encoding="utf-8")
    handler = main_source[main_source.index('"data:pick-file",') :]
    assert "extensions: DATA_EXTENSIONS" in handler
    source = SOURCES.read_text(encoding="utf-8")
    found = re.search(r"export const DATA_EXTENSIONS = \[(.*?)\];", source, re.DOTALL)
    assert found is not None
    listed = [f".{name}" for name in re.findall(r'"([^"]+)"', found[1])]

    readable = set(_TEXT_EXTENSIONS) | _EXCEL_EXTENSIONS
    for _, accepts in _READERS.values():
        if accepts is is_opus_extension:  # any number; the dialog offers one digit
            readable |= {f".{digit}" for digit in range(10)}
        else:
            readable |= getattr(accepts, "__self__")  # noqa: B009  (the set behind __contains__)
    assert sorted(listed) == sorted(readable)
