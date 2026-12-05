// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/errorText.ts — the user-visible message of a failed engine request.
import type { TFunction } from "i18next";

import { EngineRequestError } from "./client";

export function errorText(error: Error, t: TFunction): string {
  return error instanceof EngineRequestError && error.status > 0
    ? t("errors.engine.request_failed", { status: error.status })
    : t("errors.engine.unreachable");
}
