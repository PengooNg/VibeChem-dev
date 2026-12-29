# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/formats/test_package.py
"""Model package build and predict (DATA_MODEL.md §6.4, §2.10; T6.13a)."""

from __future__ import annotations

import copy
import json
import zipfile
from collections.abc import Callable
from concurrent.futures import Future
from dataclasses import replace
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest

from vibechem_core.block import State
from vibechem_core.blocks.model.pls import PLS, PLSParams
from vibechem_core.blocks.preprocess.snv import SNV, SNVParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.errors import VibeChemError
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine.executor import Executor
from vibechem_engine.formats import (
    FormatError,
    ModelManifest,
    ModelPackage,
    read_model,
    write_model,
)
from vibechem_engine.formats.package import PackageError, build_package, check_exportable, predict
from vibechem_engine.pipeline import Pipeline


class _InProcessExecutor:
    """Runs every task in this process (no worker pool)."""

    max_workers = 1

    def submit(self, fn: Any, *args: Any) -> Future[Any]:
        fut: Future[Any] = Future()
        try:
            fut.set_result(fn(*args))
        except BaseException as exc:  # noqa: BLE001
            fut.set_exception(exc)
        return fut

    def share(self, array: Any, *, min_bytes: int = 0) -> Any:  # noqa: ARG002
        return array

    def release(self, shared: Any) -> None:
        pass

    def restart(self) -> None:
        pass

    def shutdown(self, *, kill: bool = False) -> None:
        pass


def _gasoline(n: int = 40, start: int = 0) -> SpectralDataset:
    data = load_reference_dataset("gasoline_nir")
    rows = slice(start, start + n)
    return SpectralDataset(
        data.spectra[rows],
        Axis(data.axis, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(start, start + n)],
        row_index=np.arange(n),
        source_id="gasoline",
        y=data.target.astype(np.float64)[rows, None],
        y_columns=["octane"],
        y_units=["octane"],
    )


def _inline() -> Executor:
    return cast(Executor, _InProcessExecutor())


STAMP = "2026-12-12T00:00:00Z"


def _node(node_id: str, block_id: str, params: dict[str, Any]) -> dict[str, Any]:
    return {"node_id": node_id, "block_id": block_id, "block_version": None, "params": params,
            "position": {"x": 0.0, "y": 0.0}, "label": None}  # fmt: skip


