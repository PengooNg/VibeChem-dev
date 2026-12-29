# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/runners/test_compare_replicates.py
"""``validate.compare`` and ``validate.iso12099`` in a pipeline count a replicate once (audit F18,
R143 d, METHODS.md#model-comparison, #iso12099).

The p-values are checked against the enumeration of every sign vector, written here from the
prediction tables of the wired nodes.
"""

from __future__ import annotations

import itertools
from collections.abc import Mapping, Sequence
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.blocks import default_registry
from vibechem_core.data import Axis, Results, SpectralDataset
from vibechem_core.errors import VibeChemWarning
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine.cache import ResultCache
from vibechem_engine.compiler import compile_pipeline
from vibechem_engine.pipeline import Pipeline
from vibechem_engine.project.datasets import save_dataset
from vibechem_engine.runners import PipelineRun, run_pipeline
from vibechem_engine.runners.validation import _rank  # pyright: ignore[reportPrivateUsage]

from .test_runners import ThreadExecutor

N = 40
FOURS = [f"r{i // 4}" for i in range(N)]


def _data(groups: Sequence[str] | None, source_id: str = "gas") -> SpectralDataset:
    raw = load_reference_dataset("gasoline_nir")
    return SpectralDataset(
        raw.spectra[:N, ::8],
        Axis(raw.axis[::8], "nm"),
        signal_unit="absorbance",
        sample_ids=[f"g{i}" for i in range(N)],
        row_index=np.arange(N),
        source_id=source_id,
        group_ids=groups,
        y=raw.target.astype(np.float64)[:N, None],
        y_columns=["octane"],
        y_units=["RON"],
    )


def _node(node_id: str, block_id: str, params: Mapping[str, Any] | None = None, **more: Any) -> dict[str, Any]:  # fmt: skip
    return {"node_id": node_id, "block_id": block_id, "params": dict(params or {}), **more}


