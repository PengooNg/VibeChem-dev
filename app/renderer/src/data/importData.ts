// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/importData.ts — the two-step import (DATA_MODEL.md §2.5): pick a file,
// let the engine read it, keep it until the user confirms the column roles, then put the new
// dataset on the canvas: in the empty Dataset blocks (a template opened before its data), else in a
// new one.
import type { TFunction } from "i18next";
import { create } from "zustand";

import { EngineRequestError, getEngineConnection, request, type Schemas } from "@/api/client";
import { errorText } from "@/api/errorText";
import { setPredictDatasetId } from "@/predict/predictData";
import { endBatch, startBatch, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

export type Preview = Schemas["ImportPreview"];
export type ImportPurpose = "canvas" | "predict";

/** A file the engine has read and not yet imported; only one at a time. */
export interface Pending {
  projectId: string;
  /** Pipeline tab active when the import started (S3: prevents mutating a different tab on commit). */
  pipelineId?: string | null;
  /** File name without folder and extension: the suggested dataset name. */
  name: string;
  preview: Preview;
  /** Where the imported dataset goes: canvas (default) fills or adds a Dataset block; predict selects it. */
  purpose?: ImportPurpose;
}

export const useImport = create<{ pending: Pending | null; opener: HTMLElement | null }>()(() => ({
  pending: null,
  opener: null,
}));

/** Monotonic version bumped whenever datasets are added/merged so pickers stay fresh. */
export const useDatasetsVersion = create<{ version: number }>()(() => ({ version: 0 }));

export const notifyDatasetsChanged = (): void => {
  useDatasetsVersion.setState((s) => ({ version: s.version + 1 }));
};

export const closeImport = (): void => {
  useImport.setState({ pending: null });
};

/** Ask for file(s) and have the engine read them; nothing happens when the dialog is cancelled. */
export async function importFile(
  projectId: string,
  title: string,
  filter: string,
  purpose: ImportPurpose = "canvas",
  allFilesFilterName?: string,
): Promise<void> {
  if (window.vibechem === undefined) throw new EngineRequestError(0);
  // The element that opened the import (the Import button): Esc and Cancel give it focus back.
  useImport.setState({
    opener:
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null,
  });
  const picked = await window.vibechem.pickDataFile(title, filter, allFilesFilterName);
  if (picked === null) return;
  const paths = Array.isArray(picked) ? picked : [picked];
  if (paths.length === 0) return;
  closeImport(); // if the new file cannot be read, the old one must not look like it
  const c = await getEngineConnection();
  const preview = await request(c, "post", "/api/v1/projects/{project_id}/imports", {
    path: { project_id: projectId },
    body: { paths, format_hint: "auto" },
  });
  const file = (paths[0] ?? "data").split(/[\\/]/).pop() ?? paths[0] ?? "data";
  const base = file.replace(/\.[^.]+$/, "") || file;
  const name = paths.length === 1 ? base : `${base} +${paths.length - 1}`;
  useImport.setState({
    pending: {
      projectId,
      pipelineId: usePipeline.getState().meta?.pipeline_id ?? null,
      name,
      preview,
      purpose,
    },
  });
}

export const COLUMN_ROLES = [
  "sample_id",
  "group_id",
  "y",
  "class_label",
  "metadata",
  "ignore",
] as const;
export type ColumnRole = (typeof COLUMN_ROLES)[number];
/** A column outside the spectral run and the role the user gives it. */
export interface Column {
  name: string;
  role: ColumnRole;
}
/** Roles that one column at most can have. */
const SINGLE: readonly ColumnRole[] = ["sample_id", "group_id", "class_label"];

/** Every column the engine named outside the spectral run, with its suggested role. */
export function suggestedColumns(roles: Preview["suggested_roles"]): Column[] {
  const one = (name: string | null, role: ColumnRole): Column[] =>
    name === null ? [] : [{ name, role }];
  return [
    ...one(roles.sample_id, "sample_id"),
    ...one(roles.group_id, "group_id"),
    ...one(roles.class_label, "class_label"),
    ...roles.y.map((name) => ({ name, role: "y" as const })),
    ...roles.metadata.map((name) => ({ name, role: "metadata" as const })),
  ];
}

/** Give `name` the role; a single-column role is taken from its holder, who becomes metadata. */
export function setRole(columns: readonly Column[], name: string, role: ColumnRole): Column[] {
  return columns.map((c) => {
    if (c.name === name) return { name, role };
    return c.role === role && SINGLE.includes(role) ? { name: c.name, role: "metadata" } : c;
  });
}

export interface Settings {
  name: string;
  columns: readonly Column[];
  from: string;
  to: string;
  axisUnit: Schemas["Roles"]["axis_unit"];
  signalUnit: string;
}

/** Add a Dataset block that holds `datasetId`, as one undo step. */
export function addDatasetBlock(datasetId: string): void {
  startBatch();
  const id = usePipeline.getState().add("data.dataset");
  usePipeline.getState().setParam(id, "dataset_id", datasetId);
  endBatch();
}

/** Whether a `data.dataset` block's `dataset_id` parameter is unset or still the template placeholder. */
export function isEmptyDatasetId(value: unknown): boolean {
  return typeof value !== "string" || value.trim() === "" || value === "dataset";
}

/** Ids of the Dataset blocks with no dataset yet; "dataset" is the block's placeholder (§2.6). */
function emptyDatasetBlocks(): string[] {
  return usePipeline
    .getState()
    .nodes.flatMap(({ id, data }) =>
      data.blockId === "data.dataset" && isEmptyDatasetId(data.params?.["dataset_id"]) ? [id] : [],
    );
}

/** Step 2: create the dataset, then put it on the canvas. */
export async function commitImport(pending: Pending, s: Settings): Promise<void> {
  const of = (role: ColumnRole) => s.columns.filter((c) => c.role === role).map((c) => c.name);
  const c = await getEngineConnection();
  const dataset = await request(
    c,
    "post",
    "/api/v1/projects/{project_id}/imports/{import_id}/commit",
    {
      path: { project_id: pending.projectId, import_id: pending.preview.import_id },
      body: {
        name: s.name.trim(),
        roles: {
          sample_id: of("sample_id")[0] ?? null,
          group_id: of("group_id")[0] ?? null,
          y: of("y"),
          class_label: of("class_label")[0] ?? null,
          metadata: of("metadata"),
          spectral_columns: { from: s.from.trim(), to: s.to.trim() },
          axis_unit: s.axisUnit,
          signal_unit: s.signalUnit,
        },
        interpolate_to: null,
      },
    },
  );
  if (useImport.getState().pending === pending) closeImport(); // not a file picked meanwhile
  notifyDatasetsChanged();
  // Another project was opened meanwhile: its canvas must not get this project's dataset.
  if (useProject.getState().project?.project_id !== pending.projectId) return;
  if (pending.purpose === "predict") {
    setPredictDatasetId(dataset.dataset_id);
    return;
  }
  // If the user switched tabs while the non-modal import panel was open, do not alter the other tab (S3).
  const activePipelineId = usePipeline.getState().meta?.pipeline_id ?? null;
  if (
    pending.pipelineId != null &&
    activePipelineId !== null &&
    activePipelineId !== pending.pipelineId
  ) {
    return;
  }
  const empty = emptyDatasetBlocks();
  if (empty.length === 0) {
    addDatasetBlock(dataset.dataset_id);
    return;
  }
  startBatch();
  for (const id of empty) usePipeline.getState().setParam(id, "dataset_id", dataset.dataset_id);
  endBatch();
}

/** Why reading or importing a file failed, in the user's language (codes: DATA_MODEL.md §7). */
export function importErrorText(error: Error, t: TFunction): string {
  const problem = error instanceof EngineRequestError ? error.problem : undefined;
  if (problem?.code === "IMPORT_FILE_INVALID") {
    return t(`errors.import.file_invalid_reason.${String(problem.params["reason"])}`, {
      ...problem.params,
      defaultValue: t("errors.import.file_invalid"),
    });
  }
  if (problem?.code === "REQUEST_INVALID") {
    // `location` names the refused field (§2.5 commit rules); the engine's detail is English only.
    const first = (problem.params["errors"] as { location?: string }[] | undefined)?.[0];
    const field = first?.location?.split(".").findLast((part) => !/^\d+$/.test(part));
    return t(`errors.import.refused.${String(field)}`, { defaultValue: errorText(error, t) });
  }
  return errorText(error, t);
}
