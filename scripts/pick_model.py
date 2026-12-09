# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/pick_model.py
"""Pick the step-runner model, lane, and reviewer for a TASKS.md step (docs/rules/MODELS.md).

Usage::

    uv run python scripts/pick_model.py <step-id> [--after CI_RED|ESTIMATE|REF_FAIL|S1_BUG] [--platform claude|antigravity]
    uv run python scripts/pick_model.py <step-id> --info [--platform claude|antigravity]
    uv run python scripts/pick_model.py [step-id] --check-diff <base-ref>

Prints ``opus (rule <n>)`` or ``sonnet`` for ``claude``, or ``neon (opus-tier, rule <n>)``
or ``neon`` for ``antigravity``. With ``--info``, prints Model, Lane (70/30 split), Hard path,
and Reviewer. With ``--check-diff``, exits 3 if changed files (or step Files) touch
``HARD_PATHS`` so Claude stops and calls the Antigravity reviewer before merging.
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


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="pick the step-runner model, lane, and reviewer")
    parser.add_argument("step_id", nargs="?")
    parser.add_argument("--after", choices=(*ESCALATE, "S1_BUG"))
    parser.add_argument("--platform", choices=("claude", "antigravity"), default="claude")
    parser.add_argument("--info", action="store_true")
    parser.add_argument("--check-diff", metavar="BASE_REF")
    args = parser.parse_args(argv)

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
        print("step_id is required unless --check-diff is passed", file=sys.stderr)
        return 2

    block = step_block(TASKS.read_text(encoding="utf-8"), args.step_id)
    if block is None:
        print(f"step {args.step_id} not found in docs/TASKS.md", file=sys.stderr)
        return 2
    heading, files = block
    base_model = pick(heading, files, args.after)
    if args.info:
        lane = pick_lane(heading, files)
        hp_matches = list(dict.fromkeys(HARD_PATHS.findall(files)))
        is_hard = bool(hp_matches)
        if (
            lane == "antigravity"
            and args.platform == "antigravity"
            and HYDROGEN_PATHS.search(files)
            and not is_hard
        ):
            model = "hydrogen"
        else:
            model = pick_for_platform(base_model, args.platform)
        lane_label = "claude (70%)" if lane == "claude" else "antigravity (30%)"
        hard_label = f"yes ({', '.join(hp_matches)})" if is_hard else "no"
        print(f"Model: {model}")
        print(f"Lane: {lane_label}")
        print(f"Hard path: {hard_label}")
        print(f"Reviewer: {pick_reviewer(lane, heading, is_hard)}")
        return 0

    print(pick_for_platform(base_model, args.platform))
    return 0


if __name__ == "__main__":
    sys.exit(main())
