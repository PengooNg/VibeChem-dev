# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/check.py
"""Local quality check: format, lint, types, tests; prints the health summary.

Usage::

    uv run python scripts/check.py [--fast] [--only AREA] [--verbose]

``--fast`` skips tests marked ``slow``. ``--only`` limits the run to one area
(``core``, ``engine``, ``native``, ``app``, ``docs``); without it every area runs, plus the
tests of ``scripts/``. By default only the health summary (QA.md §4) and the
output of failed checks are printed; ``--verbose`` prints every command's output.
The full log is always written to ``reports/check.log``.

The ``app`` area runs the pnpm scripts ``lint`` (ESLint + Prettier), ``typecheck``
and ``test`` (Vitest) in ``app/``; their results join the same summary lines as
the Python checks. Missing ``pnpm`` or ``app/node_modules`` is a FAIL with a hint.

The ``docs`` area runs ``scripts/check_doc_refs.py`` (rule references resolve, no old
CLAUDE.md section numbers, CLAUDE.md length) as the ``doc refs`` line.

The ``native`` area checks the Python wrapper and tests of ``packages/native``; its
C++ extension is built by ``uv sync`` (the Catch2 tests run via CMake, see its README).

``boundaries`` runs import-linter with the contracts in ``pyproject.toml``
(TECH_STACK.md §3.1) whenever a Python area is checked; it always covers all packages.
``reference report`` renders ``reports/reference_report.md`` from the values recorded
by ``vibechem_core.testing.assert_reference`` during the pytest run and fails if any is
outside its tolerance. ``coverage`` is line coverage per package (pytest-cov JSON in
``reports/coverage.json``) and fails below the QA.md §3 thresholds.

``golden pipeline`` reruns ``packages/engine/tests/golden`` (QA.md §3) when the engine is
checked, so a changed node is named on its own summary line.

Checks that need tooling from later steps print ``SKIP`` with the step that adds
them; ``SKIP`` does not fail the run. A pytest run that collects no tests (exit 5)
is ``FAIL``, also when ``--fast`` deselects every test of an area. Exit codes: 0 all PASS/SKIP · 1 any FAIL.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
LOG_PATH = ROOT / "reports" / "check.log"
FAILURE_TAIL_LINES = 40
GOLDEN_TESTS = "packages/engine/tests/golden"
LEAKAGE_TESTS = "packages/engine/tests/leakage"
PYTEST_NO_TESTS_COLLECTED = 5  # pytest exit code: nothing collected or everything deselected

# Python source and test folders per area.
PYTHON_AREAS: dict[str, tuple[str, ...]] = {
    "core": ("packages/core/src", "packages/core/tests"),
    "engine": ("packages/engine/src", "packages/engine/tests"),
    "native": ("packages/native/python", "packages/native/tests"),
}
AREAS = (*PYTHON_AREAS, "app", "docs")
# Summary line -> pnpm script in app/package.json.
APP_SCRIPTS: tuple[tuple[str, str], ...] = (
    ("format/lint", "lint"),
    ("types", "typecheck"),
    ("tests", "test"),
)
SCRIPTS_PATHS = ("scripts",)
# import-linter with the contracts in pyproject.toml (TECH_STACK.md §3.1); it has no
# `python -m` entry point, so its CLI function is called directly.
LINT_IMPORTS = (
    sys.executable,
    "-c",
    "from importlinter.cli import lint_imports_command; lint_imports_command()",
    "--no-cache",
)

# Summary lines after "tests" whose tooling arrives in a later step.
LATER_CHECKS: tuple[tuple[str, str], ...] = ()
SUMMARY_ORDER = (
    "format/lint",
    "types",
    "boundaries",
    "tests",
    "reference report",
    "leakage suite",
    "golden pipeline",
    "coverage",
    "doc refs",
)

# Reference results: written by `vibechem_core.testing.assert_reference` to the file
# named by this variable (same name as REFERENCE_LOG_ENV there), rendered to the report.
REFERENCE_LOG_ENV = "VIBECHEM_REFERENCE_LOG"
REFERENCE_LOG = Path("reports") / "reference_results.jsonl"
REFERENCE_REPORT = Path("reports") / "reference_report.md"

# Line coverage per area: (package, source folder, minimum percent or None = report only).
# Thresholds from QA.md §3; app (renderer) coverage is not measured yet.
COVERAGE: dict[str, tuple[str, str, int | None]] = {
    "core": ("vibechem_core", "packages/core/src", 90),
    "engine": ("vibechem_engine", "packages/engine/src", 85),
    "native": ("vibechem_native", "packages/native/python", None),
}
COVERAGE_JSON = Path("reports") / "coverage.json"


@dataclass(frozen=True)
class CommandResult:
    """Return code and combined stdout/stderr of one command."""

    returncode: int
    output: str


@dataclass(frozen=True)
class SectionResult:
    """Outcome of one summary line."""

    name: str
    status: str  # "PASS", "FAIL" or "SKIP"
    detail: str = ""
    output: str = ""


Runner = Callable[[Sequence[str]], CommandResult]


def run_command(args: Sequence[str]) -> CommandResult:
    """Run ``args`` from the repository root and capture its output."""
    proc = subprocess.run(  # fixed tool commands, no shell
        list(args),
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    return CommandResult(proc.returncode, proc.stdout + proc.stderr)


def tool(*args: str) -> list[str]:
    """Command line for a Python tool installed in the current environment."""
    return [sys.executable, "-m", *args]


def summary_line(name: str, status: str, detail: str = "") -> str:
    """One aligned line of the health summary, e.g. ``types .............. PASS``."""
    line = f"{name} {'.' * (19 - len(name))} {status}"
    return f"{line}  {detail}" if detail else line


def parse_pytest_counts(output: str) -> str:
    """Return ``(N passed, M failed)`` from pytest's final summary line."""
    counts: dict[str, int] = {}
    for number, word in re.findall(r"(\d+) (passed|failed|errors?|deselected)\b", output):
        key = "errors" if word.startswith("error") else word
        counts[key] = counts.get(key, 0) + int(number)
    text = f"{counts.get('passed', 0)} passed, {counts.get('failed', 0)} failed"
    if counts.get("errors"):
        text += f", {counts['errors']} errors"
    return f"({text})"


