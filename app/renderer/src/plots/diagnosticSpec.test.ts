// SPDX-License-Identifier: GPL-3.0-or-later
import type { TFunction } from "i18next";
import { beforeAll, describe, expect, it } from "vitest";

import type { DecodedTable, Predictions, RocCurves, Schemas } from "@/api/client";
import i18next from "@/i18n";

import type { ExplorationChartSpec } from "./explorationCharts";
import {
  confusionHeatmap,
  cvCurveSpec,
  influenceSpec,
  modelSpectraSpec,
  outerFoldSpec,
  permutationSpec,
  rocCurveSpec,
  selectionStabilitySpec,
  type ConfusionSummary,
  type CvCurveSummary,
  type ModelSpectraSummary,
  type OuterFoldChoice,
  type PermutationSummary,
  type SelectionFoldEntry,
} from "./diagnosticSpec";
import { availablePlotKinds } from "./plotAvailability";
import { readoutText } from "./readout";

const t = ((key: string, options?: Record<string, unknown>) =>
  i18next.t(key, options)) as unknown as TFunction;

beforeAll(async () => {
  await i18next.changeLanguage("en");
});

function expectFiniteChart(spec: ExplorationChartSpec): void {
  expect(spec.title).not.toBe("");
  expect(spec.xLabel).not.toBe("");
  expect(spec.yLabel).not.toBe("");
  expect(spec.summary).not.toBe("");
  expect(spec.readouts.length).toBe(spec.x.length);
  expect(spec.readouts.every((readout) => readout.values.length > 0)).toBe(true);
  expect(spec.xRange.every(Number.isFinite)).toBe(true);
  expect(spec.yRange.every(Number.isFinite)).toBe(true);
}

const table = (columns: DecodedTable["columns"], numRows: number): DecodedTable => ({
  numRows,
  columns,
});

describe("cvCurveSpec", () => {
  it("plots finite RMSECV points, ±1 SE dashed lines, the chosen LV and readouts", () => {
    const cvCurve: CvCurveSummary = {
      lv: [1, 2, 3, 4],
      rmsecv: [2, 1.5, null, 1.8],
      rmsecv_fold_se: [0.1, 0.2, 0.3, 0.1],
      n_lv: 2,
      n_lv_global_min: 2,
      lv_rule: "one_se",
    };
    const spec = cvCurveSpec(cvCurve, "ppm", t);
    expectFiniteChart(spec);
    expect(spec.kind).toBe("cv_curve");
    expect(Array.from(spec.x)).toEqual([1, 2, 4]);
    expect(Array.from(spec.y)).toEqual([2, 1.5, 1.8]);
    expect(spec.extraLines).toHaveLength(2);
    expect(spec.extraLines?.every((line) => line.dashed === true)).toBe(true);
    expect(spec.extraLines?.every((line) => line.colour === "muted")).toBe(true);
    expect(Array.from(spec.extraLines?.[0]?.x ?? [])).toEqual([1, 2, 4]);
    expect(
      Array.from(spec.extraLines?.[0]?.y ?? []).map((value) => Number(value.toFixed(6))),
    ).toEqual([2.1, 1.7, 1.9]);
    expect(
      Array.from(spec.extraLines?.[1]?.y ?? []).map((value) => Number(value.toFixed(6))),
    ).toEqual([1.9, 1.3, 1.7]);
    expect(spec.yLabel).toBe("RMSECV (ppm)");
    expect(spec.summary).toContain("chosen 2 latent variables");
    expect(spec.summary).toContain("RMSECV 1.5");
    expect(spec.readouts.slice(0, 2).map(readoutText)).toEqual([
      "1 LV, RMSECV 2.000\u2009ppm, Standard error 0.100\u2009ppm",
      "2 LV (chosen), RMSECV 1.500\u2009ppm, Standard error 0.200\u2009ppm",
    ]);
    expect(spec.xRange[0]).toBeLessThan(1);
    expect(spec.xRange[1]).toBeGreaterThan(4);
    expect(spec.yRange[1]).toBeGreaterThan(2.1);
  });

  it("omits SE lines without fold SE and reports a missing chosen LV", () => {
    const spec = cvCurveSpec(
      { lv: [1, 2], rmsecv: [1.2, 1.1], rmsecv_fold_se: null, n_lv: null },
      "",
      t,
    );
    expectFiniteChart(spec);
    expect(spec.extraLines).toBeUndefined();
    expect(spec.yLabel).toBe("RMSECV");
    expect(spec.summary).toContain("not recorded");
  });
});

