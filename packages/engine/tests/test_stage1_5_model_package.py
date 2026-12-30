# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/test_stage1_5_model_package.py
"""Model packages in Stage 1.5: narrowed axes, model types, Y units, hostile file names
(DATA_MODEL.md §2.9, §2.10, §6.4; RISKS R136, R138, R144 a, R150 d)."""

from __future__ import annotations

import json
import os
import time
import zipfile
from collections.abc import Iterator
from concurrent.futures import Future
from itertools import pairwise
from pathlib import Path
from typing import Any, cast

import numpy as np
import pytest
from fastapi.testclient import TestClient

import vibechem_engine.api.runs as runs_module
from vibechem_core.block import State
from vibechem_core.blocks import default_registry
from vibechem_core.blocks.model.pls import PLS, PLSParams
from vibechem_core.blocks.model.plsda import PLSDA, PLSDAParams
from vibechem_core.blocks.preprocess.cut import Cut, CutParams
from vibechem_core.blocks.select.vip import VIP, VIPParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.reference_datasets import load_reference_dataset
from vibechem_engine.api import create_app
from vibechem_engine.executor import Executor
from vibechem_engine.formats import FormatError, ModelPackage, read_model, write_model
from vibechem_engine.formats.package import PackageError, build_package, check_exportable, predict
from vibechem_engine.pipeline import Pipeline

STAMP = "2026-12-12T00:00:00Z"
V1 = "/api/v1"
AUTH = {"Authorization": "Bearer t"}


class _InProcessExecutor:
    """Runs every task in this process (no worker pool)."""

    max_workers = 1

    def __init__(self, *_: Any) -> None: ...

    def submit(self, fn: Any, *args: Any) -> Future[Any]:
        fut: Future[Any] = Future()
        try:
            fut.set_result(fn(*args))
        except BaseException as exc:  # noqa: BLE001
            fut.set_exception(exc)
        return fut

    def share(self, array: Any, *, min_bytes: int = 0) -> Any:  # noqa: ARG002
        return array

    def release(self, shared: Any) -> None: ...

    def restart(self) -> None: ...

    def shutdown(self, *, kill: bool = False) -> None: ...


def _inline() -> Executor:
    return cast(Executor, _InProcessExecutor())


