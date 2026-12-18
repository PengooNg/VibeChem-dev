# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/pick_model.py
"""Pick Master tier, OpenCode worker, lane, and reviewer for a TASKS.md step.

Usage::

    uv run python scripts/pick_model.py <step-id> [--after CI_RED|ESTIMATE|REF_FAIL|S1_BUG] [--platform claude|antigravity] [--contingency]
    uv run python scripts/pick_model.py <step-id> --info [--platform claude|antigravity] [--contingency]
    uv run python scripts/pick_model.py [step-id] --check-diff <base-ref>
    uv run python scripts/pick_model.py --next <phase> [--lane claude|antigravity|any] [--exclude IDs] [--platform claude|antigravity] [--contingency]
    uv run python scripts/pick_model.py --check-workspace --platform claude|antigravity --phase <N> [--contingency]

Master selection:
    Claude thread: ``sonnet`` default, ``opus (rule <n>)`` only for truly hard steps.
    Antigravity thread: ``neon`` default, ``neon (high, rule <n>)`` for truly hard steps.
    With ``--contingency`` (or ``--contingency-a``): returns ``current-thread (contingency bypass)``.

Worker selection (OpenCode Go, shared-meter Option A):
    ``opencode-go/deepseek-v4.1-flash`` (1x baseline, $100 divisor — default for standard backend, non-👁 UI wiring, Learn/i18n, plus unit tests/i18n/Playwright e2e scaffolding & debugging),
    ``opencode-go/mimo-v2.6-pro`` (13x Flash, $15 divisor, 8x cache — primary 👁 UI/plots/canvas visual component & CSS worker, Phase 7 responsive passes, and 1x non-👁 UI escalation),
    ``opencode-go/deepseek-v4-pro`` (29x Flash, $15 divisor — surgical core checkpoints on HARD_PATHS/⚑opus/Size L and 1x backend escalation via ``--after``),
    ``opencode-go/minimax-m4`` (46x Flash, $15 divisor — 1x capped visual/UX escalation only on 👁 steps via ``--after``).
    Retired from default routing (unified meter): ``kimi-k3.1-pro`` (38x), ``qwen4-max`` (74x), ``glm-5.4`` (133x).
    Masters may run solo without config changes whenever OpenCode reaches its limit or Quan asks.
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

# Rule 2: truly hard core/native/compiler/leakage/transfer paths only.
HARD_PATHS = re.compile(
    r"packages/native/|vibechem_native/"
    r"|vibechem_engine/(?:scheduler|executor|compiler|cache)/"
    r"|vibechem_core/blocks/transfer/"
)
# Lane B (Antigravity preferred): standalone UI/plots/jobs/learn/i18n/research work.
LANE_B_PATHS = re.compile(
    r"app/renderer/src/(?:plots|jobs|learn|i18n)/"
    r"|app/scripts/|app/package\.json|docs/research/"
)
HYDROGEN_PATHS = re.compile(r"app/renderer/src/i18n/|app/scripts/")
LEARN_PATHS = re.compile(r"app/renderer/src/(?:learn|i18n)/|app/scripts/")
APP_CODE_PATHS = re.compile(r"app/(?:renderer/src/(?!canvas/glyphs|i18n|learn)|main/|e2e/)")
GLYPH_I18N_STUB = re.compile(r"`?app/renderer/src/`?\s*\(glyphs,\s*i18n\)")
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
    """Select the base Master tier (``opus (rule <n>)`` or ``sonnet``)."""
    if re.search(r"Size L\b", heading) or "⚑opus" in heading:
        return "opus (rule 1)"
    if HARD_PATHS.search(files):
        return "opus (rule 2)"
    if re.search(r"\bgate\b", heading, re.IGNORECASE) or after == "S1_BUG":
        return "opus (rule 3)"
    if after in ESCALATE:
        return "opus (rule 4)"
    return "sonnet"


def pick_for_platform(result: str, platform: str = "claude", *, contingency: bool = False) -> str:
    """Map a base Master tier to the requested platform's Master label."""
    if contingency:
        return "current-thread (contingency bypass)"
    if platform == "antigravity":
        if result.startswith("opus ("):
            return result.replace("opus (", "neon (high, ", 1)
        if result == "opus":
            return "neon (high)"
        return "neon"
    return result


def pick_worker(
    heading: str, files: str, *, is_hard: bool = False, after: str | None = None
) -> str:
    """Select the OpenCode Go execution worker for a TASKS.md step."""
    if re.search(r"\bgate\b", heading, re.IGNORECASE) or (
        "docs/research/" in files and "packages/" not in files and "app/" not in files
    ):
        return "none (master + hydrogen audit)"

    non_glyph_files = GLYPH_I18N_STUB.sub("", files)
    has_pkg = bool(re.search(r"(?<![/\w-])(?:packages|scripts)/|vibechem_", files))
    has_ui = ("👁" in heading) or bool(APP_CODE_PATHS.search(non_glyph_files))

    if (
        LEARN_PATHS.search(files)
        and not has_pkg
        and "👁" not in heading
        and not APP_CODE_PATHS.search(non_glyph_files)
    ):
        return "opencode-go/deepseek-v4.1-flash"

    escalated = after in (*ESCALATE, "S1_BUG")
    hard_backend = (
        is_hard or escalated or bool(re.search(r"Size L\b", heading)) or "⚑opus" in heading
    )
    backend_worker = (
        "opencode-go/deepseek-v4-pro" if hard_backend else "opencode-go/deepseek-v4.1-flash"
    )
    if "👁" in heading:
        ui_worker = "opencode-go/minimax-m4" if escalated else "opencode-go/mimo-v2.6-pro"
    else:
        ui_worker = "opencode-go/mimo-v2.6-pro" if escalated else "opencode-go/deepseek-v4.1-flash"

    if has_pkg and has_ui:
        if backend_worker == ui_worker:
            return backend_worker
        return f"{backend_worker} (backend) + {ui_worker} (UI)"
    if has_ui or ("app/" in non_glyph_files and not has_pkg):
        return ui_worker
    return backend_worker


