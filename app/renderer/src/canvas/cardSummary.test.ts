// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/cardSummary.test.ts — compact scientific parameter notation below/above a block card.
import i18n from "@/i18n";

import { describe, expect, it } from "vitest";

import { formatSci, metricText, settingsText } from "./cardSummary";

const { t } = i18n;
const settings = (blockId: string, params?: Record<string, unknown>) =>
  settingsText({ blockId, params } as Parameters<typeof settingsText>[0]);

describe("formatSci", () => {
  it("uses scientific superscripts for extreme magnitudes and concise decimals otherwise", () => {
    expect(formatSci(1e6)).toBe("10⁶");
    expect(formatSci(1e5)).toBe("10⁵");
    expect(formatSci(1e-3)).toBe("10⁻³");
    expect(formatSci(2.5e5)).toBe("2.5×10⁵");
    expect(formatSci(0.01)).toBe("0.01");
    expect(formatSci(0.05)).toBe("0.05");
    expect(formatSci(40)).toBe("40");
  });
});

describe("settingsText", () => {
  it("formats preprocessing blocks in concise scientific notation", () => {
    expect(settings("preprocess.baseline", { method: "polynomial", poly_order: 2 })).toBe(
      "Poly · d=2",
    );
    expect(settings("preprocess.baseline", { method: "als", lam: 1e6, p: 0.01 })).toBe(
      "AsLS · λ=10⁶, p=0.01",
    );
    expect(settings("preprocess.baseline", { method: "airpls", lam: 1e6 })).toBe("airPLS · λ=10⁶");
    expect(settings("preprocess.baseline", { method: "snip", window: 40 })).toBe("SNIP · w=40");
    expect(settings("preprocess.baseline", { method: "rubberband" })).toBe("Rubber band");
    expect(settings("preprocess.baseline", { method: "linear" })).toBe("Linear");

    expect(settings("preprocess.savgol", { window: 11, polyorder: 2, deriv: 1 })).toBe(
      "w=11, p=2, d1",
    );
    expect(settings("preprocess.savgol", { window: 15, deriv: 0 })).toBe("w=15, d0");
    expect(settings("preprocess.savgol", { window: 9, polyorder: 3, deriv: 2 })).toBe(
      "w=9, p=3, d2",
    );
    expect(settings("preprocess.savgol")).toBe("");

    expect(settings("preprocess.smooth", { method: "gaussian", sigma: 10 })).toBe("Gauss · σ=10");
    expect(settings("preprocess.smooth", { method: "moving_average", window: 5 })).toBe("MA · w=5");
    expect(settings("preprocess.smooth", { method: "median", window: 5 })).toBe("Med · w=5");

    expect(settings("preprocess.detrend", { degree: 2 })).toBe("d=2");
    expect(settings("preprocess.emsc", { order: 2 })).toBe("d=2");
    expect(settings("preprocess.emsc", { order: 2, scaling: true })).toBe("d=2 · scale");
    expect(
      settings("preprocess.despike", { method: "whitaker_hayes", threshold: 7, window: 5 }),
    ).toBe("WH · z=7, w=5");
    expect(settings("preprocess.despike", { method: "coca_lopez", width: 5 })).toBe("CL · w=5");
  });

  it("uses PC for PCA / PCA denoise and LV for latent-variable models (fixes n_components bug)", () => {
    expect(settings("explore.pca", { n_components: 5 })).toBe("5 PC");
    expect(settings("preprocess.pca_denoise", { n_components: 5 })).toBe("5 PC");
    for (const id of ["model.pls", "model.pcr", "model.plsda", "model.simca", "model.pca_lda"]) {
      expect(settings(id, { n_components: 8 })).toBe("8 LV");
      expect(settings(id, { n_components: 10, n_components_mode: "search_max" })).toBe("auto LV");
    }
  });

  it("formats exploration, models, variable selection, splits, and validation concisely", () => {
    expect(settings("explore.kmeans", { n_clusters: 3 })).toBe("k=3");
    expect(settings("explore.hierarchical", { cut_mode: "n_clusters", n_clusters: 3 })).toBe("k=3");
    expect(settings("explore.hierarchical", { cut_mode: "height", height: 5 })).toBe("h=5");

    expect(settings("model.ridge", { alpha: 1e-3 })).toBe("α=10⁻³");
    expect(settings("model.lasso", { alpha: 1e-3 })).toBe("α=10⁻³");
    expect(settings("model.elastic_net", { alpha: 1e-3, l1_ratio: 0.5 })).toBe("α=10⁻³, l1=0.5");
    expect(settings("model.knn", { n_neighbors: 5, weights: "uniform" })).toBe("k=5");
    expect(settings("model.knn", { n_neighbors: 5, weights: "distance" })).toBe("k=5 · dist");
    expect(settings("model.qda", { reg_param: 0.1 })).toBe("reg=0.1");

    expect(settings("select.vip", { threshold: 1 })).toBe("VIP ≥ 1");
    expect(settings("select.cars", { n_runs: 50 })).toBe("50 runs");
    expect(settings("select.ipls", { n_intervals: 20 })).toBe("20 int.");
    expect(settings("select.spa", { max_variables: 20 })).toBe("≤ 20 var");
    expect(settings("select.jackknife", { t_threshold: 2 })).toBe("t ≥ 2");
    expect(settings("select.selectivity_ratio", { criterion: "f_test", alpha: 0.05 })).toBe(
      "α=0.05",
    );
    expect(settings("select.selectivity_ratio", { criterion: "threshold", threshold: 1 })).toBe(
      "SR ≥ 1",
    );

    expect(settings("split.random", { size_by: "fraction", test_fraction: 0.25 })).toBe("25% test");
    expect(settings("split.kennard_stone", { size_by: "count", n_test: 10 })).toBe("n=10");

    for (const id of [
      "validate.kfold",
      "validate.group_kfold",
      "validate.contiguous_blocks",
      "validate.venetian_blinds",
    ]) {
      expect(settings(id, { k: 5 })).toBe("5-fold");
    }
    expect(settings("validate.repeated_kfold", { k: 5, repeats: 5 })).toBe("5×5-fold");
    expect(settings("validate.monte_carlo", { n_splits: 20 })).toBe("20 splits");
    expect(settings("validate.permutation", { n_permutations: 100 })).toBe("100 perm");
  });

  it("uses concise symbols and superscripts for generic fallback, never verbose English labels", () => {
    expect(settings("data.dataset", { dataset_id: "ds_1", output_ports: "nir,ch" })).toBe("");
    expect(settings("x.y", { a: [1, 2], b: "a very long text indeed", c: "", d: 0.123456 })).toBe(
      "d=0.123",
    );
    expect(settings("x.y", { a: 1, b: 2, c: 3, e: 4 })).toBe("a=1 · b=2 · c=3");
    expect(settings("x.y", { lam: 1e5, alpha: 1e-3, test_fraction: 0.2 })).toBe(
      "λ=10⁵ · α=10⁻³ · 20%",
    );
    expect(settings("x.y", { sigma: 2, threshold: 3, degree: 4 })).toBe("σ=2 · thr=3 · d=4");
  });
});

