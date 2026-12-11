# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/cache/test_keys.py
"""``vibechem_engine.cache.result_key``: key stability (T2.06 "Done when")."""

from __future__ import annotations

import dataclasses
import hashlib
import json
import re
from importlib.metadata import PackageNotFoundError, version
from typing import Any, cast

import pytest

import vibechem_engine.cache as cache_module
from vibechem_core.block import Block, parse_params
from vibechem_core.blocks.split.kennard_stone import KennardStone
from vibechem_core.blocks.split.spxy import SPXY
from vibechem_engine.cache import result_key
from vibechem_engine.compiler import Task, TaskInput

UP = "res_" + "a" * 64
UP2 = "res_" + "b" * 64
TASK = Task("nd_1:apply", "nd_1", "apply", (TaskInput("spectra", "nd_0:run", "spectra"),))


def _key(task: Task = TASK, output: str = "spectra", **kw: Any) -> str:
    args: dict[str, Any] = {
        "block_id": "preprocess.msc",
        "block_version": "1.0.0",
        "params": {"reference": "mean", "window": 3},
        "input_keys": [UP],
        "seed": None,
    }
    args.update(kw)
    return result_key(task, output, **args)


def test_pinned_value_from_hand_written_canonical_json() -> None:
    doc = (
        '{"block_id":"preprocess.msc","block_version":"1.0.0","fold":null,'
        '"inputs":[["spectra","' + UP + '",null]],"key_version":2,"kind":"apply",'
        '"output":"spectra","params":{"reference":"mean","window":3},"part":null,"seed":null,'
        '"versions":'
        + json.dumps(cache_module.VERSIONS, sort_keys=True, separators=(",", ":"))
        + "}"
    )
    assert _key() == "res_" + hashlib.sha256(doc.encode()).hexdigest()
    assert re.fullmatch(r"res_[0-9a-f]{64}", _key())


def test_param_order_and_task_id_do_not_matter() -> None:
    renamed = Task("other-id", "nd_9", "apply", TASK.inputs)
    assert _key(params={"window": 3, "reference": "mean"}) == _key()
    assert _key(renamed) == _key()


def test_input_order_across_ports_does_not_matter_but_within_a_port_does() -> None:
    a, b = TaskInput("spectra", "t1", "x"), TaskInput("reference", "t2", "y")
    two = Task("t", "n", "run", (a, b))
    swapped = Task("t", "n", "run", (b, a))
    assert _key(two, input_keys=[UP, UP2]) == _key(swapped, input_keys=[UP2, UP])
    multi = Task("t", "n", "run", (a, TaskInput("spectra", "t3", "z")))
    assert _key(multi, input_keys=[UP, UP2]) != _key(multi, input_keys=[UP2, UP])


@pytest.mark.parametrize(
    "change",
    [
        {"block_id": "preprocess.snv"},
        {"block_version": "1.0.1"},
        {"params": {"reference": "median", "window": 3}},
        {"params": {"reference": "mean", "window": 3.0}},
        {"input_keys": [UP2]},
        {"seed": 0},
        {"extra": {"branches": [UP]}},
        {"output": "state"},
        {"task": Task("t", "n", "fit", TASK.inputs)},
        {"task": Task("t", "n", "apply", (TaskInput("spectra", "x", "y", "implicit_view"),))},
        {"task": Task("t", "n", "apply", TASK.inputs, (0, 0), "train")},
        {"task": Task("t", "n", "apply", TASK.inputs, (1, 0), "train")},
        {"task": Task("t", "n", "apply", TASK.inputs, (0, 0), "validation")},
    ],
)
def test_every_field_changes_the_key(change: dict[str, Any]) -> None:
    assert _key(**change) != _key()


def test_rejects_non_json_params_and_bad_input_keys() -> None:
    with pytest.raises(ValueError, match="JSON"):
        _key(params={"x": float("nan")})
    with pytest.raises(ValueError, match="JSON"):
        _key(params={"x": object()})
    with pytest.raises(ValueError, match="JSON"):
        _key(params={"x": {1: "a"}})  # would hash like {"1": "a"}
    with pytest.raises(ValueError, match="input_keys"):
        _key(input_keys=[])
    with pytest.raises(ValueError, match="result key"):
        _key(input_keys=["res_xyz"])


@pytest.mark.parametrize("package", ["vibechem-core", "vibechem-engine", "vibechem-native"])
def test_an_upgrade_of_a_package_changes_the_key(
    package: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    # R105 (d): results of the old build must not be served after an upgrade
    before = _key()
    monkeypatch.setitem(cache_module.VERSIONS, package, "99.0.0")
    assert _key() != before


@pytest.mark.parametrize("block", [KennardStone, SPXY])
def test_a_split_cached_before_the_r76_tie_rule_is_not_served(block: type[Block]) -> None:
    # R105 (a): R76 can change the selection, so 1.0.0 entries must miss
    assert block.version == "1.1.0"
    params = dataclasses.asdict(cast(Any, parse_params(block.params_type, {})))
    old = _key(block_id=block.block_id, block_version="1.0.0", params=params)
    assert old != _key(block_id=block.block_id, block_version=block.version, params=params)


def _without(package: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """Make ``package`` look not installed to the cache module."""

    def fake(name: str) -> str:
        if name == package:
            raise PackageNotFoundError(name)
        return version(name)

    monkeypatch.setattr(cache_module, "version", fake)


@pytest.mark.parametrize("package", ["vibechem-core", "vibechem-engine"])
def test_a_missing_core_or_engine_version_fails_instead_of_null(
    package: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    # R121: a bundle without their metadata must not put null into every key
    _without(package, monkeypatch)
    with pytest.raises(PackageNotFoundError):
        cache_module._versions()  # pyright: ignore[reportPrivateUsage]


def test_a_missing_native_version_is_null(monkeypatch: pytest.MonkeyPatch) -> None:
    _without("vibechem-native", monkeypatch)
    assert cache_module._versions()["vibechem-native"] is None  # pyright: ignore[reportPrivateUsage]