def hard_paths_in(paths: Sequence[str]) -> list[str]:
    """Return deduplicated paths from ``paths`` that match ``HARD_PATHS``."""
    return list(dict.fromkeys(p for p in paths if HARD_PATHS.search(p)))


def pick_lane(heading: str, files: str) -> str:
    """Assign preferred lane ``claude`` (backend/hard/mixed) or ``antigravity`` (UI/learn/docs)."""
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
    """Return the Master review tier (Worker author != Master reviewer)."""
    _ = lane
    if (
        is_hard_path
        or "🔒" in heading
        or re.search(r"\bgate\b", heading, re.IGNORECASE)
        or "⚑opus" in heading
    ):
        return "master R2 (ponytail-review + silent-failure-hunter + mle/security)"
    if "👁" in heading:
        return "master R2 (ponytail-review + /audit-ui full) + hydrogen (4-theme x 3-locale visual audit)"
    return "master R1 (ponytail-review + silent-failure-hunter)"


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
    tasks: str,
    phase: int,
    lane: str = "any",
    exclude: Sequence[str] = (),
    *,
    prefer_lane: str | None = None,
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
    ready: list[tuple[str, str, str]] = []
    for sid, heading, files in candidates:
        if sid in excluded:
            continue
        if any(dep not in ticked for dep in step_dependencies(heading)):
            continue
        if lane != "any" and pick_lane(heading, files) != lane:
            continue
        ready.append((sid, heading, files))

    if not ready:
        return None, False
    if lane == "any" and prefer_lane in {"claude", "antigravity"}:
        for sid, heading, files in ready:
            if pick_lane(heading, files) == prefer_lane:
                return sid, is_gate_phase
    return ready[0][0], is_gate_phase


def check_workspace(
    cwd: Path,
    branch: str,
    dirty: bool,
    platform: str,
    phase: int,
    *,
    contingency: bool = False,
    contingency_a: bool = False,
) -> list[str]:
    """Return mismatch errors for folder, branch, and cleanliness (empty = OK)."""
    bypass = contingency or contingency_a
    issues: list[str] = []
    folder = cwd.name.lower()
    if not bypass:
        if platform == "claude" and folder != "vibechem":
            issues.append(
                f"WRONG WORKTREE: Claude must run in folder 'vibechem', not '{cwd.name}'."
            )
        elif platform == "antigravity" and folder != "vibechem-agy":
            issues.append(
                f"WRONG WORKTREE: Antigravity must run in 'vibechem-agy', not '{cwd.name}'. "
                f"Run: git worktree add --detach C:\\dev\\vibechem-agy origin/phase-{phase}"
            )

    allowed_exact = {f"phase-{phase}", "agy-lane"}
    allowed_prefixes = (f"t{phase}-", "bug-", "sync/", "docs/")
    if branch == "":
        if not (folder == "vibechem-agy" or bypass):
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
    contingency: bool = False,
    step_line: str | None = None,
) -> None:
    base_model = pick(heading, files, after)
    lane = pick_lane(heading, files)
    hp_matches = list(dict.fromkeys(HARD_PATHS.findall(files)))
    is_hard = bool(hp_matches)
    non_glyph_files = GLYPH_I18N_STUB.sub("", files)
    is_pure_hydrogen = bool(
        HYDROGEN_PATHS.search(files)
        and "👁" not in heading
        and not APP_CODE_PATHS.search(non_glyph_files)
    )
    if (
        not contingency
        and lane == "antigravity"
        and platform == "antigravity"
        and is_pure_hydrogen
        and not is_hard
    ):
        master = "hydrogen"
    else:
        master = pick_for_platform(base_model, platform, contingency=contingency)
    worker = pick_worker(heading, files, is_hard=is_hard, after=after)
    lane_label = "claude (backend/core/hard)" if lane == "claude" else "antigravity (UI/learn)"
    hard_label = f"yes ({', '.join(hp_matches)})" if is_hard else "no"
    if step_line is not None:
        print(step_line)
    print(f"Master: {master}")
    print(f"Worker: {worker}")
    print(f"Lane: {lane_label}")
    print(f"Hard path: {hard_label}")
    print(f"Reviewer: {pick_reviewer(lane, heading, is_hard)}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="pick Master tier, OpenCode worker, lane, and reviewer"
    )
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
    parser.add_argument("--contingency", action="store_true")
    parser.add_argument("--contingency-a", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    contingency = bool(args.contingency or args.contingency_a)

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
            contingency=contingency,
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
        prefer_lane = None if (contingency or args.lane != "any") else args.platform
        sid, is_gate = next_step(
            tasks, args.next, lane=args.lane, exclude=exclude, prefer_lane=prefer_lane
        )
        if sid is None:
            print(f"NEXT: none (no ready {args.lane} steps in phase-{args.next})")
            return 0
        block = step_block(tasks, sid)
        assert block is not None
        heading, files = block
        step_line = f"Step: {sid} (GATE)" if is_gate else f"Step: {sid}"
        _print_step_info(
            heading,
            files,
            after=args.after,
            platform=args.platform,
            contingency=contingency,
            step_line=step_line,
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
            print("Review tier: R2 (master audit; no separate AGY stop)")
            return 0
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
        _print_step_info(
            heading, files, after=args.after, platform=args.platform, contingency=contingency
        )
        return 0

    print(
        pick_for_platform(pick(heading, files, args.after), args.platform, contingency=contingency)
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
