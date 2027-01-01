// SPDX-License-Identifier: GPL-3.0-or-later
// User-visible text of a failed engine request.
import i18next, { LANGUAGES } from "@/i18n";
import { usePipeline } from "@/state/pipeline";

import { describe, expect, it } from "vitest";

import { EngineRequestError, type Problem } from "./client";
import { codedText, errorText, importRefusalText, issueText, nodeErrorText } from "./errorText";

const t = i18next.t.bind(i18next);
const problem = (code: string, message_key: string): Problem => ({
  type: "about:blank",
  title: code,
  status: 409,
  code,
  message_key,
  params: {},
});

describe("errorText", () => {
  it("uses the engine's message key when the app has its text", () => {
    const error = new EngineRequestError(
      409,
      problem("PROJECT_PATH_NOT_EMPTY", "errors.project.path_not_empty"),
    );
    expect(errorText(error, t)).toBe(
      "This folder is not empty. Choose an empty folder for a new project.",
    );
  });

  it("falls back to a general text, and to 'unreachable' without an answer", () => {
    const unknown = new EngineRequestError(409, problem("X_Y", "errors.x.y"));
    expect(errorText(unknown, t)).toBe(
      "VibeChem could not do this. Try again; if it fails again, restart VibeChem.",
    );
    expect(errorText(new EngineRequestError(0), t)).toBe(
      "VibeChem’s calculations are not responding. Wait a moment and try again; if this stays, restart VibeChem.",
    );
  });
});

// BUG #174: a run refused for a missing wire showed only "The engine returned an error (HTTP 422)."
describe("errorText of a refused run", () => {
  const issue = (node_id: string, code: string, port_id: string) => ({
    severity: "error" as const,
    code,
    node_id,
    port_id,
    message_key: `errors.pipeline.${code.slice("PIPELINE_".length).toLowerCase()}`,
    params: {},
  });
  const refused = (issues: NonNullable<Problem["issues"]>) =>
    new EngineRequestError(422, {
      ...problem("RUN_PIPELINE_INVALID", "errors.run.pipeline_invalid"),
      status: 422,
      issues,
    });

  it("names the block and the input that is not connected", () => {
    const id = usePipeline.getState().add("validate.kfold");
    const title = t("blocks.validate.kfold.title");
    const missingSpectra =
      "This node needs features, but nothing is connected there. Connect a node that gives it.";
    const missing = issue(id, "PIPELINE_REQUIRED_INPUT_MISSING", "spectra");
    expect(errorText(refused([missing]), t)).toBe(`Cannot run. ${title}: ${missingSpectra}`);
    expect(errorText(refused([missing, { ...missing, port_id: "folds" }]), t)).toBe(
      `Cannot run. ${title}: ${missingSpectra} Other problems to fix: 1.`,
    );
  });
});

