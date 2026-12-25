// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/cardSummary.test.ts — the line under a block's name when zoomed in.
import i18n from "@/i18n";

import { describe, expect, it } from "vitest";

import { metricText, settingsText } from "./cardSummary";

const { t } = i18n;
const settings = (blockId: string, params?: Record<string, unknown>) =>
  settingsText({ blockId, params } as Parameters<typeof settingsText>[0], t);

describe("settingsText", () => {
  it("gives the settings the user chose, the usual ones by their letter", () => {
    expect(settings("preprocess.savgol", { window: 15, deriv: 1 })).toBe("w=15 · d=1");
    expect(settings("model.pls", { n_components: 4 })).toBe("LV=4");
    expect(settings("preprocess.savgol")).toBe("");
  });

  it("names an option as the panel does", () => {
    const [name, option] = [
      i18n.t("blocks.preprocess.savgol.params.mode"),
      i18n.t("blocks.preprocess.savgol.params.mode.options.wrap"),
    ];
    const text = settings("preprocess.savgol", { mode: "wrap" });
    expect(text).toBe(option.length > 12 ? "" : `${name}=${option}`);
  });

  it("leaves out ids, lists and long texts, and stops after three", () => {
    expect(settings("data.dataset", { dataset_id: "ds_1", output_ports: "nir,ch" })).toBe("");
    expect(settings("x.y", { a: [1, 2], b: "a very long text indeed", c: "", d: 0.123456 })).toBe(
      "d=0.123",
    );
    expect(settings("x.y", { a: 1, b: 2, c: 3, e: 4 })).toBe("a=1 · b=2 · c=3");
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
