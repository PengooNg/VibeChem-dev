# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_logs.py
"""The engine log file: JSON lines that rotate (DATA_MODEL.md §1 "Logs", TASKS.md T5.01)."""

from __future__ import annotations

import json
import logging
import socket
from collections.abc import Iterator
from pathlib import Path

import pytest
import uvicorn

from vibechem_engine.api.__main__ import main
from vibechem_engine.api.logs import LOG_FILE, setup_logging


@pytest.fixture(autouse=True)
def _restore_root_logger() -> Iterator[None]:
    root = logging.getLogger()
    before, level = list(root.handlers), root.level
    yield
    for handler in root.handlers[:]:
        if handler not in before:
            root.removeHandler(handler)
            handler.close()
    root.setLevel(level)


def _lines(path: Path) -> list[dict[str, str]]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def test_writes_one_json_object_per_record(tmp_path: Path) -> None:
    assert setup_logging(tmp_path / "logs")
    log = logging.getLogger("vibechem_engine.sample")
    log.info("hello %s", "wörld\nsecond line")
    try:
        raise ValueError("boom")
    except ValueError:
        log.exception("it failed")

    first, second = _lines(tmp_path / "logs" / LOG_FILE)

    assert first["level"] == "info"
    assert first["logger"] == "vibechem_engine.sample"
    assert first["message"] == "hello wörld\nsecond line"
    assert first["time"].endswith("Z")
    assert "traceback" not in first
    assert second["level"] == "error"
    assert "ValueError: boom" in second["traceback"]


def test_rotates_at_the_size_limit(tmp_path: Path) -> None:
    assert setup_logging(tmp_path, max_bytes=2_000, backups=2)
    log = logging.getLogger("vibechem_engine.sample")
    for i in range(100):
        log.warning("line %d %s", i, "x" * 60)

    files = sorted(path.name for path in tmp_path.iterdir())

    assert files == [LOG_FILE, f"{LOG_FILE}.1", f"{LOG_FILE}.2"]  # old ones are deleted
    assert all((tmp_path / name).stat().st_size <= 2_000 for name in files)
    assert _lines(tmp_path / LOG_FILE)[-1]["message"].startswith("line 99 ")


def test_a_log_folder_that_cannot_be_made_is_reported_not_raised(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    blocker = tmp_path / "file"
    blocker.write_text("not a folder")

    assert not setup_logging(blocker / "logs")

    assert "no engine log file" in capsys.readouterr().err
    # R124 b: the app keeps stderr, so the records of this engine are not lost
    logging.getLogger("vibechem_engine.sample").error("it failed: 光谱")
    assert "ERROR vibechem_engine.sample: it failed: 光谱" in capsys.readouterr().err


def test_the_engine_logs_into_the_folder_the_app_names(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def never_serves(_self: uvicorn.Server, sockets: list[socket.socket]) -> None:
        sockets[0].close()

    monkeypatch.setattr(uvicorn.Server, "run", never_serves)
    monkeypatch.setenv("VIBECHEM_LOG_DIR", str(tmp_path))

    assert main([]) == 3

    assert _lines(tmp_path / LOG_FILE)[-1]["message"] == "engine failed to start"