def _doc(*extra: tuple[str, str, dict[str, Any]], split: bool = True) -> dict[str, Any]:
    nodes: list[dict[str, Any]] = [
        _node("nd_src", "data.dataset", {"dataset_id": "gas"}),
        _node("nd_snv", "preprocess.snv", {}),
        _node("nd_pls", "model.pls", {"n_components": 4, "n_components_mode": "fixed"}),
    ]
    wires = [("nd_src", "spectra", "nd_snv", "spectra"), ("nd_snv", "spectra", "nd_pls", "spectra")]
    if split:
        nodes.append(_node("nd_spl", "split.random", {"test_fraction": 0.25, "seed": 3}))
        wires = [("nd_src", "spectra", "nd_spl", "spectra"), ("nd_spl", "train", "nd_snv", "spectra"),
                 ("nd_snv", "spectra", "nd_pls", "spectra")]  # fmt: skip
    for node_id, block_id, params in extra:
        nodes.append(_node(node_id, block_id, params))
    edges = [
        {"edge_id": f"eg_{i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
        for i, (a, ap, b, bp) in enumerate(wires)
    ]
    return {"format_version": 2, "pipeline_id": "ppl_01", "name": "gas", "revision": 0, "nodes": nodes, "edges": edges, "groups": [], "frames": [], "created_at": STAMP, "updated_at": STAMP}  # fmt: skip


@pytest.fixture(scope="module")
def built() -> tuple[ModelPackage, dict[str, Any]]:
    doc = _doc()
    package = build_package(doc, "nd_pls", _gasoline(), name="gas", executor=_inline())
    return package, doc


def test_package_holds_the_model_and_its_ancestors_without_the_split(
    built: tuple[ModelPackage, dict[str, Any]],
) -> None:
    package, _ = built
    m = package.manifest
    assert {n.node_id for n in m.pipeline.nodes} == {"nd_src", "nd_snv", "nd_pls"}
    assert [s.node_id for s in m.states] == ["nd_pls"]
    assert {(e.from_node, e.to_node) for e in m.pipeline.edges} == {
        ("nd_src", "nd_snv"),
        ("nd_snv", "nd_pls"),
    }
    ad = m.applicability
    assert ad is not None
    assert (ad.model_node, ad.input_node) == ("nd_pls", "nd_src")
    assert ad.n_train < 40
    assert ad.n_components == 4
    assert ad.t2_limit > 0
    assert ad.q_limit is not None
    assert ad.q_limit > 0


def test_build_package_records_the_seed_in_the_manifest() -> None:
    package = build_package(_doc(), "nd_pls", _gasoline(), name="gas", seed=7, executor=_inline())
    assert package.manifest.seed == 7


def test_prediction_equals_the_pipeline_that_made_the_model(tmp_path: Path) -> None:
    flat, data = _doc(split=False), _gasoline()
    package = build_package(flat, "nd_pls", data, name="gas", executor=_inline())
    write_model(package, tmp_path / "gas.vcm")
    run = Pipeline(flat).run({"gas": data}, executor=_inline())
    want = results_table(run)
    got = predict(read_model(tmp_path / "gas.vcm"), data).table
    np.testing.assert_allclose(got["y_pred_octane"], want["y_pred_octane"], rtol=0, atol=1e-12)
    assert list(got["sample_id"]) == list(want["sample_id"])


def results_table(run: Any) -> dict[str, Any]:
    return dict(run.output("nd_pls", "predictions"))


def test_out_of_domain_rows_are_flagged(built: tuple[ModelPackage, dict[str, Any]]) -> None:
    package, _ = built
    new = _gasoline(10, 30)
    spiked = SpectralDataset(
        np.vstack([new.X, new.X[:1] + np.sin(np.arange(new.X.shape[1]) / 3.0) * 0.4]),  # pyright: ignore[reportUnknownArgumentType]
        new.axis, signal_unit=new.signal_unit, sample_ids=[*new.sample_ids, "odd"],
        row_index=np.arange(11), source_id="gasoline",
    )  # fmt: skip
    result = predict(package, spiked)
    assert bool(result.table["outside_q"][-1])
    assert result.summary["n_outside_q"] >= 1
    assert result.summary["axis_check"] == "ok"
    assert result.table["q"][-1] > 3 * result.table["q"][:10].max()  # far beyond any real row


def test_wrong_axis_is_model_axis_mismatch(built: tuple[ModelPackage, dict[str, Any]]) -> None:
    package, _ = built
    new = _gasoline(5, 0)
    shifted = SpectralDataset(
        new.X, Axis(new.axis.values + 1.0, "nm"), signal_unit=new.signal_unit,
        sample_ids=new.sample_ids, row_index=new.row_index, source_id="g",
    )  # fmt: skip
    with pytest.raises(FormatError) as raised:
        predict(package, shifted)
    assert raised.value.code == "MODEL_AXIS_MISMATCH"
    assert set(raised.value.params) == {"expected", "found"}


@pytest.mark.parametrize(
    ("doc", "where"),
    [
        (_doc(("nd_cv", "validate.kfold", {})), None),
        (_doc(), "nope"),
    ],
)
def test_only_pls_with_packageable_ancestors_is_exportable(
    doc: dict[str, Any], where: str | None
) -> None:
    node = where or "nd_snv"  # snv is not a model
    with pytest.raises(PackageError) as raised:
        check_exportable(doc, node)
    assert raised.value.location == "node_id"


def test_a_model_fed_by_the_test_rows_is_refused() -> None:
    doc = _doc()
    doc["edges"][1]["from_port"] = "test"
    with pytest.raises(PackageError):
        check_exportable(doc, "nd_pls")


def _rewrite(path: Path, edit: Callable[[dict[str, Any]], None]) -> Path:
    out = path.with_suffix(".bad.vcm")
    with zipfile.ZipFile(path) as src, zipfile.ZipFile(out, "w") as dst:
        for info in src.infolist():
            data = src.read(info.filename)
            if info.filename == "manifest.json":
                doc = json.loads(data)
                edit(doc)
                data = json.dumps(doc).encode()
            dst.writestr(info.filename, data)
    return out


def _no_applicability(d: dict[str, Any]) -> None:
    d.pop("applicability")


def _wrong_input_node(d: dict[str, Any]) -> None:
    d["applicability"]["input_node"] = "nd_snv"


def _unknown_block(d: dict[str, Any]) -> None:
    d["pipeline"]["nodes"][0]["block_id"] = "no.such"


def _short_axis(d: dict[str, Any]) -> None:
    d["applicability"]["axis"]["values"] = [1.0, 2.0]


def _other_y(d: dict[str, Any]) -> None:
    d["applicability"]["y_columns"] = ["other"]


def _null_q_limit(d: dict[str, Any]) -> None:
    d["applicability"]["q_limit"] = None  # only an MLR (all p components) may have no Q limit


@pytest.mark.parametrize(
    ("edit", "reason"),
    [
        (_no_applicability, "applicability"),
        (_wrong_input_node, "applicability"),
        (_unknown_block, "pipeline"),
        (_short_axis, "state"),
        (_other_y, "state"),
        (_null_q_limit, "state"),
    ],
)
def test_hostile_manifests_are_model_package_invalid(
    built: tuple[ModelPackage, dict[str, Any]],
    tmp_path: Path,
    edit: Callable[[dict[str, Any]], None],
    reason: str,
) -> None:
    package, _ = built
    write_model(package, tmp_path / "m.vcm")
    try:
        bad = read_model(_rewrite(tmp_path / "m.vcm", edit))
    except FormatError:
        return  # refused already when read: also MODEL_PACKAGE_INVALID
    with pytest.raises(FormatError) as raised:
        predict(bad, _gasoline(3, 0))
    assert raised.value.code == "MODEL_PACKAGE_INVALID"
    assert raised.value.params["reason"] == reason


def test_a_state_missing_an_array_is_model_package_invalid(
    built: tuple[ModelPackage, dict[str, Any]],
) -> None:
    package, _ = built
    state = package.states[0]
    arrays = {k: v for k, v in state.arrays.items() if k != "coefficients"}
    broken = ModelPackage(copy.copy(package.manifest), [State(dict(state.values), arrays)])
    with pytest.raises(FormatError) as raised:
        predict(broken, _gasoline(3, 0))
    assert raised.value.params["reason"] == "state"


def test_manifest_round_trips(built: tuple[ModelPackage, dict[str, Any]]) -> None:
    package, _ = built
    again = ModelManifest.model_validate_json(package.manifest.model_dump_json())
    assert again == package.manifest


def test_training_rows_have_the_t2_of_their_stored_scores_and_the_f_limit() -> None:
    from scipy import stats  # noqa: PLC0415  # pyright: ignore[reportMissingTypeStubs]

    flat, data = _doc(split=False), _gasoline()
    package = build_package(flat, "nd_pls", data, name="gas", executor=_inline())
    scores = package.states[0].arrays["scores"]
    n, a = scores.shape
    variance = (scores**2).sum(axis=0) / (n - 1)
    got = predict(package, data).table["t2"]
    np.testing.assert_allclose(got, (scores**2 / variance).sum(axis=1), rtol=1e-9)
    ad = package.manifest.applicability
    assert ad is not None
    want = a * (n - 1) * (n + 1) / (n * (n - a)) * float(stats.f.ppf(0.95, a, n - a))  # pyright: ignore[reportUnknownMemberType]
    assert ad.t2_limit == pytest.approx(want, rel=1e-12)


def test_a_y_scaler_upstream_or_a_bad_confidence_is_refused() -> None:
    doc = _doc(("nd_ys", "preprocess.autoscale", {"target": "y"}), split=False)
    doc["edges"].append({"edge_id": "eg_9", "from_node": "nd_src", "from_port": "spectra",
                         "to_node": "nd_ys", "to_port": "spectra"})  # fmt: skip
    doc["edges"][1] = {**doc["edges"][1], "from_node": "nd_ys"}
    with pytest.raises(PackageError, match="scales Y"):
        check_exportable(doc, "nd_pls")
    with pytest.raises(PackageError, match="confidence"):
        build_package(_doc(split=False), "nd_pls", _gasoline(), name="x", confidence=1.0)


def test_non_finite_data_and_a_hostile_x_std_never_read_as_inside(
    built: tuple[ModelPackage, dict[str, Any]],
) -> None:
    package, _ = built
    new = _gasoline(4, 0)
    bad = SpectralDataset(
        np.where(np.arange(new.X.size).reshape(new.X.shape) == 3, np.nan, new.X), new.axis,
        signal_unit=new.signal_unit, sample_ids=new.sample_ids, row_index=new.row_index,
        source_id="g",
    )  # fmt: skip
    with pytest.raises(VibeChemError) as raised:
        predict(package, bad)
    assert raised.value.code == "BLOCK_MISSING_VALUES"
    state = package.states[0]
    arrays = {**state.arrays, "x_std": np.zeros_like(state.arrays["x_std"])}
    broken = ModelPackage(package.manifest, [State(dict(state.values), arrays)])
    with pytest.raises(FormatError) as invalid:
        predict(broken, new)
    assert invalid.value.params["reason"] == "state"


def test_extra_nodes_in_a_package_are_refused(
    built: tuple[ModelPackage, dict[str, Any]], tmp_path: Path
) -> None:
    package, _ = built
    write_model(package, tmp_path / "m.vcm")

    def add_split(doc: dict[str, Any]) -> None:
        node: dict[str, Any] = {**doc["pipeline"]["nodes"][1], "node_id": "nd_x", "block_id": "split.random",
                "block_version": "1.0.0", "params": {}}  # fmt: skip
        doc["pipeline"]["nodes"].append(node)

    try:
        bad = read_model(_rewrite(tmp_path / "m.vcm", add_split))
    except FormatError:
        return
    with pytest.raises(FormatError) as raised:
        predict(bad, _gasoline(3, 0))
    assert raised.value.params["reason"] == "pipeline"


def test_predict_allows_nan_with_upstream_impute_and_rejects_inf() -> None:
    data = _gasoline(25, 0)
    X_train = data.X.copy()
    X_train[0, 5] = np.nan
    train_nan = SpectralDataset(
        X_train,
        data.axis,
        signal_unit=data.signal_unit,
        sample_ids=data.sample_ids,
        row_index=data.row_index,
        source_id=data.source_id,
        y=data.y,
        y_columns=data.y_columns,
        y_units=data.y_units,
    )
    doc = _doc(split=False)
    doc["nodes"][1] = _node("nd_imp", "data.impute", {"action": "impute", "strategy": "mean"})
    doc["edges"] = [
        {
            "edge_id": "eg_0",
            "from_node": "nd_src",
            "from_port": "spectra",
            "to_node": "nd_imp",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_1",
            "from_node": "nd_imp",
            "from_port": "spectra",
            "to_node": "nd_pls",
            "to_port": "spectra",
        },
    ]
    pkg = build_package(doc, "nd_pls", train_nan, name="with-impute", executor=_inline())
    new = _gasoline(4, 25)
    X_new = new.X.copy()
    X_new[1, 10] = np.nan
    new_nan = SpectralDataset(
        X_new,
        new.axis,
        signal_unit=new.signal_unit,
        sample_ids=new.sample_ids,
        row_index=new.row_index,
        source_id="g",
    )
    pred = predict(pkg, new_nan)
    assert pred.summary["n_samples"] == 4
    assert np.isfinite(pred.table["y_pred_octane"]).all()

    X_inf = new.X.copy()
    X_inf[0, 0] = np.inf
    with pytest.raises(ValueError, match="inf"):
        SpectralDataset(
            X_inf,
            new.axis,
            signal_unit=new.signal_unit,
            sample_ids=new.sample_ids,
            row_index=new.row_index,
            source_id="g",
        )


def test_predict_summary_uses_post_preprocessing_row_count_and_relaxed_axis_tol() -> None:
    data = _gasoline(25, 0)
    doc = _doc(split=False)
    doc["nodes"][1] = _node("nd_imp", "data.impute", {"action": "remove_rows"})
    doc["edges"] = [
        {
            "edge_id": "eg_0",
            "from_node": "nd_src",
            "from_port": "spectra",
            "to_node": "nd_imp",
            "to_port": "spectra",
        },
        {
            "edge_id": "eg_1",
            "from_node": "nd_imp",
            "from_port": "spectra",
            "to_node": "nd_pls",
            "to_port": "spectra",
        },
    ]
    pkg = build_package(doc, "nd_pls", data, name="drop-rows", executor=_inline())
    new = _gasoline(4, 25)
    X_new = new.X.copy()
    X_new[0, 0] = np.nan
    drifted_axis = Axis(new.axis.values * (1.0 + 1e-10), new.axis.unit)
    new_nan = SpectralDataset(
        X_new,
        drifted_axis,
        signal_unit=new.signal_unit,
        sample_ids=new.sample_ids,
        row_index=new.row_index,
        source_id="g",
    )
    pred = predict(pkg, new_nan)
    assert pred.summary["n_samples"] == 3
    assert len(pred.table["y_pred_octane"]) == 3


def _model_doc(model_block: str, model_params: dict[str, Any]) -> dict[str, Any]:
    doc = _doc(split=False)
    node = next(n for n in doc["nodes"] if n["node_id"] == "nd_pls")
    node["block_id"] = model_block
    node["params"] = model_params
    return doc


def _narrow_gasoline(n: int = 40) -> SpectralDataset:
    data = _gasoline(n)
    return SpectralDataset(
        data.X[:, :5],
        Axis(data.axis.values[:5], "nm"),
        signal_unit=data.signal_unit,
        sample_ids=data.sample_ids,
        row_index=data.row_index,
        source_id=data.source_id,
        y=data.y,
        y_columns=data.y_columns,
        y_units=data.y_units,
    )


def test_pcr_package_prediction_equals_the_pipeline(tmp_path: Path) -> None:
    flat, data = (
        _model_doc("model.pcr", {"n_components": 4, "n_components_mode": "fixed"}),
        _gasoline(),
    )
    package = build_package(flat, "nd_pls", data, name="pcr", executor=_inline())
    write_model(package, tmp_path / "pcr.vcm")
    run = Pipeline(flat).run({"gas": data}, executor=_inline())
    want = results_table(run)
    got = predict(read_model(tmp_path / "pcr.vcm"), data).table
    np.testing.assert_allclose(got["y_pred_octane"], want["y_pred_octane"], rtol=0, atol=1e-12)
    assert list(got["sample_id"]) == list(want["sample_id"])


def test_mlr_package_prediction_equals_the_pipeline_and_has_no_q_limit(tmp_path: Path) -> None:
    flat, data = _model_doc("model.mlr", {}), _narrow_gasoline()
    pre = next(n for n in flat["nodes"] if n["node_id"] == "nd_snv")
    pre["block_id"] = "preprocess.autoscale"  # SNV rows sum to zero, so it lowers MLR rank
    pre["params"] = {}
    package = build_package(flat, "nd_pls", data, name="mlr", executor=_inline())
    write_model(package, tmp_path / "mlr.vcm")
    run = Pipeline(flat).run({"gas": data}, executor=_inline())
    want = results_table(run)
    prediction = predict(read_model(tmp_path / "mlr.vcm"), data)
    np.testing.assert_allclose(prediction.table["y_pred_octane"], want["y_pred_octane"], rtol=0, atol=1e-12)  # fmt: skip
    assert list(prediction.table["sample_id"]) == list(want["sample_id"])
    ad = package.manifest.applicability
    assert ad is not None
    assert ad.q_limit is None
    assert ad.q_limit_approximated is False
    assert np.isfinite(prediction.table["q"]).all()
    assert not prediction.table["outside_q"].any()
    assert prediction.summary["n_outside_q"] == 0


def test_a_search_max_model_is_packaged_at_the_lv_count_cv_chose() -> None:
    """Bug #227 (R141): the package predicted with all ``n_components`` LV, not CV's choice."""
    doc = _doc(("nd_kf", "validate.kfold", {"k": 5}), ("nd_cv", "validate.cv", {}), split=False)
    next(n for n in doc["nodes"] if n["node_id"] == "nd_pls")["params"] = {"n_components": 10, "n_components_mode": "search_max"}  # fmt: skip
    doc["edges"] += [
        {"edge_id": f"eg_{9 + i}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
        for i, (a, ap, b, bp) in enumerate([("nd_src", "spectra", "nd_kf", "spectra"),
                                            ("nd_pls", "model", "nd_cv", "model"),
                                            ("nd_kf", "folds", "nd_cv", "folds")])
    ]  # fmt: skip
    data, new = _gasoline(40), _gasoline(20, 40)
    package = build_package(doc, "nd_pls", data, name="gas", executor=_inline())
    run = Pipeline(doc).run({"gas": data}, executor=_inline())
    chosen = cast(State, run.output("nd_cv", "model"))
    n_lv = cast(int, chosen.values["n_components"])
    assert n_lv < 10  # else the test shows nothing
    ad = package.manifest.applicability
    assert ad is not None
    assert ad.n_components == n_lv
    snv = SNV().apply(new, SNVParams())
    want = PLS().apply(snv, PLSParams(), chosen)["y_pred_octane"]
    got = predict(package, new).table["y_pred_octane"]
    np.testing.assert_allclose(got, want, rtol=0, atol=1e-10)


def test_a_search_max_model_without_a_cv_to_pick_its_lv_count_is_refused() -> None:
    doc = _doc(split=False)
    next(n for n in doc["nodes"] if n["node_id"] == "nd_pls")["params"] = {"n_components": 4, "n_components_mode": "search_max"}  # fmt: skip
    with pytest.raises(PackageError, match="search_max") as raised:
        check_exportable(doc, "nd_pls")
    assert raised.value.location == "node_id"


def test_pcr_with_zero_training_residual_but_fewer_than_p_components_is_refused() -> None:
    # A = n - 1 < p: the training rows leave no X residual, yet new rows can leave X's span,
    # so the package must not drop its Q limit (DATA_MODEL §6.4)
    flat = _model_doc("model.pcr", {"n_components": 9, "n_components_mode": "fixed"})
    with pytest.raises(PackageError, match="do not span X"):
        build_package(flat, "nd_pls", _gasoline(10), name="pcr", executor=_inline())


def test_data_in_another_signal_unit_is_model_signal_unit_mismatch(
    built: tuple[ModelPackage, dict[str, Any]],
) -> None:
    """Bug #228: an absorbance model predicted reflectance data with no error."""
    package, _ = built
    ad = package.manifest.applicability
    assert ad is not None
    assert ad.signal_unit == "absorbance"
    new = _gasoline(3, 0)
    reflectance = SpectralDataset(
        new.X, new.axis, signal_unit="reflectance", sample_ids=new.sample_ids,
        row_index=new.row_index, source_id="r",
    )  # fmt: skip
    with pytest.raises(FormatError) as raised:
        predict(package, reflectance)
    assert raised.value.code == "MODEL_SIGNAL_UNIT_MISMATCH"
    assert raised.value.params == {"expected": "absorbance", "found": "reflectance"}


def test_a_package_without_a_signal_unit_is_model_package_invalid(
    built: tuple[ModelPackage, dict[str, Any]], tmp_path: Path
) -> None:
    """Bug #228: packages written before the field existed cannot be checked, so they are refused."""
    package, _ = built
    write_model(package, tmp_path / "m.vcm")
    old = read_model(_rewrite(tmp_path / "m.vcm", lambda d: d["applicability"].pop("signal_unit")))
    with pytest.raises(FormatError) as raised:
        predict(old, _gasoline(3, 0))
    assert raised.value.code == "MODEL_PACKAGE_INVALID"
    assert raised.value.params["reason"] == "applicability"


@pytest.mark.parametrize(
    "rows",
    [
        {"row_mode": "exclude", "row_sample_ids": "s1, s4"},
        {"filter_column": "site", "filter_values": "N"},
        {"drop_missing_y": True},
    ],
)
def test_the_choice_of_training_rows_does_not_touch_new_spectra(rows: dict[str, Any]) -> None:
    """Audit F28: a model trained without an outlier could not predict a new file, and left out
    the rows of a file that has the same sample IDs."""
    train = replace(_narrow_gasoline(), metadata={"site": np.array(list("NS") * 20)})
    doc = _model_doc("model.pls", {"n_components": 3, "n_components_mode": "fixed"})
    source = next(n["node_id"] for n in doc["nodes"] if n["block_id"] == "data.dataset")
    doc["nodes"].append(_node("nd_sel", "data.select", rows))
    for edge in doc["edges"]:
        if edge["from_node"] == source:
            edge["from_node"] = "nd_sel"
    doc["edges"].append(
        {"edge_id": "eg_sel", "from_node": source, "from_port": "spectra",
         "to_node": "nd_sel", "to_port": "spectra"}
    )  # fmt: skip
    model = next(n["node_id"] for n in doc["nodes"] if n["block_id"] == "model.pls")
    package = build_package(doc, model, train, name="m", executor=_inline())
    same_ids = replace(train, y=None, y_columns=(), y_units=(), metadata=None)
    new = replace(same_ids, sample_ids=[f"new{i}" for i in range(train.n_samples)])
    for data in (new, same_ids):
        table = predict(package, data).table
        assert list(table["sample_id"]) == list(data.sample_ids)
        assert np.isfinite(table["y_pred_octane"]).all()
    assert package.manifest.pipeline.nodes[-1].params == rows  # the file still says what was done


def test_a_block_that_changed_since_the_export_is_a_warning(
    built: tuple[ModelPackage, dict[str, Any]], tmp_path: Path
) -> None:
    """Audit R1: a model saved with `normalise` 1.0.0 predicted with 1.1.0 and said nothing."""
    package, _ = built
    assert predict(package, _gasoline(3, 0)).warnings == ()

    def older(manifest: dict[str, Any]) -> None:
        for node in manifest["pipeline"]["nodes"] + manifest["states"]:  # the model too
            node["block_version"] = node["block_version"].partition(".")[0] + ".99.0"

    write_model(package, tmp_path / "m.vcm")
    old = read_model(_rewrite(tmp_path / "m.vcm", older))
    assert [(w.code, w.params) for w in predict(old, _gasoline(3, 0)).warnings] == [
        ("PIPELINE_BLOCK_VERSION_CHANGED",
         {"block_id": "preprocess.snv", "found": "1.99.0", "installed": SNV.version})
    ]  # fmt: skip