def _doc(nodes: list[dict[str, Any]], *wires: str) -> dict[str, Any]:
    edges: list[dict[str, Any]] = []
    for i, wire in enumerate(wires):
        (a, ap), (b, bp) = (end.split(".") for end in wire.split(" > "))
        edges.append({"edge_id": f"e{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp})  # fmt: skip
    return {"nodes": nodes, "edges": edges}


def _two(kind: str, sources: tuple[str, str] = ("gas", "gas")) -> dict[str, Any]:
    """Two PLS models, each judged by its own node of ``kind``, wired into one comparison."""
    nodes = [_node(f"src_{d}", "data.dataset", {"dataset_id": d}) for d in dict.fromkeys(sources)]
    nodes.append(_node("cmp", "validate.compare"))
    wires: list[str] = []
    if kind == "validate.test_set":  # one split: both models are judged on the same rows
        nodes.append(_node("split", "split.random", {"test_fraction": 0.5, "seed": 3}))
        wires.append(f"src_{sources[0]}.spectra > split.spectra")
    for k, (dataset_id, n_lv) in enumerate(zip(sources, (4, 2), strict=True)):
        src, pls, judge = f"src_{dataset_id}", f"pls{k}", f"judge{k}"
        nodes.append(_node(pls, "model.pls", {"n_components": n_lv, "n_components_mode": "fixed"}))
        train = f"{src}.spectra"
        if kind == "validate.cv":
            nodes += [_node(f"folds{k}", "validate.contiguous_blocks", {"k": 5}), _node(judge, kind)]  # fmt: skip
            wires += [f"{src}.spectra > folds{k}.spectra", f"folds{k}.folds > {judge}.folds"]
        elif kind == "validate.validation":
            nodes.append(_node(judge, kind, tests=[{"id": "t", "type": "contiguous", "params": {"k": 5}}]))  # fmt: skip
        else:
            nodes.append(_node(judge, kind))
            train = "split.train"
            wires.append(f"split.test > {judge}.spectra")
        wires += [f"{train} > {pls}.spectra", f"{pls}.model > {judge}.model"]
        wires.append(f"{judge}.results > cmp.results")
    return _doc(nodes, *wires)


def _exact(run: PipelineRun, replicate: Mapping[str, str]) -> tuple[float, int]:
    """The two-sided sign-swap p-value over every sign vector, and the number of units."""
    squared: list[dict[str, list[float]]] = []
    for node_id in ("judge0", "judge1"):
        table = cast(Results, run.output(node_id, "results")).predictions
        assert table is not None
        units: dict[str, list[float]] = {}
        errors = np.asarray(table["y_pred_octane"]) - np.asarray(table["y_true_octane"])
        for sample_id, error in zip(table["sample_id"], errors, strict=True):
            units.setdefault(replicate[str(sample_id)], []).append(float(error) ** 2)
        squared.append(units)
    d = np.array([np.mean(squared[0][u]) - np.mean(squared[1][u]) for u in squared[0]])
    signs = np.array(list(itertools.product((-1.0, 1.0), repeat=d.size)))
    return float(np.mean(np.abs((signs * d).mean(axis=1)) >= abs(d.mean()) - 1e-15)), d.size


def _compared(run: PipelineRun) -> tuple[float, dict[str, Any]]:
    assert run.status == "succeeded", dict(run.errors)
    details = dict(cast(Results, run.output("cmp", "results")).details)
    [pair] = details["pairs"]
    return pair["voet_p_value"], details


@pytest.mark.parametrize("kind", ["validate.cv", "validate.validation", "validate.test_set"])
def test_compare_block_counts_a_replicate_once(kind: str) -> None:
    data = _data(FOURS)
    run = Pipeline(_two(kind)).run({"gas": data}, seed=11, executor=ThreadExecutor())
    p_value, details = _compared(run)
    want, n_units = _exact(run, dict(zip(data.sample_ids, FOURS, strict=True)))
    assert p_value == pytest.approx(want, abs=1e-12)
    assert n_units == (5 if kind == "validate.test_set" else 10)
    assert (details["replicates"], details["n_replicates"]) == ("averaged", n_units)
    assert details["n_samples"] == 4 * n_units  # the samples, not the replicates


@pytest.mark.parametrize("kind", ["validate.cv", "validate.validation", "validate.test_set"])
def test_iso12099_counts_a_replicate_once(kind: str) -> None:
    doc = _two(kind)
    doc["nodes"].append(_node("iso", "validate.iso12099"))
    doc["edges"].append({"edge_id": "iso", "from_node": "judge0", "from_port": "results", "to_node": "iso", "to_port": "results"})  # fmt: skip
    run = Pipeline(doc).run({"gas": _data(FOURS)}, seed=11, executor=ThreadExecutor())
    assert run.status == "succeeded", dict(run.errors)
    found = cast(Results, run.output("iso", "results"))
    n_units = 5 if kind == "validate.test_set" else 10
    assert (found.details["replicates"], found.details["n_replicates"]) == ("averaged", n_units)
    assert found.details["bias"]["df"] == n_units - 1
    warned = {(w.code, w.params["n"]) for w in run.outputs["iso:run"].warnings if isinstance(w, VibeChemWarning)}  # fmt: skip
    assert ("METRIC_FEW_SAMPLES", n_units) in warned


@pytest.mark.parametrize(
    ("first", "second", "used"),
    [
        (FOURS, FOURS, "averaged"),
        (None, None, "none"),
        (FOURS, None, "mismatch"),  # the second dataset does not name the replicates
        (FOURS, ["x", *FOURS[1:]], "mismatch"),  # g0 is in another replicate there
    ],
)
def test_two_datasets_must_name_the_same_replicates(
    first: list[str] | None, second: list[str] | None, used: str
) -> None:
    given = {"nir": _data(first, "nir"), "raman": _data(second, "raman")}
    doc = _two("validate.cv", ("nir", "raman"))
    run = Pipeline(doc).run(given, seed=11, executor=ThreadExecutor())
    p_value, details = _compared(run)
    assert details["replicates"] == used
    codes = [w.code for w in run.outputs["cmp:run"].warnings if isinstance(w, VibeChemWarning)]
    assert codes == (["VALIDATION_REPLICATES_MISMATCH"] if used == "mismatch" else [])
    if used == "averaged":
        assert details["n_replicates"] == 10
        return
    assert details["n_replicates"] is None
    plain = {k: replace(v, group_ids=None) for k, v in given.items()}
    by_row, _ = _compared(Pipeline(doc).run(plain, seed=11, executor=ThreadExecutor()))
    assert p_value == by_row  # never a wrong merge: every spectrum counts, as without groups


def test_a_change_of_only_the_groups_is_not_served_from_the_cache(tmp_path: Path) -> None:
    doc, registry = _two("validate.cv"), default_registry()
    cache = ResultCache(tmp_path / "cache", 10**9)

    def run(size: int) -> PipelineRun:
        data = _data([f"r{i // size}" for i in range(N)])
        folder = tmp_path / f"by{size}"
        folder.mkdir(exist_ok=True)
        # the key the app gives a run (api/runs.py): the hash of the stored arrays
        key = save_dataset(folder, f"ds{len(list(folder.rglob('state.json')))}", data, {})["result_key"]  # fmt: skip
        return run_pipeline(
            compile_pipeline(doc, registry), doc, registry, {"src_gas": {"spectra": data}},
            ThreadExecutor(), root_seed=11, cache=cache, source_keys={"src_gas": {"spectra": key}},
        )  # fmt: skip

    first, other, again = run(4), run(2), run(4)
    assert _compared(first)[1]["n_replicates"] == 10
    assert _compared(other)[1]["n_replicates"] == 20
    assert "cmp:run" not in other.cached
    assert "cmp:run" in again.cached
    assert _compared(again) == _compared(first)


@pytest.mark.parametrize("best_first", [True, False])
@pytest.mark.parametrize("agrees", [True, False])
def test_the_p_value_speaks_only_for_the_best_model(best_first: bool, agrees: bool) -> None:
    """Audit R2: the best model has the lowest RMSECV over all rows, but the test compares
    replicates. Where they are better for the other model, p = 0.002 made the app say that the
    best one is "clearly better"."""
    big = np.repeat([True, False], [40, 22])
    ids = [f"s{i}" for i in range(62)]
    units = {s: "r0" if i < 40 else f"r{1 + (i - 40) // 2}" for i, s in enumerate(ids)}
    rng = np.random.default_rng(0)
    best = np.where(big, 0.9, 0.7 if agrees else 1.0) + rng.normal(scale=0.02, size=62)
    other = np.where(big, 1.05, 0.8) + rng.normal(scale=0.02, size=62)
    pair = [best, other] if best_first else [other, best]
    rows: list[dict[str, Any]] = [
        {"rmsecv": float(np.sqrt(np.mean(e**2))), "accuracy": None, "y_columns": ["c"], "p_value": None, "is_best": False}
        for e in pair
    ]  # fmt: skip
    index = {"row_index": np.arange(62), "sample_id": np.array(ids), "fold": np.zeros(62, dtype=int), "repeat": np.zeros(62, dtype=int)}  # fmt: skip
    tables = {
        k: Results(kind="cv", metrics={}, y_unit="", predictions={**index, "y_true_c": np.zeros(62), "y_pred_c": e})
        for k, e in enumerate(pair)
    }  # fmt: skip
    _rank(rows, tables, units)
    mine, its = (rows[0], rows[1]) if best_first else (rows[1], rows[0])
    assert (mine["is_best"], mine["p_value"], its["is_best"]) == (True, None, False)
    assert its["p_value"] < 0.05 if agrees else its["p_value"] == 1.0