def run_section(
    name: str, commands: Sequence[Sequence[str]], runner: Runner, detail: str = ""
) -> SectionResult:
    """Run commands in order; the section fails if any command fails."""
    outputs: list[str] = []
    failed = False
    for args in commands:
        result = runner(args)
        outputs.append(f"$ {' '.join(args)}\n{result.output}")
        failed = failed or result.returncode != 0
    return SectionResult(name, "FAIL" if failed else "PASS", detail, "\n".join(outputs))


def parse_vitest_counts(output: str) -> str:
    """Return ``(app: N passed, M failed)`` from Vitest's ``Tests`` summary line."""
    plain = re.sub(r"\x1b\[[0-9;]*m", "", output)  # drop colour codes (FORCE_COLOR, CI)
    line = next((ln for ln in plain.splitlines() if ln.strip().startswith("Tests ")), "")
    passed = re.search(r"(\d+) passed", line)
    failed = re.search(r"(\d+) failed", line)
    return f"(app: {passed.group(1) if passed else 0} passed, {failed.group(1) if failed else 0} failed)"


def app_setup_problem() -> str | None:
    """Why the app checks cannot run on this machine, or ``None`` when they can."""
    if shutil.which("pnpm") is None:
        return "pnpm not found: install Node 24 LTS and run `corepack enable`"
    if not (ROOT / "app" / "node_modules").is_dir():
        return "app dependencies missing: run `pnpm --dir app install`"
    return None


def run_app_checks(runner: Runner) -> list[SectionResult]:
    """Lint (ESLint + Prettier), type check and Vitest for ``app/`` via its pnpm scripts."""
    problem = app_setup_problem()
    if problem is not None:
        return [SectionResult(name, "FAIL", f"({problem})") for name, _ in APP_SCRIPTS]
    pnpm = shutil.which("pnpm") or "pnpm"
    results = [
        run_section(name, [[pnpm, "--dir", "app", script]], runner) for name, script in APP_SCRIPTS
    ]
    tests = results[-1]
    results[-1] = SectionResult(
        tests.name, tests.status, parse_vitest_counts(tests.output), tests.output
    )
    return results


def merge_sections(name: str, parts: Sequence[SectionResult]) -> SectionResult:
    """Combine one summary line from several areas: any FAIL fails, any PASS passes."""
    statuses = {p.status for p in parts}
    status = "FAIL" if "FAIL" in statuses else "PASS" if "PASS" in statuses else "SKIP"
    shown = [p for p in parts if p.status != "SKIP"] or list(parts)
    detail = " ".join(dict.fromkeys(p.detail for p in shown if p.detail))
    output = "\n".join(p.output for p in parts if p.output)
    return SectionResult(name, status, detail, output)


def run_checks(areas: Sequence[str], *, fast: bool, runner: Runner) -> list[SectionResult]:
    """Run every summary section for ``areas`` (``scripts`` is a pseudo-area)."""
    groups: list[list[SectionResult]] = []
    python = run_python_checks(areas, fast=fast, runner=runner)
    if python:
        groups.append(python)
    if "app" in areas:
        groups.append(run_app_checks(runner))
    if "docs" in areas:
        groups.append(
            [run_section("doc refs", [[sys.executable, "scripts/check_doc_refs.py"]], runner)]
        )
    groups.append(later_sections())
    return [
        merge_sections(name, [r for group in groups for r in group if r.name == name])
        for name in SUMMARY_ORDER
    ]


