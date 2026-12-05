// SPDX-License-Identifier: GPL-3.0-or-later
// User-visible text of a failed engine request.
import i18next from "@/i18n";

import { describe, expect, it } from "vitest";

import { EngineRequestError, type Problem } from "./client";
import { errorText } from "./errorText";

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
