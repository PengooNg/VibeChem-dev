# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/golden/test_golden_pipeline.py
"""Golden pipeline (QA.md §3, §5): one end-to-end run whose every node output is pinned.

Gasoline NIR (60 samples) -> SNV -> Savitzky-Golay (1st derivative) -> PLS with 6 LV,
cross-validated with seeded shuffled 5-fold; a seeded random split hangs off the data node
to pin the scikit-learn shuffle (R27). Each node's output is stored as a hash
(``check_golden``) and the final CV metrics with a tolerance. A change to any block shows
up as the first node whose hash differs. ``pytest --force-regen`` rewrites both golden
files; doing that in a PR is a red flag (QA.md §4).
"""

from __future__ import annotations

import hashlib
import shutil
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import yaml
from numpy.typing import NDArray
from pytest_regressions.data_regression import DataRegressionFixture

from vibechem import Pipeline, results_of
from vibechem_core.block import State
from vibechem_core.data import FoldSet, Results, SpectralDataset
from vibechem_core.testing import assert_close, check_golden, node_hash
from vibechem_engine.cli.data import dataset_from_file
from vibechem_engine.runners import PipelineRun

TESTDATA = Path(__file__).parents[4] / "testdata"
HASHES = TESTDATA / "expected" / "golden_pipeline_hashes.yml"
METRICS = TESTDATA / "expected" / "golden_pipeline_metrics.yml"
SEED = 3
# CI runs three OS / BLAS builds: they differ in the last bits of float64 only, so these are
# generous for the metrics (about 1e-15 relative) and tight enough to catch a real change.
METRICS_RTOL = 1e-9
METRICS_ATOL = 1e-12
GOLDEN_BITS = 28  # mantissa bits kept per array (about 8 digits): survives BLAS last-bit noise
# Nodes hashed by summary statistics instead of element by element (R66): a PLS fit holds
# means, loadings and rotations whose small entries come from cancellation, so their relative
# error is far above BLAS last-bit noise and flips an element hash on one Linux runner.
SUMMARY_NODES = frozenset({"nd_pls"})
# The same holds for the refitted model that ``validate.cv`` passes on; its predictions and
# metrics keep the element hash.
SUMMARY_OUTPUTS = frozenset({("nd_cv", "model")})
SUMMARY_BITS = 20  # about 6 digits: far above the noise, far below any real change


def _node(node_id: str, block_id: str, params: dict[str, Any]) -> dict[str, Any]:
    return {"node_id": node_id, "block_id": block_id, "block_version": "1.0.0", "params": params,
            "position": {"x": 0, "y": 0}, "label": None}  # fmt: skip


def _document(savgol_window: int = 15) -> dict[str, Any]:
    nodes = [
        _node("nd_src", "data.dataset", {"dataset_id": "gasoline"}),
        _node("nd_snv", "preprocess.snv", {}),
        _node("nd_sg", "preprocess.savgol", {"window": savgol_window, "polyorder": 2, "deriv": 1}),
        _node("nd_kf", "validate.kfold", {"k": 5, "seed": 7}),
        _node("nd_pls", "model.pls", {"n_components": 6}),
        _node("nd_cv", "validate.cv", {}),
        _node("nd_split", "split.random", {"seed": 11}),
    ]
    wires = [("nd_src", "spectra", "nd_snv", "spectra"), ("nd_snv", "spectra", "nd_sg", "spectra"),
             ("nd_sg", "spectra", "nd_kf", "spectra"), ("nd_sg", "spectra", "nd_pls", "spectra"),
             ("nd_pls", "model", "nd_cv", "model"), ("nd_kf", "folds", "nd_cv", "folds"),
             ("nd_src", "spectra", "nd_split", "spectra")]  # fmt: skip
    return {
        "format_version": 1, "pipeline_id": "ppl_golden", "name": "golden", "revision": 0,
        "nodes": nodes,
        "edges": [{"edge_id": f"eg_{i}", "from_node": a, "from_port": b, "to_node": c, "to_port": d}
                  for i, (a, b, c, d) in enumerate(wires)],
        "created_at": "2026-11-28T00:00:00Z", "updated_at": "2026-11-28T00:00:00Z",
    }  # fmt: skip


