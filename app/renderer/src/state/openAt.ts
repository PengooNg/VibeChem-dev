// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/openAt.ts — open a project whose folder is already known: after a crash,
// and from a `.vcz` copy that the engine unpacks first (DATA_MODEL.md §2.4, §6.6).
import { EngineRequestError, getEngineConnection, request } from "@/api/client";

import { type PipelineFile, usePipeline } from "./pipeline";
import { flush, markSaved, useProject, validate } from "./project";

/**
 * Open the project in the folder `path` and show pipeline `pipelineId`, or its first one; the
 * project that is open is saved and closed. With `addPipeline` a project without any gets one.
 */
export async function openProjectAt(
  path: string,
  { pipelineId, addPipeline = false }: { pipelineId?: string | null; addPipeline?: boolean } = {},
): Promise<void> {
  const c = await getEngineConnection();
  if (useProject.getState().project !== null) await flush(); // keep what was drawn meanwhile
  useProject.setState({ project: null, save: null, error: null, checked: null });
  const open = () => request(c, "post", "/api/v1/projects/open", { body: { path } });
  const project = await open().catch(async (error: unknown) => {
    const problem = error instanceof EngineRequestError ? error.problem : undefined;
    const id = problem?.code === "PROJECT_ALREADY_OPEN" ? problem.params["project_id"] : undefined;
    if (typeof id !== "string") throw error;
    const at = { path: { project_id: id } };
    // After a reload of the window the engine still holds the project; closing it would cancel
    // its runs.
    const held = await request(c, "get", "/api/v1/projects/{project_id}", at);
    if (held.path === path) return held;
    await request(c, "post", "/api/v1/projects/{project_id}/close", at);
    return open();
  });
  const at = { project_id: project.project_id };
  const { pipelines } = await request(c, "get", "/api/v1/projects/{project_id}/pipelines", {
    path: at,
  });
  const shown = pipelines.find((p) => p.pipeline_id === pipelineId) ?? pipelines[0];
  let doc: PipelineFile | null = null;
  if (shown !== undefined) {
    doc = await request(c, "get", "/api/v1/projects/{project_id}/pipelines/{pipeline_id}", {
      path: { ...at, pipeline_id: shown.pipeline_id },
    });
  } else if (addPipeline) {
    doc = await request(c, "post", "/api/v1/projects/{project_id}/pipelines", {
      path: at,
      body: { name: project.name, template_id: null },
    });
  }
  if (doc !== null) {
    usePipeline.getState().load(doc);
    markSaved();
  }
  useProject.setState({ project, save: "saved" });
  await validate();
}

/**
 * Unpack a chosen `.vcz` copy into a new folder in a chosen place, and open it. The open project
 * is only closed once that worked. `texts` are the titles of the two dialogs and the file type.
 */
export async function openProjectArchive(texts: {
  file: string;
  filter: string;
  folder: string;
}): Promise<void> {
  const bridge = window.vibechem;
  if (bridge?.pickProjectArchive === undefined) throw new EngineRequestError(0);
  const archive = await bridge.pickProjectArchive(texts.file, texts.filter);
  if (archive === null) return;
  const parent = await bridge.pickFolder(texts.folder);
  if (parent === null) return;
  const { path } = await request(await getEngineConnection(), "post", "/api/v1/projects/unpack", {
    body: { archive_path: archive, path: parent },
  });
  await openProjectAt(path, { addPipeline: true });
}
