// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/lastError.ts — the last unexpected error, kept after its message has gone so
// that a problem report can carry it (shell/ReportProblemModal.tsx). In memory only.
import { create } from "zustand";

import { EngineRequestError } from "@/api/client";
import { ExportTimeoutError } from "@/api/exportPoll";
import { dispatchCommand } from "@/state/commands";

export interface LastError {
  /** What the user saw, and under it the error's own words and codes. */
  message: string;
  /** Where it happened, for the developers: `report_export.save`. */
  source: string;
  /** ISO 8601. */
  timestamp: string;
}

export const useLastError = create<{ error: LastError | null }>(() => ({ error: null }));

/**
 * A fault to report, not something the user can put right: no answer, an error of the engine itself,
 * or one with no coded reason. A slow export that may still finish is none.
 */
export function isUnexpected(error: Error): boolean {
  if (error instanceof ExportTimeoutError) return false;
  if (!(error instanceof EngineRequestError)) return true;
  return error.problem === undefined || error.problem.status >= 500;
}

/** Keeps `error` for the next report. Never the `params` of its message: they may name data. */
export function recordLastError(error: Error, source: string, shown: string): void {
  const problem = error instanceof EngineRequestError ? error.problem : undefined;
  const technical = [error.name, error.message, problem?.code, problem?.trace_id]
    .filter(Boolean)
    .join(" · ");
  useLastError.setState({
    error: { message: `${shown}\n${technical}`, source, timestamp: new Date().toISOString() },
  });
}

/** Help → Report a problem, also from beside an error message. */
export function openReportProblem(): void {
  dispatchCommand("help.report_problem");
}
