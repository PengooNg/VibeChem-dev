// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/reportExport.ts — what the report dialog asks of the engine: a preview, and the
// file (DATA_MODEL.md §2.9 `kind: report`). PDF is the engine's HTML, printed by the main process.
import { EngineRequestError, getEngineConnection, request } from "@/api/client";
import { pollExport } from "@/api/exportPoll";
import { safeFileName, uiLanguage } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { flush, useProject } from "@/state/project";

import { joinFolder } from "./figureComposer";

export const REPORT_TYPES = ["html", "pdf", "md", "txt"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export type ReportScope = "project" | "pipeline" | "selected_blocks" | "single_block";
export type ReportForm = "summary" | "full" | "methods_text";

export interface ReportChoices {
  scope: ReportScope;
  form: ReportForm;
  type: ReportType;
  /** The blocks of `selected_blocks`, or the one of `single_block`. */
  nodeIds: readonly string[];
  include_warnings: boolean;
  include_tables: boolean;
  include_plots: boolean;
}

/** `ReportOptions` of the engine, which refuses any other field. */
export function reportOptions(choices: ReportChoices): Record<string, unknown> {
  const { scope, form, nodeIds, include_warnings, include_tables, include_plots } = choices;
  return {
    language: uiLanguage(),
    scope,
    form,
    include_warnings,
    include_tables,
    include_plots,
    ...(scope === "selected_blocks" ? { node_ids: [...nodeIds] } : {}),
    ...(scope === "single_block" ? { node_id: nodeIds[0] } : {}),
  };
}

/** The type the engine writes. */
const written = (type: ReportType) => (type === "pdf" ? "html" : type);

/** The open project and pipeline, saved: the engine reports what is in its files. */
async function current() {
  const project = useProject.getState().project;
  const meta = usePipeline.getState().meta;
  if (project === null || meta === null) throw new EngineRequestError(0);
  await flush();
  return { projectId: project.project_id, pipelineId: meta.pipeline_id };
}

export async function previewReport(choices: ReportChoices): Promise<string> {
  const { projectId, pipelineId } = await current();
  const connection = await getEngineConnection();
  const route = "/api/v1/projects/{project_id}/exports/preview";
  const { html } = await request(connection, "post", route, {
    path: { project_id: projectId },
    body: {
      pipeline_id: pipelineId,
      format: written(choices.type),
      options: reportOptions(choices),
    },
  });
  return html;
}

/** Ask where to save the report and write it; its path, or `null` when the user cancels. */
export async function saveReport(title: string, choices: ReportChoices): Promise<string | null> {
  const bridge = window.vibechem;
  if (bridge === undefined) throw new EngineRequestError(0);
  const { type } = choices;
  const pipeline = safeFileName(usePipeline.getState().meta?.name ?? "", "pipeline");
  const name = `${pipeline}-report.${type}`;
  let target: string | null;
  if (type === "html" || type === "pdf") {
    target = await bridge.saveFile(title, name, type);
  } else {
    // shortcut: the save dialog has no filter for these two types and would add `.vcz`, so the user
    // picks a folder; until `project:save-file` of main/index.ts knows `md` and `txt`.
    const folder = await bridge.pickFolder(title);
    target = folder === null ? null : joinFolder(folder, name);
  }
  if (target === null) return null;

  const { projectId, pipelineId } = await current();
  const write = async (outputPath: string) => {
    const connection = await getEngineConnection();
    const job = await request(connection, "post", "/api/v1/projects/{project_id}/exports", {
      path: { project_id: projectId },
      body: {
        kind: "report",
        format: written(type),
        pipeline_id: pipelineId,
        output_path: outputPath,
        options: reportOptions(choices),
      },
    });
    return pollExport(connection, projectId, job);
  };
  if (type !== "pdf") return write(target);

  const { reportTempPath, printReportPdf } = bridge;
  if (reportTempPath === undefined || printReportPdf === undefined) throw new EngineRequestError(0);
  try {
    await write(await reportTempPath());
    await printReportPdf(target);
    return target;
  } catch (error) {
    await bridge.discardReport?.().catch(() => undefined); // the first error is the one to show
    throw error;
  }
}
