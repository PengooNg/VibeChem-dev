# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/pick_model.py
"""Pick the step-runner model, lane, and reviewer for a TASKS.md step (docs/rules/MODELS.md).

Usage::

    uv run python scripts/pick_model.py <step-id> [--after CI_RED|ESTIMATE|REF_FAIL|S1_BUG] [--platform claude|antigravity]
    uv run python scripts/pick_model.py <step-id> --info [--platform claude|antigravity]
    uv run python scripts/pick_model.py [step-id] --check-diff <base-ref>
    uv run python scripts/pick_model.py --next <phase> [--lane claude|antigravity|any] [--exclude IDs] [--platform claude|antigravity]
    uv run python scripts/pick_model.py --check-workspace --platform claude|antigravity --phase <N> [--contingency-a]

Prints ``opus (rule <n>)`` or ``sonnet`` for ``claude``, or ``neon (opus-tier, rule <n>)``
or ``neon`` for ``antigravity``. With ``--info``, prints Model, Lane (70/30 split), Hard path,
and Reviewer. With ``--check-diff``, exits 3 if changed files (or step Files) touch
``HARD_PATHS`` so Claude stops and calls the Antigravity reviewer before merging.
With ``--next``, picks the next ready unticked step for the requested lane.
With ``--check-workspace``, exits 4 if the current folder/branch/worktree is wrong.
Exit code 2 on missing step/input or git error.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from collections.abc import Sequence
from pathlib import Path

TASKS = Path(__file__).resolve().parents[1] / "docs" / "TASKS.md"
ESCALATE = ("CI_RED", "ESTIMATE", "REF_FAIL")
# Rule 2: hard areas. TASKS.md "Files" lines use short paths (`vibechem_engine/scheduler/`).
HARD_PATHS = re.compile(
    r"packages/native/|vibechem_native/"
    r"|vibechem_engine/(?:scheduler|executor|compiler|cache)/"
    r"|vibechem_core/blocks/(?:validate|split|select|transfer)/"
    r"|vibechem_core/metrics\.py|METHODS\.md"
)
# Lane B (Antigravity ~30%): standalone non-hard UI/plots/jobs/learn/i18n/docs work.
LANE_B_PATHS = re.compile(
    r"app/renderer/src/(?:plots|jobs|learn|i18n)/"
    r"|app/scripts/|app/package\.json|docs/research/"
)
HYDROGEN_PATHS = re.compile(r"app/renderer/src/i18n/|app/scripts/")
STATUS_ROW = re.compile(r"\[(x|X| )\]\s+(T(\d+)\.\d+[a-z]?)\b")


def step_block(tasks: str, step_id: str) -> tuple[str, str] | None:
    """(heading, Files line) of the step, or None if it is not in TASKS.md."""
    m = re.search(rf"^### {re.escape(step_id)} ·.*$", tasks, re.MULTILINE)
    if m is None:
        return None
    rest = tasks[m.end() :]
    end = re.search(r"^#{2,3} ", rest, re.MULTILINE)
    body = rest[: end.start()] if end else rest
    files = re.search(r"^- \*\*Files:\*\*(.*)$", body, re.MULTILINE)
    return m.group(0), files.group(1) if files else ""


def pick(heading: str, files: str, after: str | None = None) -> str:
    if re.search(r"Size L\b", heading) or "⚑opus" in heading:
        return "opus (rule 1)"
    if HARD_PATHS.search(files):
        return "opus (rule 2)"
    if re.search(r"\bgate\b", heading, re.IGNORECASE) or after == "S1_BUG":
        return "opus (rule 3)"
    if after in ESCALATE:
        return "opus (rule 4)"
    return "sonnet"


def pick_for_platform(result: str, platform: str = "claude") -> str:
    """Map a base model choice to the requested platform's model label."""
    if platform == "antigravity":
        if result.startswith("opus ("):
            return result.replace("opus (", "neon (opus-tier, ", 1)
        if result == "opus":
            return "neon (opus-tier)"
        return "neon"
    return result


def hard_paths_in(paths: Sequence[str]) -> list[str]:
    """Return deduplicated paths from ``paths`` that match ``HARD_PATHS``."""
    return list(dict.fromkeys(p for p in paths if HARD_PATHS.search(p)))


def pick_lane(heading: str, files: str) -> str:
    """Assign a step to ``claude`` (~70%) or ``antigravity`` (~30%)."""
    if (
        HARD_PATHS.search(files)
        or re.search(r"Size L\b", heading)
        or "⚑opus" in heading
        or re.search(r"\bgate\b", heading, re.IGNORECASE)
        or "🔒" in heading
    ):
        return "claude"
    if LANE_B_PATHS.search(files) and "packages/" not in files:
        return "antigravity"
    return "claude"


def pick_reviewer(lane: str, heading: str, is_hard_path: bool) -> str:
    """Return the independent reviewer assignment for a step."""
    if lane == "claude":
        if is_hard_path:
            return "antigravity Neon (High) — CALL AGY REVIEWER BEFORE MERGE"
        if "👁" in heading or "🔒" in heading:
            return "antigravity Neon + Hydrogen"
        return "antigravity Neon (optional)"
    return "claude Sonnet (ponytail-review + silent-failure-hunter)"