describe("outerFoldSpec", () => {
  it("plots outer fold indices against inner RMSECV and carries each chosen n_lv", () => {
    const snv = '[{"block_id":"preprocess.snv","params":{}}]';
    const outer: OuterFoldChoice[] = [
      { fold: 0, repeat: 0, candidate: 0, chain: snv, n_lv: 3, inner_rmsecv: 1.2 },
      { fold: 1, repeat: 0, candidate: 1, chain: "[]", n_lv: 4, inner_rmsecv: null },
      { fold: 0, repeat: 1, candidate: 0, chain: "[]", n_lv: 5, inner_rmsecv: 0.9 },
    ];
    const spec = outerFoldSpec(outer, "g/L", t);
    expectFiniteChart(spec);
    expect(spec.kind).toBe("cv_curve");
    // People count folds from one.
    expect(Array.from(spec.x)).toEqual([1, 1]);
    expect(Array.from(spec.y)).toEqual([1.2, 0.9]);
    expect(spec.readouts.map(readoutText)).toEqual([
      "Fold 1, repeat 1, Inner RMSECV 1.200\u2009g/L, Latent variables 3, Steps Standard normal variate (SNV)",
      "Fold 1, repeat 2, Inner RMSECV 0.900\u2009g/L, Latent variables 5",
    ]);
    expect(spec.summary).toContain("3 outer folds");
    expect(spec.summary).toContain("→ 3");
    expect(spec.summary).toContain("→ 4");
    expect(spec.summary).toContain("→ 5");
    expect(spec.yLabel).toBe("Inner RMSECV (g/L)");
  });
});

describe("influenceSpec", () => {
  const predictions: Predictions = {
    sampleIds: ["s1", "s2", "s3"],
    repeats: [0, 0, 0],
    columns: [
      {
        name: "octane",
        measured: Float64Array.from([85, 86, 87]),
        predicted: Float64Array.from([85.2, 86.1, 86.9]),
        residual: Float64Array.from([0.2, Number.NaN, -0.1]),
      },
    ],
    t2: Float64Array.from([1, 2, 3]),
    q: Float64Array.from([0.1, 0.2, 0.3]),
    leverage: Float64Array.from([0.5, 0.6, 0.7]),
    dmodx: Float64Array.from([0.01, 0.02, 0.03]),
  };

  it("plots leverage against residuals with sample IDs, T², Q and a zero line", () => {
    const spec = influenceSpec(predictions, "leverage_residual", "octane", "%", t);
    expectFiniteChart(spec);
    expect(spec.kind).toBe("influence");
    expect(spec.zero).toBe("y");
    expect(Array.from(spec.x)).toEqual([0.5, 0.7]);
    expect(Array.from(spec.y)).toEqual([0.2, -0.1]);
    expect(spec.points?.map((point) => point.sampleId)).toEqual(["s1", "s3"]);
    expect(spec.points?.map((point) => [point.t2, point.q])).toEqual([
      [1, 0.1],
      [3, 0.3],
    ]);
    expect(spec.yLabel).toBe("Residual (%)");
    expect(spec.summary).toContain("octane");
    expect(spec.summary).toContain("2 samples");
    expect(readoutText(spec.readouts[0] as never)).toBe(
      "s1, Leverage 0.5, Residual 0.2\u2009%, T² 1, Q 0.1",
    );
  });

  it("falls back to DModX when the residual column is absent", () => {
    const withoutResidual: Predictions = {
      sampleIds: ["s1", "s2"],
      repeats: [0, 0],
      columns: [{ name: "octane" } as unknown as Predictions["columns"][number]],
      leverage: Float64Array.from([0.4, 0.6]),
      dmodx: Float64Array.from([0.3, 0.7]),
    };
    const spec = influenceSpec(withoutResidual, "leverage_residual", "octane", "", t);
    expectFiniteChart(spec);
    expect(Array.from(spec.y)).toEqual([0.3, 0.7]);
    expect(spec.yLabel).toContain("DModX");
  });

  it("plots T² against Q and carries both diagnostics on every point", () => {
    const spec = influenceSpec(predictions, "t2_q", "octane", "", t);
    expectFiniteChart(spec);
    expect(spec.kind).toBe("influence");
    expect(spec.zero).toBeUndefined();
    expect(Array.from(spec.x)).toEqual([1, 2, 3]);
    expect(Array.from(spec.y)).toEqual([0.1, 0.2, 0.3]);
    expect(spec.points?.map((point) => [point.sampleId, point.t2, point.q])).toEqual([
      ["s1", 1, 0.1],
      ["s2", 2, 0.2],
      ["s3", 3, 0.3],
    ]);
    expect(spec.xLabel).toContain("T²");
    expect(spec.yLabel).toContain("Q");
    expect(readoutText(spec.readouts[1] as never)).toBe("s2, T² 2, Q 0.2");
  });
});

