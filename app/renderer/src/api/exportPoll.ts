// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/exportPoll.ts — shared polling helper for background `POST …/exports` jobs
// (DATA_MODEL.md §2.9; used by both model package export and data export).
import type { TFunction } from "i18next";

import {
  type EngineConnection,
  EngineRequestError,
  type Problem,
  request,
  type Schemas,
} from "@/api/client";
import { errorText } from "@/api/errorText";

function asProblem(raw: unknown): Problem | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const candidate = raw as Partial<Problem>;
  return typeof candidate.code === "string" && typeof candidate.message_key === "string"
    ? (candidate as Problem)
    : undefined;
}

/** The app stopped waiting; the engine still works on the export and may write the file (R144 b). */
export class ExportTimeoutError extends EngineRequestError {
  constructor(readonly outputPath: string) {
    super(504);
    this.name = "ExportTimeoutError";
  }
}

/** `errorText` for a failed export: a timeout says where the file may still appear. */
export function exportErrorText(error: Error, t: TFunction): string {
  return error instanceof ExportTimeoutError
    ? t("errors.export.timed_out", {
        file: error.outputPath,
        defaultValue:
          "Saving takes longer than expected and may still finish. Look for “{{file}}” in a few minutes before you save again.",
      })
    : errorText(error, t);
}

/** Ends early, without a timer left behind, when `signal` aborts. */
const wait = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });

export interface PollExportOptions {
  pollMs?: number;
  maxPolls?: number;
  /** Stops the waiting, not the export; the promise then rejects with the signal's reason. */
  signal?: AbortSignal | undefined;
}

/**
 * Poll `GET /api/v1/projects/{project_id}/exports/{export_id}` until the background export
 * finishes. Throws `EngineRequestError(422, problem)` when the export fails and
 * `ExportTimeoutError` when it still runs after `maxPolls` (at least 10 minutes by default).
 */
export async function pollExport(
  connection: EngineConnection,
  projectId: string,
  initial: Schemas["ExportStatus"],
  options?: PollExportOptions,
): Promise<string> {
  let job = initial;
  const pollMs = options?.pollMs ?? 150;
  const maxPolls = options?.maxPolls ?? 4000;
  const signal = options?.signal;
  signal?.throwIfAborted();
  for (let i = 0; i < maxPolls && (job.status === "queued" || job.status === "running"); i++) {
    await wait(pollMs, signal);
    try {
      job = await request(connection, "get", "/api/v1/projects/{project_id}/exports/{export_id}", {
        path: { project_id: projectId, export_id: job.export_id },
        ...(signal === undefined
          ? {}
          : {
              fetchFn: (url, init) =>
                fetch(url, {
                  ...init,
                  signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
                }),
            }),
      });
    } catch (error) {
      signal?.throwIfAborted(); // given up by the caller, not an engine that does not answer
      throw error;
    }
  }
  if (job.status === "failed") {
    throw new EngineRequestError(422, asProblem(job.error));
  }
  if (job.status !== "succeeded") throw new ExportTimeoutError(job.output_path);
  return job.output_path;
}