def _numbers(value: object) -> Iterator[tuple[str, NDArray[np.float64]]]:
    """Every numeric array inside a node output as ``(label, values)``, in a fixed order.

    Text arrays (sample ids) are skipped on purpose; an unknown type raises, so a new output
    kind cannot slip out of the hash unnoticed.
    """
    if isinstance(value, SpectralDataset):
        yield "X", np.asarray(value.X, dtype=np.float64)
        yield "axis", value.axis.values.astype(np.float64)
        if value.y is not None:
            yield from _numbers({"y": value.y})
    elif isinstance(value, FoldSet):
        for fold in value.folds:
            yield f"train{fold.fold}.{fold.repeat}", fold.train.astype(np.float64)
            yield f"validation{fold.fold}.{fold.repeat}", fold.validation.astype(np.float64)
    elif isinstance(value, State):
        yield from _numbers(dict(value.arrays))
        yield from _numbers({"values": dict(value.values)})
    elif isinstance(value, Results):
        yield "metrics", np.array(list(value.metrics.values()), dtype=np.float64)
        yield from _numbers(value.predictions or {})
    elif isinstance(value, Mapping):
        for key in sorted(value):  # pyright: ignore[reportUnknownVariableType, reportUnknownArgumentType]
            for label, arr in _numbers(value[key]):  # pyright: ignore[reportUnknownArgumentType]
                yield f"{key}/{label}" if label else str(key), arr  # pyright: ignore[reportUnknownArgumentType]
    elif isinstance(value, bool | int | float):
        yield "", np.array([value], dtype=np.float64)
    elif isinstance(value, np.ndarray | list | tuple):
        array: NDArray[Any] = np.asarray(value)  # pyright: ignore[reportUnknownArgumentType]
        if array.dtype.kind in "fiub":
            yield "", array.astype(np.float64)
    elif value is not None and not isinstance(value, str):
        raise TypeError(f"golden pipeline cannot hash a {type(value).__name__}")


def _array_hash(arr: NDArray[np.float64], *, summary: bool) -> str:
    """Hash of one array: every element at ``GOLDEN_BITS``, or (``summary``) its shape plus the
    1-norm, 2-norm, largest magnitude and a ramp-weighted signed sum (so a sign flip or a
    reordering changes it), all at ``SUMMARY_BITS``. Noise on small entries cannot move these."""
    if not summary:
        return node_hash(arr, significant_bits=GOLDEN_BITS)
    assert np.isfinite(arr).all(), "golden pipeline output holds NaN or inf"
    flat = arr.ravel()
    magnitude = np.abs(flat)
    ramp = float(
        np.sum(flat * np.arange(1, flat.size + 1)) / max(magnitude.sum() * flat.size, 1e-300)
    )
    stats = np.array([magnitude.sum(), np.sqrt((flat**2).sum()), magnitude.max()])
    signed = np.rint(ramp * 2**SUMMARY_BITS)  # fixed grid: the value itself can be near zero
    return f"{arr.shape}{node_hash(stats, significant_bits=SUMMARY_BITS)}{int(signed)}"


def _node_hashes(run: PipelineRun, pipeline: Pipeline) -> dict[str, str]:
    """One hash per node over its top-level outputs, in the pipeline's node order.

    Each array is hashed with its task, port and label, then the hashes are combined, so
    moving values between arrays changes the result.
    """
    hashes: dict[str, str] = {}
    for node in pipeline.document["nodes"]:
        node_id = node["node_id"]
        parts = [
            f"{task_id}/{name}/{label}:{_array_hash(arr, summary=summary)}"
            for task_id, out in sorted(run.outputs.items())  # completion order varies
            if task_id.rsplit(":", 1)[0] == node_id  # also its per-fold ``select@`` tasks
            for name in sorted(out.values)
            for summary in [node_id in SUMMARY_NODES or (node_id, name) in SUMMARY_OUTPUTS]
            for label, arr in _numbers(out.values[name])
            if arr.size  # an empty array adds nothing (e.g. no y)
        ]
        assert parts, f"node {node_id} produced no numeric output to hash"
        hashes[node_id] = hashlib.sha256("|".join(parts).encode()).hexdigest()[:16]
    return hashes


