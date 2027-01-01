# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_loky_freeze.py
"""Tests for ``loky_freeze_support`` (issue #157).

Once scikit-learn has imported joblib, joblib's vendored loky replaces the ``"loky"``
multiprocessing context, so in the packaged app the helper processes start with
``joblib.externals.loky`` command lines. Both spellings must be routed.
"""

from __future__ import annotations

import importlib
import runpy
import sys

import pytest

from vibechem_engine import loky_freeze

LOKY_PACKAGES = ["loky", "joblib.externals.loky"]


@pytest.fixture
def frozen(monkeypatch: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    return monkeypatch


def test_does_nothing_when_not_frozen(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delattr(sys, "frozen", raising=False)
    monkeypatch.setattr(sys, "argv", ["x", "-m", "loky.backend.popen_loky_posix"])
    loky_freeze.loky_freeze_support()  # returns, no SystemExit


def test_ignores_a_normal_frozen_start(frozen: pytest.MonkeyPatch) -> None:
    frozen.setattr(sys, "argv", ["bundle", "--port", "0"])
    loky_freeze.loky_freeze_support()


@pytest.mark.parametrize("package", LOKY_PACKAGES)
def test_routes_the_resource_tracker(frozen: pytest.MonkeyPatch, package: str) -> None:
    tracker = importlib.import_module(f"{package}.backend.resource_tracker")
    calls: list[tuple[int, bool]] = []

    def main(fd: int, verbose: bool) -> None:
        calls.append((fd, verbose))

    frozen.setattr(tracker, "main", main)
    command = f"from {package}.backend.resource_tracker import main; main(29, False)"
    frozen.setattr(sys, "argv", ["bundle", "-B", "-S", "-I", "-c", command])
    with pytest.raises(SystemExit) as exit_info:
        loky_freeze.loky_freeze_support()
    assert exit_info.value.code == 0
    assert calls == [(29, False)]


def test_leaves_other_c_commands(frozen: pytest.MonkeyPatch) -> None:
    frozen.setattr(sys, "argv", ["bundle", "-c", "import os; os.remove('x')"])
    loky_freeze.loky_freeze_support()  # not loky's command: no exec, no exit


@pytest.mark.parametrize("package", LOKY_PACKAGES)
def test_routes_a_posix_worker(frozen: pytest.MonkeyPatch, package: str) -> None:
    module = f"{package}.backend.popen_loky_posix"
    seen: list[tuple[str, list[str]]] = []
    frozen.setattr(sys, "platform", "linux")

    def run_module(name: str, **_: object) -> None:
        seen.append((name, list(sys.argv)))

    frozen.setattr(runpy, "run_module", run_module)
    frozen.setattr(
        sys, "argv", ["bundle", "-m", module, "--process-name", "LokyProcess-1", "--pipe", "41"]
    )
    with pytest.raises(SystemExit):
        loky_freeze.loky_freeze_support()
    assert seen == [(module, ["bundle", "--process-name", "LokyProcess-1", "--pipe", "41"])]


def test_leaves_other_m_modules(frozen: pytest.MonkeyPatch) -> None:
    frozen.setattr(sys, "platform", "linux")
    frozen.setattr(sys, "argv", ["bundle", "-m", "http.server"])
    loky_freeze.loky_freeze_support()  # not a loky worker: no run, no exit
