# SPDX-License-Identifier: GPL-3.0-or-later
# packages/engine/tests/formats/test_model.py
"""Model package v1: round trip and rejection of unsafe or invalid zips (DATA_MODEL.md §6.4)."""

from __future__ import annotations

import copy
import io
import json
import pickle
import zipfile
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from vibechem_core.block import State
from vibechem_engine.formats import (
    FormatError,
    ModelManifest,
    ModelPackage,
    read_model,
    write_model,
)

PIPELINE: dict[str, Any] = {
    "format_version": 3,
    "pipeline_id": "ppl_01JD8V",
    "name": "NIR SNV",
    "revision": 0,
    "nodes": [
        {"node_id": "nd_b", "block_id": "preprocess.snv", "block_version": "1.0.0",
         "params": {}, "position": {"x": 0.0, "y": 0.0}, "label": None},
    ],
    "edges": [],
    "created_at": "2026-11-17T05:45:00Z",
    "updated_at": "2026-11-17T05:45:00Z",
}  # fmt: skip
MANIFEST: dict[str, Any] = {
    "format_version": 1,
    "name": "honey_pls_v3",
    "vibechem_version": "1.0.0",
    "trained_at": "2026-11-17T06:10:00Z",
    "pipeline": PIPELINE,
    "states": [{"node_id": "nd_b", "block_id": "preprocess.snv", "block_version": "1.0.0"}],
}
STATE = State(
    {"n_lv": 3, "algorithm": "nipals"}, {"W": np.arange(6.0).reshape(3, 2), "mean": [1.5]}
)


def package() -> ModelPackage:
    return ModelPackage(ModelManifest.model_validate_json(json.dumps(MANIFEST)), [STATE])


def test_round_trip(tmp_path: Path) -> None:
    path = tmp_path / "m.vcm"
    write_model(package(), path)
    back = read_model(path)
    assert back.manifest == package().manifest
    assert dict(back.states[0].values) == dict(STATE.values)
    assert list(back.states[0].arrays) == ["W", "mean"]
    for name, array in STATE.arrays.items():
        np.testing.assert_array_equal(back.states[0].arrays[name], array)
    assert sorted(zipfile.ZipFile(path).namelist()) == [
        "manifest.json",
        "states/0/arrays/0.npy",
        "states/0/arrays/1.npy",
        "states/0/state.json",
    ]


def zip_with(tmp_path: Path, entries: dict[str, bytes], manifest: object = MANIFEST) -> Path:
    path = tmp_path / "bad.vcm"
    with zipfile.ZipFile(path, "w") as zf:
        if manifest is not None:
            zf.writestr("manifest.json", json.dumps(manifest))
        for name, data in entries.items():
            zf.writestr(name, data)
    return path


def npy(array: np.ndarray[Any, Any], *, allow_pickle: bool = False) -> bytes:
    buffer = io.BytesIO()
    np.save(buffer, array, allow_pickle=allow_pickle)
    return buffer.getvalue()


GOOD_STATE = {
    "states/0/state.json": json.dumps({"state_version": 1, "values": {}, "arrays": ["a"]}).encode(),
    "states/0/arrays/0.npy": npy(np.zeros(2)),
}


def params_of(path: Path) -> dict[str, Any]:
    with pytest.raises(FormatError) as info:
        read_model(path)
    assert info.value.code == "MODEL_PACKAGE_INVALID"
    return dict(info.value.params)


def test_hand_built_zip_is_read(tmp_path: Path) -> None:
    states = read_model(zip_with(tmp_path, GOOD_STATE)).states
    np.testing.assert_array_equal(states[0].arrays["a"], np.zeros(2))


@pytest.mark.parametrize(
    "entry",
    [
        "../evil.json",
        "states/0/../../evil",
        "/abs.json",
        "states/0/arrays/x.pkl",
        "states/1/state.json",
        "states/00/state.json",
        "states/٣/state.json",
    ],
)
def test_rejects_unexpected_entries(tmp_path: Path, entry: str) -> None:
    params = params_of(zip_with(tmp_path, {**GOOD_STATE, entry: b"{}"}))
    assert params == {"reason": "entry", "entry": entry}