@pytest.fixture(scope="module")
def dataset() -> SpectralDataset:
    return dataset_from_file(TESTDATA / "datasets" / "gasoline_nir.csv", "gasoline")


def _run(
    dataset: SpectralDataset, savgol_window: int = 15
) -> tuple[dict[str, str], dict[str, float]]:
    pipeline = Pipeline(_document(savgol_window))
    run = pipeline.run({"gasoline": dataset}, seed=SEED, max_workers=2)
    assert run.status == "succeeded", dict(run.errors)
    return _node_hashes(run, pipeline), dict(results_of(run, pipeline)["nd_cv"].metrics)


@pytest.fixture(scope="module")
def golden_run(dataset: SpectralDataset) -> tuple[dict[str, str], dict[str, float]]:
    return _run(dataset)


def test_every_node_output_and_the_metrics_are_unchanged(
    golden_run: tuple[dict[str, str], dict[str, float]],
    data_regression: DataRegressionFixture,
    request: pytest.FixtureRequest,
) -> None:
    hashes, metrics = golden_run
    check_golden(data_regression, hashes, HASHES)
    regenerate = bool(request.config.getoption("force_regen"))
    if regenerate or not METRICS.exists():
        created = not METRICS.exists()
        text = yaml.safe_dump(metrics, sort_keys=False)
        METRICS.write_text(text, encoding="utf-8", newline="\n")
        if created and not regenerate:
            pytest.fail(f"created {METRICS.name}; run again")
    expected: dict[str, float] = yaml.safe_load(METRICS.read_text(encoding="utf-8"))
    assert metrics, "the CV node returned no metrics"
    assert all(np.isfinite(v) for v in metrics.values())
    assert list(metrics) == list(expected)
    assert_close(list(metrics.values()), list(expected.values()),
                 rtol=METRICS_RTOL, atol=METRICS_ATOL, name="golden CV metrics")  # fmt: skip


def test_summary_hash_ignores_noise_on_small_entries_but_sees_a_real_change() -> None:
    """R66: noise on a near-zero entry flips the element hash, not the summary."""
    rng = np.random.default_rng(0)
    base = rng.normal(size=(40, 6))
    base[3, 2] = 3.1e-5  # small entry left over from cancellation
    noisy = base.copy()
    noisy[3, 2] *= 1 + 1e-4  # a 3e-9 absolute shift: BLAS-sized next to the array's scale
    assert _array_hash(base, summary=False) != _array_hash(noisy, summary=False)
    assert _array_hash(base, summary=True) == _array_hash(noisy, summary=True)
    for changed in (base * 1.001, -base, base[::-1], base[:, ::-1]):  # scale, sign, order
        assert _array_hash(base, summary=True) != _array_hash(changed, summary=True)


def test_a_deliberate_change_names_the_first_divergent_node(
    dataset: SpectralDataset,
    golden_run: tuple[dict[str, str], dict[str, float]],
    data_regression: DataRegressionFixture,
    tmp_path: Path,
) -> None:
    hashes, _ = _run(dataset, savgol_window=17)  # one parameter of the third node
    assert [n for n in hashes if hashes[n] != golden_run[0][n]] == [
        "nd_sg",
        "nd_pls",
        "nd_cv",
    ]
    scratch = tmp_path / "golden.yml"  # never the real golden file: --force-regen would rewrite it
    shutil.copy(HASHES, scratch)
    with pytest.raises(AssertionError, match=r"first node whose output changed: nd_sg "):
        check_golden(data_regression, hashes, scratch)
