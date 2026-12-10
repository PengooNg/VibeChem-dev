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


def test_decide_plan_all_modes() -> None:
    normal = mock_test.decide_plan(45, 30, "claude")
    assert normal["mode"] == "70/30-Parallel"

    cont_a_from_claude = mock_test.decide_plan(90, 30, "claude")
    assert cont_a_from_claude["mode"] == "Contingency-A"
    assert "Switch to Antigravity" in cont_a_from_claude["switch_action"]

    cont_a_on_agy = mock_test.decide_plan(92, 30, "antigravity")
    assert cont_a_on_agy["mode"] == "Contingency-A"
    assert "Proceed on this Antigravity" in cont_a_on_agy["switch_action"]

    cont_b_from_agy = mock_test.decide_plan(40, 92, "antigravity")
    assert cont_b_from_agy["mode"] == "Contingency-B"
    assert "Switch to Claude Code" in cont_b_from_agy["switch_action"]

    cont_b_on_claude = mock_test.decide_plan(40, 92, "claude")
    assert cont_b_on_claude["mode"] == "Contingency-B"
    assert "Proceed on this Claude Code" in cont_b_on_claude["switch_action"]

    hard_both = mock_test.decide_plan(91, 95, "claude")
    assert hard_both["mode"] == "HARD_STOP"
    assert hard_both["active_platform"] == "none"

    hard_unknown = mock_test.decide_plan(None, 30, "claude")
    assert hard_unknown["mode"] == "HARD_STOP"
    assert "unknown" not in hard_unknown["switch_action"]


def test_config_and_gates_pass_on_repo() -> None:
    checks = mock_test.check_config_and_gates(ROOT)
    assert checks
    assert all(ok for _, ok, _ in checks), checks


def test_runs_gracefully_on_branch_without_tooling(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    rc = mock_test.main(
        ["--claude", "92", "--agy", "30", "--platform", "claude", "--root", str(tmp_path)]
    )
    out = capsys.readouterr().out
    assert rc == 1
    assert "Usage: Claude 92% · Antigravity 30%" in out
    assert "Plan decision: Contingency-A" in out
    assert "unavailable on this branch" in out
    assert "[FAIL]" in out


def test_main_prints_usage_and_decision(capsys: pytest.CaptureFixture[str]) -> None:
    rc = mock_test.main(
        [
            "--claude",
            "92",
            "--agy",
            "30",
            "--platform",
            "claude",
            "--step",
            "T4.07",
            "--root",
            str(ROOT),
        ]
    )
    out = capsys.readouterr().out
    assert rc == 0
    assert "Usage: Claude 92% · Antigravity 30%" in out
    assert "Plan decision: Contingency-A" in out
    assert "Switch to Antigravity (Gemini 4 Neon) thread" in out
    assert "Claude=sonnet · Antigravity=neon" in out
    assert "[PASS]" in out
