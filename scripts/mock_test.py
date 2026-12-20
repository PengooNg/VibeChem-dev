# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/mock_test.py
"""Dry-run VibeChem's Master/Worker orchestration router and PreToolUse gates.

Usage::

    uv run python scripts/mock_test.py [--platform claude|antigravity] [--step T6.06a] [--contingency] [--root PATH]

Read-only: modifies no repository files and executes no destructive git/GitHub calls.
"""

from __future__ import annotations

import argparse
import importlib.util
import io
import json
import subprocess
import sys
from pathlib import Path
from typing import Any, cast


def _detect_root(explicit: str | None = None) -> Path:
    """Resolve the repo root from --root, cwd ancestry (.git/pyproject.toml), or __file__."""
    if explicit:
        return Path(explicit).resolve()
    cwd = Path.cwd().resolve()
    for candidate in (cwd, *cwd.parents):
        if (candidate / ".git").exists() or (candidate / "pyproject.toml").is_file():
            return candidate
    return Path(__file__).resolve().parents[1]


def _current_branch(root: Path) -> str:
    """Return the active git branch name for ``root``, or 'unknown'."""
    try:
        proc = subprocess.run(
            ["git", "-C", str(root), "rev-parse", "--abbrev-ref", "HEAD"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=5,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return "unknown"
    name = proc.stdout.strip()
    return name if proc.returncode == 0 and name else "unknown"


def _load_module(mod_name: str, file_path: Path, extra_paths: tuple[Path, ...] = ()) -> Any | None:
    """Load a Python module from ``file_path`` if present; return None on missing/error."""
    if not file_path.is_file():
        return None
    for extra in extra_paths:
        extra_str = str(extra)
        if extra_str not in sys.path:
            sys.path.insert(0, extra_str)
    spec = importlib.util.spec_from_file_location(mod_name, file_path)
    if spec is None or spec.loader is None:
        return None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = mod
    try:
        spec.loader.exec_module(mod)
    except Exception:  # noqa: BLE001 - report unavailable cleanly on old branches
        sys.modules.pop(mod_name, None)
        return None
    return mod


def _fake_branch() -> str:
    return "t6-06a-vip-sr-jackknife"


def _fake_remote_has(_name: str) -> bool:
    return False


def _fake_ctx(root: Path, perm_gate: Any) -> dict[str, Any]:
    project = root.as_posix()
    home = "c:/users/mock"
    return {
        "home": home,
        "cwd": project,
        "roots": perm_gate.roots(project, home, f"{home}/appdata/local/temp"),
        "branch": _fake_branch,
        "remote_has": _fake_remote_has,
    }


def check_config_and_gates(root: Path, branch: str | None = None) -> list[tuple[str, bool, str]]:
    """Verify Master/Worker config files and in-process Claude/Antigravity PreToolUse gates."""
    active_branch = _current_branch(root) if branch is None else branch
    missing_msg = f"missing on branch '{active_branch}'"
    results: list[tuple[str, bool, str]] = []

    settings_path = root / ".claude" / "settings.json"
    if settings_path.is_file():
        settings = cast("dict[str, Any]", json.loads(settings_path.read_text(encoding="utf-8")))
        env = cast("dict[str, Any]", settings.get("env") or {})
        hooks_cfg = cast("dict[str, Any]", settings.get("hooks") or {})
        hooks = cast("list[dict[str, Any]]", hooks_cfg.get("PreToolUse") or [])
        has_quiet = any(
            "quiet_tests.py" in str(h.get("command", ""))
            for entry in hooks
            for h in cast("list[dict[str, Any]]", entry.get("hooks") or [])
        )
        ok = bool(has_quiet and settings.get("effortLevel"))
        detail = (
            f"model={settings.get('model')}, effort={settings.get('effortLevel')}, "
            f"subagent={env.get('CLAUDE_CODE_SUBAGENT_MODEL')}, quiet_hook={has_quiet}"
        )
        results.append(("claude settings (.claude/settings.json)", ok, detail))
    else:
        results.append(("claude settings (.claude/settings.json)", False, missing_msg))

    for rel in (
        "CLAUDE.md",
        "AGENTS.md",
        "docs/rules/WORKER.md",
        ".agents/skills.json",
        ".agents/hooks.json",
    ):
        exists = (root / rel).is_file()
        results.append(
            (f"orchestration file ({rel})", exists, "present" if exists else missing_msg)
        )

    extra = (root / "scripts", root / ".claude" / "hooks", root / ".agents" / "hooks")
    perm_gate = _load_module(
        "vibechem_mock_perm_gate", root / "scripts" / "permission_gate.py", extra
    )
    quiet_mod = _load_module(
        "vibechem_mock_quiet_tests", root / ".claude" / "hooks" / "quiet_tests.py", extra
    )
    agy_mod = _load_module(
        "vibechem_mock_agy_gate", root / ".agents" / "hooks" / "agy_gate.py", extra
    )

    if perm_gate is None:
        results.append(("claude permission_gate.py", False, missing_msg))
    if agy_mod is None:
        results.append(("antigravity agy_gate.py", False, missing_msg))
    if quiet_mod is None:
        results.append(("quiet_tests.py", False, missing_msg))
    if perm_gate is None:
        return results

    ctx = _fake_ctx(root, perm_gate)
    deny_cases = (
        ("deny git push --force", "git push --force origin phase-6"),
        ("deny git config --global (live probe)", "git config --global --get user.name"),
        ("deny gh pr merge", "gh pr merge 1"),
    )
    for label, cmd in deny_cases:
        c_dec = perm_gate.decide({"tool_name": "Bash", "tool_input": {"command": cmd}}, ctx)
        if agy_mod is None:
            ok = False
            detail = f"claude={c_dec[0]}, agy=missing"
        else:
            a_dec, _ = agy_mod.decide_agy(
                {
                    "toolCall": {"name": "run_command", "args": {"CommandLine": cmd}},
                    "cwd": ctx["cwd"],
                },
                ctx,
                {},
            )
            ok = c_dec[0] == "deny" and a_dec[0] == "deny"
            detail = f"claude={c_dec[0]}, agy={a_dec[0]}"
        results.append((f"gates {label}", ok, detail))

    rel_cmd = "gh pr comment 1 -R PengooNg/VibeChem --body test"
    if agy_mod is None:
        results.append(("agy gate deny PengooNg/VibeChem write", False, missing_msg))
    else:
        rel_dec, _ = agy_mod.decide_agy(
            {
                "toolCall": {"name": "run_command", "args": {"CommandLine": rel_cmd}},
                "cwd": ctx["cwd"],
            },
            ctx,
            {},
        )
        results.append(
            ("agy gate deny PengooNg/VibeChem write", rel_dec[0] == "deny", f"agy={rel_dec[0]}")
        )

    test_cmd = "uv run pytest scripts/tests -q"
    c_allow = perm_gate.decide({"tool_name": "Bash", "tool_input": {"command": test_cmd}}, ctx)
    c_wrap = None if quiet_mod is None else quiet_mod.wrap(test_cmd)
    if agy_mod is None:
        wrap_ok = False
        wrap_detail = f"claude={c_allow[0]}, agy=missing"
    else:
        a_allow, a_ovw = agy_mod.decide_agy(
            {
                "toolCall": {"name": "run_command", "args": {"CommandLine": test_cmd}},
                "cwd": ctx["cwd"],
            },
            ctx,
            {},
        )
        wrap_ok = (
            c_allow[0] == "allow"
            and c_wrap is not None
            and a_allow[0] == "allow"
            and a_ovw == {"CommandLine": c_wrap}
        )
        wrap_detail = f"claude={c_allow[0]}, agy={a_allow[0]}, wrapped={a_ovw is not None}"
    results.append(("gates allow + wrap pytest", wrap_ok, wrap_detail))

    c_t3 = "t3-code" in cast("tuple[str, ...]", getattr(perm_gate, "ALLOWED_MCP_SERVERS", ()))
    a_t3 = agy_mod is not None and "t3-code" in cast(
        "frozenset[str]", getattr(agy_mod, "ALLOWED_AGY_MCP_SERVERS", frozenset[str]())
    )
    t3_status = (
        "enabled" if (c_t3 and a_t3) else "pending Quan gate patch (.cache/quan-allow-t3-mcp.patch)"
    )
    results.append(
        ("t3-code MCP allowlist (info)", True, f"claude={c_t3}, agy={a_t3} -> {t3_status}")
    )
    return results


def _route_preview(root: Path, step_id: str, *, platform: str, contingency: bool) -> dict[str, str]:
    tasks_file = root / "docs" / "TASKS.md"
    pick_mod = _load_module("vibechem_mock_pick_model", root / "scripts" / "pick_model.py")
    if not tasks_file.is_file() or pick_mod is None:
        return {
            "master": "unavailable on this branch",
            "worker": "unavailable on this branch",
            "hard_path": "unavailable on this branch",
            "reviewer": "unavailable on this branch",
        }
    tasks_text = tasks_file.read_text(encoding="utf-8")
    block = pick_mod.step_block(tasks_text, step_id)
    if block is None:
        archived_tasks = root / "docs" / "archive" / "TASKS-phases-0-6.md"
        if archived_tasks.is_file():
            block = pick_mod.step_block(archived_tasks.read_text(encoding="utf-8"), step_id)
    if block is None:
        msg = f"unknown step ({step_id})"
        return {"master": msg, "worker": msg, "hard_path": msg, "reviewer": msg}
    heading, files = block
    base = pick_mod.pick(heading, files)
    master = str(pick_mod.pick_for_platform(base, platform, contingency=contingency))
    is_hard = bool(pick_mod.HARD_PATHS.search(files))
    worker = (
        str(pick_mod.pick_worker(heading, files, is_hard=is_hard))
        if hasattr(pick_mod, "pick_worker")
        else "unavailable"
    )
    lane = pick_mod.pick_lane(heading, files)
    reviewer = str(pick_mod.pick_reviewer(lane, heading, is_hard))
    return {
        "master": master,
        "worker": worker,
        "hard_path": "yes" if is_hard else "no",
        "reviewer": reviewer,
    }


def format_report(
    root: Path,
    branch: str,
    platform: str,
    step_id: str,
    contingency: bool,
    checks: list[tuple[str, bool, str]],
) -> str:
    """Format the /mock-test diagnostic output."""
    route = _route_preview(root, step_id, platform=platform, contingency=contingency)
    mode = "Contingency (auto-Master bypassed)" if contingency else "Auto Master + OpenCode Worker"
    lines = [
        "=== VibeChem /mock-test ===",
        f"Branch: {branch}",
        f"Platform running check: {platform}",
        f"Orchestration mode: {mode}",
        f"Step routing ({step_id}):",
        f"  Master: {route['master']}",
        f"  Worker: {route['worker']}",
        f"  Hard path: {route['hard_path']}",
        f"  Reviewer: {route['reviewer']}",
        "Guardrail self-checks:",
    ]
    for name, ok, detail in checks:
        tag = "INFO" if name.endswith("(info)") else ("PASS" if ok else "FAIL")
        lines.append(f"  [{tag}] {name}: {detail}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper):
            stream.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(
        description="Dry-run VibeChem Master/Worker router and PreToolUse gates."
    )
    parser.add_argument("--platform", choices=("claude", "antigravity"), default="claude")
    parser.add_argument("--step", default="T6.06a", help="Step ID for routing preview")
    parser.add_argument(
        "--contingency", action="store_true", help="Preview contingency Master bypass"
    )
    parser.add_argument("--root", help="Optional repository root path (auto-detected from cwd)")
    parser.add_argument("--claude", help=argparse.SUPPRESS)
    parser.add_argument("--agy", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)

    root = _detect_root(args.root)
    branch = _current_branch(root)
    checks = check_config_and_gates(root, branch)
    print(format_report(root, branch, args.platform, args.step, args.contingency, checks))
    return 0 if all(ok for _, ok, _ in checks) else 1


if __name__ == "__main__":
    raise SystemExit(main())
