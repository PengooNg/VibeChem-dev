# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/tests/test_build_engine.py
"""Tests for scripts/build_engine.py: bundle pruning (T5.02), licence folder (T5.05d)."""

from __future__ import annotations

import itertools
import json
import sys
from pathlib import Path

import pytest
from packaging.utils import canonicalize_name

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


def _npm(root: Path, name: str, deps: dict[str, str] | None = None, **extra: object) -> Path:
    folder = root / "node_modules" / name
    folder.mkdir(parents=True)
    manifest = {"name": name, "version": "1.0.0", "dependencies": deps or {}, **extra}
    (folder / "package.json").write_text(json.dumps(manifest), encoding="utf-8")
    return folder


def test_npm_roots_reads_imports_but_not_tests_aliases_or_builtins(tmp_path: Path) -> None:
    (tmp_path / "a.tsx").write_text(
        'import x from "react";\nimport { y } from "@xyflow/react/dist/z";\n'
        'import "./local";\nimport b from "@/alias";\nimport fs from "node:fs";\n'
        'import { app } from "electron";\nconst m = await import("katex");\n',
        encoding="utf-8",
    )
    (tmp_path / "s.css").write_text('@import "@fontsource/ibm-plex-sans/400.css";', "utf-8")
    (tmp_path / "a.test.ts").write_text('import { it } from "vitest";', encoding="utf-8")
    assert build_engine.npm_roots([tmp_path]) == {
        "react",
        "@xyflow/react",
        "katex",
        "@fontsource/ibm-plex-sans",
    }


def test_npm_roots_ignores_imports_in_comments_and_strings(tmp_path: Path) -> None:
    (tmp_path / "a.tsx").write_text(
        '// import x from "comment-pkg";\n'
        '/* import "block-comment-pkg";\n'
        '   from "another-comment-pkg"; */\n'
        "const text = 'import \"string-pkg\"';\n"
        'const note = `from "template-pkg"`;\n'
        'import real from "real-pkg";\n',
        encoding="utf-8",
    )
    (tmp_path / "s.css").write_text(
        '/* @import "css-comment-pkg"; */\n@import "@fontsource/ibm-plex-sans/400.css";\n',
        "utf-8",
    )
    assert build_engine.npm_roots([tmp_path]) == {"real-pkg", "@fontsource/ibm-plex-sans"}


def test_npm_packages_follows_dependencies_and_installed_peers_like_node(tmp_path: Path) -> None:
    app = tmp_path / "app"
    # pnpm layout: a dependency sits next to the package in .pnpm/<id>/node_modules
    store = app / "node_modules" / ".pnpm" / "a@1"
    _npm(store, "a", {"b": "1"}, peerDependencies={"peer-ok": "1", "peer-missing": "1"})
    _npm(store, "b", {"c": "1"}, optionalDependencies={"not-installed": "1"})
    _npm(app, "c")  # found further up, as Node does
    _npm(app, "peer-ok")  # a peer that is installed is followed too
    _npm(app, "unused")
    found = build_engine.npm_packages({"a"}, store)
    assert sorted(m["name"] for m in found.values()) == ["a", "b", "c", "peer-ok"]


def test_collect_licenses_copies_texts_and_notices_and_refuses_missing(
    tmp_path: Path,
) -> None:
    app = tmp_path / "app"
    (app / "main").mkdir(parents=True)
    (app / "renderer" / "src").mkdir(parents=True)
    (app / "main" / "index.ts").write_text('import a from "a";\nimport b from "b";', "utf-8")
    (_npm(app, "a") / "LICENSE.md").write_text("MIT text", encoding="utf-8")
    _npm(app, "b", license="ISC", author={"name": "Ann"})
    dest = tmp_path / "out"

    build_engine.collect_licenses(dest, app)

    assert (dest / "LICENSE").read_text("utf-8").startswith("                    GNU GENERAL")
    assert (dest / "THIRD_PARTY.md").is_file()
    assert (dest / "native" / "nanobind" / "LICENSE").is_file()
    assert (dest / "npm" / "a-1.0.0" / "LICENSE.md").read_text("utf-8") == "MIT text"
    notice = (dest / "npm" / "b-1.0.0" / "LICENSE-NOTICE.txt").read_text("utf-8")
    assert "licensed under ISC" in notice
    assert "Author: Ann" in notice
    assert list((dest / "python").glob("scipy-*/LICENSE*"))
    assert list((dest / "python").glob("CPython-*/LICENSE.txt"))

    (app / "main" / "index.ts").write_text('import c from "c";', "utf-8")
    _npm(app, "c")  # no licence file and no `license` field
    with pytest.raises(SystemExit, match=r"npm c-1\.0\.0"):
        build_engine.collect_licenses(dest, app)
    assert (dest / "LICENSE").is_file()  # a refused run leaves the earlier folder alone