describe("metricText", () => {
  const model = (rmsecv: number | null, more = {}) => ({ rmsecv, is_best: false, ...more });

  it("gives the error of the best model", () => {
    const models = [model(0.3), model(0.2146, { is_best: true })];
    expect(metricText({ models }, t)).toBe("RMSECV 0.215");
  });

  it("falls back to the error of a test set, the accuracy, or the metrics of an older block", () => {
    expect(metricText({ models: [model(null, { rmsep: 0.4 })] }, t)).toBe("RMSEP 0.4");
    expect(metricText({ models: [model(null, { accuracy: 0.9 })] }, t)).toBe("accuracy 0.9");
    expect(metricText({ metrics: { rmsecv: 1.5 } }, t)).toBe("RMSECV 1.5");
  });

  it("gives the number of the first test, whatever else there is", () => {
    const models = [model(0.3, { rmsep: 0.4, perm_p: 0.0099 })];
    expect(metricText({ kind: "test_set", models }, t)).toBe("RMSEP 0.4");
    expect(metricText({ kind: "permutation", models }, t)).toBe("p-value 0.0099");
    expect(metricText({ kind: "nested_cv", models }, t)).toBe("RMSECV 0.3");
    const classes = [model(null, { accuracy: 0.9, accuracy_p: 0.8 })];
    expect(metricText({ kind: "test_set", models: classes }, t)).toBe("accuracy 0.8");
    expect(metricText({ kind: "kfold", models: classes }, t)).toBe("accuracy 0.9");
    expect(metricText({ kind: "permutation", permutation: { p_value: 0.05 } }, t)).toBe(
      "p-value 0.05",
    );
  });

  it("is empty without results", () => {
    expect(metricText(undefined, t)).toBe("");
    expect(metricText({ models: [] }, t)).toBe("");
  });
});
