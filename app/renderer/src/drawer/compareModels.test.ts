// SPDX-License-Identifier: GPL-3.0-or-later
// Compare models, the pure part: fold errors, groups of same folds, p-values and the verdict.
import type { Edge } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import i18n from "@/i18n";
import type { PipelineNode } from "@/state/pipeline";

import {
  applyPValues,
  bestRow,
  comparedRow,
  type ComparisonEntry,
  comparisonOf,
  columnDecimals,
  comparePairs,
  computeComparisonVerdict,
  findSources,
  foldErrorsOf,
  type ModelEntry,
  modelRow,
  type ModelRow,
  repeatChange,
  repeatedTests,
  sortRows,
  toCsv,
  upstreamIds,
} from "./compareModels";

const node = (id: string, blockId: string, params?: Record<string, unknown>): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId, ...(params === undefined ? {} : { params }) },
});
const edge = (source: string, target: string, targetHandle: string, from = "out"): Edge => ({
  id: `${source}-${target}-${targetHandle}`,
  source,
  sourceHandle: from,
  target,
  targetHandle,
});
const info = (id: string) => ({
  key: id,
  nodeId: id,
  validationNodeId: `cv_${id}`,
  name: id,
  upstreamSteps: [],
});
const row = (id: string, mainError: number | null, patch: Partial<ModelRow> = {}): ModelRow => ({
  ...modelRow({ node_id: id, status: "pending", tests: [] }, info(id)),
  yColumn: "fat",
  mainError,
  ...patch,
});

// Fold 0: residuals 3 and 4, so RMSE = sqrt(12.5); fold 1: residuals 0 and 0.
const predictions = {
  sample_id: ["a", "b", "c", "d"],
  fold: [0, 0, 1, 1],
  repeat: [0, 0, 0, 0],
  y_true_fat: [10, 10, 10, 10],
  y_pred_fat: [13, 14, 10, 10],
};

describe("foldErrorsOf", () => {
  it("takes the RMSE of each fold", () => {
    const [first, second] = foldErrorsOf(predictions);
    expect(first?.n).toBe(2);
    expect(first?.rmse?.["fat"]).toBeCloseTo(3.5355339, 6);
    expect(second?.rmse?.["fat"]).toBe(0);
  });

  it("takes the share of wrong classes, per repeat and fold", () => {
    const errors = foldErrorsOf({
      fold: [0, 0, 0, 0],
      repeat: [0, 0, 1, 1],
      class_true: ["a", "b", "a", "b"],
      class_pred: ["a", "a", "a", "b"],
    });
    expect(errors.map((e) => e.error_rate)).toEqual([0.5, 0]);
  });
});

describe("modelRow", () => {
  // The shape of one entry of `details.models` (validation.py `_model_entry`).
  const entry: ModelEntry = {
    node_id: "nd_2",
    status: "succeeded",
    n_lv: 4,
    tests: [
      { type: "kfold", metrics: { rmsecv: 2.5, r2cv: 0.9, rpd_cv: 3.1 }, predictions },
      { type: "test_set", metrics: { rmsep: 2.7 } },
      { type: "permutation", metrics: {}, details: { p_value: 0.0099 } },
    ],
  };

  it("reads a multi-test model entry of a Validation block", () => {
    const made = modelRow(entry, info("nd_2"));
    expect(made).toMatchObject({
      taskType: "regression",
      yColumn: "fat",
      mainError: 2.5,
      rmsep: 2.7,
      r2: 0.9,
      rpd: 3.1,
      nComponents: 4,
      permP: 0.0099,
      hasTestSet: true,
    });
    expect(made.foldErrors).toHaveLength(2);
    // Pooled over the four rows: sqrt((9 + 16) / 4).
    expect(made.repeatErrors[0]).toBeCloseTo(2.5, 10);
    expect(made.points[0]).toEqual({ x: 10, y: 13, label: "a" });
  });

  it("knows a classification by its accuracy and draws no points for it", () => {
    const made = modelRow(
      {
        node_id: "nd_3",
        status: "succeeded",
        tests: [{ type: "kfold", metrics: { accuracy_cv: 0.8 } }],
      },
      info("nd_3"),
    );
    expect(made).toMatchObject({ taskType: "classification", mainError: 0.8, points: [] });
  });
});

