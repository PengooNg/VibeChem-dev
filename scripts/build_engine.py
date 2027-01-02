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

It also writes ``build/licenses/`` (:func:`collect_licenses`, R117), which electron-builder
ships as ``resources/licenses/``; it reads ``app/node_modules``, so run ``pnpm install`` first.
"""

from __future__ import annotations

import argparse
import importlib.metadata
import importlib.util
import json
import os
import platform
import re
import shutil
import sys
import sysconfig
from collections.abc import Iterable
from pathlib import Path
from typing import Any, cast

import PyInstaller.__main__
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name
from PyInstaller.archive.readers import (  # pyright: ignore[reportMissingTypeStubs]
    CArchiveReader,
)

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
# matplotlib renders figures with Agg and the vector backends only; its tests and the Qt, Tk,
# wx, GTK and Cairo GUI backends are never imported (its PyInstaller hook collects mpl-data).
UNUSED_MATPLOTLIB = (
    "matplotlib.tests",
    "matplotlib.backends.backend_cairo",
    "matplotlib.backends.backend_gtk3",
    "matplotlib.backends.backend_gtk3agg",
    "matplotlib.backends.backend_gtk3cairo",
    "matplotlib.backends.backend_gtk4",
    "matplotlib.backends.backend_gtk4agg",
    "matplotlib.backends.backend_gtk4cairo",
    "matplotlib.backends._backend_gtk",
    "matplotlib.backends.backend_qt",
    "matplotlib.backends.backend_qt5",
    "matplotlib.backends.backend_qt5agg",
    "matplotlib.backends.backend_qt5cairo",
    "matplotlib.backends.backend_qtagg",
    "matplotlib.backends.backend_qtcairo",
    "matplotlib.backends.backend_tkagg",
    "matplotlib.backends.backend_tkcairo",
    "matplotlib.backends._backend_tk",
    "matplotlib.backends.backend_wx",
    "matplotlib.backends.backend_wxagg",
    "matplotlib.backends.backend_wxcairo",
)
# matplotlib imports the canvas of an output format by name in ``savefig``, which PyInstaller
# cannot see: without these the packaged report export fails.
MATPLOTLIB_BACKENDS = (
    "matplotlib.backends.backend_agg",
    "matplotlib.backends.backend_svg",
    "matplotlib.backends.backend_pdf",
    "matplotlib.backends.backend_ps",
)
# Licence folder shipped beside the app resources (R117); see collect_licenses().
LICENSES = BUILD / "licenses"
NANOBIND_LICENSE = REPO / "packages" / "native" / "third_party" / "nanobind" / "LICENSE"
LICENCE_NAME = re.compile(r"(LICEN[CS]E|COPYING|NOTICE)", re.IGNORECASE)
NPM_SOURCE_SUFFIXES = {".ts", ".tsx", ".css"}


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
        # pybaselines dispatches to method modules by name (T6.02 baseline block).
        "--collect-submodules",
        "pybaselines",
        # Package data read via importlib.resources (validate/default_search_space.json).
        "--collect-data",
        "vibechem_core",
        # The same for the engine (journal_presets.json).
        "--collect-data",
        "vibechem_engine",
        # Their versions go into every cache key, which refuses to be built without them (R121).
        *("--copy-metadata", "vibechem-core"),
        *("--copy-metadata", "vibechem-engine"),
        *("--copy-metadata", "vibechem-native"),
        "--hidden-import",
        "vibechem_native",
        "--add-binary",
        f"{native_extension()}{os.pathsep}vibechem_native",
        *[arg for module in MATPLOTLIB_BACKENDS for arg in ("--hidden-import", module)],
        # matplotlib's GUI backends and tests are never imported (mpl-data comes from its hook).
        *[arg for module in UNUSED_MATPLOTLIB for arg in ("--exclude-module", module)],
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


def engine_executable_name(name: str = NAME) -> str:
    """File name of the frozen executable on this platform."""
    return name + (".exe" if sys.platform == "win32" else "")


def frozen_modules(bundle: Path) -> set[str]:
    """Top-level module names PyInstaller froze into ``bundle``: the entries of ``_internal``
    (extensions, data, collected packages) and the pure-Python modules inside the ``PYZ.pyz``
    archive embedded in the executable."""
    names = {p.name.split(".")[0] for p in (bundle / "_internal").iterdir()}
    pyz = CArchiveReader(str(bundle / engine_executable_name(bundle.name)))
    toc: dict[str, Any] = pyz.open_embedded_archive("PYZ.pyz").toc  # pyright: ignore[reportUnknownMemberType]
    return names | {n.split(".")[0] for n in toc}


def python_dists(modules: Iterable[str] = ()) -> list[importlib.metadata.Distribution]:
    """Installed distributions the engine needs at run time (the requirement closure of
    ``vibechem-engine``, extras and markers evaluated for this machine), plus those owning one
    of the frozen top-level ``modules`` (PyInstaller hooks also take optional imports), sorted
    by name; our own packages are left out (``LICENSE`` covers them)."""
    found: dict[str, importlib.metadata.Distribution] = {}
    seen: set[tuple[str, str]] = set()
    owners = importlib.metadata.packages_distributions()
    todo = [("vibechem-engine", "")] + [(d, "") for m in modules for d in owners.get(m, [])]
    while todo:
        name, extra = todo.pop()
        key = canonicalize_name(name)
        if (key, extra) in seen:
            continue
        seen.add((key, extra))
        dist = found.setdefault(key, importlib.metadata.distribution(key))
        for line in dist.requires or []:
            req = Requirement(line)
            if req.marker is None or req.marker.evaluate({"extra": extra}):
                todo += [(req.name, e) for e in ("", *req.extras)]
    return sorted(
        (d for k, d in found.items() if not k.startswith("vibechem-")),
        key=lambda d: canonicalize_name(d.metadata["Name"]),
    )


def python_licence_files(dist: importlib.metadata.Distribution) -> list[tuple[Path, Path]]:
    """``(source, path inside the dist-info)`` of each licence file of ``dist``: all of its
    ``licenses/`` folder (PEP 639) and licence-named files elsewhere in the dist-info."""
    return [
        (Path(str(dist.locate_file(f))), Path(*f.parts[1:]))
        for f in dist.files or []
        if f.parts[0].endswith(".dist-info")
        and (f.parts[1] == "licenses" or LICENCE_NAME.search(f.name))
    ]


def bundle_licence_files(bundle: Path) -> list[tuple[Path, Path]]:
    """``(source, path under ``python/``)`` of licences vendored inside the frozen bundle beyond
    the installed distributions: nested ``*.dist-info`` folders and vendored package licences
    such as those in ``sklearn/externals`` (R128)."""
    internal = bundle / "_internal"
    files: list[tuple[Path, Path]] = []
    for path in sorted(internal.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(internal)
        if len(rel.parts) < 2 or rel.parts[0].endswith(".dist-info"):
            continue  # top-level distributions are copied by python_dists
        info_at = next(
            (i for i, part in enumerate(rel.parts[:-1]) if part.endswith(".dist-info")), None
        )
        if info_at is None:
            if LICENCE_NAME.search(path.name):
                files.append((path, rel))
            continue
        inside = rel.parts[info_at + 1 :]
        if (inside and inside[0] == "licenses") or LICENCE_NAME.search(path.name):
            files.append((path, rel))
    return files


def cpython_licence() -> Path:
    """CPython's ``LICENSE.txt`` (the bundle ships the interpreter)."""
    for folder in (Path(sys.base_prefix), Path(sysconfig.get_path("stdlib"))):
        if (folder / "LICENSE.txt").is_file():
            return folder / "LICENSE.txt"
    raise SystemExit(f"CPython's LICENSE.txt not found under {sys.base_prefix}")