// U06: a validation issue once showed its raw `{{port}}` placeholder on the canvas.
describe("issueText", () => {
  const base = { severity: "error" as const, node_id: "nd_1", params: {} };

  it("always fills in the port of the issue", () => {
    const missing = {
      ...base,
      code: "PIPELINE_REQUIRED_INPUT_MISSING",
      port_id: "folds",
      message_key: "errors.pipeline.required_input_missing",
    };
    expect(issueText(missing, "validate.cv", t)).toMatch(/^This node needs folds,/);
    for (const name of ["input_multiple_edges", "required_input_missing"]) {
      const text = issueText({ ...missing, message_key: `errors.pipeline.${name}` }, undefined, t);
      expect(text).toContain("folds");
    }
    const noPort = issueText({ ...missing, port_id: null }, undefined, t);
    expect(noPort).not.toMatch(/[{}]/);
  });

  // Each issue of `POST /validate` with a value in its text, and the params the engine sends with it
  // (graph/__init__.py, graph/groups.py, pipeline.py, compiler/). R149 (a).
  const group = { group_id: "grp_1", kind: "best_of" };
  const versions = { block_id: "model.pls", found: "1.0.0", installed: "2.0.0" };
  it.each<[string, Record<string, unknown>]>([
    ["errors.pipeline.required_input_missing", {}],
    ["errors.pipeline.input_multiple_edges", {}],
    ["errors.pipeline.port_unknown", { direction: "input", edge_id: "edg_1" }],
    [
      "errors.pipeline.port_type_mismatch",
      { from_port: "model", to_port: "spectra", from_type: "Model", to_type: "Spectra" },
    ],
    [
      "errors.pipeline.conversion_unsupported",
      { from_type: "Spectra", to_type: "Table", rule: "values" },
    ],
    ["errors.pipeline.block_unknown", { block_id: "model.gone" }],
    ["errors.pipeline.block_version_mismatch", versions],
    ["warnings.pipeline.block_version_changed", { node_ids: ["nd_1"], blocks: "PLS regression" }],
    [
      "errors.pipeline.group_member_invalid",
      { ...group, block_id: "plot.scatter", reason: "mixed" },
    ],
    ["errors.pipeline.group_too_deep", { ...group, limit: 3 }],
    ["errors.pipeline.group_too_small", { ...group, n_members: 1, minimum: 2 }],
    ["errors.pipeline.group_ties_invalid", { ...group, tie: ["nd_1", "nd_2"] }],
    ["errors.pipeline.group_unresolved", { group_id: "grp_1" }],
    ["errors.pipeline.validation_required", { group_id: "grp_1", reason: "no_validation" }],
    [
      "errors.pipeline.too_many_combinations",
      { n_combinations: 9000, limit: 5000, n_one_after_another: 90 },
    ],
    ["errors.block.input_requirement_missing", { port_id: "y", requirement: "y" }],
  ])("leaves no placeholder in %s, in any language (R149 (a))", (message_key, params) => {
    for (const lng of LANGUAGES) {
      const text = issueText(
        { ...base, code: "SOME_CODE", port_id: "spectra", message_key, params },
        "model.pls",
        i18next.getFixedT(lng),
      );
      expect(text, lng).not.toMatch(/\{\{|\}\}|SOME_CODE/);
    }
  });

  it("says what an input lacks in words, not by its code", () => {
    const issue = {
      ...base,
      code: "BLOCK_INPUT_REQUIREMENT_MISSING",
      port_id: "model",
      message_key: "errors.block.input_requirement_missing",
      params: { port_id: "model", requirement: "predictive_model" },
    };
    expect(issueText(issue, "validate.cv", t)).toBe(
      `This node needs a model that predicts Y or classes. Connect one, for example ${t("blocks.model.pls.title")}.`,
    );
  });

  it("names the setting that is wrong", () => {
    const issue = {
      ...base,
      code: "BLOCK_PARAM_INVALID",
      port_id: null,
      message_key: "errors.block.param_invalid",
      params: { param_id: "dataset_id", reason: "type" },
    };
    expect(issueText(issue, "data.dataset", t)).toBe(
      `${t("blocks.data.dataset.params.dataset_id")}: Choose a dataset, or import data first.`,
    );
  });
});

describe("nodeErrorText", () => {
  it("translates a coded block error, else says it was unexpected", () => {
    expect(
      nodeErrorText(
        { code: "BLOCK_CONSTANT_SPECTRA", messageKey: "errors.block.constant_spectra", params: {} },
        t,
      ),
    ).toBe(
      "Some samples, or the reference, have the same value in every variable, so this step cannot be calculated. Remove those samples, or check the import.",
    );
    expect(
      nodeErrorText(
        { code: "BLOCK_NEW_THING", messageKey: "errors.block.new_thing", params: {} },
        t,
      ),
    ).toMatch(/^This node stopped with an unexpected error(?!.*BLOCK_)/);
    expect(nodeErrorText({ code: null, messageKey: null, params: {} }, t)).toMatch(/unexpected/);
    // the setting and its limit, as before a run (they read "Invalid value (constraint).")
    expect(
      nodeErrorText(
        {
          code: "BLOCK_PARAM_INVALID",
          messageKey: "errors.block.param_invalid",
          params: { param_id: "window", reason: "constraint", constraint: "window <= 40" },
        },
        t,
        "preprocess.smooth",
      ),
    ).toMatch(/window: Enter 40 or less\.$/);
    expect(
      nodeErrorText(
        {
          code: "BLOCK_INPUT_REQUIREMENT_MISSING",
          messageKey: "errors.block.input_requirement_missing",
          params: { port_id: "model", requirement: "predictive_model" },
        },
        t,
      ),
    ).toContain("a model that predicts Y or classes");
    expect(nodeErrorText(undefined, t)).toMatch(/unexpected/);
  });
});

