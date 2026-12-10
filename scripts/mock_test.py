# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/mock_test.py
"""Dry-run VibeChem's >90% quota router, plan decision, and PreToolUse gates.

Usage::

    uv run python scripts/mock_test.py --claude 45 --agy 30 [--platform claude|antigravity] [--step T4.07] [--root PATH]

Read-only: modifies no repository files and executes no destructive git/GitHub calls.
Works on any branch (including branches that predate dual-platform tooling).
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

QUOTA_LIMIT = 90.0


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


def parse_pct(raw: str) -> float | None:
    """Parse a percentage string in [0, 100], or None for 'unknown' / '?' / ''."""
    cleaned = raw.strip().rstrip("%").strip().lower()
    if cleaned in {"", "unknown", "?", "na", "n/a"}:
        return None
    value = float(cleaned)
    if not 0.0 <= value <= 100.0:
        raise ValueError(f"percentage must be between 0 and 100, got {raw!r}")
    return value


def decide_plan(
    claude_pct: float | None,
    agy_pct: float | None,
    platform: str = "claude",
) -> dict[str, str]:
    """Return the active execution plan decision for the given weekly usage %."""
    if claude_pct is None or agy_pct is None:
        return {
            "mode": "HARD_STOP",
            "active_platform": "none",
            "reason": "missing/unreadable weekly quota — ask Quan to check T3 /usage-limits",
            "switch_action": "STOP and query Quan",
        }
    if claude_pct >= QUOTA_LIMIT and agy_pct >= QUOTA_LIMIT:
        return {
            "mode": "HARD_STOP",
            "active_platform": "none",
            "reason": f"both platforms >= {QUOTA_LIMIT:.0f}% weekly quota",
            "switch_action": "STOP immediately — execute nothing and query Quan",
        }
    if claude_pct >= QUOTA_LIMIT:
        switch = (
            "Switch to Antigravity (Gemini 4 Neon) thread"
            if platform == "claude"
            else "Proceed on this Antigravity (Gemini 4 Neon) thread"
        )
        return {
            "mode": "Contingency-A",
            "active_platform": "antigravity",
            "reason": f"Claude >= {QUOTA_LIMIT:.0f}% — freeze Claude; Gemini 4 Neon takes over via AGENTS.md",
            "switch_action": switch,
        }
    if agy_pct >= QUOTA_LIMIT:
        switch = (
            "Switch to Claude Code (Sonnet medium) thread"
            if platform == "antigravity"
            else "Proceed on this Claude Code thread"
        )
        return {
            "mode": "Contingency-B",
            "active_platform": "claude",
            "reason": f"Antigravity >= {QUOTA_LIMIT:.0f}% — freeze Antigravity; Claude runs solo",
            "switch_action": switch,
        }
    return {
        "mode": "70/30-Parallel",
        "active_platform": "claude (Lane A ~70%) + antigravity (Lane B ~30% & reviews)",
        "reason": f"both platforms < {QUOTA_LIMIT:.0f}% weekly quota",
        "switch_action": "Proceed: Claude Lane A (vibechem) + Antigravity Lane B & reviews (vibechem-agy)",
    }


def _fake_branch() -> str:
    return "t4-07-inspector"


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
    """Verify dual-platform config files and in-process Claude/Antigravity PreToolUse gates."""
    active_branch = _current_branch(root) if branch is None else branch
    missing_msg = f"missing on branch '{active_branch}' (merge tooling-dual-platform-agy-t3)"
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
        ok = (
            settings.get("model") == "sonnet"
            and settings.get("effortLevel") == "medium"
            and env.get("CLAUDE_CODE_SUBAGENT_MODEL") == "sonnet"
            and has_quiet
        )
        detail = (
            f"model={settings.get('model')}, effort={settings.get('effortLevel')}, "
            f"subagent={env.get('CLAUDE_CODE_SUBAGENT_MODEL')}, quiet_hook={has_quiet}"
        )
        results.append(("claude settings (.claude/settings.json)", ok, detail))
    else:
        results.append(("claude settings (.claude/settings.json)", False, missing_msg))

    for rel in ("AGENTS.md", ".agents/skills.json", ".agents/hooks.json"):
        exists = (root / rel).is_file()
        results.append((f"antigravity file ({rel})", exists, "present" if exists else missing_msg))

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
        ("deny git push --force", "git push --force origin phase-4"),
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
    return results


def _route_preview(root: Path, step_id: str) -> tuple[str, str]:
    tasks_file = root / "docs" / "TASKS.md"
    pick_mod = _load_module("vibechem_mock_pick_model", root / "scripts" / "pick_model.py")
    if not tasks_file.is_file() or pick_mod is None:
        return "unavailable on this branch", "unavailable on this branch"
    tasks_text = tasks_file.read_text(encoding="utf-8")
    block = pick_mod.step_block(tasks_text, step_id)
    if block is None:
        return f"unknown step ({step_id})", f"unknown step ({step_id})"
    base = pick_mod.pick(*block)
    if hasattr(pick_mod, "pick_for_platform"):
        return str(pick_mod.pick_for_platform(base, "claude")), str(
            pick_mod.pick_for_platform(base, "antigravity")
        )
    return str(base), "unavailable on this branch"


def format_report(
    root: Path,
    branch: str,
    claude_pct: float | None,
    agy_pct: float | None,
    platform: str,
    step_id: str,
    decision: dict[str, str],
    checks: list[tuple[str, bool, str]],
) -> str:
    """Format the /mock-test diagnostic output."""
    c_str = "unknown" if claude_pct is None else f"{claude_pct:g}%"
    a_str = "unknown" if agy_pct is None else f"{agy_pct:g}%"
    c_model, a_model = _route_preview(root, step_id)
    lines = [
        "=== VibeChem /mock-test ===",
        f"Branch: {branch}",
        f"Usage: Claude {c_str} · Antigravity {a_str} (threshold: {QUOTA_LIMIT:.0f}%)",
        f"Platform running check: {platform}",
        f"Plan decision: {decision['mode']}",
        f"Active platform: {decision['active_platform']}",
        f"Reason: {decision['reason']}",
        f"Action: {decision['switch_action']}",
        f"Model routing preview ({step_id}): Claude={c_model} · Antigravity={a_model}",
        "Guardrail self-checks:",
    ]
    for name, ok, detail in checks:
        status = "PASS" if ok else "FAIL"
        lines.append(f"  [{status}] {name}: {detail}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, io.TextIOWrapper):
            stream.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="Dry-run VibeChem quota router and gate hooks.")
    parser.add_argument("--claude", required=True, help="Claude weekly usage %% (0-100 or unknown)")
    parser.add_argument(
        "--agy", required=True, help="Antigravity weekly usage %% (0-100 or unknown)"
    )
    parser.add_argument("--platform", choices=("claude", "antigravity"), default="claude")
    parser.add_argument("--step", default="T4.07", help="Step ID for model routing preview")
    parser.add_argument("--root", help="Optional repository root path (auto-detected from cwd)")
    args = parser.parse_args(argv)

    try:
        claude_pct = parse_pct(args.claude)
        agy_pct = parse_pct(args.agy)
    except ValueError as exc:
        print(f"mock_test: {exc}", file=sys.stderr)
        return 2

    root = _detect_root(args.root)
    branch = _current_branch(root)
    decision = decide_plan(claude_pct, agy_pct, args.platform)
    checks = check_config_and_gates(root, branch)
    print(
        format_report(root, branch, claude_pct, agy_pct, args.platform, args.step, decision, checks)
    )
    return 0 if all(ok for _, ok, _ in checks) else 1


if __name__ == "__main__":
    raise SystemExit(main())
