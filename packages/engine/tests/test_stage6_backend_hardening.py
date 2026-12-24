# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage6_backend_hardening.py
"""Stage 6.5b: blocks that change Y by default in a model package (DATA_MODEL.md §6.4), and
``shift_scale`` of Y through a cross-validation run (METHODS.md#scale). Stage 6.8a: metadata
transforms in a package, and warnings recorded by several threads at once."""

from __future__ import annotations

import sys
import time
import warnings
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Barrier
from typing import Any, cast

import numpy as np
import pytest

import vibechem_engine.formats.package as package_module
import vibechem_engine.runners as runners_module
from vibechem_core.block import Block, NoParams, port
from vibechem_core.data import Results, SpectralDataset
from vibechem_core.errors import VibeChemWarning
from vibechem_engine.formats import FormatError, ModelManifest, ModelPackage
from vibechem_engine.formats.package import PackageError, build_package, check_exportable, predict
from vibechem_engine.pipeline import Pipeline
from vibechem_engine.runners import execute_task

from .test_stage1_5_model_package import (
    _PLS,  # pyright: ignore[reportPrivateUsage]
    _SNV,  # pyright: ignore[reportPrivateUsage]
    _doc,  # pyright: ignore[reportPrivateUsage]
    _gasoline,  # pyright: ignore[reportPrivateUsage]
    _inline,  # pyright: ignore[reportPrivateUsage]
)

Y_BLOCKS = [
    pytest.param("data.transform_columns", {}, id="transform-default"),
    pytest.param("data.transform_columns", {"target": "y"}, id="transform-y"),
    pytest.param("preprocess.scale", {"target": "y"}, id="scale-y"),
]


@pytest.mark.parametrize(("block_id", "params"), Y_BLOCKS)
def test_a_block_that_changes_y_is_refused_on_export(block_id: str, params: dict[str, Any]) -> None:
    """``target`` left out is the block's default, which is ``y`` for ``data.transform_columns``."""
    doc = _doc((block_id, params), _PLS)
    with pytest.raises(PackageError, match="scales Y") as info:
        check_exportable(doc, "nd_model")
    assert info.value.location == "node_id"


@pytest.mark.parametrize(
    ("block_id", "params"),
    [("data.transform_columns", {"target": "metadata", "columns": "dose"}), ("preprocess.scale", {})],
)  # fmt: skip
def test_a_block_that_leaves_y_alone_can_be_exported(block_id: str, params: dict[str, Any]) -> None:
    assert check_exportable(_doc((block_id, params), _PLS), "nd_model") == "gas"


@pytest.mark.parametrize("params", [{}, {"target": "y"}])
def test_a_package_that_changes_y_is_refused_on_predict(params: dict[str, Any]) -> None:
    """A package is not trusted: the block can be in a manifest this version did not write."""
    data = _gasoline()
    package = build_package(_doc(_SNV, _PLS), "nd_model", data, name="gas", executor=_inline())
    manifest = package.manifest.model_dump(mode="json")
    snv = next(n for n in manifest["pipeline"]["nodes"] if n["block_id"] == "preprocess.snv")
    snv |= {"block_id": "data.transform_columns", "block_version": "1.0.0", "params": params}
    forged = ModelPackage(ModelManifest.model_validate(manifest, strict=False), package.states)
    with pytest.raises(FormatError) as info:
        predict(forged, data)
    assert "scaling Y" in str(info.value.params["detail"])


