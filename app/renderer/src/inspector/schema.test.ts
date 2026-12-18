// SPDX-License-Identifier: GPL-3.0-or-later
import { beforeEach, describe, expect, it } from "vitest";

import { usePipeline } from "@/state/pipeline";
import { EMPTY, markStale, useRun } from "@/state/run";

import {
  downstreamNodeIds,
  formatNumber,
  formatRange,
  type Issue,
  issuesForField,
  isVisible,
  type ParamSpec,
  resolvedValues,
  validateParam,
} from "./schema";

const INT_ODD: ParamSpec = {
  type: "int",
  param_id: "window",
  default: 11,
  label_key: "blocks.preprocess.savgol.params.window",
  tooltip_key: "blocks.preprocess.savgol.params.window.tip",
  advanced: false,
  min: 3,
  max: 101,
  odd_only: true,
  unit: "pts",
};

const INT_CONSTRAINED: ParamSpec = {
  type: "int",
  param_id: "polyorder",
  default: 2,
  label_key: "blocks.preprocess.savgol.params.polyorder",
  tooltip_key: "blocks.preprocess.savgol.params.polyorder.tip",
  advanced: false,
  min: 0,
  constraint: "polyorder < window",
};

const CONDITIONAL: ParamSpec = {
  type: "float",
  param_id: "test_fraction",
  default: 0.2,
  label_key: "blocks.split.random.params.test_fraction",
  tooltip_key: "blocks.split.random.params.test_fraction.tip",
  advanced: false,
  min: 0.05,
  max: 0.95,
  visible_if: { param_id: "size_by", values: ["fraction"] },
};

