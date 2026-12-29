// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/openAt.ts — open a project whose folder is already known: after a crash,
// and from a `.vcz` copy that the engine unpacks first (DATA_MODEL.md §2.4, §6.6).
import { create } from "zustand";

import { EngineRequestError, getEngineConnection, request } from "@/api/client";

import { type PipelineFile, usePipeline } from "./pipeline";
import {
  dropScratch,
  flush,
  leaveScratch,
  markSaved,
  openPath,
  type Project,
  scratchPath,
  switchProject,
  useProject,
  validate,
} from "./project";

/** The folder of an untitled project (main/scratchProject.ts), as a restore after a crash opens. */
const SCRATCH = /[\\/]scratch[\\/]untitled-[0-9a-f-]{36}$/;

/**
 * Open the project in the folder `path` and show pipeline `pipelineId`, or its first one; the
 * project that is open is saved and closed, and stays open when this one cannot be shown. With `addPipeline` a project without any gets one.
 * Answers `false` when the user would rather stay with the unsaved, untitled project.
 */
export async function openProjectAt(
  path: string,
  { pipelineId, addPipeline = false }: { pipelineId?: string | null; addPipeline?: boolean } = {},
): Promise<boolean> {
  const again = useProject.getState().project?.path === path;
  if (!again && (await leaveScratch()) === "stay") return false;
  const oldScratch = again ? null : scratchPath();
  const c = await getEngineConnection();
  if (useProject.getState().project !== null) await flush(); // keep what was drawn meanwhile
  const load = async (opened: Project): Promise<PipelineFile | null> => {
    const at = { project_id: opened.project_id };
    const { pipelines } = await request(c, "get", "/api/v1/projects/{project_id}/pipelines", {
      path: at,
    });
    const shown = pipelines.find((p) => p.pipeline_id === pipelineId) ?? pipelines[0];
    if (shown !== undefined) {
      return request(c, "get", "/api/v1/projects/{project_id}/pipelines/{pipeline_id}", {
        path: { ...at, pipeline_id: shown.pipeline_id },
      });
    }
    if (!addPipeline) return null;
    return request(c, "post", "/api/v1/projects/{project_id}/pipelines", {
      path: at,
      body: { name: opened.name, template_id: null },
    });
  };
  const [project, doc] = await switchProject(c, () => openPath(c, path), load);
  if (doc !== null) {
    usePipeline.getState().load(doc);
    markSaved();
  }
  useProject.setState({ project, isScratch: SCRATCH.test(path), save: "saved", error: null });
  dropScratch(oldScratch);
  await validate();
  return true;
}

interface ArchiveState {
  /** What the opening of a copy waits for: the user's choices, or the engine; `null`: none. */
  step: "choosing" | "unpacking" | null;
  /** The folder of a copy that was unpacked and not opened (jobs/ArchiveNotice.tsx). */
  unpacked: string | null;
}
export const useArchive = create<ArchiveState>()(() => ({ step: null, unpacked: null }));

/**
 * Unpack a chosen `.vcz` copy into a new folder in a chosen place, and open it. The open project
 * is only closed once that worked, and not at all if another one was opened meanwhile. One copy at
 * a time. `texts` are the titles of the two dialogs and the file type.
 */
export async function openProjectArchive(texts: {
  file: string;
  filter: string;
  folder: string;
}): Promise<void> {
  const bridge = window.vibechem;
  if (bridge?.pickProjectArchive === undefined) throw new EngineRequestError(0);
  if (useArchive.getState().step !== null) return;
  useArchive.setState({ step: "choosing", unpacked: null });
  try {
    const archive = await bridge.pickProjectArchive(texts.file, texts.filter);
    if (archive === null) return;
    const parent = await bridge.pickFolder(texts.folder);
    if (parent === null) return;
    useArchive.setState({ step: "unpacking" });
    // by folder: a copy keeps the `project_id` of its project
    const openPlace = () => useProject.getState().project?.path;
    const before = openPlace();
    const { path } = await request(await getEngineConnection(), "post", "/api/v1/projects/unpack", {
      body: { archive_path: archive, path: parent },
    });
    if (openPlace() !== before || !(await openProjectAt(path, { addPipeline: true }))) {
      useArchive.setState({ unpacked: path });
    }
  } finally {
    useArchive.setState({ step: null });
  }
}