def diff_files(base_ref: str) -> list[str]:
    """Return paths changed between ``base_ref`` and ``HEAD``."""
    proc = subprocess.run(
        ["git", "diff", "--name-only", f"{base_ref}...HEAD"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or f"git diff failed ({proc.returncode})")
    return [line.strip() for line in proc.stdout.splitlines() if line.strip()]


def parse_status_overview(tasks: str) -> tuple[set[str], list[tuple[str, int, bool]]]:
    """Parse ``[x]``/``[ ]`` rows from ``TASKS.md`` status overview (or full text)."""
    overview = re.search(r"^## Status overview\b.*?(?=^## |\Z)", tasks, re.MULTILINE | re.DOTALL)
    region = overview.group(0) if overview else tasks
    ticked: set[str] = set()
    rows: list[tuple[str, int, bool]] = []
    for m in STATUS_ROW.finditer(region):
        is_ticked = m.group(1).lower() == "x"
        step_id = m.group(2)
        phase_num = int(m.group(3))
        if is_ticked:
            ticked.add(step_id)
        rows.append((step_id, phase_num, is_ticked))
    return ticked, rows


def step_dependencies(heading: str) -> list[str]:
    """Extract dependency step IDs after ``depends`` in a TASKS.md step heading."""
    m = re.search(r"\bdepends\s+([^·\n]+)", heading)
    if m is None:
        return []
    return re.findall(r"\bT\d+\.\d+[a-z]?\b", m.group(1))


def next_step(
    tasks: str, phase: int, lane: str = "any", exclude: Sequence[str] = ()
) -> tuple[str | None, bool]:
    """Return ``(step_id, is_gate)`` for the next ready unticked step in ``phase``."""
    ticked, rows = parse_status_overview(tasks)
    excluded = {item.strip() for item in exclude if item.strip()}
    non_gates: list[tuple[str, str, str]] = []
    gates: list[tuple[str, str, str]] = []
    for sid, p_num, done in rows:
        if p_num != phase or done:
            continue
        block = step_block(tasks, sid)
        if block is None:
            continue
        heading, files = block
        target = gates if re.search(r"\bgate\b", heading, re.IGNORECASE) else non_gates
        target.append((sid, heading, files))

    candidates = non_gates if non_gates else gates
    is_gate_phase = not non_gates
    for sid, heading, files in candidates:
        if sid in excluded:
            continue
        if any(dep not in ticked for dep in step_dependencies(heading)):
            continue
        if lane != "any" and pick_lane(heading, files) != lane:
            continue
        return sid, is_gate_phase
    return None, False


def check_workspace(
    cwd: Path,
    branch: str,
    dirty: bool,
    platform: str,
    phase: int,
    *,
    contingency_a: bool = False,
) -> list[str]:
    """Return mismatch errors for folder, branch, and cleanliness (empty = OK)."""
    issues: list[str] = []
    folder = cwd.name.lower()
    if platform == "claude" and folder != "vibechem":
        issues.append(f"WRONG WORKTREE: Claude must run in folder 'vibechem', not '{cwd.name}'.")
    elif platform == "antigravity" and not contingency_a and folder != "vibechem-agy":
        issues.append(
            f"WRONG WORKTREE: Antigravity Lane B must run in 'vibechem-agy', not '{cwd.name}'. "
            f"Run: git worktree add --detach C:\\dev\\vibechem-agy origin/phase-{phase}"
        )

    allowed_exact = {f"phase-{phase}", "agy-lane"}
    allowed_prefixes = (f"t{phase}-", "bug-", "sync/", "docs/")
    if branch == "":
        if not (platform == "antigravity" and folder == "vibechem-agy"):
            issues.append(
                "WRONG BRANCH: detached HEAD is not allowed here; switch to your phase or step branch."
            )
    elif branch in ("main", "master") or (
        re.fullmatch(r"phase-\d+", branch) and branch != f"phase-{phase}"
    ):
        issues.append(
            f"WRONG BRANCH: on '{branch}', expected phase-{phase} or a phase-{phase} step branch."
        )
    elif branch not in allowed_exact and not branch.startswith(allowed_prefixes):
        issues.append(f"WRONG BRANCH: unexpected branch '{branch}' for phase-{phase}.")

    if dirty and branch in ("", f"phase-{phase}", "agy-lane"):
        issues.append(
            "DIRTY WORKTREE: uncommitted changes present; commit or stash before starting a step."
        )
    return issues


def git_workspace_state(cwd: Path) -> tuple[str, bool]:
    """Return ``(current_branch, is_dirty)`` for ``cwd``."""
    b_proc = subprocess.run(
        ["git", "branch", "--show-current"],
        cwd=cwd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if b_proc.returncode != 0:
        raise RuntimeError(b_proc.stderr.strip() or f"git branch failed ({b_proc.returncode})")
    s_proc = subprocess.run(
        ["git", "status", "--porcelain"],
        cwd=cwd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    if s_proc.returncode != 0:
        raise RuntimeError(s_proc.stderr.strip() or f"git status failed ({s_proc.returncode})")
    return b_proc.stdout.strip(), bool(s_proc.stdout.strip())


def _print_step_info(
    heading: str,
    files: str,
    *,
    after: str | None,
    platform: str,
    step_line: str | None = None,
) -> None:
    base_model = pick(heading, files, after)
    lane = pick_lane(heading, files)
    hp_matches = list(dict.fromkeys(HARD_PATHS.findall(files)))
    is_hard = bool(hp_matches)
    if (
        lane == "antigravity"
        and platform == "antigravity"
        and HYDROGEN_PATHS.search(files)
        and not is_hard
    ):
        model = "hydrogen"
    else:
        model = pick_for_platform(base_model, platform)
    lane_label = "claude (70%)" if lane == "claude" else "antigravity (30%)"
    hard_label = f"yes ({', '.join(hp_matches)})" if is_hard else "no"
    if step_line is not None:
        print(step_line)
    print(f"Model: {model}")
    print(f"Lane: {lane_label}")
    print(f"Hard path: {hard_label}")
    print(f"Reviewer: {pick_reviewer(lane, heading, is_hard)}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="pick the step-runner model, lane, and reviewer")
    parser.add_argument("step_id", nargs="?")
    parser.add_argument("--after", choices=(*ESCALATE, "S1_BUG"))
    parser.add_argument("--platform", choices=("claude", "antigravity"), default="claude")
    parser.add_argument("--info", action="store_true")
    parser.add_argument("--check-diff", metavar="BASE_REF")
    parser.add_argument("--next", type=int, metavar="PHASE")
    parser.add_argument("--lane", choices=("claude", "antigravity", "any"), default="any")
    parser.add_argument("--exclude", default="")
    parser.add_argument("--check-workspace", action="store_true")
    parser.add_argument("--phase", type=int)
    parser.add_argument("--contingency-a", action="store_true")
    args = parser.parse_args(argv)

    if args.check_workspace:
        if args.phase is None:
            print("--phase is required with --check-workspace", file=sys.stderr)
            return 2
        cwd = Path.cwd()
        try:
            branch, dirty = git_workspace_state(cwd)
        except RuntimeError as err:
            print(f"workspace check failed: {err}", file=sys.stderr)
            return 2
        issues = check_workspace(
            cwd,
            branch,
            dirty,
            args.platform,
            args.phase,
            contingency_a=args.contingency_a,
        )
        if issues:
            print("STOP: WRONG WORKTREE / BRANCH")
            for issue in issues:
                print(f"- {issue}")
            return 4
        print(f"WORKSPACE: OK ({cwd.name}, branch {branch or 'detached'})")
        return 0

    if args.next is not None:
        tasks = TASKS.read_text(encoding="utf-8")
        exclude = [item.strip() for item in args.exclude.split(",") if item.strip()]
        sid, is_gate = next_step(tasks, args.next, lane=args.lane, exclude=exclude)
        if sid is None:
            print(f"NEXT: none (no ready {args.lane} steps in phase-{args.next})")
            return 0
        block = step_block(tasks, sid)
        assert block is not None
        heading, files = block
        step_line = f"Step: {sid} (GATE)" if is_gate else f"Step: {sid}"
        _print_step_info(
            heading, files, after=args.after, platform=args.platform, step_line=step_line
        )
        return 0

    if args.check_diff is not None:
        try:
            changed = diff_files(args.check_diff)
        except RuntimeError as err:
            print(f"diff check failed: {err}", file=sys.stderr)
            return 2
        matches = hard_paths_in(changed)
        if args.step_id is not None:
            block = step_block(TASKS.read_text(encoding="utf-8"), args.step_id)
            if block is None:
                print(f"step {args.step_id} not found in docs/TASKS.md", file=sys.stderr)
                return 2
            matches = list(dict.fromkeys([*matches, *HARD_PATHS.findall(block[1])]))
        if matches:
            print(f"HARD_PATH: yes ({', '.join(matches)})")
            print(
                "CALL AGY REVIEWER: Run Antigravity Gemini 4 Neon (High) "
                "/review-pr #<pr> before merging (stop HUMAN_STEP)."
            )
            return 3
        print("HARD_PATH: no")
        return 0

    if args.step_id is None:
        print(
            "step_id is required unless --check-diff, --next, or --check-workspace is passed",
            file=sys.stderr,
        )
        return 2

    block = step_block(TASKS.read_text(encoding="utf-8"), args.step_id)
    if block is None:
        print(f"step {args.step_id} not found in docs/TASKS.md", file=sys.stderr)
        return 2
    heading, files = block
    if args.info:
        _print_step_info(heading, files, after=args.after, platform=args.platform)
        return 0

    print(pick_for_platform(pick(heading, files, args.after), args.platform))
    return 0


if __name__ == "__main__":
    sys.exit(main())