def test_rejects_missing_manifest(tmp_path: Path) -> None:
    assert params_of(zip_with(tmp_path, GOOD_STATE, manifest=None))["reason"] == "entry"


def test_rejects_pickled_array(tmp_path: Path) -> None:
    entries = {
        **GOOD_STATE,
        "states/0/arrays/0.npy": npy(np.array([{"a": 1}], dtype=object), allow_pickle=True),
    }
    params = params_of(zip_with(tmp_path, entries))
    assert params["reason"] == "state"
    assert params["index"] == 0


def test_rejects_missing_state(tmp_path: Path) -> None:
    assert params_of(zip_with(tmp_path, {}))["reason"] == "state"


def test_rejects_not_a_zip(tmp_path: Path) -> None:
    path = tmp_path / "m.vcm"
    path.write_bytes(pickle.dumps({"a": 1}))
    assert params_of(path)["reason"] == "zip"


def test_rejects_too_large(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("vibechem_engine.formats.model.MAX_MODEL_BYTES", 100)
    assert params_of(zip_with(tmp_path, GOOD_STATE))["reason"] == "too_large"


@pytest.mark.parametrize(
    ("change", "location"),
    [
        ({"block_version": "2.0.0"}, ""),
        ({"node_id": "nd_zz"}, ""),
    ],
)
def test_manifest_states_must_match_nodes(
    tmp_path: Path, change: dict[str, str], location: str
) -> None:
    manifest = copy.deepcopy(MANIFEST)
    manifest["states"][0].update(change)
    params = params_of(zip_with(tmp_path, GOOD_STATE, manifest))
    assert params["reason"] == "schema"
    assert params["location"] == location


def test_package_needs_one_state_per_entry() -> None:
    with pytest.raises(ValueError, match="1 manifest entries"):
        ModelPackage(package().manifest, [])


def test_rejects_extra_array_file(tmp_path: Path) -> None:
    params = params_of(zip_with(tmp_path, {**GOOD_STATE, "states/0/arrays/1.npy": npy(np.ones(1))}))
    assert params["reason"] == "state"


def test_rejects_array_header_larger_than_data(tmp_path: Path) -> None:
    buffer = io.BytesIO()
    header = {"descr": "<f8", "fortran_order": False, "shape": (40_000_000_000,)}
    np.lib.format.write_array_header_1_0(buffer, header)  # type: ignore[no-untyped-call]
    entries = {**GOOD_STATE, "states/0/arrays/0.npy": buffer.getvalue() + bytes(8)}
    params = params_of(zip_with(tmp_path, entries))
    assert params["reason"] == "state"
    assert "shape" in str(params["detail"])


@pytest.mark.parametrize("flag", [0x20, 0x40])
def test_rejects_unsupported_zip_flags(tmp_path: Path, flag: int) -> None:
    path = zip_with(tmp_path, GOOD_STATE)
    data = bytearray(path.read_bytes())
    at = data.index(b"PK") + 8  # flag bits of the first central directory entry
    data[at] |= flag
    path.write_bytes(bytes(data))
    assert params_of(path)["reason"] == "zip"


def test_rejects_long_state_index(tmp_path: Path) -> None:
    entry = f"states/{'9' * 5000}/state.json"
    assert params_of(zip_with(tmp_path, {**GOOD_STATE, entry: b"{}"}))["reason"] == "entry"


def test_embedded_pipeline_version_error_names_pipeline(tmp_path: Path) -> None:
    manifest = copy.deepcopy(MANIFEST)
    manifest["pipeline"]["format_version"] = 4
    params = params_of(zip_with(tmp_path, GOOD_STATE, manifest))
    assert params == {"reason": "version", "found": 4, "supported": 3, "location": "pipeline"}


def test_embedded_v1_pipeline_migrates_to_v3(tmp_path: Path) -> None:
    manifest = copy.deepcopy(MANIFEST)
    manifest["pipeline"]["format_version"] = 1
    pkg = read_model(zip_with(tmp_path, GOOD_STATE, manifest))
    assert pkg.manifest.pipeline.format_version == 3
    assert pkg.manifest.pipeline.groups == ()
    assert pkg.manifest.pipeline.frames == ()
    assert pkg.manifest.pipeline.annotations == ()


APPLICABILITY: dict[str, Any] = {
    "model_node": "nd_b", "input_node": "nd_b", "n_train": 20, "n_components": 3,
    "confidence": 0.95, "axis": {"unit": "nm", "values": [1100.0, 1102.0, 1104.0]},
    "y_columns": ["octane"], "y_min": [85.0], "y_max": [89.5],
    "t2_limit": 9.1, "q_limit": 0.4, "q_limit_approximated": False,
}  # fmt: skip


def test_applicability_round_trips_in_the_manifest(tmp_path: Path) -> None:
    manifest = ModelManifest.model_validate_json(
        json.dumps({**MANIFEST, "applicability": APPLICABILITY})
    )
    path = tmp_path / "m.vcm"
    write_model(ModelPackage(manifest, [STATE]), path)
    assert read_model(path).manifest.applicability == manifest.applicability


@pytest.mark.parametrize(
    "change",
    [
        {"y_min": [1.0, 2.0]},  # one value per column
        {"y_min": [90.0]},  # above y_max
        {"axis": {"unit": "nm", "values": [1.0, 3.0, 2.0]}},  # not monotonic
        {"t2_limit": 0.0},
        {"q_limit": float("nan")},
        {"confidence": 1.0},
        {"extra": 1},
    ],
)
def test_bad_applicability_is_a_schema_error(change: dict[str, Any]) -> None:
    doc = {**MANIFEST, "applicability": {**APPLICABILITY, **change}}
    with pytest.raises(ValueError):  # noqa: PT011  (pydantic ValidationError)
        ModelManifest.model_validate(doc)


def test_manifest_seed_is_optional_and_must_be_nonnegative(tmp_path: Path) -> None:
    # packages written before 0.2.1 have no seed
    old = read_model(zip_with(tmp_path, GOOD_STATE))
    assert old.manifest.seed is None
    manifest = ModelManifest.model_validate_json(json.dumps({**MANIFEST, "seed": 7}))
    assert manifest.seed == 7
    params = params_of(zip_with(tmp_path, GOOD_STATE, {**MANIFEST, "seed": -1}))
    assert params["reason"] == "schema"


def test_applicability_accepts_null_q_limit_and_refuses_nan() -> None:
    manifest = ModelManifest.model_validate_json(
        json.dumps({**MANIFEST, "applicability": {**APPLICABILITY, "q_limit": None}})
    )
    assert manifest.applicability is not None
    assert manifest.applicability.q_limit is None
    with pytest.raises(ValueError):  # noqa: PT011  (pydantic ValidationError)
        ModelManifest.model_validate_json(
            json.dumps({**MANIFEST, "applicability": {**APPLICABILITY, "q_limit": float("nan")}})
        )


def test_rejects_deflated_zip_bomb_with_spoofed_file_size(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A deflated entry with a spoofed tiny declared file_size must never expand into RAM:
    # rejected either by streaming size cap (too_large) or CRC/header mismatch (zip).
    monkeypatch.setattr("vibechem_engine.formats.model.MAX_MODEL_BYTES", 2_048)
    path = tmp_path / "deflated.vcm"
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(MANIFEST))
        zf.writestr("states/0/state.json", GOOD_STATE["states/0/state.json"])
        zf.writestr("states/0/arrays/0.npy", b"\x00" * 50_000)
    raw = bytearray(path.read_bytes())
    needle = (50_000).to_bytes(4, "little")
    patched = raw.replace(needle, (10).to_bytes(4, "little"))
    assert patched != raw
    bombed = tmp_path / "bomb.vcm"
    bombed.write_bytes(bytes(patched))
    params = params_of(bombed)
    assert params["reason"] in ("too_large", "zip")

    # Even if a zip reader yields more bytes than declared, _read_bounded caps actual bytes.
    from vibechem_engine.formats.model import (  # noqa: PLC0415
        _read_bounded,  # pyright: ignore[reportPrivateUsage]
    )

    class _FakeZip:
        def open(self, _info: object, _mode: str = "r") -> io.BytesIO:
            return io.BytesIO(b"\x00" * 10_000)

    with pytest.raises(FormatError) as exc:
        _read_bounded(_FakeZip(), zipfile.ZipInfo("x"), max_bytes=1_024, budget=10_000)  # type: ignore[arg-type]
    assert exc.value.params["reason"] == "too_large"
    assert exc.value.params["limit"] == 1_024


def test_rejects_oversized_state_json_r52(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("vibechem_engine.formats.model.MAX_JSON_BYTES", 1_024)
    big_state = json.dumps({"values": {"pad": "x" * 2_000}, "arrays": []}).encode()
    path = zip_with(tmp_path, {"states/0/state.json": big_state})
    params = params_of(path)
    assert params["reason"] == "too_large"


def test_rejects_forged_npy_v3_0_huge_shape(tmp_path: Path) -> None:
    header = b"{'descr': '<f8', 'fortran_order': False, 'shape': (1000000000,), }"
    npy_v3 = b"\x93NUMPY\x03\x00" + len(header).to_bytes(4, "little") + header + b"\x00" * 8
    entries = {**GOOD_STATE, "states/0/arrays/0.npy": npy_v3}
    params = params_of(zip_with(tmp_path, entries))
    assert params["reason"] == "state"
    assert params["index"] == 0


@pytest.mark.parametrize("version", [1, 2, 3])
@pytest.mark.parametrize("damage", [b"\x01", b"\x0c(", b"'''", b"\x00", b"[" * 300])
def test_damaged_array_header_is_a_state_error(tmp_path: Path, version: int, damage: bytes) -> None:
    """Audit F20: ``tokenize.TokenError`` and others came out of the header parser uncoded."""
    header = b"{'descr': '<f8', 'fortran_order': False, 'shape': (1L,), " + damage + b"}\n"
    size = len(header).to_bytes(2 if version == 1 else 4, "little")
    npy_bytes = b"\x93NUMPY" + bytes([version, 0]) + size + header + b"\x00" * 8
    entries = {**GOOD_STATE, "states/0/arrays/0.npy": npy_bytes}
    params = params_of(zip_with(tmp_path, entries))
    assert (params["reason"], params["index"]) == ("state", 0)


def test_impossible_array_shapes_are_state_errors(tmp_path: Path) -> None:
    """No bytes are missing (one length is 0), but NumPy cannot count such a shape."""
    for version, shape in ((1, (2**70, 0)), (3, (2**70, 0)), (1, (-(2**70), 1))):
        header = f"{{'descr': '<f8', 'fortran_order': False, 'shape': {shape}, }}\n".encode()
        size = len(header).to_bytes(2 if version == 1 else 4, "little")
        data = b"\x93NUMPY" + bytes([version, 0]) + size + header
        params = params_of(zip_with(tmp_path, {**GOOD_STATE, "states/0/arrays/0.npy": data}))
        assert params["reason"] == "state"


def test_damaged_packages_end_in_a_coded_error(tmp_path: Path) -> None:
    """Audit F20: random bytes in an array header, and anywhere in the zip."""
    good = zip_with(tmp_path, GOOD_STATE).read_bytes()
    array = GOOD_STATE["states/0/arrays/0.npy"]
    rng = np.random.default_rng(20261224)
    for i in range(400):
        if i % 2:
            raw = bytearray(array)
            for at in rng.integers(0, 90, 4):
                raw[at] = int(rng.integers(256))
            path = zip_with(tmp_path, {**GOOD_STATE, "states/0/arrays/0.npy": bytes(raw)})
        else:
            raw = bytearray(good)
            for at in rng.integers(0, len(raw), 6):
                raw[at] = int(rng.integers(256))
            path = tmp_path / "damaged.vcm"
            path.write_bytes(bytes(raw))
        try:
            read_model(path)
        except FormatError as exc:
            assert exc.code == "MODEL_PACKAGE_INVALID"  # noqa: PT017


def test_entry_at_an_impossible_place_is_a_zip_error(tmp_path: Path) -> None:
    """A negative offset made ``zipfile`` seek before the file: an ``OSError``, not a code."""
    path = zip_with(tmp_path, GOOD_STATE)
    raw = bytearray(path.read_bytes())
    end = raw.index(b"PK\x05\x06")
    raw[end + 16 : end + 20] = (int.from_bytes(raw[end + 16 : end + 20], "little") + 9).to_bytes(
        4, "little"
    )
    path.write_bytes(bytes(raw))
    assert params_of(path)["reason"] == "zip"
