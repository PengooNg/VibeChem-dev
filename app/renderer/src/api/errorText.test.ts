// SPDX-License-Identifier: GPL-3.0-or-later
// User-visible text of a failed engine request.
import i18next from "@/i18n";
import { usePipeline } from "@/state/pipeline";

import { describe, expect, it } from "vitest";

import { EngineRequestError, type Problem } from "./client";
import { errorText, nodeErrorText } from "./errorText";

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

  it("falls back to the HTTP status, and to 'unreachable' without an answer", () => {
    const unknown = new EngineRequestError(409, problem("X_Y", "errors.x.y"));
    expect(errorText(unknown, t)).toBe("The engine returned an error (HTTP 409).");
    expect(errorText(new EngineRequestError(0), t)).toBe(
      "Cannot reach the engine. Check that it is running.",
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
    const missing = issue(id, "PIPELINE_REQUIRED_INPUT_MISSING", "spectra");
    expect(errorText(refused([missing]), t)).toBe(
      "Cannot run. k-fold CV: the input “spectra” is not connected.",
    );
    expect(errorText(refused([missing, { ...missing, port_id: "other" }]), t)).toBe(
      "Cannot run. k-fold CV: the input “spectra” is not connected. More problems: 1.",
    );
  });
});

describe("nodeErrorText", () => {
  it("translates a coded block error, else names the code, else says it was unexpected", () => {
    expect(
      nodeErrorText(
        { code: "BLOCK_CONSTANT_SPECTRA", messageKey: "errors.block.constant_spectra", params: {} },
        t,
      ),
    ).toBe(
      "Some spectra are flat (zero variance), so they cannot be scaled. Remove those rows or check the import.",
    );
    expect(
      nodeErrorText(
        { code: "BLOCK_NEW_THING", messageKey: "errors.block.new_thing", params: {} },
        t,
      ),
    ).toBe("This block failed (BLOCK_NEW_THING).");
    expect(nodeErrorText({ code: null, messageKey: null, params: {} }, t)).toMatch(/unexpected/);
    expect(nodeErrorText(undefined, t)).toMatch(/unexpected/);
  });
});