describe("the values in a message", () => {
  const run = (code: string, params: Record<string, unknown>, blockId = "model.pls") => {
    const [area = "", ...name] = code.toLowerCase().split("_");
    const messageKey = `errors.${area}.${name.join("_")}`;
    return nodeErrorText(
      { code, messageKey, params } as Parameters<typeof nodeErrorText>[0],
      t,
      blockId,
    );
  };

  it("names both settings of a rule by their labels", () => {
    const params = {
      param_id: "polyorder",
      reason: "constraint",
      constraint: "polyorder < window",
    };
    const label = (name: string) => t(`blocks.preprocess.savgol.params.${name}`);
    expect(run("BLOCK_PARAM_INVALID", params, "preprocess.savgol")).toBe(
      `“${label("polyorder")}” must be smaller than “${label("window")}”.`,
    );
  });

  it("writes an axis and a signal the way the plots do", () => {
    const expected = "256 points, 1100 to 2500 nm";
    const text = run("BLOCK_INPUT_AXIS_MISMATCH", {
      expected,
      found: "80 points, 4000 to 650 cm-1",
    });
    expect(text).toContain(
      "4000 to 650 cm⁻¹ in 80 points instead of 1100 to 2500 nm in 256 points",
    );
    const index = run("BLOCK_INPUT_AXIS_MISMATCH", { expected, found: "80 points, 0 to 79 index" });
    expect(index).toContain("0 to 79 in 80 points");
    const signal = { expected: "absorbance", found: "reflectance" };
    expect(run("MODEL_SIGNAL_UNIT_MISMATCH", signal)).toContain(
      "in absorbance, but these are in refl",
    );
  });

  it("says what is short, and in which group", () => {
    const params = { test: "shapiro", reason: "too_few_samples", minimum: 3, found: 2 };
    expect(run("BLOCK_STATS_INSUFFICIENT_SAMPLES", { ...params, group: "Lot A" })).toMatch(
      /^“Lot A” has only 2 samples, but each group needs at least 3\./,
    );
    expect(run("BLOCK_STATS_INSUFFICIENT_SAMPLES", params)).toMatch(/^At least 3 samples/);
    const small = { reason: "class_too_small", class_name: "B", minimum: 3, found: 2 };
    expect(run("BLOCK_CLASS_TOO_SMALL", small)).toContain("“B” has only 2 samples");
  });

  it("tells a missing Y from too many Y columns and from other ones", () => {
    const y = { port_id: "spectra", requirement: "y" };
    const code = "BLOCK_INPUT_REQUIREMENT_MISSING";
    expect(run(code, y)).toMatch(/the data have none/);
    expect(run(code, { ...y, expected: "one column" })).toMatch(/exactly one Y column/);
    expect(run(code, { ...y, expected: ["fat", "protein"] })).toMatch(/fat, protein/);
  });

  it("names a metric and rounds a ratio", () => {
    const few = "warnings.metric.few_samples";
    const classes = "warnings.metric.classes_severely_unbalanced";
    expect(codedText(few, { metric: "sep", n: 8, minimum: 20 }, t)).toMatch(
      /\(SEP\) comes from only 8/,
    );
    expect(codedText(few, { metric: "bias_p", n: 8, minimum: 10 }, t)).toMatch(/^Bias comes from/);
    expect(codedText(classes, { set: "cv", ratio: 25.34, threshold: 20 }, t)).toMatch(
      /25 times .*\(cross-validation\)/,
    );
  });
});

describe("importRefusalText", () => {
  it("names the file and the sample IDs, in the app's own words", () => {
    const say = (field: string, detail: string, lng: (typeof LANGUAGES)[number] = "en") =>
      importRefusalText(field, detail, i18next.getFixedT(lng));
    for (const lng of LANGUAGES) {
      const twice = say("body", "Duplicate sample IDs in lab.csv: S1, S2", lng);
      expect(twice).toMatch(/lab\.csv.*S1, S2/);
      expect(twice).not.toContain("Duplicate");
    }
    const denied = "Cannot read C:\\data\\lab.csv: Permission denied";
    expect(say("paths", denied)).toMatch(/^“lab\.csv” cannot/);
    expect(say("body", "something new")).toMatch(/^The files cannot be read with these settings/);
    expect(say("cores", "x")).toBeNull();
  });

  it("explains a role refusal by its detail before the general sentence", () => {
    const say = (detail: string) => importRefusalText("roles", detail, i18next.getFixedT("en"));
    expect(say("sample_ids must be unique")).toBe(
      "Some sample IDs appear more than once. Fix the duplicate IDs or choose a different Sample ID column.",
    );
    expect(say("axis values must be strictly monotonic")).toBe(
      "Variable axis values must strictly increase or decrease without duplicates. Check the column order or headers.",
    );
    expect(say("A column has more than one role")).toBe(
      "A column has been assigned more than one role. Give each column a single role.",
    );
    expect(say("could not convert string to float: 'Peak1'")).toBe(
      "Variable column headers could not be read as numeric axis values.",
    );
    expect(say("something else")).toMatch(/^The chosen roles do not fit this file/);
  });
});