describe("modelSpectraSpec", () => {
  const source = table(
    [
      { name: "axis", kind: "number", values: Float64Array.from([900, 910, 920]) },
      { name: "coef_octane", kind: "number", values: Float64Array.from([0.1, -0.2, 0.3]) },
      { name: "vip", kind: "number", values: Float64Array.from([0.8, 1.4, 1.1]) },
      { name: "loading_1", kind: "number", values: Float64Array.from([0.5, -0.5, 0.25]) },
    ],
    3,
  );
  const meta: ModelSpectraSummary = {
    axis_unit: "cm-1",
    n_components: 2,
    y_columns: ["octane"],
    has_coefficients: true,
    has_vip: true,
    has_loadings: true,
  };

  it("plots coefficients over the reversed wavenumber axis with a zero line", () => {
    const spec = modelSpectraSpec(source, meta, "coefficients", "octane", t);
    expectFiniteChart(spec);
    expect(spec.kind).toBe("model_spectra");
    expect(Array.from(spec.x)).toEqual([900, 910, 920]);
    expect(Array.from(spec.y)).toEqual([0.1, -0.2, 0.3]);
    expect(spec.xDirection).toBe(-1);
    expect(spec.zero).toBe("y");
    expect(spec.extraLines).toBeUndefined();
    expect(spec.xLabel).toContain("cm⁻¹");
    expect(spec.xLabel).toContain("reversed");
    expect(spec.yLabel).toContain("coefficient");
    expect(spec.summary).toContain("octane");
  });

  it("plots VIP with a dashed horizontal reference line at y = 1", () => {
    const spec = modelSpectraSpec(source, meta, "vip", "", t);
    expectFiniteChart(spec);
    expect(spec.kind).toBe("model_spectra");
    expect(Array.from(spec.y)).toEqual([0.8, 1.4, 1.1]);
    expect(spec.zero).toBeUndefined();
    expect(spec.extraLines).toHaveLength(1);
    expect(spec.extraLines?.[0]?.dashed).toBe(true);
    expect(Array.from(spec.extraLines?.[0]?.y ?? [])).toEqual([1, 1]);
    expect(spec.extraLines?.[0]?.x.length).toBe(2);
    expect(spec.yLabel).toBe("VIP score");
    expect(spec.yRange[0]).toBeLessThan(0.8);
    expect(spec.yRange[1]).toBeGreaterThan(1.4);
    expect(spec.summary).toContain("VIP = 1");
  });

  it("plots loadings and keeps the ascending axis for nm data", () => {
    const nmMeta: ModelSpectraSummary = { ...meta, axis_unit: "nm" };
    const spec = modelSpectraSpec(source, nmMeta, "loadings", "1", t);
    expectFiniteChart(spec);
    expect(Array.from(spec.y)).toEqual([0.5, -0.5, 0.25]);
    expect(spec.xDirection).toBe(1);
    expect(spec.zero).toBe("y");
    expect(spec.yLabel).toBe("Loading 1");
    expect(spec.xLabel).toBe("Wavelength (nm)");
  });
});