describe("comparedRow", () => {
  /** `comparison` of runners/validation.py, as `summary.models` sends it. */
  const entry: ComparisonEntry = {
    node_id: "nd_2",
    status: "succeeded",
    task_type: "regression",
    y_columns: ["fat"],
    upstream_steps: [],
    n_combinations: 1,
    fold_errors: [
      { fold: 0, repeat: 0, n: 1, rmse: { fat: 3 } },
      { fold: 1, repeat: 0, n: 3, rmse: { fat: 1 } },
    ],
    rmsecv: 1.75,
    accuracy: null,
    p_value: 0.04,
    is_best: false,
    rmsep: 1.9,
    r2: 0.9,
    n_components: 4,
    bias: 0.1,
    slope: 0.98,
    rpd: 3.1,
    perm_p: 0.01,
    runtime_s: 0.5,
  };

  it("takes every number from the engine's row", () => {
    const made = comparedRow(entry, info("nd_2"), predictions);
    expect(made).toMatchObject({
      taskType: "regression",
      yColumn: "fat",
      foldErrors: [3, 1],
      mainError: 1.75,
      pValue: 0.04,
      rmsep: 1.9,
      r2: 0.9,
      nComponents: 4,
      bias: 0.1,
      slope: 0.98,
      rpd: 3.1,
      permP: 0.01,
      runtimeS: 0.5,
      hasTestSet: true,
    });
    expect(made.repeatErrors[0]).toBeCloseTo(Math.sqrt((9 + 3) / 4), 10);
    expect(made.points[0]).toEqual({ x: 10, y: 13, label: "a" });
  });

  it("ranks classes by accuracy, and keeps the engine's p-value without a comparison block", () => {
    const classes = { ...entry, task_type: "classification" as const, rmsecv: null, accuracy: 0.8 };
    expect(comparedRow(classes, info("nd_3"))).toMatchObject({
      taskType: "classification",
      mainError: 0.8,
      points: [],
    });
    const best = comparedRow({ ...entry, rmsecv: 1, p_value: null, is_best: true }, info("nd_1"));
    const rows = applyPValues([best, comparedRow(entry, info("nd_2"))], []);
    expect(rows.map((r) => r.pValue)).toEqual([null, 0.04]);
  });

  it("finds no rows in a result stored without them", () => {
    expect(comparisonOf({ metrics: {} })).toBeNull();
    expect(comparisonOf({ metrics: {}, models: null })).toBeNull();
    expect(comparisonOf(undefined)).toBeNull();
  });
});

describe("modelRow without cross-validation", () => {
  it("keeps test-set numbers out of the CV columns", () => {
    const made = modelRow(
      {
        node_id: "nd_4",
        status: "succeeded",
        tests: [{ type: "test_set", metrics: { accuracy_p: 0.7 } }],
      },
      info("nd_4"),
    );
    expect(made).toMatchObject({ taskType: "classification", mainError: null, hasTestSet: true });
  });
});

