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

    # Missing step_id and action flags -> exit 2
    assert pick_model.main([]) == 2


def test_next_step_and_lanes(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    tasks_md = """## Status overview
| Phase 4 |
|---|
| [x] T4.01a Engine |
| [ ] T4.02d Auto-run |
| [ ] T4.08 Spectra viewer |
| [ ] T4.09b Run HUD |
| [ ] T4.10 i18n |
| [ ] T4.12 Phase gate 👤 |

## Phase 4
### T4.01a · Engine · Size M
- **Files:** `packages/engine/`

### T4.02d · Auto-run · Size M
- **Files:** `packages/engine/`

### T4.08 · Spectra viewer · Size S
- **Files:** `app/renderer/src/plots/`

### T4.09b · Run HUD · Size M · depends T4.02d
- **Files:** `app/renderer/src/`

### T4.10 · i18n · Size S · depends T4.08
- **Files:** `app/renderer/src/i18n/`, `app/scripts/`

### T4.12 · Phase 4 gate 👤 · Size S
- **Read:** PROGRESS.md
"""
    assert pick_model.next_step(tasks_md, 4, lane="claude") == ("T4.02d", False)
    assert pick_model.next_step(tasks_md, 4, lane="claude", exclude=["T4.02d"]) == (None, False)
    # T4.10 depends on T4.08, so T4.08 is picked first for antigravity
    assert pick_model.next_step(tasks_md, 4, lane="antigravity") == ("T4.08", False)
    # Excluding T4.08 leaves T4.10 blocked on T4.08, so antigravity has no ready step
    assert pick_model.next_step(tasks_md, 4, lane="antigravity", exclude=["T4.08"]) == (None, False)

    # When only gate remains, claude picks the gate
    gate_only = (
        tasks_md.replace("[ ] T4.02d", "[x] T4.02d")
        .replace("[ ] T4.08", "[x] T4.08")
        .replace("[ ] T4.09b", "[x] T4.09b")
        .replace("[ ] T4.10", "[x] T4.10")
    )
    assert pick_model.next_step(gate_only, 4, lane="claude") == ("T4.12", True)
    assert pick_model.next_step(gate_only, 4, lane="antigravity") == (None, False)

    # CLI --next output
    tasks_file = tmp_path / "TASKS.md"
    tasks_file.write_text(tasks_md, encoding="utf-8")
    monkeypatch.setattr(pick_model, "TASKS", tasks_file)
    assert (
        pick_model.main(["--next", "4", "--lane", "antigravity", "--platform", "antigravity"]) == 0
    )
    out = capsys.readouterr().out
    assert "Step: T4.08" in out
    assert "Model: neon" in out
    assert "Lane: antigravity (30%)" in out

    assert pick_model.main(["--next", "4", "--lane", "claude", "--exclude", "T4.02d"]) == 0
    assert "NEXT: none" in capsys.readouterr().out


def test_check_workspace_guards(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # Right folder + branch
    assert pick_model.check_workspace(Path(r"C:\dev\vibechem"), "phase-4", False, "claude", 4) == []
    assert (
        pick_model.check_workspace(Path(r"C:\dev\vibechem-agy"), "", False, "antigravity", 4) == []
    )
    assert (
        pick_model.check_workspace(
            Path(r"C:\dev\vibechem-agy"), "t4-08-spectra", True, "antigravity", 4
        )
        == []
    )

    # Wrong folder
    issues = pick_model.check_workspace(Path(r"C:\dev\vibechem"), "", False, "antigravity", 4)
    assert any("WRONG WORKTREE" in i for i in issues)
    assert (
        pick_model.check_workspace(
            Path(r"C:\dev\vibechem"), "phase-4", False, "antigravity", 4, contingency_a=True
        )
        == []
    )

    # Wrong branch & dirty phase branch
    issues = pick_model.check_workspace(Path(r"C:\dev\vibechem"), "phase-3", True, "claude", 4)
    assert any("WRONG BRANCH" in i for i in issues)
    assert pick_model.check_workspace(Path(r"C:\dev\vibechem"), "phase-4", True, "claude", 4) == [
        "DIRTY WORKTREE: uncommitted changes present; commit or stash before starting a step."
    ]

    def fake_ws(_cwd: Path) -> tuple[str, bool]:
        return ("phase-4", False)

    # CLI exit 4 on mismatch, exit 0 on match
    monkeypatch.setattr(pick_model.Path, "cwd", staticmethod(lambda: Path(r"C:\dev\vibechem")))
    monkeypatch.setattr(pick_model, "git_workspace_state", fake_ws)
    assert pick_model.main(["--check-workspace", "--platform", "claude", "--phase", "4"]) == 0
    assert "WORKSPACE: OK" in capsys.readouterr().out

    assert pick_model.main(["--check-workspace", "--platform", "antigravity", "--phase", "4"]) == 4
    assert "STOP: WRONG WORKTREE / BRANCH" in capsys.readouterr().out
