# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage6_backend_hardening.py
"""Stage 6.5b: blocks that change Y by default in a model package (DATA_MODEL.md §6.4), and
``shift_scale`` of Y through a cross-validation run (METHODS.md#scale)."""

from __future__ import annotations

from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.data import Results
from vibechem_engine.formats import FormatError, ModelManifest, ModelPackage
from vibechem_engine.formats.package import PackageError, build_package, check_exportable, predict
from vibechem_engine.pipeline import Pipeline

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
