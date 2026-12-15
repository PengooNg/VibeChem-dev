# SPDX-License-Identifier: GPL-3.0-or-later
# .agents/hooks/agy_gate.py
"""Antigravity PreToolUse hook: mirror scripts/permission_gate.py and quiet_tests.py.

Reads Antigravity's camelCase PreToolUse JSON on stdin, enforces the VibeChem
realm, release-repo guards, protected-file guards, optional VIBECHEM_AGY_MODE=readonly,
and wraps allowed test/check commands through .claude/hooks/run_quiet.py.
Fail-closed on any unexpected error. Standard library only (plus repo gate modules).
"""

from __future__ import annotations

import json
import os
import re
import sys
from collections.abc import Mapping
from pathlib import Path, PurePosixPath
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
for _extra in (ROOT / "scripts", ROOT / ".claude" / "hooks"):
    _extra_str = str(_extra)
    if _extra_str not in sys.path:
        sys.path.insert(0, _extra_str)

import quiet_tests

import permission_gate

Decision = tuple[str, str]

READ_TOOLS = frozenset({"read_file", "view_file", "list_dir", "find_by_name", "grep_search"})
WRITE_TOOLS = frozenset(
    {
        "write_file",
        "edit_file",
        "write_to_file",
        "replace_file_content",
        "multi_replace_file_content",
    }
)
MCP_TOOLS = frozenset({"call_mcp_tool", "list_resources", "read_resource"})
SAFE_AGENT_TOOLS = frozenset(
    {
        "update_focus",
        "update_steps",
        "ask_question",
        "enter_plan_mode",
        "exit_plan_mode",
        "send_message",
        "invoke_subagent",
        "define_subagent",
        "manage_subagents",
        "manage_task",
        "search_web",
        "search_marketplace",
        "list_plugin_accounts",
        "schedule",
        "swarm",
        "run_workflow",
        "orchestrator_capabilities",
        "delegate_task",
        "task_status",
        "task_cancel",
        "tool_search",
        "tool_call",
    }
)
ALLOWED_AGY_MCP_SERVERS = frozenset({"context7", "context7_context7", "t3-code"})
PROTECTED_REL_PATHS = (
    "/.claude/settings.json",
    "/.claude/settings.local.json",
    "/scripts/permission_gate.py",
    "/.agents/hooks.json",
    "/.agents/hooks/agy_gate.py",
)
AGY_PROTECTED_NAMES = ("hooks.json", "agy_gate.py")
RELEASE_REPO = "pengoong/vibechem"
RELEASE_GH_WRITES = frozenset({"comment", "close", "create", "edit", "merge", "review", "reopen"})
RELEASE_URL_RE = re.compile(r"pengoong/vibechem(?:\.git)?(?=$|[\s'\"/:])", re.IGNORECASE)


def _norm_repo(raw: str) -> str:
    s = raw.strip().strip("'\"").lower()
    for prefix in ("https://github.com/", "http://github.com/", "git@github.com:"):
        s = s.removeprefix(prefix)
    return s.removesuffix(".git").strip("/")


def _gh_repo_flag(args: list[str]) -> str | None:
    for i, arg in enumerate(args):
        if arg in {"-R", "--repo"} and i + 1 < len(args):
            return _norm_repo(args[i + 1])
        if arg.startswith("-R") and len(arg) > 2:
            return _norm_repo(arg[2:])
        if arg.startswith("--repo="):
            return _norm_repo(arg.split("=", 1)[1])
    return None


def _check_release_segment(tokens: list[str]) -> Decision | None:
    prog = permission_gate.program(tokens)
    args = tokens[1:]
    if prog == "git":
        sub, rest = permission_gate.git_subcommand(args)
        if sub == "tag":
            return ("deny", "git tag is Quan's action (release repo rule)")
        if sub == "remote" and rest[:1] in (["add"], ["set-url"]):
            return ("deny", "modifying git remotes is Quan's action")
        if sub == "push":
            joined = " ".join(rest)
            if "--tags" in rest or "refs/tags/" in joined or RELEASE_URL_RE.search(joined):
                return ("deny", "pushing tags or to PengooNg/VibeChem is Quan's action")
    if prog == "gh":
        pos = permission_gate.gh_positional(args)
        group, sub = [*pos, "", ""][:2]
        if group == "repo" and sub in {"create", "clone"}:
            return ("deny", "gh repo create/clone is outside the VibeChem dev workflow")
        if group == "release" and sub in {"create", "edit", "upload", "delete", "delete-asset"}:
            return ("deny", "gh release changes are Quan's action")
        if group == "workflow":
            return ("deny", "gh workflow commands are Quan's action")
        repo = _gh_repo_flag(args)
        if repo == RELEASE_REPO and sub in RELEASE_GH_WRITES:
            return ("deny", "writing to PengooNg/VibeChem (release repo) is Quan's action")
    return None


def _writes_agy_protected(command: str) -> bool:
    if any(p in t for t in permission_gate.REDIRECT.findall(command) for p in AGY_PROTECTED_NAMES):
        return True
    for segment in permission_gate.SEGMENT_SPLIT.split(command):
        tokens = permission_gate.split_tokens(segment)
        if not tokens or not any(p in t for t in tokens[1:] for p in AGY_PROTECTED_NAMES):
            continue
        prog = permission_gate.program(tokens)
        in_place = prog in {"sed", "perl"} and any(
            t.startswith("-i") or t == "--in-place" for t in tokens[1:]
        )
        if (
            prog in permission_gate.WRITERS
            or in_place
            or (prog in {"python", "python3", "node"} and "-c" in tokens)
        ):
            return True
    return False


