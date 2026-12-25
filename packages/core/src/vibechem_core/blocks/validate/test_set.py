# SPDX-License-Identifier: GPL-3.0-or-later
# packages/core/src/vibechem_core/blocks/validate/test_set.py
"""
Block:          External test-set validation
Class:          validate
Ports:          in  -> model   : Model (applied as is; not re-fitted)
                in  -> spectra : Spectra (requires y for regression or classes for classification)
                out -> results : Results (kind = test_set)
Reference:      ISO 12099:2010; Fearn (2002), NIR news 13(6), 12-13;
                Bellon-Maurel et al. (2010), TrAC 29(9), 1073-1081;
                Fawcett (2006), Pattern Recognit. Lett. 27, 861-874
METHODS:        docs/METHODS.md#test-set, #regression-metrics, #classification-metrics
Implementation: own NumPy code on ``model.pls`` / ``model.plsda`` and ``vibechem_core.metrics``
Fitted:         No (applies the fitted model to an independent test set)
Reviewer:       Quan

Applies an already-fitted regression (``model.pls``) or classification (``model.plsda``)
model to external test spectra and reports set-``p`` metrics (RMSEP, R²p, SEP, bias,
slope, RPDp, RPIQp; or accuracy, sensitivity, specificity, AUC). Refuses any overlap
between ``spectra.row_index`` and ``model.fitted_rows`` (same ``source_id``) with
``PIPELINE_LEAKAGE`` (DATA_MODEL.md §4.6).

``spectra`` has been through the model's whole training chain (the engine replays it), so
with a ``y_transform`` its y is scaled and is mapped back to original Y units before the
metrics. A model still at its searched maximum LV count (``n_components_mode =
search_max``, not cut by ``validate.cv``) is scored as it is, with the warning
``BLOCK_INPUT_REQUIREMENT_MISSING`` (``requirement`` ``validated_n_components``).
"""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from typing import Any, ClassVar, cast

import numpy as np
from numpy.typing import NDArray

from vibechem_core.block import BLOCK_INPUT_REQUIREMENT_MISSING, Block, Param, State, port
from vibechem_core.blocks.model._classify import predict_classifier_table, simca_membership
from vibechem_core.blocks.model.pls import (
    original_y,
    pls_diagnostics,
    predict_linear,
    truncate,
)
from vibechem_core.blocks.model.plsda import PLSDA, PLSDAParams
from vibechem_core.blocks.split import BLOCK_MISSING_VALUES
from vibechem_core.data import Results, SpectralDataset
from vibechem_core.errors import BlockInputError, VibeChemWarning
from vibechem_core.metrics import classification_metrics, regression_metrics

# Error code defined in engine/compiler (DATA_MODEL.md §7); raised here at run time when
# test rows overlap Model.fitted_rows (DATA_MODEL.md §4.6).
_PIPELINE_LEAKAGE = "PIPELINE_LEAKAGE"


@dataclass(frozen=True)
class TestSetParams:
    __test__: ClassVar[bool] = False
    micro_metrics: bool = Param(False, advanced=True)
    severe_imbalance_ratio: float = Param(20.0, min=1.0, advanced=True)