describe("findSources", () => {
  const nodes = [
    node("data", "data.dataset"),
    node("snv", "preprocess.snv"),
    node("pls", "model.pls"),
    node("pcr", "model.pcr"),
    node("folds", "validate.kfold"),
    node("cv1", "validate.cv"),
    node("cv2", "validate.cv"),
    node("val", "validate.validation"),
    node("test", "validate.test_set"),
    node("cmp", "validate.compare", { y_column: "fat" }),
  ];
  const edges = [
    edge("data", "snv", "spectra"),
    edge("snv", "pls", "spectra"),
    edge("data", "pcr", "spectra"),
    edge("pls", "cv1", "model", "model"),
    edge("pcr", "cv2", "model", "model"),
    edge("folds", "cv1", "folds", "folds"),
    edge("folds", "cv2", "folds", "folds"),
    edge("pls", "val", "model", "model"),
    edge("cv1", "test", "model", "model"),
    edge("cv1", "cmp", "results", "results"),
    edge("cv2", "cmp", "results", "results"),
  ];

  it("groups CV blocks on one Folds block, and keeps a Validation block apart", () => {
    const { models, compares } = findSources(nodes, edges);
    expect(models.map((m) => [m.groupId, m.modelNodeId])).toEqual([
      ["folds:folds:folds", "pls"],
      ["folds:folds:folds", "pcr"],
      ["val", "pls"],
    ]);
    // The test set behind the CV block's model output still belongs to PLS.
    expect(models[0]?.testSetNodeId).toBe("test");
    expect(models[1]?.testSetNodeId).toBeUndefined();
    expect(compares).toEqual([{ nodeId: "cmp", yColumn: "fat", inputs: ["cv1", "cv2"] }]);
  });

  it("lists the steps before a model, without the dataset", () => {
    expect(upstreamIds(nodes, edges, "pls")).toEqual(["snv"]);
    expect(upstreamIds(nodes, edges, "pcr")).toEqual([]);
  });
});

describe("p-values and verdict", () => {
  const rows = [row("a", 2), row("b", 1), row("c", 3)];
  const compare = { nodeId: "cmp", yColumn: "", inputs: ["cv_a", "cv_b", "cv_c"] };
  const table = (p: number[]) =>
    comparePairs(compare, {
      model_a: ["model_1", "model_1", "model_2"],
      model_b: ["model_2", "model_3", "model_3"],
      voet_p_adj: p,
    });

  it("gives each row its p-value against the best one", () => {
    const made = applyPValues(rows, table([0.2, 0.9, 0.01]));
    expect(made.map((r) => r.pValue)).toEqual([0.2, null, 0.01]);
  });

  it("takes no p-value for the best model from a test that points the other way (audit R2)", () => {
    const pairs = (diff: number[]) =>
      comparePairs(compare, {
        model_a: ["model_1", "model_1", "model_2"],
        model_b: ["model_2", "model_3", "model_3"],
        voet_p_adj: [0.02, 0.9, 0.01],
        mean_sq_err_diff: diff, // squared error of model_a minus that of model_b; b is the best row
      });
    const p = (diff: number[]) => applyPValues(rows, pairs(diff)).map((r) => r.pValue);
    expect(p([0.5, 0, -0.5])).toEqual([0.02, null, 0.01]);
    expect(p([-0.5, 0, -0.5])).toEqual([1, null, 0.01]);
    expect(p([0.5, 0, 0.5])).toEqual([0.02, null, 1]);
    expect(computeComparisonVerdict(applyPValues(rows, pairs([-0.5, 0, 0.5])), i18n.t)).toBe(
      "b has the lowest error, but the others may be just as good.",
    );
  });

  it("ignores a comparison of another Y column", () => {
    const pairs = table([0.2, 0.9, 0.01]).map((pair) => ({ ...pair, yColumn: "water" }));
    expect(applyPValues(rows, pairs).map((r) => r.pValue)).toEqual([null, null, null]);
  });

  const verdict = (pairs: ReturnType<typeof table>) =>
    computeComparisonVerdict(applyPValues(rows, pairs), i18n.t);

  it("says how sure the best model is", () => {
    expect(verdict(table([0.2, 0.9, 0.1]))).toBe(
      "b has the lowest error, but the others may be just as good.",
    );
    expect(verdict(table([0.07, 0.9, 0.06]))).toBe(
      "b has the lowest error, but the others may be just as good.", // 0.10 was the limit (audit F18)
    );
    expect(verdict(table([0.02, 0.9, 0.01]))).toBe("b is clearly the best.");
    expect(verdict(table([0.02, 0.9, 0.5]))).toBe(
      "b has the lowest error, but c may be just as good.",
    );
    expect(verdict([])).toMatch(/^b has the lowest error\. To see whether/);
    expect(computeComparisonVerdict([row("a", 2)], i18n.t)).toBeNull();
  });

  it("ranks accuracy from high to low and RMSECV from low to high", () => {
    expect(bestRow(rows)?.name).toBe("b");
    const classes = rows.map((r) => ({ ...r, taskType: "classification" as const }));
    expect(bestRow(classes)?.name).toBe("c");
  });
});