@pytest.mark.parametrize("scale", [0.25, -0.25])
def test_cross_validation_of_a_shift_scaled_y_gives_the_unscaled_errors(scale: float) -> None:
    """PLS1 does not change with an affine map of y, so neither do the errors in Y units."""
    scaling = {"method": "shift_scale", "target": "y", "offset": 3.0, "scale": scale}
    data = _gasoline()

    def rmsecv(*steps: tuple[str, dict[str, Any]]) -> float:
        doc = _doc(*steps, _PLS)
        extra = _doc(("validate.kfold", {"k": 5}), ("validate.cv", {}))["nodes"][1:]
        doc["nodes"] += [
            {**n, "node_id": nid} for n, nid in zip(extra, ("nd_kf", "nd_cv"), strict=True)
        ]
        wires = [
            ("nd_src", "spectra", "nd_kf", "spectra"),
            ("nd_kf", "folds", "nd_cv", "folds"),
            ("nd_model", "model", "nd_cv", "model"),
        ]
        if steps:
            wires.append(("nd_1", "transform", "nd_model", "y_transform"))
        doc["edges"] += [
            {"edge_id": f"eg_x{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
            for i, (a, ap, b, bp) in enumerate(wires)
        ]
        run = Pipeline(doc).run({"gas": data}, seed=5, executor=_inline())
        assert run.status == "succeeded", run.errors
        return cast(Results, run.output("nd_cv", "results")).metrics["rmsecv"]

    np.testing.assert_allclose(rmsecv(("preprocess.scale", scaling)), rmsecv(), rtol=1e-9)


# --- Stage 6.8a: a metadata transform in a package -------------------------------------------

_DOSE = {"target": "metadata", "columns": "dose"}


def _dosed(start: int = 0, stop: int = 45) -> SpectralDataset:
    """The gasoline rows with a ``dose`` metadata column."""
    return replace(_gasoline(start, stop), metadata={"dose": np.arange(start, stop) + 2.0})


@pytest.mark.parametrize(
    "steps",
    [
        pytest.param((("data.transform_columns", _DOSE), _PLS), id="one"),
        pytest.param(
            (("data.transform_columns", _DOSE), ("data.transform_columns", _DOSE), _SNV, _PLS),
            id="two-in-a-row",
        ),
    ],
)
def test_a_metadata_transform_is_left_out_of_the_package(
    steps: tuple[tuple[str, dict[str, Any]], ...],
) -> None:
    """New spectra need no ``dose`` column: the transform never reaches X or y."""
    package = build_package(_doc(*steps), "nd_model", _dosed(), name="gas", executor=_inline())
    kept = [s for s in steps if s[0] != "data.transform_columns"]
    blocks = [n.block_id for n in package.manifest.pipeline.nodes]
    assert blocks == ["data.dataset", *(block_id for block_id, _ in kept)]

    new = _gasoline(45, 60)
    assert new.metadata is None
    plain = build_package(_doc(*kept), "nd_model", _gasoline(), name="gas", executor=_inline())
    np.testing.assert_array_equal(
        predict(package, new).table["y_pred_octane"], predict(plain, new).table["y_pred_octane"]
    )


@pytest.mark.parametrize("overwrite", [True, False])
def test_a_metadata_transform_that_a_block_reads_stays_in_the_package(overwrite: bool) -> None:
    """Dividing by sqrt(dose) must not become dividing by dose at prediction."""
    transform = {**_DOSE, "method": "sqrt", "overwrite": overwrite}
    column = "dose" if overwrite else "dose_sqrt"
    divide = ("preprocess.normalise", {"method": "attribute", "attribute": column})
    doc = _doc(("data.transform_columns", transform), divide, _PLS)
    package = build_package(doc, "nd_model", _dosed(), name="gas", executor=_inline())
    new = _dosed(45, 60)
    a = package.states[0].arrays
    x = new.X / np.sqrt(np.arange(45, 60) + 2.0)[:, None]
    expected = (x - a["x_mean"]) / a["x_std"] @ a["coefficients"] + a["y_mean"]
    found = predict(package, new).table["y_pred_octane"]
    np.testing.assert_allclose(found, expected[:, 0], rtol=1e-9)


# --- Stage 6.8a: warnings recorded by several threads ----------------------------------------


class _Warns(Block):
    """Warns once with its row count; the sleeps let the other threads interleave."""

    block_id = "test.warns"
    version = "1.0.0"
    icon = "glyph-snv"
    fitted = False
    inputs = (port("spectra", "Spectra"),)
    outputs = (port("spectra", "Spectra"),)

    def apply(self, spectra: SpectralDataset, params: NoParams) -> SpectralDataset:  # noqa: ARG002
        time.sleep(0.0002)
        warnings.warn(VibeChemWarning("TEST_WARNS", {"n": spectra.n_samples}), stacklevel=1)
        time.sleep(0.0002)
        return spectra


@pytest.fixture
def _fast_switching() -> Iterator[None]:
    before = sys.getswitchinterval()
    sys.setswitchinterval(1e-6)
    yield
    sys.setswitchinterval(before)


@pytest.mark.usefixtures("_fast_switching")
def test_no_warning_is_lost_when_threads_record_at_once(monkeypatch: pytest.MonkeyPatch) -> None:
    """Runs, previews and exports record warnings in one process (REVIEW-S6, finding 2)."""
    data = _gasoline()
    snv = (data.X - data.X.mean(axis=1, keepdims=True)) / data.X.std(axis=1, ddof=1, keepdims=True)
    train = data.with_X(snv)
    exported = build_package(_doc(_SNV, _PLS), "nd_model", data, name="gas", executor=_inline())
    state = exported.states[-1]

    def approximated(*_: Any) -> float:
        time.sleep(0.0002)
        warnings.warn(VibeChemWarning("TEST_WARNS", {}), stacklevel=1)
        time.sleep(0.0002)
        return 1.0

    monkeypatch.setattr(package_module, "_q_limit", approximated)

    def run_block(i: int) -> bool:
        part = data.subset(np.arange(i % 40 + 1))
        spec = runners_module._Spec(_Warns, "run", {}, (), {"spectra": part}, None, None)  # pyright: ignore[reportPrivateUsage]
        found = [cast(VibeChemWarning, w).params["n"] for w in execute_task(0, spec).warnings]
        return found == [part.n_samples]  # its own warning, and no other thread's

    def export(_: int) -> bool:
        return package_module._applicability(  # pyright: ignore[reportPrivateUsage]
            state, train, data, "nd_model", "nd_src", 0.95, "model.pls"
        ).q_limit_approximated

    threads, rounds = 8, 50
    barrier = Barrier(threads)

    def lost(k: int) -> int:
        job: Callable[[int], bool] = export if k % 4 == 0 else run_block
        barrier.wait(30)
        return sum(not job(k * rounds + i) for i in range(rounds))

    with ThreadPoolExecutor(threads) as pool:
        assert sum(pool.map(lost, range(threads))) == 0
