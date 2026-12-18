# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/tests/test_mock_test.py
"""Unit tests for scripts/mock_test.py."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import mock_test


def test_config_and_gates_pass_on_repo() -> None:
    checks = mock_test.check_config_and_gates(ROOT)
    assert checks
    assert all(ok for _, ok, _ in checks), checks


def test_runs_gracefully_on_branch_without_tooling(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    rc = mock_test.main(["--platform", "claude", "--root", str(tmp_path)])
    out = capsys.readouterr().out
    assert rc == 1
    assert "Auto Master + OpenCode Worker" in out
    assert "unavailable on this branch" in out
    assert "[FAIL]" in out


def test_main_prints_master_worker_routing_and_contingency(
    capsys: pytest.CaptureFixture[str],
) -> None:
    rc = mock_test.main(["--platform", "claude", "--step", "T6.06a", "--root", str(ROOT)])
    out = capsys.readouterr().out
    assert rc == 0
    assert "Master: sonnet" in out
    assert "Worker: opencode-go/deepseek-v4.1-flash" in out
    assert "[PASS]" in out
    assert "[INFO] t3-code MCP allowlist" in out

    rc = mock_test.main(
        ["--platform", "antigravity", "--step", "T6.07a", "--contingency", "--root", str(ROOT)]
    )
    out = capsys.readouterr().out
    assert rc == 0
    assert "Contingency (auto-Master bypassed)" in out
    assert "Master: current-thread (contingency bypass)" in out
    assert "Worker: opencode-go/deepseek-v4-pro" in out