def run_python_checks(areas: Sequence[str], *, fast: bool, runner: Runner) -> list[SectionResult]:
    """Ruff, pyright and pytest for the Python folders of ``areas``; empty if there are none."""
    paths = [p for a in areas for p in PYTHON_AREAS.get(a, ())]
    if "scripts" in areas:
        paths += SCRIPTS_PATHS
    if not paths:
        return []

    results = [
        run_section(
            "format/lint",
            [tool("ruff", "format", "--check", *paths), tool("ruff", "check", *paths)],
            runner,
        ),
        run_section("types", [tool("pyright", *paths)], runner),
        run_section("boundaries", [LINT_IMPORTS], runner),
    ]

    test_paths = [p for p in paths if p.endswith("tests")] + [
        f"{p}/tests" for p in paths if p in SCRIPTS_PATHS
    ]
    coverage_json = ROOT / COVERAGE_JSON
    coverage_json.unlink(missing_ok=True)
    measured = [a for a in COVERAGE if a in areas]
    pytest_args = tool("pytest", "-q", *test_paths)
    pytest_args += [f"--cov={COVERAGE[a][0]}" for a in measured]
    if measured:
        pytest_args += [f"--cov-report=json:{COVERAGE_JSON.as_posix()}", "--cov-report="]
    if fast:
        pytest_args += ["-m", "not slow"]
    reference_log = ROOT / REFERENCE_LOG
    reference_log.parent.mkdir(parents=True, exist_ok=True)
    reference_log.unlink(missing_ok=True)
    os.environ[REFERENCE_LOG_ENV] = str(reference_log)  # inherited by the pytest process
    result = runner(pytest_args)
    output = f"$ {' '.join(pytest_args)}\n{result.output}"
    if result.returncode == PYTEST_NO_TESTS_COLLECTED:  # a green run that tested nothing (R42)
        results.append(SectionResult("tests", "FAIL", "(no tests collected)", output))
    else:
        status = "FAIL" if result.returncode != 0 else "PASS"
        results.append(SectionResult("tests", status, parse_pytest_counts(output), output))
    results.append(reference_section(read_reference_rows(reference_log), areas))
    if measured:
        results.append(coverage_section(coverage_json, measured))
    if "engine" in areas:  # also part of the run above; named separately for the summary
        golden = run_section("golden pipeline", [tool("pytest", "-q", GOLDEN_TESTS)], runner)
        detail = "(no node changed)" if golden.status == "PASS" else ""
        results.append(SectionResult(golden.name, golden.status, detail, golden.output))
        leakage = run_section("leakage suite", [tool("pytest", "-q", LEAKAGE_TESTS)], runner)
        detail = parse_pytest_counts(leakage.output) if leakage.status == "PASS" else ""
        results.append(SectionResult(leakage.name, leakage.status, detail, leakage.output))
    return results


def coverage_section(path: Path, areas: Sequence[str]) -> SectionResult:
    """Line coverage per package from pytest-cov's JSON report, checked against thresholds.

    Coverage is that of the whole pytest run, so in a full run a package's lines may
    also be covered by other packages' tests. A package with no measured files fails.
    """
    if not path.is_file():
        return SectionResult("coverage", "SKIP", "(no coverage data: see tests)")
    files: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))["files"]
    parts: list[str] = []
    below: list[str] = []
    for area in areas:
        _, src, threshold = COVERAGE[area]
        summaries = [
            f["summary"]
            for name, f in files.items()
            if name.replace("\\", "/").startswith(f"{src}/")
        ]
        statements = sum(s["num_statements"] for s in summaries)
        covered = sum(s["covered_lines"] for s in summaries)
        if not statements:
            parts.append(f"{area} no data")
            below.append(f"{area}: no measured files under {src} (installed elsewhere?)")
            continue
        percent = 100 * covered // statements  # floor: never round up to a threshold
        parts.append(f"{area} {percent}%")
        if threshold is not None and percent < threshold:
            below.append(f"{area} {percent}% is below the {threshold}% threshold (QA.md §3)")
    return SectionResult(
        "coverage", "FAIL" if below else "PASS", " | ".join(parts), "\n".join(below)
    )


def read_reference_rows(path: Path) -> list[dict[str, Any]]:
    """Rows written by ``vibechem_core.testing.assert_reference`` (one JSON object per line)."""
    if not path.is_file():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def _cell(text: str) -> str:
    """Text safe inside a Markdown table cell."""
    return " ".join(text.split()).replace("|", "\\|")