def _gasoline(start: int = 0, stop: int = 45, *, axis_scale: float = 1.0) -> SpectralDataset:
    """Gasoline NIR rows with octane as Y and three octane classes."""
    data = load_reference_dataset("gasoline_nir")
    y = data.target.astype(np.float64)
    low, high = np.quantile(y, [1 / 3, 2 / 3])
    n = stop - start
    return SpectralDataset(
        data.spectra[start:stop],
        Axis(data.axis * axis_scale, "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(start, stop)],
        row_index=np.arange(n),
        source_id="gasoline",
        y=y[start:stop, None],
        y_columns=["octane"],
        y_units=["RON"],
        classes=[("low", "mid", "high")[int(v > low) + int(v > high)] for v in y[start:stop]],
        class_column="grade",
    )


type Step = tuple[str, dict[str, Any]]


def _doc(*steps: Step) -> dict[str, Any]:
    """A chain ``data.dataset -> steps``; the last step is the model node ``nd_model``."""
    chain = [("data.dataset", {"dataset_id": "gas"}), *steps]
    ids = ["nd_src", *(f"nd_{i}" for i in range(1, len(steps))), "nd_model"]
    nodes = [
        {"node_id": nid, "block_id": block_id,
         "block_version": default_registry().meta(block_id).version, "params": params,
         "position": {"x": 0.0, "y": 0.0}, "label": None}
        for nid, (block_id, params) in zip(ids, chain, strict=True)
    ]  # fmt: skip
    edges = [
        {"edge_id": f"eg_{i}", "from_node": a, "from_port": "spectra", "to_node": b,
         "to_port": "spectra"}
        for i, (a, b) in enumerate(pairwise(ids))
    ]  # fmt: skip
    return {"format_version": 2, "pipeline_id": "ppl_01", "name": "gas", "revision": 0,
            "nodes": nodes, "edges": edges, "groups": [], "frames": [],
            "created_at": STAMP, "updated_at": STAMP}  # fmt: skip


def _saved(doc: dict[str, Any], data: SpectralDataset, folder: Path, **extra: Any) -> ModelPackage:
    """The package of ``doc``'s model after a trip through a ``.vcm`` file."""
    package = build_package(doc, "nd_model", data, name="gas", executor=_inline(), **extra)
    write_model(package, folder / "gas.vcm")
    return read_model(folder / "gas.vcm")


_FIXED = {"n_components": 3, "n_components_mode": "fixed"}
_PLS: Step = ("model.pls", _FIXED)
_PCR: Step = ("model.pcr", _FIXED)
_MLR: Step = ("model.mlr", {})
_CUT: Step = ("preprocess.cut", {"ranges": [[1100.0, 1250.0], [1350.0, 1420.0]]})
_NARROW: Step = ("preprocess.cut", {"ranges": [[1190.0, 1202.0]]})
_SNV: Step = ("preprocess.snv", {})
_AUTOSCALE: Step = ("preprocess.autoscale", {})
_SPA: Step = ("select.spa", {"n_segments": 3, "max_variables": 6})

# --- T4 / R136: a cut or a selection upstream of the model -----------------------------------


@pytest.mark.parametrize(
    "steps",
    [
        pytest.param((_CUT, _PLS), id="cut-pls"),
        pytest.param((_CUT, _PCR), id="cut-pcr"),
        pytest.param((_NARROW, _MLR), id="cut-mlr"),
        pytest.param((_SNV, _CUT, _AUTOSCALE, _PLS), id="snv-cut-autoscale-pls"),
        pytest.param((("select.vip", _FIXED), _PLS), id="vip-pls"),
        pytest.param((("select.vip", _FIXED), _PCR), id="vip-pcr"),
        pytest.param((_SNV, ("select.vip", _FIXED), _PLS), id="snv-vip-pls"),
        pytest.param(
            (_SNV, ("select.cars", {**_FIXED, "n_segments": 3, "n_runs": 5}), _PLS),
            id="snv-cars-pls",
        ),
        pytest.param((_CUT, _SPA, _MLR), id="cut-spa-mlr"),
        pytest.param((("select.selectivity_ratio", _FIXED), _PLS), id="selectivity_ratio-pls"),
        pytest.param((("select.jackknife", {**_FIXED, "n_segments": 5}), _PLS), id="jackknife-pls"),
        pytest.param(
            (("select.ipls", {**_FIXED, "n_segments": 3, "n_intervals": 5}), _PLS), id="ipls-pls"
        ),
        pytest.param(
            (("select.cars", {**_FIXED, "n_segments": 3, "n_runs": 5}), _PLS), id="cars-pls"
        ),
        pytest.param(
            (("data.select", {"column_mode": "include", "column_ranges": [[1100, 1250]]}), _PLS),
            id="data_select-pls",
        ),
    ],
)
def test_a_model_on_a_narrowed_axis_predicts_as_the_pipeline(
    steps: tuple[Step, ...], tmp_path: Path
) -> None:
    doc, data = _doc(*steps), _gasoline()
    run = Pipeline(doc).run({"gas": data}, seed=5, executor=_inline())
    assert run.status == "succeeded", run.errors
    want = cast(dict[str, Any], run.output("nd_model", "predictions"))

    package = _saved(doc, data, tmp_path, seed=5)
    got = predict(package, data)

    np.testing.assert_allclose(got.table["y_pred_octane"], want["y_pred_octane"], rtol=0, atol=1e-9)
    assert list(got.table["sample_id"]) == list(want["sample_id"])
    ad = package.manifest.applicability
    assert ad is not None
    assert ad.axis.values == tuple(data.axis.values)  # the raw input axis, not the narrowed one
    model = package.states[-1].arrays
    assert model["x_mean"].size < len(ad.axis.values)


def test_cut_and_selection_are_replayed_on_new_raw_spectra(tmp_path: Path) -> None:
    """Independent replay with the blocks themselves, on rows the model has not seen."""
    train, new = _gasoline(), _gasoline(45, 60)
    doc = _doc(_CUT, ("select.vip", _FIXED), _PLS)
    got = predict(_saved(doc, train, tmp_path), new)

    cut, vip, pls = Cut(), VIP(), PLS()
    cut_params = CutParams(((1100.0, 1250.0), (1350.0, 1420.0)))
    vip_params = VIPParams(n_components=3, n_components_mode="fixed")
    pls_params = PLSParams(n_components=3, n_components_mode="fixed")
    fitted_vip = vip.fit(cut.apply(train, cut_params), vip_params)
    x_train = vip.apply(cut.apply(train, cut_params), vip_params, fitted_vip)["spectra"]
    x_new = vip.apply(cut.apply(new, cut_params), vip_params, fitted_vip)["spectra"]
    want = pls.apply(x_new, pls_params, pls.fit(x_train, pls_params))

    np.testing.assert_allclose(got.table["y_pred_octane"], want["y_pred_octane"], rtol=0, atol=1e-9)
    assert got.summary["n_samples"] == 15


def test_snv_and_cars_are_replayed_on_new_raw_spectra(tmp_path: Path) -> None:
    """SNV -> CARS -> PLS by hand on unseen rows: CARS draws in ``fit`` only, so the package
    must keep the variables of its training draw."""
    train, new = _gasoline(), _gasoline(45, 60)
    cars: Step = ("select.cars", {**_FIXED, "n_segments": 3, "n_runs": 5})
    package = _saved(_doc(_SNV, cars, _PLS), train, tmp_path, seed=5)
    got = predict(package, new)

    states = {s.block_id: st for s, st in zip(package.manifest.states, package.states, strict=True)}
    keep = states["select.cars"].arrays["keep"]
    assert 0 < keep.size < train.X.shape[1]

    def snv(X: Any) -> Any:
        return (X - X.mean(axis=1, keepdims=True)) / X.std(axis=1, ddof=1, keepdims=True)

    pls = PLS()
    params = PLSParams(n_components=3, n_components_mode="fixed")
    axis = Axis(train.axis.values[keep], "nm")
    x_train, x_new = (d.with_X(snv(d.X)[:, keep], axis=axis) for d in (train, new))
    want = pls.apply(x_new, params, pls.fit(x_train, params))
    np.testing.assert_allclose(got.table["y_pred_octane"], want["y_pred_octane"], rtol=0, atol=1e-9)


def test_axis_drift_inside_the_tolerance_does_not_move_a_cut_boundary(tmp_path: Path) -> None:
    """The cut starts exactly on an axis point: a 1e-8 drift must not drop that point."""
    package = _saved(_doc(_CUT, _PLS), _gasoline(), tmp_path)
    want = predict(package, _gasoline(45, 60)).table["y_pred_octane"]
    got = predict(package, _gasoline(45, 60, axis_scale=1 - 1e-8)).table["y_pred_octane"]
    np.testing.assert_allclose(got, want, rtol=0, atol=1e-9)


def test_the_raw_axis_is_still_checked_with_a_cut_upstream(tmp_path: Path) -> None:
    train = _gasoline()
    package = _saved(_doc(_CUT, _PLS), train, tmp_path)
    already_cut = Cut().apply(train, CutParams(((1100.0, 1250.0), (1350.0, 1420.0))))
    with pytest.raises(FormatError) as raised:
        predict(package, already_cut)
    assert raised.value.code == "MODEL_AXIS_MISMATCH"


@pytest.mark.parametrize("keep", [[0, 1, 2], [0, 10_000], [-1, 0], [5, 5]])
def test_a_selection_that_does_not_fit_the_model_is_model_package_invalid(
    keep: list[int], tmp_path: Path
) -> None:
    data = _gasoline()
    package = _saved(_doc(("select.vip", _FIXED), _PLS), data, tmp_path)
    index = [s.block_id for s in package.manifest.states].index("select.vip")
    states = list(package.states)
    arrays = {**states[index].arrays, "keep": np.array(keep, dtype=np.int64)}
    states[index] = State(dict(states[index].values), arrays)
    with pytest.raises(FormatError) as raised:
        predict(ModelPackage(package.manifest, states), data)
    assert raised.value.code == "MODEL_PACKAGE_INVALID"
    assert raised.value.params["reason"] == "state"


@pytest.mark.parametrize("model", ["model.pls", "model.plsda"])
def test_a_search_max_model_behind_a_selection_is_packaged_as_cv_chose(
    model: str, tmp_path: Path
) -> None:
    searched = {"n_components": 6, "n_components_mode": "search_max"}
    doc, data = _doc(_CUT, ("select.vip", _FIXED), (model, searched)), _gasoline()
    template = doc["nodes"][0]
    for node_id, block_id, params in (
        ("nd_kf", "validate.kfold", {"k": 5}),
        ("nd_cv", "validate.cv", {}),
    ):
        version = default_registry().meta(block_id).version
        doc["nodes"].append(
            {**template, "node_id": node_id, "block_id": block_id, "block_version": version,
             "params": params}
        )  # fmt: skip
    doc["edges"] += [
        {"edge_id": f"eg_{a}_{ap}", "from_node": a, "from_port": ap, "to_node": b, "to_port": bp}
        for a, ap, b, bp in (
            ("nd_src", "spectra", "nd_kf", "spectra"),
            ("nd_model", "model", "nd_cv", "model"),
            ("nd_kf", "folds", "nd_cv", "folds"),
        )
    ]
    run = Pipeline(doc).run({"gas": data}, seed=5, executor=_inline())
    assert run.status == "succeeded", run.errors
    chosen = cast(State, run.output("nd_cv", "model"))
    x = cast(SpectralDataset, run.output("nd_2", "spectra"))
    block: Any = PLS() if model == "model.pls" else PLSDA()
    want = block.apply(x, block.params_type(), chosen)

    package = _saved(doc, data, tmp_path, seed=5)
    got = predict(package, data).table

    ad = package.manifest.applicability
    assert ad is not None
    assert ad.n_components == chosen.values["n_components"]
    columns = [c for c in want if c.startswith(("y_pred_", "score_"))]
    assert columns
    for column in columns:
        np.testing.assert_allclose(got[column], want[column], rtol=0, atol=1e-9)


# --- R138: every model type saves, or the refusal says why --------------------------------------


def test_plsda_package_predicts_the_same_classes_as_the_pipeline(tmp_path: Path) -> None:
    train, new = _gasoline(), _gasoline(45, 60)
    package = _saved(_doc(_CUT, ("model.plsda", _FIXED)), train, tmp_path)
    got = predict(package, new)

    cut_params = CutParams(((1100.0, 1250.0), (1350.0, 1420.0)))
    params = PLSDAParams(n_components=3, n_components_mode="fixed")
    state = PLSDA().fit(Cut().apply(train, cut_params), params)
    want = PLSDA().apply(Cut().apply(new, cut_params), params, state)

    assert list(got.table["class_pred"]) == list(want["class_pred"])
    for name in ("high", "low", "mid"):
        np.testing.assert_allclose(
            got.table[f"score_{name}"], want[f"score_{name}"], rtol=0, atol=1e-9
        )
    ad = package.manifest.applicability
    assert ad is not None
    assert ad.y_columns == ("high", "low", "mid")
    assert (ad.y_min, ad.y_max) == ((0.0,) * 3, (1.0,) * 3)
    # a class score has no training range to leave: indicator values above 1 are normal
    assert not got.table["outside_y_range"].any()
    assert got.summary["y_range_warning"] is False
    assert np.isfinite(got.table["t2"]).all()
    assert got.y_units == ()


def test_plsda_with_other_class_names_than_the_manifest_is_invalid(tmp_path: Path) -> None:
    data = _gasoline()
    package = _saved(_doc(("model.plsda", _FIXED)), data, tmp_path)
    values = {**package.states[0].values, "classes": ["a", "b", "c"]}
    broken = ModelPackage(package.manifest, [State(values, dict(package.states[0].arrays))])
    with pytest.raises(FormatError) as raised:
        predict(broken, data)
    assert raised.value.params["reason"] == "state"


def _model_blocks() -> set[str]:
    return {m.block_id for m in default_registry().metadata() if m.block_class == "model"}


@pytest.mark.parametrize("block_id", sorted(_model_blocks()))
def test_every_model_type_saves_or_says_why_not(block_id: str, tmp_path: Path) -> None:
    params = _FIXED if block_id in {"model.pls", "model.pcr", "model.plsda"} else {}
    doc = _doc(_NARROW, (block_id, params))
    if block_id in {"model.pls", "model.pcr", "model.mlr", "model.plsda"}:
        assert predict(_saved(doc, _gasoline(), tmp_path), _gasoline()).summary["n_samples"] == 45
        return
    with pytest.raises(PackageError) as raised:
        check_exportable(doc, "nd_model")
    assert raised.value.location == "node_id"
    message = str(raised.value)
    assert message.startswith(f"{block_id} cannot be exported as a model package: ")
    assert "T²" in message  # what the package needs and this model lacks


# --- R150 d: Y units ----------------------------------------------------------------------------


@pytest.mark.parametrize("model", [_PLS, _PCR, _MLR])
def test_y_units_travel_with_the_package_to_the_prediction(model: Step, tmp_path: Path) -> None:
    package = _saved(_doc(_NARROW, model), _gasoline(), tmp_path)
    assert package.states[-1].values["y_units"] == ["RON"]
    assert predict(package, _gasoline(45, 60)).y_units == ("RON",)


def test_a_package_without_y_units_still_predicts(tmp_path: Path) -> None:
    package = _saved(_doc(_PLS), _gasoline(), tmp_path)
    values = {k: v for k, v in package.states[0].values.items() if k != "y_units"}
    old = ModelPackage(package.manifest, [State(values, dict(package.states[0].arrays))])
    assert predict(old, _gasoline()).y_units == ()


@pytest.mark.parametrize("units", ["RON", [1], ["RON", "x"], {"octane": "RON"}])
def test_bad_y_units_are_model_package_invalid(units: Any, tmp_path: Path) -> None:
    package = _saved(_doc(_PLS), _gasoline(), tmp_path)
    values = {**package.states[0].values, "y_units": units}
    broken = ModelPackage(package.manifest, [State(values, dict(package.states[0].arrays))])
    with pytest.raises(FormatError) as raised:
        predict(broken, _gasoline())
    assert raised.value.code == "MODEL_PACKAGE_INVALID"


# --- U15 / R144 a: the routes, with hostile file names --------------------------------------------


class _Project:
    """An open project holding the gasoline rows, with helpers for the routes under test."""

    def __init__(self, client: TestClient, folder: Path) -> None:
        self.client, self.folder = client, folder
        made = self.post(f"{V1}/projects", {"path": str(folder), "name": "Gasoline"})
        self.url = f"{V1}/projects/{made.json()['project_id']}"
        data = _gasoline()
        assert data.y is not None
        assert data.classes is not None
        rows = [["sample_id", "octane", "grade", *(f"{v:g}" for v in data.axis.values)]]
        for i, sid in enumerate(data.sample_ids):
            cells = [sid, repr(float(data.y[i, 0])), data.classes[i]]
            rows.append([*cells, *(repr(float(v)) for v in data.X[i])])
        table = folder.parent / "gas.csv"
        table.write_text("\n".join(",".join(r) for r in rows))
        seen = self.post(f"{self.url}/imports", {"paths": [str(table)]}).json()
        spectral = seen["suggested_roles"].pop("spectral_columns")
        roles = {
            **seen["suggested_roles"],
            "spectral_columns": {"from": spectral["from"], "to": spectral["to"]},
            "axis_unit": "nm",
            "signal_unit": "absorbance",
            "y": ["octane"],
        }
        done = self.post(
            f"{self.url}/imports/{seen['import_id']}/commit",
            {"name": "gas", "roles": roles, "interpolate_to": None},
        )
        assert done.is_success, done.text
        self.dataset_id: str = done.json()["dataset_id"]

    def post(self, url: str, body: dict[str, Any]) -> Any:
        # json.dumps escapes a lone surrogate, which httpx's own encoder refuses
        return self.client.post(
            url,
            content=json.dumps(body).encode("ascii"),
            headers={**AUTH, "Content-Type": "application/json"},
        )

    def pipeline(self, *steps: Step) -> str:
        doc = self.post(f"{self.url}/pipelines", {"name": "p"}).json()
        made = _doc(*steps)
        made["nodes"][0]["params"] = {"dataset_id": self.dataset_id}
        put = self.client.put(
            f"{self.url}/pipelines/{doc['pipeline_id']}",
            json={**doc, "nodes": made["nodes"], "edges": made["edges"]},
            headers={**AUTH, "If-Match": "0"},
        )
        assert put.is_success, put.text
        return str(doc["pipeline_id"])

    def export(self, pipeline_id: str, output_path: str) -> Any:
        return self.post(
            f"{self.url}/exports",
            {"kind": "model", "format": "vcm", "pipeline_id": pipeline_id, "node_id": "nd_model",
             "output_path": output_path},
        )  # fmt: skip

    def predict(self, model_path: str) -> Any:
        return self.post(
            f"{self.url}/predictions", {"model_path": model_path, "dataset_id": self.dataset_id}
        )

    def finished(self, export_id: str) -> dict[str, Any]:
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            response = self.client.get(f"{self.url}/exports/{export_id}", headers=AUTH)
            body: dict[str, Any] = response.json()
            if body["status"] in ("succeeded", "failed"):
                return body
            time.sleep(0.02)
        raise AssertionError("export did not finish")


@pytest.fixture
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[_Project]:
    monkeypatch.setattr(runs_module, "make_executor", _InProcessExecutor)
    with TestClient(create_app("t"), raise_server_exceptions=False) as client:
        yield _Project(client, tmp_path / "gas.vibechem")


def test_a_cut_model_exports_and_predicts_through_the_api(
    project: _Project, tmp_path: Path
) -> None:
    out = tmp_path / "cut.vcm"
    started = project.export(project.pipeline(_CUT, ("select.vip", _FIXED), _PLS), str(out))
    assert started.status_code == 202, started.text
    finished = project.finished(started.json()["export_id"])
    assert finished["status"] == "succeeded", finished
    done = project.predict(str(out))
    assert done.status_code == 202, done.text
    body = done.json()
    assert body["applicability"]["n_samples"] == 45
    assert body["y_units"] == [""]  # the import asks for no unit


def test_the_api_says_why_a_model_type_cannot_be_exported(
    project: _Project, tmp_path: Path
) -> None:
    refused = project.export(project.pipeline(("model.ridge", {})), str(tmp_path / "r.vcm"))
    assert refused.status_code == 422
    body = refused.json()
    assert body["code"] == "REQUEST_INVALID"
    (error,) = body["params"]["errors"]
    assert error["location"] == "body.node_id"
    assert "model.ridge cannot be exported as a model package: " in str(error)


_HOSTILE = {
    "nul": "nul\0byte.vcm",
    "newline": "line\nbreak.vcm",
    "surrogate": "surrogate\ud800.vcm",
    "parent": "../escape.vcm",
    "nested parent": "a/../../escape.vcm",
    "too long": "x" * 400 + ".vcm",
}
if os.name == "nt":  # other systems allow these characters in a file name
    _HOSTILE.update({"stream": "stream.json:x.vcm", "reserved": 'bad<>|?*".vcm'})


@pytest.mark.parametrize("name", _HOSTILE.values(), ids=_HOSTILE.keys())
def test_a_hostile_output_name_is_a_coded_4xx(project: _Project, tmp_path: Path, name: str) -> None:
    folder = tmp_path / "out"
    folder.mkdir()
    pipeline_id = project.pipeline(_PLS)
    before = sorted(tmp_path.rglob("*"))
    response = project.export(pipeline_id, f"{folder}/{name}")
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "REQUEST_INVALID"
    assert sorted(tmp_path.rglob("*")) == before


@pytest.mark.parametrize("name", _HOSTILE.values(), ids=_HOSTILE.keys())
def test_a_hostile_model_path_is_a_coded_4xx(project: _Project, tmp_path: Path, name: str) -> None:
    response = project.predict(f"{tmp_path}/{name}")
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "REQUEST_INVALID"


def test_a_model_may_not_replace_a_folder(project: _Project, tmp_path: Path) -> None:
    (tmp_path / "folder.vcm").mkdir()
    response = project.export(project.pipeline(_PLS), str(tmp_path / "folder.vcm"))
    assert response.status_code == 422
    assert response.json()["code"] == "PROJECT_PATH_NOT_WRITABLE"


@pytest.mark.parametrize(
    "entry",
    [
        "../evil.npy",
        "states/../../evil",
        "states/²/state.json",
        "states/99999999999/state.json",
        "states/0/arrays/٣.npy",
        "C:/evil",
    ],
)
def test_a_hostile_entry_name_in_a_package_is_model_package_invalid(
    project: _Project, tmp_path: Path, entry: str
) -> None:
    _saved(_doc(_PLS), _gasoline(), tmp_path)
    with zipfile.ZipFile(tmp_path / "gas.vcm", "a") as zf:
        zf.writestr(entry, b"0")
    response = project.predict(str(tmp_path / "gas.vcm"))
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "MODEL_PACKAGE_INVALID"
    assert response.json()["params"]["reason"] == "entry"
