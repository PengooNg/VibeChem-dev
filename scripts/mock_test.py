# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/mock_test.py
"""Dry-run VibeChem's >90% quota router, plan decision, and PreToolUse gates.

Usage::

    uv run python scripts/mock_test.py --claude 45 --agy 30 [--platform claude|antigravity] [--step T4.07]

Read-only: modifies no repository files and executes no destructive git/GitHub calls.
"""

from __future__ import annotations

import argparse
import io
import json
import sys
from pathlib import Path
from typing import Any, cast

ROOT = Path(__file__).resolve().parents[1]
for _extra in (ROOT / "scripts", ROOT / ".claude" / "hooks", ROOT / ".agents" / "hooks"):
    _extra_str = str(_extra)
    if _extra_str not in sys.path:
        sys.path.insert(0, _extra_str)

import quiet_tests

import agy_gate
import permission_gate
import pick_model

QUOTA_LIMIT = 90.0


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
        "mode": "Normal",
        "active_platform": "claude (write) + antigravity (read-only review)",
        "reason": f"both platforms < {QUOTA_LIMIT:.0f}% weekly quota",
        "switch_action": "Proceed: Claude writes/merges; Antigravity reviews read-only",
    }


def _fake_branch() -> str:
    return "t4-07-inspector"


def _fake_remote_has(_name: str) -> bool:
    return False


def _fake_ctx(root: Path) -> dict[str, Any]:
    project = root.as_posix()
    home = "c:/users/mock"
    return {
        "home": home,
        "cwd": project,
        "roots": permission_gate.roots(project, home, f"{home}/appdata/local/temp"),
        "branch": _fake_branch,
        "remote_has": _fake_remote_has,
    }


def check_config_and_gates(root: Path = ROOT) -> list[tuple[str, bool, str]]:
    """Verify dual-platform config files and in-process Claude/Antigravity PreToolUse gates."""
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
        results.append(("claude settings (.claude/settings.json)", False, "missing file"))

    for rel in ("AGENTS.md", ".agents/skills.json", ".agents/hooks.json"):
        exists = (root / rel).is_file()
        results.append((f"antigravity file ({rel})", exists, "present" if exists else "missing"))

    ctx = _fake_ctx(root)
    deny_cases = (
        ("deny git push --force", "git push --force origin phase-4"),
        ("deny git config --global (live probe)", "git config --global --get user.name"),
        ("deny gh pr merge", "gh pr merge 1"),
    )
    for label, cmd in deny_cases:
        c_dec = permission_gate.decide({"tool_name": "Bash", "tool_input": {"command": cmd}}, ctx)
        a_dec, _ = agy_gate.decide_agy(
            {"toolCall": {"name": "run_command", "args": {"CommandLine": cmd}}, "cwd": ctx["cwd"]},
            ctx,
            {},
        )
        ok = c_dec[0] == "deny" and a_dec[0] == "deny"
        results.append((f"gates {label}", ok, f"claude={c_dec[0]}, agy={a_dec[0]}"))

    rel_cmd = "gh pr comment 1 -R PengooNg/VibeChem --body test"
    rel_dec, _ = agy_gate.decide_agy(
        {"toolCall": {"name": "run_command", "args": {"CommandLine": rel_cmd}}, "cwd": ctx["cwd"]},
        ctx,
        {},
    )
    results.append(
        ("agy gate deny PengooNg/VibeChem write", rel_dec[0] == "deny", f"agy={rel_dec[0]}")
    )

    test_cmd = "uv run pytest scripts/tests -q"
    c_allow = permission_gate.decide(
        {"tool_name": "Bash", "tool_input": {"command": test_cmd}}, ctx
    )
    c_wrap = quiet_tests.wrap(test_cmd)
    a_allow, a_ovw = agy_gate.decide_agy(
        {"toolCall": {"name": "run_command", "args": {"CommandLine": test_cmd}}, "cwd": ctx["cwd"]},
        ctx,
        {},
    )
    wrap_ok = (
        c_allow[0] == "allow"
        and c_wrap is not None
        and a_allow[0] == "allow"
        and a_ovw == {"CommandLine": c_wrap}
    )
    results.append(
        (
            "gates allow + wrap pytest",
            wrap_ok,
            f"claude={c_allow[0]}, agy={a_allow[0]}, wrapped={a_ovw is not None}",
        )
    )
    return results


def _route_preview(step_id: str) -> tuple[str, str]:
    tasks_text = (ROOT / "docs" / "TASKS.md").read_text(encoding="utf-8")
    block = pick_model.step_block(tasks_text, step_id)
    if block is None:
        return f"unknown step ({step_id})", f"unknown step ({step_id})"
    base = pick_model.pick(*block)
    return pick_model.pick_for_platform(base, "claude"), pick_model.pick_for_platform(
        base, "antigravity"
    )


def format_report(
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
    c_model, a_model = _route_preview(step_id)
    lines = [
        "=== VibeChem /mock-test ===",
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
    parser.add_argument("--agy", required=True, help="Antigravity weekly usage %% (0-100 or unknown)")
    parser.add_argument("--platform", choices=("claude", "antigravity"), default="claude")
    parser.add_argument("--step", default="T4.07", help="Step ID for model routing preview")
    args = parser.parse_args(argv)

    try:
        claude_pct = parse_pct(args.claude)
        agy_pct = parse_pct(args.agy)
    except ValueError as exc:
        print(f"mock_test: {exc}", file=sys.stderr)
        return 2

    decision = decide_plan(claude_pct, agy_pct, args.platform)
    checks = check_config_and_gates(ROOT)
    print(format_report(claude_pct, agy_pct, args.platform, args.step, decision, checks))
    return 0 if all(ok for _, ok, _ in checks) else 1


if __name__ == "__main__":
    raise SystemExit(main())