describe("inspector schema helpers", () => {
  it("evaluates visible_if against resolved values", () => {
    expect(isVisible(INT_ODD, {})).toBe(true);
    expect(isVisible(CONDITIONAL, { size_by: "fraction" })).toBe(true);
    expect(isVisible(CONDITIONAL, { size_by: "count" })).toBe(false);
    expect(isVisible(CONDITIONAL, {})).toBe(false);
  });

  it("evaluates visible_if transitively when allParams is passed", () => {
    const action: ParamSpec = {
      type: "enum",
      param_id: "action",
      default: "impute",
      choices: ["impute", "remove_rows", "error"],
      label_key: "k1",
      tooltip_key: "t1",
      advanced: false,
    };
    const strategy: ParamSpec = {
      type: "enum",
      param_id: "strategy",
      default: "mean",
      choices: ["mean", "constant"],
      label_key: "k2",
      tooltip_key: "t2",
      advanced: false,
      visible_if: { param_id: "action", values: ["impute"] },
    };
    const fillValue: ParamSpec = {
      type: "float",
      param_id: "fill_value",
      default: 0,
      label_key: "k3",
      tooltip_key: "t3",
      advanced: false,
      visible_if: { param_id: "strategy", values: ["constant"] },
    };
    const all = [action, strategy, fillValue];
    expect(isVisible(fillValue, { action: "impute", strategy: "constant" }, all)).toBe(true);
    expect(isVisible(fillValue, { action: "remove_rows", strategy: "constant" }, all)).toBe(false);
    expect(isVisible(fillValue, { action: "error", strategy: "constant" }, all)).toBe(false);
  });

  it("merges defaults with stored node params", () => {
    const vals = resolvedValues([INT_ODD, INT_CONSTRAINED], { window: 15 });
    expect(vals).toEqual({ window: 15, polyorder: 2 });
  });

  it("validates int bounds, odd_only, and cross-field constraints", () => {
    expect(validateParam(INT_ODD, 11, { window: 11 })).toBeNull();
    expect(validateParam(INT_ODD, 12, { window: 12 })?.reason).toBe("not_odd");
    expect(validateParam(INT_ODD, 1, { window: 1 })?.reason).toBe("below_min");
    expect(validateParam(INT_ODD, 103, { window: 103 })?.reason).toBe("above_max");
    expect(validateParam(INT_ODD, 3.5, { window: 3.5 })?.reason).toBe("type");
    expect(validateParam(INT_CONSTRAINED, 11, { window: 11, polyorder: 11 })).toEqual({
      code: "BLOCK_PARAM_INVALID",
      paramId: "polyorder",
      reason: "constraint",
      constraint: "polyorder < window",
    });
    expect(validateParam(INT_CONSTRAINED, 2, { window: 11, polyorder: 2 })).toBeNull();
  });

  it("validates enum, bool, string, wavelength_ranges, search_space, and block_ref", () => {
    const enumSpec: ParamSpec = {
      type: "enum",
      param_id: "ddof",
      default: 1,
      choices: [0, 1],
      label_key: "k",
      tooltip_key: "t",
      advanced: false,
    };
    expect(validateParam(enumSpec, 0, {})).toBeNull();
    expect(validateParam(enumSpec, true, {})?.reason).toBe("not_a_choice");
    expect(validateParam(enumSpec, "1", {})?.reason).toBe("not_a_choice");

    const rangesSpec: ParamSpec = {
      type: "wavelength_ranges",
      param_id: "ranges",
      default: [[900, 1700]],
      label_key: "k",
      tooltip_key: "t",
      advanced: false,
    };
    expect(validateParam(rangesSpec, [[1000, 1500]], {})).toBeNull();
    expect(validateParam(rangesSpec, [], {})?.reason).toBe("type");
    expect(validateParam(rangesSpec, [[Number.NaN, 1500]], {})?.reason).toBe("type");

    const searchSpec: ParamSpec = {
      type: "search_space",
      param_id: "search_space",
      default: [[null, { block_id: "preprocess.snv", params: {} }]],
      label_key: "k",
      tooltip_key: "t",
      advanced: false,
    };
    expect(validateParam(searchSpec, [[null]], {})).toBeNull();
    expect(validateParam(searchSpec, [[]], {})?.reason).toBe("type");

    const refSpec: ParamSpec = {
      type: "block_ref",
      param_id: "inner_folds",
      default: { block_id: "validate.kfold", params: {} },
      label_key: "k",
      tooltip_key: "t",
      advanced: false,
    };
    expect(validateParam(refSpec, { block_id: "validate.kfold", params: {} }, {})).toBeNull();
    expect(validateParam(refSpec, { block_id: "", params: {} }, {})?.reason).toBe("type");
  });

  it("formats numbers and ranges per UI_GUIDE §0 C3", () => {
    expect(formatNumber(-10, "cm-1")).toBe("\u221210\u2009cm-1");
    expect(formatRange(INT_ODD)).toBe("3\u2013101\u2009pts");
    expect(formatRange(INT_CONSTRAINED)).toBe("\u2265\u20090");
  });

  it("separates engine validation errors and warnings for a field", () => {
    const issues: Issue[] = [
      {
        code: "BLOCK_PARAM_INVALID",
        message_key: "errors.block.param_invalid",
        node_id: "nd_1",
        port_id: null,
        severity: "error",
        params: { param_id: "window", reason: "not_odd" },
      },
      {
        code: "BLOCK_PARAM_CAUTION",
        message_key: "warnings.block.caution",
        node_id: "nd_1",
        port_id: null,
        severity: "warning",
        params: { param_id: "window" },
      },
      {
        code: "BLOCK_PARAM_INVALID",
        message_key: "errors.block.param_invalid",
        node_id: "nd_2",
        port_id: null,
        severity: "error",
        params: { param_id: "window", reason: "below_min" },
      },
    ];
    const found = issuesForField(issues, "nd_1", "window");
    expect(found.errors).toHaveLength(1);
    expect(found.warnings).toHaveLength(1);
    expect(found.errors[0]?.params["reason"]).toBe("not_odd");
  });

  it("finds all downstream node ids including the edited node", () => {
    const edges = [
      { id: "e1", source: "nd_1", target: "nd_2" },
      { id: "e2", source: "nd_2", target: "nd_3" },
      { id: "e3", source: "nd_2", target: "nd_4" },
      { id: "e4", source: "nd_9", target: "nd_1" },
    ];
    expect(downstreamNodeIds("nd_1", edges)).toEqual(["nd_1", "nd_2", "nd_3", "nd_4"]);
  });
});

describe("pipeline param editing and immediate stale marking", () => {
  beforeEach(() => {
    usePipeline.setState({ meta: null, nodes: [], edges: [], unplaced: 0, next: 1 });
    useRun.setState(EMPTY);
  });

  it("sets and resets a parameter on a pipeline node", () => {
    const id = usePipeline.getState().add("preprocess.savgol");
    usePipeline.getState().setParam(id, "window", 15);
    expect(usePipeline.getState().nodes[0]?.data.params).toEqual({ window: 15 });
    usePipeline.getState().resetParam(id, "window");
    expect(usePipeline.getState().nodes[0]?.data.params).toEqual({});
  });

  it("marks done downstream nodes stale without touching running or idle nodes", () => {
    useRun.setState({
      seq: 5,
      nodes: {
        nd_1: { state: "done", warning: false, stored: true },
        nd_2: { state: "done", warning: false, stored: true },
        nd_3: { state: "running", warning: false, stored: false },
        nd_4: { state: "idle", warning: false, stored: false },
      },
    });
    markStale(["nd_1", "nd_2", "nd_3", "nd_4"]);
    const nodes = useRun.getState().nodes;
    expect(nodes["nd_1"]?.state).toBe("stale");
    expect(nodes["nd_2"]?.state).toBe("stale");
    expect(nodes["nd_3"]?.state).toBe("running");
    expect(nodes["nd_4"]?.state).toBe("idle");
  });
});
