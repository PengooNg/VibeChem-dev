// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/errorText.ts — the user-visible message of a failed engine request.
import type { TFunction } from "i18next";

import { EngineRequestError } from "./client";

/** The engine's coded message when the app has its text, else the HTTP status. */
export function errorText(error: Error, t: TFunction): string {
  if (!(error instanceof EngineRequestError) || error.status === 0) {
    return t("errors.engine.unreachable");
  }
  const fallback = t("errors.engine.request_failed", { status: error.status });
  const problem = error.problem;
  return problem === undefined
    ? fallback
    : t(problem.message_key, { ...problem.params, defaultValue: fallback });
}
