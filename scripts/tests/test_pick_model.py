# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/tests/test_pick_model.py
"""Unit tests for scripts/pick_model.py."""

from __future__ import annotations

import sys
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pick_model

TASKS = """## Phase 2
### T2.11 · Python API and CLI · Size S
- **Files:** `vibechem_engine/cli/`, public `vibechem.Pipeline`
- **Done when:** works.

### T4.07 · Auto-generated inspector · Size M
- **Files:** `app/renderer/src/inspector/`

### T4.07b · Tagged hard step · Size M · ⚑opus
- **Files:** `app/renderer/src/inspector/`

### T2.10 · CV runners · Size L → split into T2.10a and T2.10b
- **Files:** `vibechem_engine/runners/`

### T2.20 · Scheduler tweak · Size S
- **Files:** `vibechem_engine/scheduler/`

### T2.14 · Phase 2 gate 👤 · Size S
- **Read:** PROGRESS.md

### T4.08 · Spectra viewer · Size S
- **Files:** `app/renderer/src/plots/`

### T4.10 · i18n completeness · Size S
- **Files:** `app/renderer/src/i18n/`, a check script in `app/scripts/`

### T4.09c · Resource meter 👁 · Size S
- **Files:** `packages/engine/` (event), `app/renderer/src/` (top bar)

### T4.01 · Auth token 🔒 · Size S
- **Files:** `app/renderer/src/plots/`
"""


def pick(step: str, after: str | None = None) -> str:
    block = pick_model.step_block(TASKS, step)
    assert block is not None
    return pick_model.pick(*block, after)


def test_rules() -> None:
    assert pick("T2.11") == "sonnet"
    assert pick("T4.07") == "sonnet"
    assert pick("T4.07b") == "opus (rule 1)"
    assert pick("T2.10") == "opus (rule 1)"
    assert pick("T2.20") == "opus (rule 2)"
    assert pick("T2.14") == "opus (rule 3)"
    assert pick("T2.11", after="S1_BUG") == "opus (rule 3)"
    assert pick("T2.11", after="CI_RED") == "opus (rule 4)"
    assert pick_model.step_block(TASKS, "T9.99") is None


def test_platform_mapping() -> None:
    assert pick_model.pick_for_platform("sonnet", "claude") == "sonnet"
    assert pick_model.pick_for_platform("opus (rule 1)", "claude") == "opus (rule 1)"
    assert pick_model.pick_for_platform("sonnet", "antigravity") == "neon"
    assert (
        pick_model.pick_for_platform("opus (rule 1)", "antigravity") == "neon (opus-tier, rule 1)"
    )


def test_every_open_step_in_tasks_resolves() -> None:
    assert pick_model.main(["T2.11"]) == 0
    assert pick_model.main(["T2.11", "--platform", "antigravity"]) == 0


def test_hard_paths_in() -> None:
    paths = [
        "app/renderer/src/plots/SpectraPlot.tsx",
        "packages/native/src/ks.cpp",
        "docs/METHODS.md",
        "packages/native/src/ks.cpp",
        "packages/core/src/vibechem_core/metrics.py",
    ]
    assert pick_model.hard_paths_in(paths) == [
        "packages/native/src/ks.cpp",
        "docs/METHODS.md",
        "packages/core/src/vibechem_core/metrics.py",
    ]


def test_lane_and_reviewer() -> None:
    # Claude ~70%: engine, hard paths, core canvas/inspector, security steps
    assert pick_model.pick_lane(*pick_model.step_block(TASKS, "T2.11") or ("", "")) == "claude"
    assert pick_model.pick_lane(*pick_model.step_block(TASKS, "T2.20") or ("", "")) == "claude"
    assert pick_model.pick_lane(*pick_model.step_block(TASKS, "T4.07") or ("", "")) == "claude"
    assert pick_model.pick_lane(*pick_model.step_block(TASKS, "T4.09c") or ("", "")) == "claude"
    assert pick_model.pick_lane(*pick_model.step_block(TASKS, "T4.01") or ("", "")) == "claude"

    # Antigravity ~30%: standalone plots/jobs/learn/i18n/app-upgrade steps
    assert pick_model.pick_lane(*pick_model.step_block(TASKS, "T4.08") or ("", "")) == "antigravity"
    assert pick_model.pick_lane(*pick_model.step_block(TASKS, "T4.10") or ("", "")) == "antigravity"

    assert "CALL AGY REVIEWER" in pick_model.pick_reviewer("claude", "### T2.20 · Size S", True)
    assert pick_model.pick_reviewer("claude", "### T4.09c · 👁", False) == (
        "antigravity Neon + Hydrogen"
    )
    assert pick_model.pick_reviewer("claude", "### T2.11 · Size S", False) == (
        "antigravity Neon (optional)"
    )
    assert "claude Sonnet" in pick_model.pick_reviewer("antigravity", "### T4.08 · Size S", False)


def test_info_and_check_diff(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    tasks_file = tmp_path / "TASKS.md"
    tasks_file.write_text(TASKS, encoding="utf-8")
    monkeypatch.setattr(pick_model, "TASKS", tasks_file)

    # --info on a hard-path step
    assert pick_model.main(["T2.20", "--info"]) == 0
    out = capsys.readouterr().out
    assert "Model: opus (rule 2)" in out
    assert "Lane: claude (70%)" in out
    assert "Hard path: yes (vibechem_engine/scheduler/)" in out
    assert "CALL AGY REVIEWER BEFORE MERGE" in out

    # --info on an i18n Hydrogen step
    assert pick_model.main(["T4.10", "--info", "--platform", "antigravity"]) == 0
    out = capsys.readouterr().out
    assert "Model: hydrogen" in out
    assert "Lane: antigravity (30%)" in out
    assert "Hard path: no" in out

    def fake_diff(files: list[str]) -> Callable[[str], list[str]]:
        def _fake(_base: str) -> list[str]:
            return files

        return _fake

    # --check-diff clean (no step_id)
    monkeypatch.setattr(pick_model, "diff_files", fake_diff(["app/renderer/src/plots/a.ts"]))
    assert pick_model.main(["--check-diff", "origin/phase-4"]) == 0
    assert "HARD_PATH: no" in capsys.readouterr().out

    # --check-diff hits HARD_PATHS -> exit 3
    monkeypatch.setattr(
        pick_model,
        "diff_files",
        fake_diff(["app/renderer/src/plots/a.ts", "packages/native/src/ks.cpp"]),
    )
    assert pick_model.main(["--check-diff", "origin/phase-4"]) == 3
    out = capsys.readouterr().out
    assert "HARD_PATH: yes (packages/native/src/ks.cpp)" in out
    assert "CALL AGY REVIEWER" in out

    # --check-diff combined with step_id whose Files line touches HARD_PATHS -> exit 3
    monkeypatch.setattr(pick_model, "diff_files", fake_diff(["README.md"]))
    assert pick_model.main(["T2.20", "--check-diff", "origin/phase-4"]) == 3
    out = capsys.readouterr().out
    assert "HARD_PATH: yes (vibechem_engine/scheduler/)" in out

    # Missing both step_id and --check-diff -> exit 2
    assert pick_model.main([]) == 2
