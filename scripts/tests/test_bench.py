# SPDX-License-Identifier: GPL-3.0-or-later
# scripts/tests/test_bench.py
"""Tests for scripts/bench.py (plan_phase7.md §12.4 speed-limit harness)."""

from __future__ import annotations

import csv
import json
import re
import shlex
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import bench


def _metric(
    name: str = "sample", limit_s: float = 0.5, samples: tuple[float, ...] = (0.1,)
) -> bench.Metric:
    return bench.Metric(name, f"Label for {name}", limit_s, samples, "note")


def test_metric_median_and_slowest_sample_decide_pass() -> None:
    metric = _metric(samples=(0.1, 0.4, 0.3))
    assert metric.median_s == 0.3
    assert metric.max_s == 0.4
    assert metric.passed

    # The median is inside the limit, but the slowest repeat breaks it.
    broken = _metric(limit_s=0.5, samples=(0.1, 0.1, 0.6, 0.1, 0.1))
    assert broken.median_s == 0.1
    assert broken.max_s == 0.6
    assert not broken.passed


def test_metric_at_limit_passes_and_empty_samples_fail() -> None:
    assert _metric(limit_s=0.5, samples=(0.5,)).passed
    assert not _metric(samples=()).passed


def test_quick_mode_uses_one_repeat_and_full_mode_uses_five(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[bench.Settings] = []

    def fake_measure(settings: bench.Settings, _workdir: Path) -> list[bench.Metric]:
        seen.append(settings)
        return [_metric()]

    monkeypatch.setattr(bench, "measure_all", fake_measure)
    for argv in (["--quick"], ["--quick", "--workers", "3", "--seed", "7"], []):
        bench.main(argv)
    assert (seen[0].quick, seen[0].repeats, seen[0].workers) == (True, 1, 1)
    assert (seen[1].quick, seen[1].repeats, seen[1].workers, seen[1].seed) == (
        True,
        1,
        3,
        7,
    )
    assert (seen[2].quick, seen[2].repeats, seen[2].workers) == (False, 5, 1)


def test_explicit_repeats_override_mode_default(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    seen: list[bench.Settings] = []

    def fake_measure(settings: bench.Settings, _workdir: Path) -> list[bench.Metric]:
        seen.append(settings)
        return [_metric()]

    monkeypatch.setattr(bench, "measure_all", fake_measure)
    assert bench.main(["--quick", "--repeats", "3"]) == 0
    capsys.readouterr()
    assert seen[0].repeats == 3


def test_check_flag_controls_exit_code_and_table_shows_each_result(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    failing = [
        _metric("health_during_import", 0.2, (0.01, 0.4)),
        _metric("snv_second_run", 0.2, (0.05,)),
    ]

    def fake_measure(_settings: bench.Settings, _workdir: Path) -> list[bench.Metric]:
        return failing

    monkeypatch.setattr(bench, "measure_all", fake_measure)
    # Without --check a broken limit is only reported.
    assert bench.main(["--quick"]) == 0
    out = capsys.readouterr().out
    assert "health_during_import" in out
    assert "FAIL" in out
    assert "snv_second_run" in out
    assert "PASS" in out
    assert "OVERALL: FAIL" in out

    assert bench.main(["--quick", "--check"]) == 1
    capsys.readouterr()

    def passing(_settings: bench.Settings, _workdir: Path) -> list[bench.Metric]:
        return [_metric()]

    monkeypatch.setattr(bench, "measure_all", passing)
    assert bench.main(["--quick", "--check"]) == 0
    out = capsys.readouterr().out
    assert "OVERALL: PASS" in out


def test_json_stdout_and_output_reports_are_valid(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    metrics = [
        _metric("first", 0.5, (0.1, 0.2)),
        _metric("second", 0.2, (0.05, 0.5)),
    ]

    def fake_measure(_settings: bench.Settings, _workdir: Path) -> list[bench.Metric]:
        return metrics

    monkeypatch.setattr(bench, "measure_all", fake_measure)

    json_out = tmp_path / "report.json"
    assert bench.main(["--quick", "--json", "--check", "--output", str(json_out)]) == 1
    stdout_json = capsys.readouterr().out
    report = json.loads(stdout_json)
    assert report["mode"] == "quick"
    assert report["workers"] == 1
    assert report["repeats"] == 1
    assert report["passed"] is False
    assert [m["name"] for m in report["metrics"]] == ["first", "second"]
    assert report["metrics"][0]["median_s"] == 0.15
    assert report["metrics"][0]["max_s"] == 0.2
    assert report["metrics"][0]["passed"] is True
    assert report["metrics"][1]["passed"] is False
    assert json_out.read_text(encoding="utf-8") == stdout_json
    assert json.loads(json_out.read_text(encoding="utf-8")) == report


def test_csv_output_writes_one_clean_row_per_metric(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    metrics = [
        _metric("first", 0.5, (0.1, 0.2)),
        _metric("second", 0.2, (0.05, 0.5)),
    ]

    def fake_measure(_settings: bench.Settings, _workdir: Path) -> list[bench.Metric]:
        return metrics

    monkeypatch.setattr(bench, "measure_all", fake_measure)

    csv_out = tmp_path / "report.csv"
    assert bench.main(["--quick", "--json", "--output", str(csv_out)]) == 0
    capsys.readouterr()
    with csv_out.open(encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))
    assert [row["name"] for row in rows] == ["first", "second"]
    assert rows[0]["passed"] == "PASS"
    assert rows[0]["samples_s"] == "0.100000;0.200000"
    assert rows[1]["passed"] == "FAIL"
    assert float(rows[1]["max_s"]) == pytest.approx(0.5)


def test_invalid_output_suffix_is_rejected(capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit):
        bench.main(["--quick", "--output", "report.txt"])
    capsys.readouterr()


def test_format_table_keeps_fail_and_pass_distinct() -> None:
    report = bench.make_report(
        bench.Settings(quick=True, workers=1, repeats=1, seed=1),
        [_metric("ok", 0.5, (0.1,)), _metric("bad", 0.2, (0.5,))],
    )
    table = bench.format_table(report)
    lines = [line for line in table.splitlines() if line.startswith(("ok", "bad"))]
    assert len(lines) == 2
    assert lines[0].split()[4] == "PASS"
    assert lines[1].split()[4] == "FAIL"
    assert "OVERALL: FAIL" in table


def test_write_report_rejects_unknown_suffix(tmp_path: Path) -> None:
    report = bench.make_report(
        bench.Settings(quick=True, workers=1, repeats=1, seed=1), [_metric()]
    )
    with pytest.raises(ValueError, match="unsupported report suffix"):
        bench.write_report(report, tmp_path / "report.txt")


def test_json_number_formatting_is_plain() -> None:
    report = bench.make_report(
        bench.Settings(quick=True, workers=1, repeats=1, seed=1),
        [_metric("x", 0.2, (0.125, 0.2))],
    )
    payload = json.dumps(report)
    assert "Infinity" not in payload
    assert "NaN" not in payload
    assert json.loads(payload)["metrics"][0]["limit_s"] == 0.2
    assert bench.format_table(report).endswith("OVERALL: PASS")


def test_workflows_call_bench_with_options_it_has() -> None:
    """The nightly job once kept the options of an older bench.py and failed at once."""
    folder = Path(__file__).resolve().parents[2] / ".github" / "workflows"
    calls = [
        call
        for file in sorted(folder.glob("*.yml"))
        for call in re.findall(r"scripts/bench\.py( -[^|\n]*)", file.read_text(encoding="utf-8"))
    ]
    assert calls
    for call in calls:
        args = bench.build_parser().parse_args(shlex.split(call))
        assert args.check, call
