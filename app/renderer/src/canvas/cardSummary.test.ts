// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/cardSummary.test.ts — compact scientific parameter notation below/above a block card.
import i18n from "@/i18n";

import { describe, expect, it } from "vitest";

import type { ParamSpec } from "@/inspector/schema";

import { choicesTried, formatSci, metricText, settingsText, triedParams } from "./cardSummary";

const { t } = i18n;
type Node = Parameters<typeof settingsText>[0];
const param = (param_id: string, type: string, value: unknown, when?: [string, ...string[]]) =>
  ({
    param_id,
    type,
    default: value,
    ...(when === undefined
      ? {}
      : { visible_if: { param_id: when[0], values: when.slice(1) as string[] } }),
  }) as unknown as ParamSpec;
/** The settings of some blocks with their defaults, as `GET /blocks/{id}` gives them. */
const SPECS: Record<string, ParamSpec[]> = {
  "preprocess.baseline": [
    param("method", "enum", "polynomial"),
    param("poly_order", "int", 5, ["method", "polynomial"]),
    param("lam", "float", 1e6, ["method", "als", "airpls"]),
    param("p", "float", 0.01, ["method", "als"]),
    param("iterations", "int", 50, ["method", "als", "airpls"]),
    param("window", "int", 40, ["method", "snip"]),
  ],
  "preprocess.savgol": [
    param("window", "int", 11),
    param("polyorder", "int", 2),
    param("deriv", "int", 0),
    param("mode", "enum", "interp"),
  ],
  "preprocess.cut": [param("ranges", "wavelength_ranges", [[-1e9, 1e9]])],
  "preprocess.normalise": [
    param("method", "enum", "vector"),
    param("attribute", "string", "", ["method", "attribute"]),
  ],
  "preprocess.shift_scale": [param("offset", "float", 0), param("scale", "float", 1)],
  "preprocess.autoscale": [param("target", "enum", "X")],
  "preprocess.snv": [param("ddof", "enum", 1)],
  "explore.hierarchical": [
    param("linkage", "enum", "ward"),
    param("cut_mode", "enum", "n_clusters"),
    param("n_clusters", "int", 3, ["cut_mode", "n_clusters"]),
    param("height", "float", 0, ["cut_mode", "height"]),
  ],
  "model.pls": [
    param("n_components", "int", 5),
    param("n_components_mode", "enum", "fixed"),
    param("algorithm", "enum", "simpls"),
  ],
  "model.pcr": [param("n_components", "int", 20), param("n_components_mode", "enum", "search_max")],
  "model.elastic_net": [param("alpha", "float", 1e-3), param("l1_ratio", "float", 0.5)],
  "model.knn": [
    param("n_neighbors", "int", 5),
    param("weights", "enum", "uniform"),
    param("metric", "enum", "euclidean"),
  ],
  "split.random": [
    param("size_by", "enum", "fraction"),
    param("test_fraction", "float", 0.25, ["size_by", "fraction"]),
    param("n_test", "int", 1, ["size_by", "count"]),
    param("seed", "int", 0),
  ],
  "validate.repeated_kfold": [param("k", "int", 5), param("repeats", "int", 5)],
  "stats.group_tests": [
    param("test", "enum", "ttest_ind"),
    param("group_column", "string", ""),
    param("alternative", "enum", "two-sided"),
    param("alpha", "float", 0.05),
  ],
  "plot.scatter": [
    param("preset", "enum", "custom"),
    param("x", "string", ""),
    param("y", "string", ""),
    param("font_size", "float", 8),
  ],
};
const settings = (blockId: string, params?: Record<string, unknown>, tryParams?: object) =>
  settingsText({ blockId, params, tryParams } as Node, t, SPECS[blockId]);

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
  it("says what a block does before anything is changed", () => {
    expect(settings("preprocess.baseline")).toBe("Polynomial · p=5");
    expect(settings("preprocess.savgol")).toBe("w=11, p=2");
    expect(settings("model.pls")).toBe("5 LV");
    expect(settings("explore.hierarchical")).toBe("Ward · k=3");
    expect(settings("split.random")).toBe("Test 25%");
    expect(settings("validate.repeated_kfold")).toBe("5× 5-fold");
    expect(settings("stats.group_tests")).toBe("Two-sample t-test");
  });

  it("completes a changed setting with the others that count, and only those", () => {
    // Changed once: the method is a default of the engine, or the other way round.
    expect(settings("preprocess.baseline", { method: "als" })).toBe("AsLS · λ=10⁶, p=0.01");
    expect(settings("preprocess.baseline", { method: "airpls", lam: 1e5, p: 0.1 })).toBe(
      "airPLS · λ=10⁵",
    );
    expect(settings("preprocess.baseline", { lam: 1e5 })).toBe("Polynomial · p=5");
    expect(settings("preprocess.baseline", { method: "rubberband" })).toBe("Rubber band");
    expect(settings("preprocess.savgol", { deriv: 1 })).toBe("w=11, p=2, d=1");
    expect(settings("explore.hierarchical", { cut_mode: "height", height: 5 })).toBe("Ward · h=5");
    expect(settings("split.random", { size_by: "count", n_test: 10 })).toBe("Test 10");
  });

  it("uses the symbol of the block: LV for PLS, PC for what is built on PCA, and a limit as a limit", () => {
    expect(settings("model.pcr")).toBe("≤ 20 PC");
    expect(settings("model.pcr", { n_components_mode: "fixed", n_components: 8 })).toBe("8 PC");
    expect(settings("model.pls", { n_components_mode: "search_max" })).toBe("≤ 5 LV");
    expect(settings("model.elastic_net")).toBe("α=10⁻³, L1=0.5");
    expect(settings("model.knn", { weights: "distance" })).toBe("k=5 · Closer counts more");
  });

  it("names the ranges and columns the user chose", () => {
    expect(settings("preprocess.cut")).toBe("");
    expect(settings("preprocess.cut", { ranges: [[900, 1700]] })).toBe("900–1700");
    const three = [
      [900, 1100],
      [1200, 1300],
      [1400, 1700],
    ];
    expect(settings("preprocess.cut", { ranges: three })).toBe("900–1100 +2");
    expect(settings("plot.scatter", { x: "Moisture", y: "Protein,Fat" })).toBe(
      "x=Moisture · y=Protein +1",
    );
    expect(settings("preprocess.normalise", { method: "attribute", attribute: "mass" })).toBe(
      "mass",
    );
    expect(settings("preprocess.shift_scale", { scale: 2, offset: -1 })).toBe("×2, −1");
  });

  it("says nothing where there is only a default nobody cares about, or nothing is known yet", () => {
    for (const id of ["preprocess.snv", "preprocess.autoscale", "plot.scatter", "data.dataset"]) {
      expect(settings(id)).toBe("");
    }
    expect(settings("preprocess.autoscale", { target: "y" })).toBe("Y");
    expect(settingsText({ blockId: "model.pls" } as Node, t, undefined)).toBe("");
  });

  it("shows what is tried instead of one value", () => {
    expect(settings("preprocess.savgol", {}, { window: { from: 5, to: 25, step: 10 } })).toBe(
      "w=5–25, p=2",
    );
    expect(settings("preprocess.savgol", {}, { deriv: [0, 1, 2] })).toBe("w=11, p=2, d=0–2");
    expect(settings("model.elastic_net", {}, { alpha: [0.1, 1e-3, 10] })).toBe("α=10⁻³–10, L1=0.5");
    expect(settings("model.pls", {}, { algorithm: ["simpls", "nipals"] })).toBe(
      "5 LV · Algorithm=SIMPLS / NIPALS",
    );
  });

  it("names the methods that are tried and what is tuned inside each, never `when`", () => {
    const params = { method: "als" };
    const when = {
      method: { als: { lam: [1e4, 1e6], p: [0.01, 0.1] }, airpls: { lam: [1e5, 1e6] } },
    };
    expect(settings("preprocess.baseline", params, { method: ["als", "airpls"] })).toBe(
      "AsLS, airPLS",
    );
    const tried = { method: ["als", "airpls"], when };
    expect(settings("preprocess.baseline", params, tried)).toBe("AsLS (λ, p), airPLS (λ)");
    // Values that all methods share are tuned in each that has them.
    const shared = { method: ["polynomial", "als"], lam: [1e4, 1e6] };
    expect(settings("preprocess.baseline", params, shared)).toBe("Polynomial, AsLS (λ)");
    const all = { ...tried, method: ["polynomial", "als", "airpls", "snip", "rubberband"] };
    expect(settings("preprocess.baseline", params, all)).toBe("5 choices (λ, p)");
    // In a pill there is less room.
    const data = { blockId: "preprocess.baseline", params, tryParams: tried } as unknown as Node;
    const specs = SPECS["preprocess.baseline"] ?? [];
    expect(choicesTried(data, "method", specs, t, 16)).toBe("2 choices (λ, p)");

    expect(triedParams(data.tryParams)).toEqual(["method", "lam", "p"]);
    expect(triedParams(data.tryParams, { method: "airpls" })).toEqual(["method", "lam"]);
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
