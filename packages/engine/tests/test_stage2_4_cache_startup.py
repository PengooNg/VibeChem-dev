# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage2_4_cache_startup.py
"""Stage 2.4: a cache hit reads each file once (A7), a truncated entry is a miss before
anything opens it (R144 c), and modules do not import scikit-learn at the top (A8)."""

from __future__ import annotations

import ast
import hashlib
import io
import json
import logging
import os
import subprocess
import sys
from collections import Counter
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import numpy as np
import pytest

import vibechem_core
import vibechem_engine
import vibechem_engine.cache as cache_module
from vibechem_core.block import State
from vibechem_core.blocks import default_registry
from vibechem_engine.cache import ResultCache

from .api import conftest as api_conftest
from .api import test_results, test_runs
from .api.test_datasets import Project, check_error
from .api.test_pipelines import Pipelines

# fixtures
auth, client = api_conftest.auth, api_conftest.client
executor, project, pipeline = test_runs.executor, test_runs.project, test_runs.pipeline

KEY = "res_" + "1" * 64

# Modules outside the Stage 2.4 file list that still import scikit-learn at the top.
# Only remove names: once no module does, create_app() must start without sklearn.
STILL_EAGER = {
    "blocks/data/impute.py",
    "blocks/explore/kmeans.py",
    "blocks/explore/pca.py",
    "blocks/model/pcr.py",
    "blocks/model/pls.py",
    "blocks/preprocess/pca_denoise.py",
    "blocks/split/random_split.py",
    "blocks/validate/folds.py",
    "metrics.py",
}

_opened: Counter[str] | None = None


def _count_opens(event: str, args: tuple[Any, ...]) -> None:
    if _opened is not None and event == "open" and not isinstance(args[0], int):
        name = Path(os.fsdecode(args[0])).name
        if name == "state.json" or name.endswith(".npy"):
            _opened[name] += 1


@pytest.fixture(scope="module")
def _hook() -> None:
    sys.addaudithook(_count_opens)  # cannot be removed; idle while _opened is None


@pytest.fixture
def opened(_hook: None, cache: ResultCache) -> Iterator[Counter[str]]:  # noqa: ARG001
    """How often each payload file is opened from here on (after ``cache`` was filled)."""
    global _opened  # noqa: PLW0603
    _opened = Counter()
    yield _opened
    _opened = None


def _state(fill: float = 1.0) -> State:
    return State(
        {"note": "é", "n": 3},
        {
            "x": np.full((40, 5), fill),
            "f": np.asfortranarray(np.arange(6.0).reshape(2, 3)),
            "names": np.array(["a", "bé"]),
            "empty": np.empty((0, 4)),
        },
    )


@pytest.fixture
def cache(tmp_path: Path) -> ResultCache:
    found = ResultCache(tmp_path / "cache", cap_bytes=10**9)
    found.put(KEY, _state())
    return found


def _folder(cache: ResultCache) -> Path:
    return cache.root / "entries" / KEY.removeprefix("res_")


# --- A7: read once, hash once ---------------------------------------------------------


def test_a_hit_opens_every_file_once(cache: ResultCache, opened: Counter[str]) -> None:
    got = cache.get(KEY)
    assert opened == {"state.json": 1, "0.npy": 1, "1.npy": 1, "2.npy": 1, "3.npy": 1}
    want = _state()
    assert got is not None
    assert got.values == want.values
    assert list(got.arrays) == list(want.arrays)
    for name, array in want.arrays.items():
        np.testing.assert_array_equal(got.arrays[name], array)
        assert got.arrays[name].dtype == array.dtype


def test_npy_format_3_is_read_too(cache: ResultCache) -> None:
    key, array = "res_" + "2" * 64, np.ones(2, dtype=[("\u03bd", "f8")])
    with pytest.warns(UserWarning, match=r"format 3\.0"):
        cache.put(key, State({}, {"a": array}))
    got = cache.get(key)
    assert got is not None
    np.testing.assert_array_equal(got.arrays["a"], array)


def test_checks_open_no_payload(cache: ResultCache, opened: Counter[str]) -> None:
    assert KEY in cache
    assert cache.info(KEY) is not None
    cache.put(KEY, _state(2.0))  # already stored: only marked as used
    assert not opened


# --- R144 c: damaged entries ----------------------------------------------------------


@pytest.mark.parametrize("name", ["state.json", "arrays/0.npy"])
@pytest.mark.parametrize("damage", ["truncate", "empty", "delete"])
def test_a_truncated_entry_is_a_miss_before_it_is_read(
    cache: ResultCache, name: str, damage: str, caplog: pytest.LogCaptureFixture
) -> None:
    path = _folder(cache) / name
    if damage == "delete":
        path.unlink()
    else:
        path.write_bytes(path.read_bytes()[:-8] if damage == "truncate" else b"")
    with caplog.at_level(logging.WARNING, logger="vibechem_engine.cache"):
        assert KEY not in cache
    assert "damaged entry" in caplog.text
    assert not _folder(cache).exists()
    assert (len(cache), cache.size_bytes, cache.info(KEY)) == (0, 0, None)


def test_put_replaces_a_truncated_entry(cache: ResultCache) -> None:
    (_folder(cache) / "arrays" / "0.npy").write_bytes(b"")
    cache.put(KEY, _state(2.0))
    got = cache.get(KEY)
    assert got is not None
    assert got.arrays["x"][0, 0] == 2.0


