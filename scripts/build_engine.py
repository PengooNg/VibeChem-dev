# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/build_engine.py
"""Freeze the engine with PyInstaller into a one-folder bundle for the desktop app.

electron-builder copies the bundle into the installer's resources (``app/electron-builder.yml``
``extraResources``); Electron main starts it like ``python -m vibechem_engine.api``
(TASKS.md T0.11, TECH_STACK.md §12).

    uv run python scripts/build_engine.py      # → build/engine/vibechem-engine/

``--entry SCRIPT --name NAME`` freezes another script with the same options (the parallel
spike, T0.13, measures loky workers inside such a bundle).

The C++ extension ``vibechem_native._core`` is not imported by the engine yet, and in the
uv workspace it is an editable install whose import hook PyInstaller cannot follow, so the
compiled file is added explicitly; ``scripts/smoke_engine.py --bundle-dir`` checks it is there.
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import re
import sys
from pathlib import Path

import PyInstaller.__main__

REPO = Path(__file__).resolve().parents[1]
ENTRY = REPO / "packages" / "engine" / "src" / "vibechem_engine" / "api" / "__main__.py"
BUILD = REPO / "build"
NAME = "vibechem-engine"
DIST = BUILD / "engine"
# pyarrow parts the engine never loads (it only writes Arrow IPC streams). The Substrait,
# dataset and Parquet libraries go on Windows only: on Linux and macOS ``pyarrow.lib`` links
# against them, so ``import pyarrow`` fails without them.
UNUSED_ARROW = re.compile(
    r"(lib)?arrow_(python_)?(flight|s3|parquet_encryption)\."
    r"|(arrow_substrait|arrow_dataset|parquet)\.dll$"
    r"|_(flight|substrait|s3fs|azurefs|gcsfs|hdfs|orc|dataset\w*|parquet\w*)\."
)
# Sources and import libraries for compiling against a package; never read at run time.
BUILD_ONLY_SUFFIXES = {".lib", ".pyx", ".pxd", ".pxi"}


def native_extension() -> Path:
    """Path of the compiled ``vibechem_native._core`` in the current environment."""
    spec = importlib.util.find_spec("vibechem_native._core")
    if spec is None or spec.origin is None:
        raise SystemExit("vibechem_native._core is not built; run `uv sync` with a C++ compiler")
    return Path(spec.origin)


def pyinstaller_args(entry: Path = ENTRY, name: str = NAME) -> list[str]:
    """Command-line arguments for PyInstaller (one-folder, console, no prompts)."""
    return [
        str(entry),
        "--name",
        name,
        "--onedir",
        "--console",  # Electron main reads the engine.listening line from stdout
        "--noconfirm",
        "--clean",
        "--distpath",
        str(DIST),
        "--workpath",
        str(BUILD / "pyinstaller"),
        "--specpath",
        str(BUILD / "pyinstaller"),
        # uvicorn picks its event loop and HTTP/WebSocket protocol modules by name at run time.
        "--collect-submodules",
        "uvicorn",
        "--collect-submodules",
        "wsproto",
        # loky_freeze_support() imports joblib's vendored loky helpers by name (issue #157).
        "--collect-submodules",
        "joblib.externals.loky.backend",
        # Package data read via importlib.resources (validate/default_search_space.json).
        "--collect-data",
        "vibechem_core",
        "--hidden-import",
        "vibechem_native",
        "--add-binary",
        f"{native_extension()}{os.pathsep}vibechem_native",
        # Not used at run time (pulled in by optional imports of numpy/pyarrow).
        *("--exclude-module", "tkinter"),
        *("--exclude-module", "pytest"),
        *("--exclude-module", "_pytest"),
        *("--exclude-module", "hypothesis"),
    ]


def prune(bundle: Path) -> int:
    """Delete bundle files the frozen engine never uses; return how many were deleted.

    PyInstaller's ``--exclude-module`` cannot do this: its hooks collect libraries and data
    files whether or not the module is imported.
    """
    internal = bundle / "_internal"
    if not internal.is_dir():
        raise SystemExit(f"{internal} is missing; PyInstaller's bundle layout changed")
    removed = 0
    for path in list(internal.rglob("*")):
        if path.is_dir() and not path.is_symlink():
            continue
        parts = path.relative_to(internal).parts
        if any(part.endswith(".dist-info") for part in parts):
            continue  # licence files must ship
        in_arrow = parts[0] == "pyarrow" or len(parts) == 1  # Linux/macOS also link at the top
        if (
            "tests" in parts[:-1]
            or path.suffix in BUILD_ONLY_SUFFIXES
            or parts[:2] in (("pyarrow", "include"), ("pyarrow", "src"))
            or (in_arrow and UNUSED_ARROW.match(path.name))
        ):
            path.unlink()
            removed += 1
    return removed


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python scripts/build_engine.py")
    parser.add_argument("--entry", type=Path, default=ENTRY, help="entry script to freeze")
    parser.add_argument("--name", default=NAME, help="bundle and executable name")
    args = parser.parse_args(argv)
    if not args.entry.is_file():
        parser.error(f"{args.entry} is not a file")
    PyInstaller.__main__.run(pyinstaller_args(args.entry.resolve(), args.name))
    print(f"pruned {prune(DIST / args.name)} unused files")
    print(f"bundle: {DIST / args.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
