// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/predict/predictData.ts — model package export (DATA_MODEL.md §2.9) and
// Predict mode requests, state and CSV export (DATA_MODEL.md §2.10; TASKS.md T6.13b).
import { create } from "zustand";

import {
  decodePredictionTable,
  EngineRequestError,
  getEngineConnection,
  type PredictionTable,
  type Problem,
  request,
  requestArrow,
  type Schemas,
} from "@/api/client";
import { flush, useProject } from "@/state/project";

/** Block IDs the engine can export as a `.vcm` package (engine `EXPORTABLE_MODELS`). */
export const EXPORTABLE_MODEL_BLOCKS = new Set(["model.pls"]);

export interface PredictOutcome {
  result: Schemas["PredictionResult"];
  table: PredictionTable;
}

interface PredictState {
  open: boolean;
  modelPath: string | null;
  datasetId: string | null;
  outcome: PredictOutcome | null;
}

const INITIAL: PredictState = {
  open: false,
  modelPath: null,
  datasetId: null,
  outcome: null,
};

export const usePredict = create<PredictState>()(() => ({ ...INITIAL }));

export const openPredict = (): void => {
  usePredict.setState({ open: true });
};

export const closePredict = (): void => {
  usePredict.setState({ open: false });
};

export const togglePredict = (): void => {
  usePredict.setState((s) => ({ open: !s.open }));
};

export const resetPredict = (): void => {
  usePredict.setState({ ...INITIAL });
};

export const setPredictModelPath = (modelPath: string | null): void => {
  usePredict.setState({ modelPath, outcome: null });
};

export const setPredictDatasetId = (datasetId: string | null): void => {
  usePredict.setState({ datasetId, outcome: null });
};

export const setPredictOutcome = (outcome: PredictOutcome | null): void => {
  usePredict.setState({ outcome });
};

const safeFileBase = (raw: string, fallback: string): string =>
  raw.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || fallback;

/** Open the OS file picker for a `.vcm` model package; returns null when cancelled. */
export async function pickModelPackage(title: string, filterName: string): Promise<string | null> {
  if (window.vibechem?.pickModelFile === undefined) throw new EngineRequestError(0);
  return window.vibechem.pickModelFile(title, filterName);
}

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

export interface SaveModelOptions {
  projectId: string;
  pipelineId: string;
  nodeId: string;
  suggestedName: string;
  dialogTitle: string;
  pollMs?: number;
  maxPolls?: number;
}

/**
 * Save a model block as a `.vcm` package (DATA_MODEL.md §2.9).
 * Flushes the pipeline first so the engine builds from the latest parameters, then polls
 * `GET …/exports/{id}` until the background export finishes. Returns the saved path, or null
 * when the save dialog was cancelled.
 */
export async function saveModelPackage(options: SaveModelOptions): Promise<string | null> {
  if (window.vibechem === undefined) throw new EngineRequestError(0);
  const safeName = safeFileBase(options.suggestedName, "model");
  const outputPath = await window.vibechem.saveFile(options.dialogTitle, `${safeName}.vcm`, "vcm");
  if (outputPath === null) return null;
  await flush();
  // Never export a stale pipeline from disk if saving the latest edits failed.
  const { save, error: saveError } = useProject.getState();
  if (save === "failed") throw saveError ?? new EngineRequestError(0);
  const c = await getEngineConnection();
  let job = await request(c, "post", "/api/v1/projects/{project_id}/exports", {
    path: { project_id: options.projectId },
    body: {
      kind: "model",
      format: "vcm",
      pipeline_id: options.pipelineId,
      node_id: options.nodeId,
      output_path: outputPath,
    },
  });
  const pollMs = options.pollMs ?? 150;
  const maxPolls = options.maxPolls ?? 400;
  for (let i = 0; i < maxPolls && (job.status === "queued" || job.status === "running"); i++) {
    await wait(pollMs);
    job = await request(c, "get", "/api/v1/projects/{project_id}/exports/{export_id}", {
      path: { project_id: options.projectId, export_id: job.export_id },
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

/** Run Predict mode (`POST …/predictions`) and fetch the full Arrow predictions table. */
export async function runPrediction(
  projectId: string,
  modelPath: string,
  datasetId: string,
): Promise<PredictOutcome> {
  const c = await getEngineConnection();
  const result = await request(c, "post", "/api/v1/projects/{project_id}/predictions", {
    path: { project_id: projectId },
    body: { model_path: modelPath, dataset_id: datasetId },
  });
  const bytes = await requestArrow(
    c,
    "get",
    "/api/v1/projects/{project_id}/results/{result_key}/data",
    { path: { project_id: projectId, result_key: result.result_key } },
  );
  return { result, table: decodePredictionTable(bytes) };
}

/** Escape one CSV cell per RFC 4180. */
function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Serialise a decoded prediction table as UTF-8 CSV using the §2.10 column names. */
export function predictionsToCsv(table: PredictionTable): string {
  const headers = [
    "sample_id",
    ...table.columns.map((col) => `y_pred_${col.name}`),
    "t2",
    "q",
    "outside_t2",
    "outside_q",
    "outside_y_range",
  ];
  const lines = [headers.map(csvCell).join(",")];
  const num = (v: number | undefined): string =>
    v !== undefined && Number.isFinite(v) ? String(v) : "";
  for (let i = 0; i < table.sampleIds.length; i++) {
    const row = [
      table.sampleIds[i] ?? "",
      ...table.columns.map((col) => num(col.values[i])),
      num(table.t2[i]),
      num(table.q[i]),
      table.outsideT2[i] === true ? "true" : "false",
      table.outsideQ[i] === true ? "true" : "false",
      table.outsideYRange[i] === true ? "true" : "false",
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

/** Download the predictions table as a `.csv` file (same pattern as `exportPipelineJson`). */
export function downloadPredictionsCsv(table: PredictionTable, modelName: string): void {
  const safeName = safeFileBase(modelName, "model");
  const blob = new Blob([predictionsToCsv(table)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeName}_predictions.csv`;
  link.click();
  // Defer revocation so Electron's async download fetcher reads the blob before it is freed.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

/** File name without its parent folders, for compact UI display. */
export function fileBasename(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath;
}