def test_a_damaged_entry_that_cannot_be_deleted_is_still_a_miss(
    cache: ResultCache, monkeypatch: pytest.MonkeyPatch
) -> None:
    def locked(path: Path) -> None:
        raise PermissionError(13, "in use", str(path))

    npy = _folder(cache) / "arrays" / "0.npy"
    data = bytearray(npy.read_bytes())
    data[-1] ^= 0xFF  # same size: only the checksum sees it
    npy.write_bytes(bytes(data))
    monkeypatch.setattr(cache_module, "_remove", locked)
    assert cache.get(KEY) is None
    assert KEY not in cache
    monkeypatch.undo()
    cache.put(KEY, _state(2.0))  # over the folder left behind
    assert cache.get(KEY) is not None


def _npy(descr: str, n: int) -> bytes:
    buffer = io.BytesIO()
    header = {"descr": descr, "fortran_order": False, "shape": (n,)}
    np.lib.format.write_array_header_1_0(buffer, header)
    return buffer.getvalue() + b"\x80\x04N."


@pytest.mark.parametrize(
    ("name", "content"),
    [
        ("arrays/0.npy", _npy("|O", 1)),  # would need pickle
        ("arrays/0.npy", _npy("<f8", 10**12)),  # more than the file holds
        ("arrays/0.npy", b"PK\x03\x04 not an array"),
        ("state.json", b'{"state_version": 1, "values": {}, "arrays": ["x", "y", "z", "u", "v"]}'),
        ("state.json", b'{"state_version": 1, "values": {"a": NaN}, "arrays": []}'),
        ("state.json", b'{"state_version": 9, "values": {}, "arrays": []}'),
        ("state.json", b"[" * 200_000),
        ("state.json", b"\xff"),
    ],
)
def test_bad_content_under_a_valid_checksum_is_a_miss(
    cache: ResultCache, name: str, content: bytes
) -> None:
    folder = _folder(cache)
    (folder / name).write_bytes(content)
    meta = json.loads((folder / "entry.json").read_text(encoding="utf-8"))
    meta["files"][name] = hashlib.sha256(content).hexdigest()
    meta["size_bytes"] = sum((folder / f).stat().st_size for f in meta["files"])
    (folder / "entry.json").write_text(json.dumps(meta), encoding="utf-8")
    reopened = ResultCache(cache.root, cap_bytes=10**9)
    assert KEY in reopened
    assert reopened.get(KEY) is None
    assert KEY not in reopened


@pytest.mark.usefixtures("executor")
def test_a_truncated_result_makes_its_node_stale_and_a_run_brings_it_back(
    project: Project, pipeline: dict[str, Any]
) -> None:
    """The editor's ``stale_nodes`` lists the node before anyone opens the result, so
    "Unknown result" is not the first sign of the damage."""
    test_results.ran(project, pipeline)
    key = test_results.key_of(project, pipeline, "nd_snv", "spectra")
    array = next((project.folder / "cache" / "entries" / key[4:] / "arrays").glob("*.npy"))
    array.write_bytes(array.read_bytes()[:-8])
    response = Pipelines(project).validate(pipeline["pipeline_id"])
    assert response.json()["stale_nodes"] == ["nd_snv"]
    check_error(test_results.get(project, f"results/{key}/data"), 404, "RESULT_NOT_FOUND")
    test_results.ran(project, pipeline)
    assert test_results.outputs(project, pipeline, "nd_snv")["state"] == "done"
    assert test_results.get(project, f"results/{key}/data").status_code == 200


# --- A8: start-up without scikit-learn ------------------------------------------------


def _imports_sklearn_at_the_top(path: Path) -> bool:
    """Whether importing ``path`` runs an ``import sklearn`` (function bodies do not run)."""
    todo: list[ast.AST] = list(ast.parse(path.read_text(encoding="utf-8")).body)
    while todo:
        node = todo.pop()
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.Lambda):
            continue
        names = [a.name for a in node.names] if isinstance(node, ast.Import) else []
        if isinstance(node, ast.ImportFrom) and node.level == 0:
            names = [node.module or ""]
        if any(n.split(".")[0] == "sklearn" for n in names):
            return True
        todo.extend(ast.iter_child_nodes(node))
    return False


def _eager() -> set[str]:
    return {
        path.relative_to(root).as_posix()
        for root in (Path(m.__file__ or "").parent for m in (vibechem_core, vibechem_engine))
        for path in root.rglob("*.py")
        if _imports_sklearn_at_the_top(path)
    }


def test_no_further_module_imports_sklearn_at_the_top() -> None:
    assert _eager() <= STILL_EAGER


def test_the_app_starts_with_every_block_and_no_sklearn_of_its_own() -> None:
    code = (
        "import sys; from vibechem_engine.api.app import create_app; create_app('t');"
        "from vibechem_core.blocks import default_registry;"
        "print(len(default_registry()), 'sklearn' in sys.modules)"
    )
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    count, loaded = out.stdout.split()
    assert int(count) == len(default_registry()) == len(default_registry().metadata())
    if not _eager():  # STILL_EAGER is a known gap, not a pass of A8
        assert loaded == "False"