def _npm_tokens(text: str) -> list[tuple[str, str]]:
    """Tokens of JS/TS/CSS source, with comments skipped and strings kept whole (R128)."""
    tokens: list[tuple[str, str]] = []
    i = 0
    n = len(text)
    while i < n:
        char = text[i]
        if char.isspace():
            i += 1
        elif text.startswith("//", i):
            end = text.find("\n", i + 2)
            i = n if end < 0 else end + 1
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2)
            i = n if end < 0 else end + 2
        elif char in "\"'":
            quote = char
            j = i + 1
            chars: list[str] = []
            while j < n and text[j] != quote:
                if text[j] == "\\" and j + 1 < n:
                    chars.append(text[j + 1])
                    j += 2
                else:
                    chars.append(text[j])
                    j += 1
            tokens.append(("string", "".join(chars)))
            i = j + 1
        elif char == "`":
            depth = 0
            j = i + 1
            while j < n:
                if text[j] == "\\":
                    j += 2
                    continue
                if text[j] == "`" and depth == 0:
                    j += 1
                    break
                if text.startswith("${", j):
                    depth += 1
                    j += 2
                    continue
                if text[j] == "{" and depth > 0:
                    depth += 1
                elif text[j] == "}" and depth > 0:
                    depth -= 1
                j += 1
            tokens.append(("template", text[i:j]))
            i = j
        elif char.isalpha() or char in "_$@":
            j = i + 1
            while j < n and (text[j].isalnum() or text[j] in "_$-"):
                j += 1
            tokens.append(("ident", text[i:j]))
            i = j
        else:
            tokens.append(("punct", char))
            i += 1
    return tokens