describe("confusionHeatmap", () => {
  it("builds true-versus-predicted class labels and reports accuracy", () => {
    const confusion: ConfusionSummary = {
      classes: ["A", "B"],
      matrix: [
        [5, 1],
        [2, 4],
      ],
    };
    const model = confusionHeatmap(confusion, t);
    expect(model.kind).toBe("confusion_matrix");
    expect(model.rows).toBe(2);
    expect(model.cols).toBe(2);
    expect(model.sourceRows).toBe(2);
    expect(model.sourceCols).toBe(2);
    expect(Array.from(model.values)).toEqual([5, 1, 2, 4]);
    expect(model.values).toBeInstanceOf(Float64Array);
    expect(model.rowLabels).toEqual(["A", "B"]);
    expect(model.colLabels).toEqual(["A", "B"]);
    expect(model.min).toBe(1);
    expect(model.max).toBe(5);
    expect(model.xLabel).toBe("Predicted class");
    expect(model.yLabel).toBe("True class");
    expect(model.valueLabel).toBe("Samples");
    expect(model.summary).toContain("2 classes");
    expect(model.summary).toContain("12 samples");
    expect(model.summary).toContain("75 %");
  });
});

describe("rocCurveSpec", () => {
  it("draws per-class curves in categorical colours, a dashed chance diagonal and AUC summaries", () => {
    const roc: RocCurves = {
      curves: [
        {
          className: "A",
          fpr: Float64Array.from([0, 0.5, 1]),
          tpr: Float64Array.from([0, 0.8, 1]),
          auc: 0.95,
        },
        {
          className: "B",
          fpr: Float64Array.from([0, 1]),
          tpr: Float64Array.from([0, 1]),
          auc: null,
        },
      ],
    };
    const spec = rocCurveSpec(roc, t);
    expect(spec.kind).toBe("roc_curve");
    expect(spec.title).not.toBe("");
    expect(spec.xLabel).not.toBe("");
    expect(spec.yLabel).not.toBe("");
    expect(spec.summary).not.toBe("");
    expect(spec.xRange).toEqual([0, 1]);
    expect(spec.yRange).toEqual([0, 1]);
    expect(spec.lines?.map((line) => line.colour)).toEqual([0, 1]);
    expect(Array.from(spec.lines?.[0]?.x ?? [])).toEqual([0, 0.5, 1]);
    expect(Array.from(spec.lines?.[0]?.y ?? [])).toEqual([0, 0.8, 1]);
    expect(spec.legend).toEqual(["A", "B"]);
    expect(spec.extraLines).toHaveLength(1);
    const diagonal = spec.extraLines?.[0];
    expect(diagonal?.dashed).toBe(true);
    expect(diagonal?.colour).toBe("muted");
    expect(Array.from(diagonal?.x ?? [])).toEqual([0, 1]);
    expect(Array.from(diagonal?.y ?? [])).toEqual([0, 1]);
    expect(spec.summary).toContain("A, AUC 0.95");
    expect(spec.summary).toContain("B, AUC –");
    const read = spec.lineReadout?.(spec.lines?.[0] as never, 1);
    expect(read && readoutText(read)).toBe(
      "A, AUC 0.95, False positive rate 0.5, True positive rate 0.8",
    );
  });
});

