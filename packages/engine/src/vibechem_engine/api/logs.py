# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/logs.py
"""The engine log file: rotating JSON lines (ARCHITECTURE.md "Monitoring", DATA_MODEL.md §1).

The desktop app names the folder in ``VIBECHEM_LOG_DIR``. Without it nothing is
written to disk and logging stays as it was. The app keeps the engine's stderr in a file
of its own (``app/main/engine.ts``), so what is said there is not lost when ``engine.log``
cannot be opened (R124 b).
"""

from __future__ import annotations

import io
import json
import logging
import sys
from datetime import UTC, datetime
from logging.handlers import RotatingFileHandler
from pathlib import Path

__all__ = ["LOG_DIR_ENV", "LOG_FILE", "setup_logging"]

LOG_DIR_ENV = "VIBECHEM_LOG_DIR"
LOG_FILE = "engine.log"
MAX_BYTES = 5 * 1024 * 1024
BACKUPS = 3


class _JsonLines(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        time = datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds")
        line = {
            "time": time.replace("+00:00", "Z"),
            "level": "error" if record.levelno >= logging.ERROR else record.levelname.lower(),
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info:
            line["traceback"] = self.formatException(record.exc_info)
        return json.dumps(line, ensure_ascii=False)


def setup_logging(log_dir: Path, *, max_bytes: int = MAX_BYTES, backups: int = BACKUPS) -> bool:
    """Send every log record to ``log_dir/engine.log`` and to stderr.

    Returns ``False``, after saying why on stderr, when the file cannot be opened:
    a missing log must not stop the engine, and its records still go to stderr.
    """
    pipe: object = sys.stderr
    if isinstance(pipe, io.TextIOWrapper):  # the app reads it as UTF-8
        pipe.reconfigure(encoding="utf-8", errors="backslashreplace")
    stderr = logging.StreamHandler()
    stderr.setFormatter(logging.Formatter("%(levelname)s %(name)s: %(message)s"))
    root = logging.getLogger()
    root.addHandler(stderr)
    root.setLevel(logging.INFO)
    try:
        log_dir.mkdir(parents=True, exist_ok=True)
        file = RotatingFileHandler(
            log_dir / LOG_FILE,
            maxBytes=max_bytes,
            backupCount=backups,
            encoding="utf-8",
            errors="backslashreplace",
        )
    except OSError as error:
        sys.stderr.write(f"no engine log file in {log_dir}: {error}\n")
        return False
    file.setFormatter(_JsonLines())
    root.addHandler(file)
    # shortcut: loky workers do not write here (their errors come back as run errors); give them
    # a QueueHandler if their warnings are ever needed in the file.
    return True
