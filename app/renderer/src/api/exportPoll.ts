// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/exportPoll.ts — shared polling helper for background `POST …/exports` jobs
// (DATA_MODEL.md §2.9; used by both model package export and data export).
import {
  type EngineConnection,
  EngineRequestError,
  type Problem,
  request,
  type Schemas,
} from "@/api/client";

function asProblem(raw: unknown): Problem | undefined {
  if (raw === null || typeof raw !== "object") return undefined;
  const candidate = raw as Partial<Problem>;
  return typeof candidate.code === "string" && typeof candidate.message_key === "string"
    ? (candidate as Problem)
    : undefined;
}

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export interface PollExportOptions {
  pollMs?: number;
  maxPolls?: number;
}

/**
 * Poll `GET /api/v1/projects/{project_id}/exports/{export_id}` until the background export
 * finishes. Throws `EngineRequestError(422, problem)` when the export fails and `504` on timeout.
 */
export async function pollExport(
  connection: EngineConnection,
  projectId: string,
  initial: Schemas["ExportStatus"],
  options?: PollExportOptions,
): Promise<string> {
  let job = initial;
  const pollMs = options?.pollMs ?? 150;
  const maxPolls = options?.maxPolls ?? 400;
  for (let i = 0; i < maxPolls && (job.status === "queued" || job.status === "running"); i++) {
    await wait(pollMs);
    job = await request(connection, "get", "/api/v1/projects/{project_id}/exports/{export_id}", {
      path: { project_id: projectId, export_id: job.export_id },
    });
  }
  if (job.status === "failed") {
    throw new EngineRequestError(422, asProblem(job.error));
  }
  if (job.status !== "succeeded") {
    throw new EngineRequestError(504);
  }
  return job.output_path;
}