describe("permutationSpec", () => {
  const perm: PermutationSummary = {
    score_name: "R²",
    n_permutations: 3,
    n_lv: 4,
    correlations: [0.1, -0.2, null],
    scores_train: [0.8, 0.7, 0.6],
    scores_cv: [0.7, 0.6, 0.5],
    intercept_train: 0.8,
    slope_train: 0.4,
    intercept_cv: 0.7,
    slope_cv: 0.3,
    p_value: 0.02,
    p_value_train: 0.01,
  };

  it("scatters |r| against train and CV scores with two regression lines", () => {
    const spec = permutationSpec(perm, t);
    expectFiniteChart(spec);
    expect(spec.kind).toBe("permutation");
    expect(spec.xRange).toEqual([0, 1]);
    expect(Array.from(spec.x)).toEqual([0.1, 0.1, 0.2, 0.2]);
    expect(Array.from(spec.y)).toEqual([0.8, 0.7, 0.7, 0.6]);
    expect(spec.points?.map((point) => point.colour)).toEqual([0, 1, 0, 1]);
    expect(spec.points?.map((point) => point.sampleId)).toEqual(["1", "1", "2", "2"]);
    expect(spec.colour?.kind).toBe("category");
    expect(spec.colour?.categories).toEqual(["Calibration", "Cross-validation"]);
    expect(spec.legend).toEqual(spec.colour?.categories);
    expect(spec.extraLines).toHaveLength(2);
    expect(spec.extraLines?.map((line) => line.colour)).toEqual([0, 1]);
    expect(Array.from(spec.extraLines?.[0]?.x ?? [])).toEqual([0, 1]);
    expect(
      Array.from(spec.extraLines?.[0]?.y ?? []).map((value) => Number(value.toFixed(6))),
    ).toEqual([0.8, 1.2]);
    expect(
      Array.from(spec.extraLines?.[1]?.y ?? []).map((value) => Number(value.toFixed(6))),
    ).toEqual([0.7, 1]);
    expect(spec.summary).toContain("3 permutations");
    expect(spec.summary).toContain("0.02");
    expect(spec.summary).toContain("0.7");
    expect(spec.yLabel).toContain("R²");
    expect(readoutText(spec.readouts[0] as never)).toBe(
      "Calibration, Correlation of shuffled Y with Y 0.1, R² 0.8",
    );
  });

  it("skips regression lines whose intercept or slope is missing", () => {
    const spec = permutationSpec(
      {
        ...perm,
        intercept_train: null,
        slope_cv: undefined,
      },
      t,
    );
    expectFiniteChart(spec);
    expect(spec.extraLines).toBeUndefined();
  });
});

describe("selectionStabilitySpec", () => {
  const selections: SelectionFoldEntry[] = [
    { node_id: "n", block_id: "select.vip", fold: 0, repeat: 0, selected: [400, 400, 500] },
    { node_id: "n", block_id: "select.vip", fold: 1, repeat: 0, selected: [400, 600] },
    { node_id: "n", block_id: "select.vip", fold: 0, repeat: 1, selected: [400, 500] },
    { node_id: "n", block_id: "select.vip", fold: 1, repeat: 1, selected: [400, 600] },
  ];

  it("aggregates unique folds, sorts by axis and reports folds, variables and ≥50 % count", () => {
    const spec = selectionStabilitySpec(selections, "cm-1", t);
    expectFiniteChart(spec);
    expect(spec.kind).toBe("selection_stability");
    expect(Array.from(spec.x)).toEqual([400, 500, 600]);
    expect(Array.from(spec.y)).toEqual([1, 0.5, 0.5]);
    expect(spec.xDirection).toBe(-1);
    expect(spec.xLabel).toContain("cm⁻¹");
    expect(spec.xLabel).toContain("reversed");
    expect(spec.summary).toContain("4 cross-validation folds");
    expect(spec.summary).toContain("3 unique variables selected");
    expect(spec.summary).toContain("3 selected in at least 50 % of folds");
    expect(spec.readouts).toHaveLength(3);
    expect(spec.readouts.slice(0, 2).map(readoutText)).toEqual([
      "Wavenumber 400\u2009cm⁻¹, Selected in 4 of 4 folds",
      "Wavenumber 500\u2009cm⁻¹, Selected in 2 of 4 folds",
    ]);
  });

  it("keeps an ascending axis for non-IR units and handles an empty selection list", () => {
    const spec = selectionStabilitySpec(selections, "nm", t);
    expectFiniteChart(spec);
    expect(spec.xDirection).toBe(1);
    expect(spec.xLabel).toBe("Wavelength (nm)");

    const empty = selectionStabilitySpec([], "cm-1", t);
    expect(empty.kind).toBe("selection_stability");
    expect(empty.x.length).toBe(0);
    expect(empty.readouts).toEqual([]);
    expect(empty.summary).toContain("0 cross-validation folds");
  });
});

