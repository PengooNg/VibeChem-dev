# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/src/vibechem_engine/loky_freeze.py
"""Let loky start its helper processes inside a frozen (PyInstaller) app.

Moved from the T0.13 spike (``scripts/bench_parallel.py``, ``docs/spikes/parallel.md``
finding 1). It depends on loky 3.7 command lines, so loky is pinned to ``>=3.7,<3.8``.

Only the standard library is imported at the top, and the module sits outside
``vibechem_engine.executor``: a helper process imports it first, and would otherwise load
NumPy and the whole executor only to run loky's resource tracker. PyInstaller finds loky's
helper modules through the executor's ``import loky``, which names all of them.
"""
# loky ships no type information.
# pyright: reportMissingTypeStubs=false, reportUnknownMemberType=false

from __future__ import annotations

import importlib
import os
import re
import runpy
import sys

__all__ = ["loky_freeze_support"]

# Once scikit-learn imports joblib, joblib's vendored copy of loky replaces the "loky"
# multiprocessing context (issue #157), so the command lines may name either package.
_LOKY_PACKAGES = ("loky", "joblib.externals.loky")
_RESOURCE_TRACKER_CMD = re.compile(
    r"from ((?:joblib\.externals\.)?loky)\.backend\.resource_tracker import main; "
    r"main\((\d+), (True|False)\)"
)
_POSIX_WORKERS = frozenset(f"{package}.backend.popen_loky_posix" for package in _LOKY_PACKAGES)


def loky_freeze_support() -> None:
    """Start loky's helper processes in a frozen app; call first in ``__main__``.

    In a PyInstaller bundle ``sys.executable`` is the bundle itself, so loky re-runs it with:
    ``-c "from loky.backend.resource_tracker import main; main(<fd>, <verbose>)"`` (resource
    tracker), ``--multiprocessing-fork <handle>`` (Windows worker; the standard
    ``freeze_support()`` expects ``name=value`` arguments there and fails), or
    ``-m loky.backend.popen_loky_posix …`` (macOS/Linux worker; the bootloader has no ``-m``).
    ``loky`` may also read ``joblib.externals.loky`` (joblib's vendored copy).
    Each is routed to that package's own entry point here; the process exits when it is done.
    Call it before ``multiprocessing.freeze_support()``. Not frozen: does nothing.
    """
    if not getattr(sys, "frozen", False):
        return
    argv = sys.argv
    # Step 1: resource tracker (all OS); the command is matched exactly, never executed.
    if "-c" in argv:
        command_index = argv.index("-c") + 1
        match = (
            _RESOURCE_TRACKER_CMD.fullmatch(argv[command_index])
            if command_index < len(argv)
            else None
        )
        if match:
            tracker = importlib.import_module(f"{match[1]}.backend.resource_tracker")
            tracker.main(int(match[2]), match[3] == "True")
            sys.exit(0)
    # Step 2: worker process.
    if sys.platform == "win32":
        if len(argv) == 3 and argv[1] == "--multiprocessing-fork" and "=" not in argv[2]:
            import loky.backend.popen_loky_win32  # noqa: PLC0415

            # The frozen command line has no parent pid; the pipe handle lives in the parent.
            loky.backend.popen_loky_win32.main(int(argv[2]), parent_pid=os.getppid())
    elif len(argv) >= 3 and argv[1] == "-m" and argv[2] in _POSIX_WORKERS:
        name = argv[2]
        sys.argv = [argv[0], *argv[3:]]
        # Run it as __main__ like ``python -m``; drop an already imported copy so runpy
        # does not warn about running a module that is already imported.
        sys.modules.pop(name, None)
        runpy.run_module(name, run_name="__main__")
        sys.exit(0)
