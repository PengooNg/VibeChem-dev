# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/tests/reference/test_stage6_reference.py
"""Reference-report rows for ``data.transform_columns`` and ``preprocess.scale`` (Stage 6.5).

Every expected value is a written-out constant or hand calculation, not a NumPy result.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from vibechem_core.block import parse_params
from vibechem_core.blocks.data.transform_columns import TransformColumns, TransformColumnsParams
from vibechem_core.blocks.preprocess.scaling import Scale, ScaleParams
from vibechem_core.data import Axis, SpectralDataset
from vibechem_core.testing import assert_reference


def make_dataset(X: Any, y: Any) -> SpectralDataset:
    x = np.asarray(X, dtype=np.float64)
    n, p = int(x.shape[0]), int(x.shape[1])
    return SpectralDataset(
        x,
        Axis(np.arange(1.0, p + 1.0), "nm"),
        signal_unit="absorbance",
        sample_ids=[f"s{i}" for i in range(n)],
        row_index=np.arange(n),
        source_id="ds_test",
        y=y,
        y_columns=["c"],
        y_units=["%"],
    )


@pytest.mark.parametrize(
    ("params", "value", "expected", "source"),
    [
        ({"method": "log10"}, 2.0, 0.30102999566398120, "log10(2), OEIS A007524"),
        ({"method": "ln", "offset": 1.0}, 9.0, 2.3025850929940457, "ln(10), OEIS A002392"),
        ({"method": "sqrt", "offset": -1.0}, 3.0, 1.4142135623730950, "sqrt(2), OEIS A002193"),
        ({"method": "power", "exponent": 3.0}, -1.5, -3.375, "hand calculation: (-3/2)^3 = -27/8"),
        ({"method": "inverse", "offset": 3.0}, 5.0, 0.125, "hand calculation: 1/(5 + 3)"),
    ],
)
def test_transform_columns(
    params: dict[str, Any], value: float, expected: float, source: str
) -> None:
    out = TransformColumns().apply(
        make_dataset([[1.0, 2.0]], [[value]]), parse_params(TransformColumnsParams, params)
    )
    assert out.y is not None
    assert_reference(
        method=f"data.transform_columns {params['method']}",
        dataset="hand calculation, one Y value",
        actual=float(out.y[0, 0]),
        expected=expected,
        rtol=1e-10,
        atol=1e-12,
        source=source,
    )


@pytest.mark.parametrize("target", ["X", "y"])
@pytest.mark.parametrize(
    ("method", "expected", "source"),
    [
        ("mean_centre", 4.0, "7 - 3"),
        ("autoscale", 2.0, "(7 - 3) / 2"),
        ("pareto", 2.8284271247461901, "(7 - 3) / sqrt(2) = 2 sqrt(2)"),
        ("range_scale", 1.0, "(7 - 3) / (5 - 1)"),
        ("shift_scale", 5.5, "0.5 * 7 + 2"),
    ],
)
def test_scale(method: str, expected: float, source: str, target: str) -> None:
    # Training column [1, 3, 5]: mean 3, SD (ddof 1) sqrt(8 / 2) = 2, range 4; new value 7.
    column = [[1.0], [3.0], [5.0]]
    params = parse_params(
        ScaleParams, {"method": method, "target": target, "offset": 2.0, "scale": 0.5}
    )
    state = Scale().fit(make_dataset(column, column), params)
    out = Scale().apply(make_dataset([[7.0]], [[7.0]]), params, state)
    values = out.X if target == "X" else out.y
    assert values is not None
    assert_reference(
        method=f"preprocess.scale {method} (target {target}, new row, training statistics)",
        dataset="hand calculation 3x1",
        actual=float(values[0, 0]),
        expected=expected,
        rtol=1e-10,
        atol=1e-12,
        source=f"hand calculation: {source}",
    )