describe("availablePlotKinds diagnostics", () => {
  type Output = Schemas["NodeOutput"];
  const output = (portId: string, portType: string, summary: unknown): Output => ({
    port_id: portId,
    port_type: portType,
    result_key: `result-${portId}`,
    summary: summary as Output["summary"],
  });
  const results = (overrides: Partial<Schemas["ResultsSummary"]> = {}) => ({
    kind: "cv",
    metrics: {},
    y_unit: "",
    leakage_safe: true,
    per_column: null,
    confusion: null,
    cv_curve: null,
    outer: null,
    permutation: null,
    selections: null,
    ...overrides,
  });

  it("detects every Results diagnostic view while keeping table kinds unchanged", () => {
    const kinds = availablePlotKinds("validate.cv", undefined, [
      output(
        "results",
        "Results",
        results({
          cv_curve: { lv: [1], rmsecv: [1], rmsecv_fold_se: null, n_lv: 1 },
          metrics: { rmsecv: 1 },
          confusion: {
            classes: ["A", "B"],
            matrix: [
              [1, 0],
              [0, 1],
            ],
          },
          permutation: {
            score_name: "r2cv",
            n_permutations: 2,
            n_lv: 1,
            correlations: [0.1],
            scores_train: [0.5],
            scores_cv: [0.4],
          },
          selections: [
            { node_id: "n", block_id: "select.vip", fold: 0, repeat: 0, selected: [400] },
          ],
        }),
      ),
    ]);
    expect(kinds).toEqual([
      "cv_curve",
      "influence",
      "confusion_matrix",
      "roc_curve",
      "permutation",
      "selection_stability",
    ]);
  });

  it("uses outer folds for cv_curve and rmsep for influence", () => {
    const kinds = availablePlotKinds("validate.nested_cv", undefined, [
      output(
        "results",
        "Results",
        results({
          outer: [{ fold: 0, repeat: 0, candidate: 0, chain: "pls", n_lv: 2, inner_rmsecv: 1 }],
          metrics: { rmsep: 0.9 },
        }),
      ),
    ]);
    expect(kinds).toEqual(["cv_curve", "influence"]);
  });

  it("offers model spectra for a Model output and nothing extra for plain results", () => {
    expect(
      availablePlotKinds("model.pls", undefined, [
        output("model", "Model", {
          producer: { block_id: "model.pls", block_version: "1", params: {} },
          projection: null,
          model_spectra: {
            axis_unit: "nm",
            n_components: 2,
            y_columns: ["octane"],
            has_coefficients: true,
            has_vip: true,
            has_loadings: true,
          },
        }),
      ]),
    ).toEqual(["model_spectra"]);
    expect(
      availablePlotKinds("validate.cv", undefined, [output("results", "Results", results())]),
    ).toEqual([]);
  });
});