describe("table helpers", () => {
  it("keeps a missing value last in both directions", () => {
    const rows = [row("a", null), row("b", 1), row("c", 3)];
    expect(sortRows(rows, "mainError", false).map((r) => r.name)).toEqual(["b", "c", "a"]);
    expect(sortRows(rows, "mainError", true).map((r) => r.name)).toEqual(["c", "b", "a"]);
  });

  it("gives one column one number of decimals", () => {
    expect(columnDecimals("mainError", [0.1234, 0.01, null])).toBe(4);
    expect(columnDecimals("mainError", [12.3456, 2])).toBe(2);
    expect(columnDecimals("nComponents", [4])).toBe(0);
  });

  it("quotes CSV cells that need it", () => {
    expect(toCsv([["PLS, SNV", 'a "b"', "1.20"]])).toBe('"PLS, SNV","a ""b""",1.20\n');
  });

  it("never writes a cell a spreadsheet would run", () => {
    expect(toCsv([["=1+1", "@x", "-0.50"]])).toBe("'=1+1,'@x,-0.50\n");
  });
});

describe("repeats", () => {
  it("turns the first k-fold test into 10 repeats and keeps the others", () => {
    const tests = JSON.stringify([
      { id: "t1", type: "test_set", params: {} },
      { id: "t2", type: "kfold", params: { k: 7, shuffle: false, seed: 3 } },
    ]);
    expect(JSON.parse(repeatedTests(tests) ?? "")).toEqual([
      { id: "t1", type: "test_set", params: {} },
      { id: "t2", type: "repeated_kfold", params: { k: 7, seed: 3, repeats: 10 } },
    ]);
    expect(repeatedTests(undefined)).toContain("repeated_kfold");
    expect(repeatedTests('[{"id":"t1","type":"loo"}]')).toBeNull();
    expect(repeatedTests("{")).toBeNull();
  });

  it("repeats the tests a Validation block holds itself, not the older parameter", () => {
    const val = node("val", "validate.validation", { tests: '[{"id":"old","type":"loo"}]' });
    val.data.tests = [{ id: "t1", type: "kfold", params: { k: 4 } }];
    const change = repeatChange([val], [], "val");
    expect(JSON.parse(String(change?.value))).toEqual([
      { id: "t1", type: "repeated_kfold", params: { k: 4, repeats: 10 } },
    ]);
  });

  it("changes a Repeated k-fold block behind a CV block, and no other folds", () => {
    const wired = [edge("folds", "cv", "folds")];
    const cv = node("cv", "validate.cv");
    expect(repeatChange([cv, node("folds", "validate.repeated_kfold")], wired, "cv")).toEqual({
      nodeId: "folds",
      paramId: "repeats",
      value: 10,
    });
    expect(repeatChange([cv, node("folds", "validate.kfold")], wired, "cv")).toEqual({
      nodeId: "folds",
      paramId: "repeats",
      value: 10,
      blockId: "validate.repeated_kfold",
      params: { repeats: 10 },
    });
    const kept = repeatChange(
      [cv, node("folds", "validate.kfold", { k: 7, seed: 3, shuffle: true })],
      wired,
      "cv",
    );
    expect(kept?.params).toEqual({ k: 7, seed: 3, repeats: 10 });
  });
});