def render_reference_report(rows: Sequence[dict[str, Any]]) -> str:
    """Markdown for ``reports/reference_report.md`` (QA.md §4), sorted for stable diffs."""
    lines = [
        "<!-- SPDX-License-Identifier: GPL-3.0-or-later -->",
        "# Reference report",
        "",
        (
            "Generated by a full `scripts/check.py` run from every `assert_reference` call "
            "(`vibechem_core.testing`); do not edit by hand."
        ),
        "",
    ]
    if not rows:
        return "\n".join([*lines, "No reference tests yet.", ""])
    lines += [
        "| Method | Dataset | Expected | VibeChem | Difference | Tolerance | Source | Result |",
        "|---|---|---|---|---|---|---|---|",
    ]
    for r in sorted(rows, key=lambda r: (r["method"], r["dataset"], r["source"])):
        lines.append(
            f"| {_cell(r['method'])} | {_cell(r['dataset'])} | {r['expected']:.6g} "
            f"| {r['actual']:.6g} | {r['difference']:.3g} "
            f"| rtol={r['rtol']:g}, atol={r['atol']:g} "
            f"| {_cell(r['source'])} | {'PASS' if r['passed'] else 'FAIL'} |"
        )
    return "\n".join([*lines, ""])


def reference_section(rows: Sequence[dict[str, Any]], areas: Sequence[str]) -> SectionResult:
    """Check recorded reference values; the summary line fails if any is outside tolerance.

    The committed report is rewritten only on full runs (every Python area), so a
    ``--only`` run never replaces it with a partial one.
    """
    if set(PYTHON_AREAS) <= set(areas):
        report = ROOT / REFERENCE_REPORT
        report.write_text(render_reference_report(rows), encoding="utf-8", newline="\n")
    failed = [r for r in rows if not r["passed"]]
    passed = len(rows) - len(failed)
    output = "\n".join(
        f"outside tolerance: {r['method']} on {r['dataset']}: "
        f"VibeChem {r['actual']!r}, expected {r['expected']!r} ({r['source']})"
        for r in failed
    )
    detail = f"({passed}/{len(rows)} within tolerance)"
    return SectionResult("reference report", "FAIL" if failed else "PASS", detail, output)


def later_sections() -> list[SectionResult]:
    """SKIP lines for checks whose tooling arrives in a later step."""
    return [
        *(SectionResult(name, "SKIP", f"(arrives in {step})") for name, step in LATER_CHECKS),
    ]


def format_summary(results: Sequence[SectionResult]) -> str:
    """The health summary block from QA.md §4."""
    lines = ["VibeChem health summary"]
    lines += [summary_line(r.name, r.status, r.detail) for r in results]
    return "\n".join(lines)


def tail(text: str, n: int = FAILURE_TAIL_LINES) -> str:
    """Last ``n`` lines of ``text``."""
    return "\n".join(text.rstrip().splitlines()[-n:])


def main(argv: Sequence[str] | None = None, runner: Runner = run_command) -> int:
    """Command-line entry point; returns the process exit code."""
    parser = argparse.ArgumentParser(
        description="VibeChem local quality check (health summary, QA.md §4)"
    )
    parser.add_argument("--fast", action="store_true", help="skip tests marked slow")
    parser.add_argument("--only", choices=AREAS, help="check one area only")
    parser.add_argument("--verbose", action="store_true", help="print every command's output")
    args = parser.parse_args(argv)
    # Keep the console's encoding, but never crash on characters it cannot show (#42).
    reconfigure = getattr(sys.stdout, "reconfigure", None)  # only on io.TextIOWrapper
    if reconfigure is not None:
        reconfigure(errors="replace")

    areas = [args.only] if args.only else [*AREAS, "scripts"]
    results = run_checks(areas, fast=args.fast, runner=runner)
    summary = format_summary(results)

    log_parts = [f"## {r.name}: {r.status}\n{r.output}" for r in results if r.output]
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    LOG_PATH.write_text("\n\n".join([*log_parts, summary]) + "\n", encoding="utf-8")

    for r in results:
        if r.output and (args.verbose or r.status == "FAIL"):
            shown = r.output if args.verbose else tail(r.output)
            print(f"---- {r.name}: {r.status} ----\n{shown}\n")
    print(f"=== HEALTH SUMMARY ===\n{summary}\n=== END HEALTH SUMMARY ===")
    print(f"Full log: {LOG_PATH.relative_to(ROOT).as_posix()}")
    return 1 if any(r.status == "FAIL" for r in results) else 0


if __name__ == "__main__":
    sys.exit(main())
