// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";

import type { Schemas } from "@/api/client";

import { extractPeekSparkline, PEEK_ARIA_KEYS } from "./peekSparkline";

type Output = Schemas["NodeOutput"];

const output = (portType: string, summary: unknown): Output => ({
  port_id: portType.toLowerCase(),
  port_type: portType,
  result_key: "result-key",
  summary: summary as Output["summary"],
});

const resultsSummary = (overrides: Partial<Schemas["ResultsSummary"]> = {}) => ({
  kind: "cv",
  metrics: {},
  y_unit: null,
  leakage_safe: true,
  per_column: null,
  confusion: null,
  cv_curve: null,
  outer: null,
  permutation: null,
  selections: null,
  ...overrides,
});

const spectraSummary = {
  shape: [1, 100],
  axis: { unit: "nm", min: 0, max: 100 },
  signal_unit: "absorbance",
  y_columns: [],
  has_classes: false,
  has_groups: false,
  has_spatial: false,
};

describe("extractPeekSparkline", () => {
  it("returns finite RMSECV curve values from a Results cv_curve", () => {
    const summary = resultsSummary({
      cv_curve: {
        lv: [1, 2, 3, 4, 5],
        rmsecv: [1.5, null, 1.1, Number.NaN, 1.0],
        rmsecv_fold_se: null,
        n_lv: 2,
      },
    });
    expect(extractPeekSparkline([output("Results", summary)])).toEqual({
      kind: "cv_curve",
      values: [1.5, 1.1, 1],
    });
  });

  it("returns null when a curve has fewer than two finite points", () => {
    const summary = resultsSummary({
      cv_curve: { lv: [1, 2], rmsecv: [1.5, null], rmsecv_fold_se: null, n_lv: 1 },
    });
    expect(extractPeekSparkline([output("Results", summary)])).toBeNull();
  });

  it("returns finite inner_rmsecv values from outer folds", () => {
    const summary = resultsSummary({
      outer: [
        { fold: 0, repeat: 0, candidate: 0, chain: "pls", n_lv: 2, inner_rmsecv: 1.2 },
        { fold: 1, repeat: 0, candidate: 0, chain: "pls", n_lv: 2, inner_rmsecv: null },
        { fold: 2, repeat: 0, candidate: 0, chain: "pls", n_lv: 3, inner_rmsecv: 0.9 },
      ],
    });
    expect(extractPeekSparkline([output("Results", summary)])).toEqual({
      kind: "cv_curve",
      values: [1.2, 0.9],
    });
  });

  it("returns CV scores sorted by correlation for a permutation result", () => {
    const summary = resultsSummary({
      kind: "permutation",
      permutation: {
        score_name: "r2cv",
        n_permutations: 4,
        n_lv: 3,
        correlations: [0.3, 0.1, -0.2, null],
        scores_train: [0.1, 0.2, 0.3, 0.4],
        scores_cv: [3, 1, 2, 9],
      },
    });
    expect(extractPeekSparkline([output("Results", summary)])).toEqual({
      kind: "permutation",
      values: [2, 1, 3],
    });
  });

  it("returns a selection frequency profile for small and binned large selection maps", () => {
    const small = resultsSummary({
      selections: [
        { node_id: "n", block_id: "select.vip", fold: 0, repeat: 0, selected: [400, 500] },
        { node_id: "n", block_id: "select.vip", fold: 1, repeat: 0, selected: [400, 500] },
      ],
    });
    expect(extractPeekSparkline([output("Results", small)])).toEqual({
      kind: "stability",
      values: [1, 1],
    });

    const all = Array.from({ length: 100 }, (_, index) => index);
    const half = Array.from({ length: 50 }, (_, index) => index);
    const large = resultsSummary({
      selections: [
        { node_id: "n", block_id: "select.vip", fold: 0, repeat: 0, selected: all },
        { node_id: "n", block_id: "select.vip", fold: 1, repeat: 0, selected: half },
      ],
    });
    const sparkline = extractPeekSparkline([output("Results", large)]);
    expect(sparkline?.kind).toBe("stability");
    expect(sparkline?.values).toHaveLength(32);
    expect(sparkline?.values.every((value) => Number.isFinite(value))).toBe(true);
    expect(sparkline?.values.every((value) => value >= 0.5 && value <= 1)).toBe(true);
    expect(sparkline?.values[0]).toBeCloseTo(1, 6);
    expect(sparkline?.values[31]).toBeCloseTo(0.5, 6);
  });

  it("returns per-PC explained variance ratios from a Model projection", () => {
    const summary = {
      producer: { block_id: "explore.pca", block_version: "1.0", params: {} },
      projection: {
        n_components: 4,
        axis_unit: "nm",
        explained_variance_ratio: [0.5, 0.25, null, 0.125],
        eigenvalues: [1, 0.5, null, 0.25],
        t2_limit_calibration: null,
        t2_limit_new: null,
        q_limit: null,
      },
      model_spectra: null,
    };
    expect(extractPeekSparkline([output("Model", summary)])).toEqual({
      kind: "variance",
      values: [0.5, 0.25, 0.125],
    });
    expect(
      extractPeekSparkline([output("Transform", summary), output("Spectra", spectraSummary)]),
    ).toBeNull();
  });

  it("decimates a supplied Spectra mean preview to at most 32 finite points", () => {
    const mean = Array.from({ length: 100 }, (_, index) => Math.sin(index / 5));
    const sparkline = extractPeekSparkline([output("Spectra", spectraSummary)], mean);
    expect(sparkline?.kind).toBe("spectra");
    expect(sparkline?.values).toHaveLength(32);
    expect(sparkline?.values.every(Number.isFinite)).toBe(true);
    expect(sparkline?.values[0]).toBe(mean[0]);
    expect(sparkline?.values[31]).toBe(mean[99]);
  });

  it("returns null without enough finite points or the right output type", () => {
    expect(extractPeekSparkline([])).toBeNull();
    expect(extractPeekSparkline([output("Spectra", spectraSummary)], null)).toBeNull();
    expect(
      extractPeekSparkline([output("Spectra", spectraSummary)], [1, Number.NaN, Number.NaN]),
    ).toBeNull();
    expect(extractPeekSparkline([], [1, 2, 3])).toBeNull();
    expect(extractPeekSparkline([output("Results", resultsSummary())], [1, 2, 3])).toBeNull();
  });

  it("falls through to model variance when a Results output has no diagnostic curve", () => {
    const model = output("Model", {
      producer: { block_id: "explore.pca", block_version: "1.0", params: {} },
      projection: {
        n_components: 2,
        axis_unit: "nm",
        explained_variance_ratio: [0.6, 0.3],
        eigenvalues: [1, 0.5],
        t2_limit_calibration: null,
        t2_limit_new: null,
        q_limit: null,
      },
      model_spectra: null,
    });
    expect(extractPeekSparkline([output("Results", resultsSummary()), model])).toEqual({
      kind: "variance",
      values: [0.6, 0.3],
    });
  });
});

describe("PEEK_ARIA_KEYS", () => {
  it("names an aria-label key for every sparkline kind", () => {
    expect(Object.keys(PEEK_ARIA_KEYS)).toEqual([
      "spectra",
      "cv_curve",
      "variance",
      "permutation",
      "stability",
      "metrics",
    ]);
    expect(Object.values(PEEK_ARIA_KEYS).every((key) => key.startsWith("canvas.peek."))).toBe(true);
  });
});
