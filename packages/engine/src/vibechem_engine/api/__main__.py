# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/api/__main__.py
"""Start the engine API: ``python -m vibechem_engine.api``.

Binds 127.0.0.1 on a random free port, then writes one JSON line to stdout for the
Electron main process (DATA_MODEL.md §1 "Start-up"):

    {"event": "engine.listening", "port": 52114, "token": "…"}

The token is generated per launch and never written to disk. ``VIBECHEM_DEV=1``
enables dev mode (Vite dev server origin allowed); ``VIBECHEM_LOG_DIR`` names the
folder of the log file (``api/logs.py``). Exit codes: 0 after a normal shutdown, 2
for a usage error, 3 when the server did not start (R43).

This file is also the entry script of the PyInstaller engine bundle that the desktop
app ships (``scripts/build_engine.py``, TASKS.md T0.11), so it calls
``loky_freeze_support()`` and then ``multiprocessing.freeze_support()`` first
(TECH_STACK.md §12, ADR-004).

loky's workers and its resource tracker start from this file too, so the top of it imports
the standard library only; :func:`main` imports the server, the app and the science stack.
"""

from __future__ import annotations

import argparse
import json
import logging
import multiprocessing
import os
import socket
import sys
import threading
from pathlib import Path

from vibechem_engine.loky_freeze import loky_freeze_support

# One BLAS/OpenMP thread in the engine process, as in its workers: each OpenBLAS copy (NumPy's
# and SciPy's) otherwise starts one thread per core, each with its own buffer. Read when the
# library loads, so this comes before anything imports NumPy; a value the user set stays.
for _name in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_name, "1")

HOST = "127.0.0.1"
EXIT_START_FAILED = 3
_log = logging.getLogger("vibechem_engine.api")


def main(argv: list[str] | None = None) -> int:
    """Parse arguments, bind the socket, announce port + token, serve until stopped."""
    # No options; argparse still answers --help and exits 2 on an unknown argument.
    argparse.ArgumentParser(prog="python -m vibechem_engine.api").parse_args(argv)

    # Not at the top of the file: see the module docstring.
    import uvicorn  # noqa: PLC0415

    from vibechem_engine.api.app import create_app  # noqa: PLC0415
    from vibechem_engine.api.logs import LOG_DIR_ENV, setup_logging  # noqa: PLC0415
    from vibechem_engine.api.security import new_session_token  # noqa: PLC0415
    from vibechem_engine.executor import sweep_spill_folders  # noqa: PLC0415

    # Step 1: open the log file, then build the app with a fresh session token.
    log_dir = os.environ.get(LOG_DIR_ENV)
    file_logging = bool(log_dir) and setup_logging(Path(str(log_dir)))
    token = new_session_token()
    dev = os.environ.get("VIBECHEM_DEV") == "1"
    app = create_app(token, dev=dev)

    # Step 2: bind a random free port on loopback and start listening, so requests
    # sent right after the announcement wait in the backlog instead of failing.
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind((HOST, 0))
    sock.listen()
    port: int = sock.getsockname()[1]

    # Step 3: announce port + token on stdout (one JSON line), then serve.
    sys.stdout.write(json.dumps({"event": "engine.listening", "port": port, "token": token}) + "\n")
    sys.stdout.flush()
    # Meanwhile: what a killed engine has left in the temporary folder goes (R57 b).
    threading.Thread(target=sweep_spill_folders, daemon=True).start()
    server = uvicorn.Server(uvicorn.Config(app, access_log=False, ws="wsproto"))
    if file_logging:  # uvicorn's own handler would keep its records out of the file
        uvicorn_log = logging.getLogger("uvicorn")
        uvicorn_log.handlers.clear()
        uvicorn_log.propagate = True
    server.run(sockets=[sock])
    if not server.started:  # e.g. the app's start-up failed after the announcement (R43)
        sys.stderr.write("engine failed to start\n")
        if file_logging:
            _log.error("engine failed to start")
        return EXIT_START_FAILED
    return 0


if __name__ == "__main__":
    # A frozen bundle re-runs this script in spawned worker processes; let them start
    # (loky's command lines first: docs/spikes/parallel.md finding 1).
    loky_freeze_support()
    multiprocessing.freeze_support()
    try:
        sys.exit(main())
    except Exception:
        _log.exception("engine crashed")  # into the log file too, not only stderr
        raise