def test_collect_licenses_copies_vendored_bundle_licences(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = tmp_path / "app"
    (app / "main").mkdir(parents=True)
    (app / "renderer" / "src").mkdir(parents=True)
    bundle = tmp_path / "vibechem-engine"
    internal = bundle / "_internal"
    vendored = {
        "setuptools/_vendor/packaging-24.2.dist-info/LICENSE": "MIT vendored",
        "setuptools/_vendor/packaging-24.2.dist-info/licenses/THIRD_PARTY.txt": "third party",
        "sklearn/externals/array_api_compat/LICENSE": "BSD vendored",
        "sklearn/externals/array_api_compat/code.py": "not a licence",
        "numpy-2.5.5.dist-info/licenses/numpy/LICENSE.txt": "handled by python_dists",
    }
    for name, text in vendored.items():
        path = internal / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def _no_modules(_bundle: object) -> set[str]:
        return set()

    def _no_dists(_modules: object = ()) -> list[object]:
        return []

    monkeypatch.setattr(build_engine, "frozen_modules", _no_modules)
    monkeypatch.setattr(build_engine, "python_dists", _no_dists)
    dest = tmp_path / "out"

    build_engine.collect_licenses(dest, app, bundle)

    python = dest / "python"
    assert (python / "setuptools" / "_vendor" / "packaging-24.2.dist-info" / "LICENSE").read_text(
        "utf-8"
    ) == "MIT vendored"
    assert (
        python
        / "setuptools"
        / "_vendor"
        / "packaging-24.2.dist-info"
        / "licenses"
        / "THIRD_PARTY.txt"
    ).is_file()
    assert (python / "sklearn" / "externals" / "array_api_compat" / "LICENSE").is_file()
    assert not (python / "sklearn" / "externals" / "array_api_compat" / "code.py").exists()
    assert not (python / "numpy-2.5.5.dist-info").exists()  # python_dists owns top-level dists


def test_pyinstaller_args_collect_pybaselines_submodules() -> None:
    args = build_engine.pyinstaller_args()
    pairs = list(itertools.pairwise(args))
    assert ("--collect-submodules", "pybaselines") in pairs


def test_pyinstaller_args_exclude_matplotlib_gui_backends_and_tests() -> None:
    args = build_engine.pyinstaller_args()
    excluded = {b for a, b in itertools.pairwise(args) if a == "--exclude-module"}
    assert {
        "tkinter",
        "matplotlib.tests",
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
        "matplotlib.backends._backend_gtk",
        "matplotlib.backends.backend_gtk3",
        "matplotlib.backends.backend_gtk3agg",
        "matplotlib.backends.backend_gtk3cairo",
        "matplotlib.backends.backend_gtk4",
        "matplotlib.backends.backend_gtk4agg",
        "matplotlib.backends.backend_gtk4cairo",
        "matplotlib.backends.backend_cairo",
    } <= excluded


def test_pyinstaller_args_include_the_matplotlib_file_backends() -> None:
    # The packaged report export failed: No module named 'matplotlib.backends.backend_svg'.
    args = build_engine.pyinstaller_args()
    pairs = list(itertools.pairwise(args))
    for name in ("agg", "svg", "pdf", "ps"):
        module = f"matplotlib.backends.backend_{name}"
        assert ("--hidden-import", module) in pairs
        assert ("--exclude-module", module) not in pairs


def test_python_dists_is_the_engine_runtime_closure() -> None:
    names = {canonicalize_name(d.metadata["Name"]) for d in build_engine.python_dists()}
    assert {"scipy", "numpy", "fastapi", "uvicorn", "pyarrow", "starlette"} <= names
    assert not {n for n in names if n.startswith("vibechem-")}
    assert not {"pytest", "pyinstaller", "ruff"} & names  # dev tools are not bundled


def test_python_licence_files_keep_every_file_of_the_licenses_folder() -> None:
    # PEP 639: numpy lists bundled-code licences such as dragon4_LICENSE.txt there
    numpy = next(d for d in build_engine.python_dists() if d.metadata["Name"] == "numpy")
    names = {rel.name for _, rel in build_engine.python_licence_files(numpy)}
    assert "dragon4_LICENSE.txt" in names


def test_frozen_modules_reads_the_bundle_folder_and_the_pyz_archive(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # pure-Python packages live only inside PYZ.pyz in the executable (Antigravity review #178)
    bundle = tmp_path / "vibechem-engine"
    (bundle / "_internal" / "yaml").mkdir(parents=True)
    (bundle / "_internal" / "python314.dll").write_bytes(b"")
    exe = bundle / build_engine.engine_executable_name()
    exe.write_bytes(b"")

    class Reader:
        def __init__(self, path: str) -> None:
            assert path == str(exe)

        def open_embedded_archive(self, name: str) -> object:
            assert name == "PYZ.pyz"
            return type("Pyz", (), {"toc": {"rich.console": 0, "packaging": 0}})()

    monkeypatch.setattr(build_engine, "CArchiveReader", Reader)
    assert {"yaml", "python314", "rich", "packaging"} <= build_engine.frozen_modules(bundle)


def test_python_dists_adds_what_pyinstaller_froze_beyond_the_requirements() -> None:
    # PyInstaller hooks freeze optional imports too (PyYAML via uvicorn, rich via click)
    modules = {"yaml", "rich", "packaging", "python314"}
    names = {canonicalize_name(d.metadata["Name"]) for d in build_engine.python_dists(modules)}
    assert {"pyyaml", "rich", "packaging", "scipy"} <= names


def test_licence_names_may_carry_a_prefix() -> None:
    assert build_engine.LICENCE_NAME.search("MIT-LICENSE")
    assert not build_engine.LICENCE_NAME.search("package.json")
