# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/api/test_main.py
"""Engine start-up (``python -m vibechem_engine.api``): loopback socket and handshake line."""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
from typing import Any

import pytest
import uvicorn
from fastapi.testclient import TestClient

from vibechem_engine.api.__main__ import main


class _Captured:
    app: Any = None
    sockets: list[socket.socket] | None = None
    starts = True


@pytest.fixture
def captured(monkeypatch: pytest.MonkeyPatch) -> _Captured:
    """Replace ``uvicorn.Server.run`` so ``main`` returns instead of serving."""
    result = _Captured()

    def fake_run(self: uvicorn.Server, sockets: list[socket.socket] | None = None) -> None:
        result.app = self.config.app
        result.sockets = sockets
        self.started = result.starts

    monkeypatch.setattr(uvicorn.Server, "run", fake_run)
    return result


def test_main_announces_port_and_token_of_a_loopback_socket(
    captured: _Captured, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main([]) == 0
    line = capsys.readouterr().out
    assert line.endswith("\n")
    assert line.count("\n") == 1
    announced = json.loads(line)
    assert set(announced) == {"event", "port", "token"}
    assert announced["event"] == "engine.listening"

    assert captured.sockets is not None
    (sock,) = captured.sockets
    try:
        assert sock.getsockname() == ("127.0.0.1", announced["port"])
        assert announced["port"] > 0
    finally:
        sock.close()

    with TestClient(captured.app) as client:
        assert client.get("/api/v1/health").status_code == 401
        auth = {"Authorization": f"Bearer {announced['token']}"}
        assert client.get("/api/v1/health", headers=auth).status_code == 200


def test_each_launch_gets_a_new_token(
    captured: _Captured, capsys: pytest.CaptureFixture[str]
) -> None:
    tokens: list[str] = []
    for _ in range(2):
        main([])
        tokens.append(json.loads(capsys.readouterr().out)["token"])
        assert captured.sockets is not None
        captured.sockets[0].close()
    assert tokens[0] != tokens[1]


@pytest.mark.parametrize(("env", "allowed"), [("1", True), (None, False), ("0", False)])
def test_dev_mode_follows_vibechem_dev(
    captured: _Captured,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
    env: str | None,
    *,
    allowed: bool,
) -> None:
    if env is None:
        monkeypatch.delenv("VIBECHEM_DEV", raising=False)
    else:
        monkeypatch.setenv("VIBECHEM_DEV", env)
    main([])
    token = json.loads(capsys.readouterr().out)["token"]
    assert captured.sockets is not None
    captured.sockets[0].close()
    headers = {"Authorization": f"Bearer {token}", "Origin": "http://localhost:5173"}
    with TestClient(captured.app) as client:
        status = client.get("/api/v1/health", headers=headers).status_code
    assert status == (200 if allowed else 403)


def test_unknown_argument_exits_with_usage_error(
    captured: _Captured, capsys: pytest.CaptureFixture[str]
) -> None:
    with pytest.raises(SystemExit) as exc:
        main(["--testdata-dir", "x"])  # removed with the walking skeleton (T4.08b)
    assert exc.value.code == 2
    assert "unrecognized arguments" in capsys.readouterr().err
    assert captured.sockets is None


def test_failed_start_exits_3(captured: _Captured, capsys: pytest.CaptureFixture[str]) -> None:
    captured.starts = False  # uvicorn returns without serving, e.g. a start-up error (R43)
    assert main([]) == 3
    assert "failed to start" in capsys.readouterr().err
    assert captured.sockets is not None
    captured.sockets[0].close()


def _fresh(code: str, **env: str) -> Any:
    """What ``code`` prints as JSON in a new process without BLAS settings of its own."""
    clean = {k: v for k, v in os.environ.items() if not k.endswith("_NUM_THREADS")}
    out = subprocess.run(
        [sys.executable, "-c", f"import json, os, sys\n{code}"],
        capture_output=True, text=True, check=True, env={**clean, **env},
    )  # fmt: skip
    return json.loads(out.stdout)


def test_the_app_starts_without_the_heavy_libraries() -> None:
    loaded = _fresh(
        "from vibechem_engine.api.app import create_app\n"
        "create_app('t')\n"
        "print(json.dumps(list(sys.modules)))"
    )
    assert "numpy" in loaded
    heavy = {"scipy", "scipy.stats", "scipy.signal", "pybaselines", "pyarrow", "sklearn",
             "matplotlib"}  # fmt: skip
    assert heavy.isdisjoint(loaded)


def test_a_helper_process_loads_none_of_the_app() -> None:
    """loky's workers import ``__main__`` (and its package) before their first task."""
    loaded, threads = _fresh(
        "import vibechem_engine.api.__main__\n"
        "print(json.dumps([list(sys.modules), os.environ['OPENBLAS_NUM_THREADS']]))"
    )
    heavy = {"uvicorn", "fastapi", "pydantic", "numpy", "scipy", "pyarrow", "loky",
             "vibechem_engine.executor", "vibechem_engine.api.app"}  # fmt: skip
    assert heavy.isdisjoint(loaded)
    assert threads == "1"


def test_a_task_needs_no_web_framework() -> None:
    loaded = _fresh("import vibechem_engine.runners\nprint(json.dumps(list(sys.modules)))")
    assert {"uvicorn", "fastapi", "pyarrow"}.isdisjoint(loaded)


def test_blas_threads_default_to_one_and_a_user_value_stays() -> None:
    code = (
        "import vibechem_engine.api.__main__\n"
        "names = ('OPENBLAS_NUM_THREADS', 'OMP_NUM_THREADS', 'MKL_NUM_THREADS')\n"
        "print(json.dumps([os.environ[n] for n in names]))"
    )
    assert _fresh(code) == ["1", "1", "1"]
    assert _fresh(code, OPENBLAS_NUM_THREADS="4") == ["4", "1", "1"]


def test_a_frozen_tracker_process_loads_only_loky() -> None:
    """The bundle re-runs its entry script with loky's command line: the tracker must start
    before, and without, NumPy and the app."""
    loaded = _fresh(
        "import runpy\n"
        "from importlib.util import find_spec\n"
        "import loky.backend.resource_tracker as tracker\n"
        "tracker.main = lambda fd, verbose: print(json.dumps([fd, verbose, list(sys.modules)]))\n"
        "sys.frozen = True\n"
        "command = 'from loky.backend.resource_tracker import main; main(29, False)'\n"
        "sys.argv = ['bundle', '-c', command]\n"
        "runpy.run_path(find_spec('vibechem_engine.api.__main__').origin, run_name='__main__')"
    )
    assert loaded[:2] == [29, False]
    assert {"numpy", "fastapi", "uvicorn", "vibechem_engine.executor"}.isdisjoint(loaded[2])