def _extract_paths(args: Mapping[str, Any], keys: tuple[str, ...]) -> list[str]:
    found: list[str] = []
    for key in keys:
        val = args.get(key)
        if isinstance(val, str) and val.strip():
            found.append(val.strip())
    return found


def _abs_norm(path: str, home: str, cwd: str) -> str:
    raw = path.strip().strip("'\"")
    if not permission_gate.is_absolute(raw):
        raw = f"{cwd}/{raw}"
    return permission_gate.norm(raw, home)


def _is_protected_file(abs_norm_path: str) -> bool:
    return any(abs_norm_path.endswith(suffix) for suffix in PROTECTED_REL_PATHS)


def _check_run_command(
    args: Mapping[str, Any], ctx: Mapping[str, Any]
) -> tuple[Decision, dict[str, Any] | None]:
    cmd = str(args.get("CommandLine") or args.get("command") or "")
    if _writes_agy_protected(cmd):
        return ("deny", "changing Antigravity hooks is Quan's action"), None
    for segment in permission_gate.SEGMENT_SPLIT.split(cmd):
        tokens = permission_gate.split_tokens(segment)
        if not tokens:
            continue
        rel_decision = _check_release_segment(tokens)
        if rel_decision is not None:
            return rel_decision, None
    decision: Decision = permission_gate.check_bash(cmd, ctx)
    if decision[0] == "deny":
        return decision, None
    wrapped = quiet_tests.wrap(cmd)
    if wrapped is not None:
        return decision, {"CommandLine": wrapped}
    return decision, None


def decide_agy(
    event: Mapping[str, Any],
    ctx: Mapping[str, Any],
    env: Mapping[str, str] | None = None,
) -> tuple[Decision, dict[str, Any] | None]:
    """Evaluate an Antigravity PreToolUse event and return ((decision, reason), overwrite)."""
    active_env = os.environ if env is None else env
    tool_call = event.get("toolCall")
    if not isinstance(tool_call, Mapping):
        return ("deny", "missing toolCall payload"), None
    tool = str(tool_call.get("name") or "")
    raw_args = tool_call.get("args")
    args: Mapping[str, Any] = raw_args if isinstance(raw_args, Mapping) else {}

    if tool == "run_command":
        return _check_run_command(args, ctx)

    if tool in READ_TOOLS:
        paths = _extract_paths(
            args,
            ("Path", "AbsolutePath", "DirectoryPath", "SearchPath", "SearchDirectory", "file_path", "path"),
        )
        if not paths:
            return ("deny", f"{tool} missing path argument"), None
        read_roots = [*ctx["roots"], permission_gate.norm(f"{ctx['home']}/.gemini", ctx["home"])]
        for p in paths:
            if permission_gate.is_env_file(PurePosixPath(p.replace("\\", "/")).name):
                return ("deny", ".env files are never read"), None
            if not permission_gate.inside(p, read_roots, ctx["home"], ctx["cwd"]):
                return ("deny", f"path outside the project: {p}"), None
        return permission_gate.ALLOW, None

    if tool in WRITE_TOOLS:
        paths = _extract_paths(args, ("Path", "TargetFile", "AbsolutePath", "file_path", "path"))
        if not paths:
            return ("deny", f"{tool} missing target path argument"), None
        brain_root = permission_gate.norm(f"{ctx['home']}/.gemini/antigravity/brain", ctx["home"])
        write_roots = [*ctx["roots"], brain_root]
        readonly_mode = active_env.get("VIBECHEM_AGY_MODE", "").strip().lower() == "readonly"
        for p in paths:
            name = PurePosixPath(p.replace("\\", "/")).name
            if permission_gate.is_env_file(name):
                return ("deny", ".env files are never written"), None
            if not permission_gate.inside(p, write_roots, ctx["home"], ctx["cwd"]):
                return ("deny", f"path outside the project: {p}"), None
            abs_p = _abs_norm(p, ctx["home"], ctx["cwd"])
            if _is_protected_file(abs_p):
                return ("deny", "changing Claude settings, permission gate, or Antigravity hooks is Quan's action"), None
            if readonly_mode and not (abs_p == brain_root or abs_p.startswith(brain_root + "/")):
                return ("deny", "VIBECHEM_AGY_MODE=readonly blocks repo writes"), None
        return permission_gate.ALLOW, None

    if tool in MCP_TOOLS:
        server = str(args.get("ServerName") or args.get("server") or "").strip().lower()
        if server in ALLOWED_AGY_MCP_SERVERS:
            return permission_gate.ALLOW, None
        return ("deny", f"MCP server '{server or 'unknown'}' is outside the VibeChem realm"), None

    if tool in SAFE_AGENT_TOOLS:
        return permission_gate.ALLOW, None

    return ("deny", f"unrecognized Antigravity tool '{tool}'"), None


def respond_agy(decision: Decision, overwrite: dict[str, Any] | None = None) -> str:
    payload: dict[str, Any] = {
        "decision": decision[0],
        "reason": f"VibeChem gate: {decision[1]}",
    }
    if overwrite is not None and decision[0] == "allow":
        payload["overwrite"] = overwrite
    return json.dumps(payload)


def main() -> int:
    overwrite: dict[str, Any] | None = None
    try:
        event = json.loads(sys.stdin.read() or "{}")
        if not isinstance(event, dict):
            raise TypeError("event payload must be a JSON object")
        ctx = permission_gate.make_context(event, os.environ)
        decision, overwrite = decide_agy(event, ctx, os.environ)
    except Exception as exc:  # noqa: BLE001 - fail closed on anything
        decision = ("deny", f"gate error ({type(exc).__name__}: {exc})")
        overwrite = None
    sys.stdout.write(respond_agy(decision, overwrite) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
