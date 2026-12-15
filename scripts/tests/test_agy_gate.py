# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/tests/test_agy_gate.py
"""Unit tests for .agents/hooks/agy_gate.py."""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / ".agents" / "hooks"))

import agy_gate
import permission_gate


def _remote_false(_name: str) -> bool:
    return False


def _ctx() -> dict[str, Any]:
    project = "c:/dev/vibechem"
    home = "c:/users/quan"
    return {
        "home": home,
        "cwd": project,
        "roots": permission_gate.roots(project, home, "c:/users/quan/appdata/local/temp"),
        "branch": lambda: "t4-07-inspector",
        "remote_has": _remote_false,
    }


def _event(name: str, args: dict[str, Any]) -> dict[str, Any]:
    return {
        "toolCall": {"id": "toolu_1", "name": name, "args": args},
        "cwd": "c:/dev/vibechem",
        "hookEventName": "PreToolUse",
    }


def test_run_command_allow_and_quiet_wrap() -> None:
    dec, ovw = agy_gate.decide_agy(_event("run_command", {"CommandLine": "git status"}), _ctx(), {})
    assert dec[0] == "allow"
    assert ovw is None

    dec, ovw = agy_gate.decide_agy(
        _event("run_command", {"CommandLine": "uv run pytest scripts/tests -q"}),
        _ctx(),
        {},
    )
    assert dec[0] == "allow"
    assert ovw == {
        "CommandLine": "uv run --no-project python .claude/hooks/run_quiet.py -- uv run pytest scripts/tests -q"
    }


@pytest.mark.parametrize(
    "cmd",
    [
        "git push --force origin t4-07-inspector",
        "gh pr merge 12",
        "gh pr comment 5 -R PengooNg/VibeChem --body hi",
        "gh issue close 3 --repo https://github.com/PengooNg/VibeChem",
        "gh release create v1.0.0",
        "git tag v1.0",
        "git push origin PengooNg/VibeChem.git",
        "echo '{}' > .agents/hooks.json",
    ],
)
def test_run_command_denies_dangerous_or_release_commands(cmd: str) -> None:
    dec, ovw = agy_gate.decide_agy(_event("run_command", {"CommandLine": cmd}), _ctx(), {})
    assert dec[0] == "deny"
    assert ovw is None


def test_gh_read_on_release_repo_is_allowed() -> None:
    dec, _ = agy_gate.decide_agy(
        _event("run_command", {"CommandLine": "gh pr list -R PengooNg/VibeChem"}),
        _ctx(),
        {},
    )
    assert dec[0] == "allow"


def test_read_file_allows_repo_and_gemini_denies_env_and_outside() -> None:
    assert (
        agy_gate.decide_agy(_event("read_file", {"Path": "c:/dev/vibechem/CLAUDE.md"}), _ctx(), {})[
            0
        ][0]
        == "allow"
    )
    assert (
        agy_gate.decide_agy(
            _event(
                "read_file", {"Path": "c:/users/quan/.gemini/antigravity/builtin/skills/x/SKILL.md"}
            ),
            _ctx(),
            {},
        )[0][0]
        == "allow"
    )
    assert (
        agy_gate.decide_agy(_event("read_file", {"Path": "c:/dev/vibechem/.env"}), _ctx(), {})[0][0]
        == "deny"
    )
    assert (
        agy_gate.decide_agy(
            _event("read_file", {"Path": "c:/windows/system32/drivers/etc/hosts"}), _ctx(), {}
        )[0][0]
        == "deny"
    )


def test_write_file_protects_hooks_config_and_readonly_mode() -> None:
    assert (
        agy_gate.decide_agy(
            _event("edit_file", {"Path": "c:/dev/vibechem/docs/PROGRESS.md"}), _ctx(), {}
        )[0][0]
        == "allow"
    )
    assert (
        agy_gate.decide_agy(
            _event("write_file", {"Path": "c:/users/quan/.gemini/antigravity/brain/123/notes.md"}),
            _ctx(),
            {},
        )[0][0]
        == "allow"
    )
    for protected in (
        "c:/dev/vibechem/.agents/hooks.json",
        "c:/dev/vibechem/.agents/hooks/agy_gate.py",
        "c:/dev/vibechem/.claude/settings.json",
        "c:/dev/vibechem/scripts/permission_gate.py",
        "c:/users/quan/.gemini/config/mcp_config.json",
    ):
        assert (
            agy_gate.decide_agy(_event("write_file", {"Path": protected}), _ctx(), {})[0][0]
            == "deny"
        )

    ro_env = {"VIBECHEM_AGY_MODE": "readonly"}
    assert (
        agy_gate.decide_agy(
            _event("edit_file", {"Path": "c:/dev/vibechem/app/renderer/src/App.tsx"}),
            _ctx(),
            ro_env,
        )[0][0]
        == "deny"
    )
    assert (
        agy_gate.decide_agy(
            _event("write_file", {"Path": "c:/users/quan/.gemini/antigravity/brain/123/review.md"}),
            _ctx(),
            ro_env,
        )[0][0]
        == "allow"
    )


def test_mcp_tool_allows_context7_and_t3_code_only() -> None:
    assert (
        agy_gate.decide_agy(
            _event("call_mcp_tool", {"ServerName": "context7_context7", "ToolName": "query-docs"}),
            _ctx(),
            {},
        )[0][0]
        == "allow"
    )
    assert (
        agy_gate.decide_agy(
            _event("call_mcp_tool", {"ServerName": "t3-code", "ToolName": "delegate_task"}),
            _ctx(),
            {},
        )[0][0]
        == "allow"
    )
    assert (
        agy_gate.decide_agy(
            _event("delegate_task", {"task": "implement step"}),
            _ctx(),
            {},
        )[0][0]
        == "allow"
    )
    assert (
        agy_gate.decide_agy(
            _event("enter_plan_mode", {"reason": "plan review due"}),
            _ctx(),
            {},
        )[0][0]
        == "allow"
    )
    assert (
        agy_gate.decide_agy(
            _event("call_mcp_tool", {"ServerName": "gmail", "ToolName": "send"}), _ctx(), {}
        )[0][0]
        == "deny"
    )


def test_malformed_stdin_fails_closed(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(sys, "stdin", io.StringIO("not-json"))
    rc = agy_gate.main()
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["decision"] == "deny"
    assert "VibeChem gate:" in payload["reason"]