def npm_specifiers(text: str) -> list[str]:
    """Module specifiers of JS/TS imports, dynamic imports and CSS ``@import`` rules."""
    tokens = _npm_tokens(text)
    found: list[str] = []
    for i, (kind, value) in enumerate(tokens):
        if kind != "ident":
            continue
        if value == "from" and i + 1 < len(tokens) and tokens[i + 1][0] == "string":
            found.append(tokens[i + 1][1])
        elif value == "import":
            if i + 1 < len(tokens) and tokens[i + 1][0] == "string":
                found.append(tokens[i + 1][1])
            elif (
                i + 2 < len(tokens)
                and tokens[i + 1] == ("punct", "(")
                and tokens[i + 2][0] == "string"
            ):
                found.append(tokens[i + 2][1])
        elif value == "@import" and i + 1 < len(tokens) and tokens[i + 1][0] == "string":
            found.append(tokens[i + 1][1])
    return found


def npm_roots(sources: list[Path]) -> set[str]:
    """npm package names imported (JS/TS ``import``, CSS ``@import``) by non-test files."""
    names: set[str] = set()
    for folder in sources:
        for path in folder.rglob("*"):
            if path.suffix not in NPM_SOURCE_SUFFIXES or ".test." in path.name:
                continue
            for spec in npm_specifiers(path.read_text(encoding="utf-8")):
                if spec.startswith(("node:", "./", "../", "/", "@/")) or spec in (
                    ".",
                    "..",
                    "electron",
                ):
                    continue  # Node built-ins, relative paths, the renderer alias, Electron (electron-builder)
                parts = spec.split("/")
                names.add("/".join(parts[:2]) if spec.startswith("@") else parts[0])
    return names


def npm_package(name: str, start: Path) -> Path:
    """Folder of npm package ``name`` as Node resolves it from ``start`` (pnpm links followed)."""
    for base in (start, *start.parents):
        candidate = base / "node_modules" / name
        if (candidate / "package.json").is_file():
            return candidate.resolve()
    raise SystemExit(f"npm package {name} not found from {start}; run `pnpm --dir app install`")


def _installed_dependency(dep: str, folder: Path) -> bool:
    """Whether ``dep`` is installed as Node resolves it from ``folder``."""
    return any((base / "node_modules" / dep).is_dir() for base in (folder, *folder.parents))


def npm_packages(roots: set[str], app: Path) -> dict[Path, dict[str, Any]]:
    """Folder → ``package.json`` of ``roots`` and their run-time dependencies."""
    found: dict[Path, dict[str, Any]] = {}
    todo = [(name, app) for name in sorted(roots)]
    while todo:
        name, start = todo.pop()
        folder = npm_package(name, start)
        if folder in found:
            continue
        found[folder] = manifest = json.loads((folder / "package.json").read_text("utf-8"))
        todo += [(dep, folder) for dep in manifest.get("dependencies", {})]
        # Optional and peer dependencies only when they are installed (R128).
        todo += [
            (dep, folder)
            for dep in (
                *manifest.get("optionalDependencies", {}),
                *manifest.get("peerDependencies", {}),
            )
            if _installed_dependency(dep, folder)
        ]
    return found