class TestSet(Block):
    __test__: ClassVar[bool] = False
    block_id = "validate.test_set"
    version = "1.0.3"  # every test row is judged (audit R3); new cache keys
    icon = "glyph-test-set"
    references = ("iso12099_2010", "fearn2002sep", "bellonmaurel2010rpiq", "fawcett2006roc")
    fitted = False
    cost = "light"
    inputs = (port("model", "Model"), port("spectra", "Spectra"))
    outputs = (port("results", "Results"),)
    params_type = TestSetParams

    def apply(self, model: State, spectra: SpectralDataset, params: TestSetParams) -> Results:
        # Step 1: Run-time leakage guard — reject any overlap with the model's training rows
        if model.fitted_rows is not None:
            overlap = model.fitted_rows.overlapping_rows(spectra)
            if overlap.size:
                raise BlockInputError(
                    _PIPELINE_LEAKAGE,
                    {
                        "port_id": "spectra",
                        "source_id": spectra.source_id,
                        "n_overlap": int(overlap.size),
                    },
                )

        # Step 2: Verify the input state is a predictive model (PLS, PLS-DA or classifier)
        if "model_type" not in model.values and (
            "coefficients" not in model.arrays or "y_columns" not in model.values
        ):
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING,
                {"port_id": "model", "requirement": "predictive_model"},
            )
        classes = cast(list[str] | None, model.values.get("classes"))
        # A model without a tuning parameter (MLR) reports n_lv = 1, as validate.cv does
        no_sweep = model.values.get("tuning_param", "n_components") is None
        n_lv = 1.0 if no_sweep else float(cast(int, model.values["n_components"]))
        # PCA-LDA is left out: its cut state still says search_max (model/_classify.py)
        if (
            "model_type" not in model.values
            and model.values.get("n_components_mode") == "search_max"
        ):
            warnings.warn(
                VibeChemWarning(
                    BLOCK_INPUT_REQUIREMENT_MISSING,
                    {
                        "port_id": "model",
                        "requirement": "validated_n_components",
                        "n_components": int(n_lv),
                    },
                ),
                stacklevel=2,
            )
        fitted_summary = None if model.fitted_rows is None else model.fitted_rows.to_dict()
        base_pred: dict[str, NDArray[Any]] = {
            "row_index": spectra.row_index,
            "sample_id": np.asarray(spectra.sample_ids, dtype=np.str_),
            "fold": np.zeros(spectra.n_samples, dtype=np.int64),
            "repeat": np.zeros(spectra.n_samples, dtype=np.int64),
        }

        # Step 3: Predict on the test set and compute METHODS.md §8 set-"p" metrics
        if classes is not None:
            if spectra.classes is None:
                raise BlockInputError(
                    BLOCK_INPUT_REQUIREMENT_MISSING,
                    {"port_id": "spectra", "requirement": "classes"},
                )
            if "model_type" in model.values:
                pred_table = predict_classifier_table(model, spectra)
            else:
                pred_table = PLSDA().apply(spectra, PLSDAParams(), model)
            scores = np.column_stack([pred_table[f"score_{c}"] for c in classes])
            truth = np.asarray(spectra.classes, dtype=np.str_)
            labels = np.asarray(classes, dtype=np.str_)
            metrics, per_class = classification_metrics(
                truth,
                pred_table["class_pred"],
                scores,
                labels,
                "p",
                micro=params.micro_metrics,
                severe_imbalance_ratio=params.severe_imbalance_ratio,
            )
            predictions: dict[str, NDArray[Any]] = {
                **base_pred,
                "class_true": truth,
                "class_pred": pred_table["class_pred"],
                **{f"score_{c}": scores[:, g] for g, c in enumerate(classes)},
                **simca_membership(model, scores),
            }
            return Results(
                kind="test_set",
                metrics={**metrics, "n_lv": n_lv},
                y_unit=None,
                predictions=predictions,
                details={
                    "per_class": per_class,
                    "n_test": spectra.n_samples,
                    "fitted_rows": fitted_summary,
                },
            )

        if spectra.y is None:
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING, {"port_id": "spectra", "requirement": "y"}
            )
        if np.isnan(spectra.y).any():
            raise BlockInputError(BLOCK_MISSING_VALUES, {"port_id": "spectra"})
        columns = cast(list[str], model.values["y_columns"])
        if spectra.y.shape[1] != len(columns):
            raise BlockInputError(
                BLOCK_INPUT_REQUIREMENT_MISSING,
                {"port_id": "spectra", "requirement": "y", "expected": list(columns)},
            )
        y_true = original_y(model, spectra)
        pred_table = predict_linear(spectra, model)
        per_column = {
            col: regression_metrics(y_true[:, j], pred_table[f"y_pred_{col}"], "p")
            for j, col in enumerate(columns)
        }
        details: dict[str, Any] = {
            "n_test": spectra.n_samples,
            "fitted_rows": fitted_summary,
        }
        if len(columns) == 1:
            metrics = {**per_column[columns[0]], "n_lv": n_lv}
        else:
            y_pred = np.column_stack([pred_table[f"y_pred_{col}"] for col in columns])
            err = y_pred - y_true
            metrics = {
                "rmsep": float(np.sqrt((err**2).mean())),
                "rss_p": float((err**2).sum()),
                "n_lv": n_lv,
            }
            details["per_column"] = per_column
        predictions = {
            **base_pred,
            **{f"y_true_{col}": y_true[:, j] for j, col in enumerate(columns)},
            **{f"y_pred_{col}": pred_table[f"y_pred_{col}"] for col in columns},
        }
        if "rotations" in model.arrays and "model_type" not in model.values:
            model_state = model
            if model_state.values.get("tuning_param", "n_components") is not None:
                model_state = truncate(model_state, int(n_lv))
            diag = pls_diagnostics(model_state, spectra)
            predictions.update({name: diag[name] for name in ("t2", "q", "leverage", "dmodx")})
        units: set[str] = set(spectra.y_units or ())
        return Results(
            kind="test_set",
            metrics=metrics,
            y_unit=units.pop() if len(units) == 1 else None,
            predictions=predictions,
            details=details,
        )
