"""Shared helpers of the audit scripts: each check is logged to .cache/fable/<script>.jsonl.

build_coverage.py turns those logs into reports/fable_coverage.csv.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import traceback
import warnings
from pathlib import Path

import numpy as np

from vibechem_core.block import load_state, parse_params, save_state
from vibechem_core.blocks import default_registry
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import VibeChemError

ROOT = Path(__file__).resolve().parents[2]
LOGS = ROOT / ".cache" / "fable"
LOGS.mkdir(parents=True, exist_ok=True)
BLOCKS = default_registry()
SHARD, SHARDS = (int(q) for q in os.environ.get("AUDIT_SHARD", "0/1").split("/"))
_name = Path(sys.argv[0]).stem + (f".{SHARD}" if SHARDS > 1 else "")
_log = (LOGS / f"{_name}.jsonl").open("w", encoding="utf-8")
_counts = {"ok": 0, "bad": 0}
_seen = iter(range(10**9))


def check(area: str, func: str, kind: str, fn) -> None:
    """Run fn(); a False/raised result is a failure. fn may return (ok, detail).

    AUDIT_SHARD=i/n runs every n-th check only, so a slow script can run as n processes.
    """
    if next(_seen) % SHARDS != SHARD:
        return
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            r = fn()
        ok, detail = r if isinstance(r, tuple) else (r, "")
        ok = bool(ok) if ok is not None else True
    except Exception as e:  # noqa: BLE001
        last = traceback.extract_tb(e.__traceback__)[-1]
        ok, detail = False, f"{type(e).__name__}: {e} @ {Path(last.filename).name}:{last.lineno}"
    _counts["ok" if ok else "bad"] += 1
    row = {"area": area, "function": func, "kind": kind, "ok": ok, "detail": str(detail)[:400]}
    _log.write(json.dumps(row) + "\n")
    _log.flush()
    if not ok:
        print(f"BAD {func} [{kind}] {str(detail)[:330]}")


def done() -> None:
    _log.close()
    print(f"{_counts['ok']} ok, {_counts['bad']} bad")


def ds(X, axis=None, unit="cm-1", *, y=None, y_columns=None, classes=None, groups=None,
       metadata=None, signal="absorbance", ids=None, rows=None):
    X = np.atleast_2d(np.asarray(X, float))
    n, p = X.shape
    axis = np.linspace(4000, 400, p) if axis is None else axis
    k = 0
    if y is not None:
        y = np.asarray(y, float).reshape(n, -1)
        k = y.shape[1]
        y_columns = y_columns or [f"y{j}" for j in range(k)]
    return SpectralDataset(
        X, Axis(axis, unit), signal_unit=signal,
        sample_ids=ids or [f"s{i}" for i in range(n)],
        row_index=np.arange(n) if rows is None else rows, source_id="ds",
        y=y, y_columns=y_columns or (), y_units=["u"] * k,
        classes=classes, class_column=None if classes is None else "cls",
        group_ids=groups, metadata=metadata,
    )


def params(block_id, **v):
    return parse_params(BLOCKS.get(block_id).params_type, v)


def fit(block_id, spectra, *, inputs=None, **v):
    return BLOCKS.get(block_id)().fit(spectra=spectra, params=params(block_id, **v), **(inputs or {}))


def run(block_id, spectra=None, *, state=None, new=None, inputs=None, **v):
    """fit on spectra (fitted blocks; the state goes through save/load), apply on new or spectra."""
    cls = BLOCKS.get(block_id)
    b, p, inputs = cls(), params(block_id, **v), inputs or {}
    kw = {} if spectra is None else {"spectra": spectra if new is None else new}
    if cls.fitted:
        if state is None:
            state = b.fit(spectra=spectra, params=p, **inputs)
            with tempfile.TemporaryDirectory() as t:
                save_state(state, Path(t) / "s")
                state = load_state(Path(t) / "s")
        kw["state"] = state
    return b.apply(params=p, **kw, **inputs)


def close(a, b, rtol=1e-9, atol=1e-10):
    a, b = np.asarray(a, float), np.asarray(b, float)
    if a.shape != b.shape:
        return False, f"shape {a.shape} vs {b.shape}"
    d = np.nanmax(np.abs(a - b)) if a.size else 0.0
    return bool(np.allclose(a, b, rtol=rtol, atol=atol, equal_nan=True)), f"max diff {d:.3g}"


def coded(fn, *codes):
    """fn must raise a coded VibeChemError (one of codes when given)."""
    try:
        r = fn()
    except VibeChemError as e:
        return (not codes or e.code in codes), f"code {e.code}"
    except Exception as e:  # noqa: BLE001
        return False, f"uncoded {type(e).__name__}: {e}"
    return False, f"no error, returned {type(r).__name__}"


def warned(fn):
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter("always")
        r = fn()
    return r, [getattr(x.message, "code", type(x.message).__name__) for x in w]


rng = np.random.default_rng(20261224)