def npm_notice(manifest: dict[str, Any]) -> str | None:
    """Licence notice from ``package.json`` for a package that ships no licence file."""
    licence = manifest.get("license")
    if not isinstance(licence, str) or not licence:
        return None
    lines = [f"{manifest['name']} {manifest['version']} is licensed under {licence}."]
    lines += ["The package ships no licence text; this notice is taken from its package.json."]
    for field in ("author", "repository", "homepage"):
        value: Any = manifest.get(field)
        if isinstance(value, dict):
            parts = cast(dict[str, Any], value)
            value = parts.get("name") or parts.get("url")
        if value:
            lines.append(f"{field.capitalize()}: {value}")
    return "\n".join(lines) + "\n"


def collect_licenses(
    dest: Path = LICENSES, app: Path = REPO / "app", bundle: Path | None = None
) -> int:
    """Write the licence folder the installers ship (``extraResources`` → ``licenses/``):
    ``LICENSE``, ``THIRD_PARTY.md``, ``python/<name>-<version>/`` for every bundled Python
    package (``bundle``: the frozen engine, see :func:`frozen_modules`) and CPython, ``npm/<name>-<version>/`` for every bundled npm package (fonts
    included). Return the number of files. A package with no licence file stops the build,
    except an npm package whose ``package.json`` names its licence (a notice is written).
    """
    version = platform.python_version()
    copies = [
        (REPO / "LICENSE", dest / "LICENSE"),
        (REPO / "THIRD_PARTY.md", dest / "THIRD_PARTY.md"),
        (cpython_licence(), dest / "python" / f"CPython-{version}" / "LICENSE.txt"),
        # statically linked into vibechem_native._core; only in the isolated build env
        (NANOBIND_LICENSE, dest / "native" / "nanobind" / "LICENSE"),
    ]
    notices: list[tuple[str, Path]] = []
    missing: list[str] = []
    for dist in python_dists(frozen_modules(bundle) if bundle is not None else ()):
        label = f"{canonicalize_name(dist.metadata['Name'])}-{dist.version}"
        files = python_licence_files(dist)
        missing += [] if files else [f"python {label}"]
        copies += [(src, dest / "python" / label / rel) for src, rel in files]
    if bundle is not None:
        copies += [(src, dest / "python" / rel) for src, rel in bundle_licence_files(bundle)]
    roots = npm_roots([app / "main", app / "renderer" / "src"])
    for folder, manifest in npm_packages(roots, app).items():
        label = f"{manifest['name'].replace('/', '+')}-{manifest['version']}"
        files = sorted(p for p in folder.iterdir() if p.is_file() and LICENCE_NAME.search(p.name))
        copies += [(src, dest / "npm" / label / src.name) for src in files]
        notice = None if files else npm_notice(manifest)
        if notice is not None:
            notices.append((notice, dest / "npm" / label / "LICENSE-NOTICE.txt"))
        elif not files:
            missing.append(f"npm {label}")
    if missing:
        raise SystemExit("no licence file found for: " + ", ".join(missing))
    if dest.exists():
        shutil.rmtree(dest)
    for src, target in copies:
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, target)
    for text, target in notices:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
    return len(copies) + len(notices)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python scripts/build_engine.py")
    parser.add_argument("--entry", type=Path, default=ENTRY, help="entry script to freeze")
    parser.add_argument("--name", default=NAME, help="bundle and executable name")
    args = parser.parse_args(argv)
    if not args.entry.is_file():
        parser.error(f"{args.entry} is not a file")
    PyInstaller.__main__.run(pyinstaller_args(args.entry.resolve(), args.name))
    print(f"pruned {prune(DIST / args.name)} unused files")
    if args.name == NAME:  # the spike bundles (--name) are never shipped
        count = collect_licenses(bundle=DIST / NAME)
        print(f"licences: {count} files in {LICENSES}")
    print(f"bundle: {DIST / args.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
