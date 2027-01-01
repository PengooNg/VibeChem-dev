// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/project.ts — the open project and the autosave of its pipeline.
//
// Decision by Quan (2026-12-05, A): "New project" / "Open project" in the top bar pick a folder
// with Electron's dialog (main/preload.ts). One pipeline per project in the UI: its first one.
// The canvas autosaves with `PUT`, debounced 500 ms (DATA_MODEL.md §2.6) or every so often as the
// user has set it.
import { useEffect } from "react";
import { toast } from "sonner";
import { create } from "zustand";

import {
  type EngineConnection,
  EngineRequestError,
  getEngineConnection,
  request,
  type Schemas,
} from "@/api/client";
import i18n from "@/i18n";
import { useBlocks } from "@/library/useBlocks";
import { autosaveDelayMs, useAppPrefs } from "@/settings/appSettings";

import { isExecGroup, type PipelineFile, toDocument, usePipeline } from "./pipeline";
import { clearUndoneMarks, doubtfulMarks, useRun } from "./run";

export type Project = Schemas["ProjectManifest"];
export type NodeLimits = Schemas["NodeLimitsOut"];
export type SaveState = "saving" | "saved" | "failed";

/** What `POST …/validate` (DATA_MODEL.md §2.6) last said about the saved pipeline. */
export interface Checked {
  valid?: boolean;
  /** F-42 badge: leakage rules ran clean and no `VALIDATION_GROUPS_IGNORED` was raised (R69 d). */
  leakageSafe: boolean;
  staleNodes: readonly string[];
  /** Per-node estimated compute seconds (`null` when unknown, DATA_MODEL.md §2.6 / T4.02d). */
  estS?: Readonly<Record<string, number | null>>;
  /** What each block would compute, and why it waits for Run (DATA_MODEL.md §9.3). */
  limits?: Readonly<Partial<Record<string, NodeLimits>>>;
  /** Validation errors and warnings per node/param (`BLOCK_PARAM_INVALID`, etc.). */
  issues: readonly Schemas["Issue"][];
}

interface ProjectState {
  project: Project | null;
  /** True while the open project lives in a temporary scratch folder until the user saves it. */
  isScratch: boolean;
  save: SaveState | null;
  /** Why the last save failed. */
  error: Error | null;
  checked: Checked | null;
}

export const useProject = create<ProjectState>()(() => ({
  project: null,
  isScratch: false,
  save: null,
  error: null,
  checked: null,
}));

/** Only the newest `validate` may take a mark back: an older answer can be from during a run. */
let asked = 0;

/** Validate the open pipeline (after a save, an open or a run); a failure clears the badge. */
export async function validate(): Promise<void> {
  const { project } = useProject.getState();
  const meta = usePipeline.getState().meta;
  if (project === null || meta === null) return;
  const mine = ++asked;
  try {
    const c = await getEngineConnection();
    const v = await request(
      c,
      "post",
      "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/validate",
      { path: { project_id: project.project_id, pipeline_id: meta.pipeline_id } },
    );
    const ignored = v.issues.some((i) => i.code === "VALIDATION_GROUPS_IGNORED");
    if (
      useProject.getState().project !== project ||
      usePipeline.getState().meta?.pipeline_id !== meta.pipeline_id
    ) {
      return; // another project or tab opened meanwhile (S5)
    }
    useProject.setState({
      checked: {
        valid: v.valid,
        leakageSafe: v.leakage_safe && !ignored,
        staleNodes: v.stale_nodes,
        estS: v.est_s ?? {},
        ...(v.limits === undefined ? {} : { limits: v.limits }),
        issues: v.issues,
      },
    });
    // The answer must be about what the canvas shows: every save asks again, and none is pending.
    if (mine === asked && JSON.stringify(currentDocument()) === lastSaved) {
      clearUndoneMarks(meta.pipeline_id, v.stale_nodes);
    }
  } catch (error) {
    console.error("[validate]", error);
    if (
      useProject.getState().project === project &&
      usePipeline.getState().meta?.pipeline_id === meta.pipeline_id
    ) {
      useProject.setState({ checked: null });
    }
  }
}

/**
 * Does Auto-run take a block? A pin decides, else the engine's limits (`_auto_filter` of runs.py);
 * until the pipeline was checked, whether the block is a light one.
 */
export const runsByItself = (
  pinned: boolean | null | undefined,
  limits: NodeLimits | undefined,
  cost: "light" | "heavy" | undefined,
): boolean => pinned ?? (limits === undefined ? cost === "light" : limits.wait_reason === null);

/** The document the engine holds, as JSON, so an unchanged canvas is not saved again. */
let lastSaved = "";
/** Computable graph fingerprint (excludes positions, groups, frames, notes; R106 S4 (16)). */
let lastCompute = "";
/** The save in flight, and whether the canvas changed meanwhile. */
let saving: Promise<void> | null = null;
let again = false;

/** Computable parts of a pipeline: visual-only edits (move, group, frame, note) leave this unchanged. */
export function computeFingerprint(doc: PipelineFile): string {
  return JSON.stringify({
    nodes: doc.nodes.map((n) => ({
      node_id: n.node_id,
      block_id: n.block_id,
      block_version: n.block_version,
      params: n.params,
      auto_run: n.auto_run,
      try: n.try,
      tests: n.tests,
    })),
    edges: doc.edges.map(({ from_node, from_port, to_node, to_port }) => ({
      from_node,
      from_port,
      to_node,
      to_port,
    })),
    // Which combinations there are; folding one changes nothing.
    groups: (doc.groups ?? []).filter(isExecGroup).map((g) => ({ ...g, folded: undefined })),
  });
}

async function pickFolder(title: string): Promise<string | null> {
  if (window.vibechem === undefined) throw new EngineRequestError(0);
  return window.vibechem.pickFolder(title);
}

const NO_PROJECT = { project: null, isScratch: false, save: null, error: null, checked: null };

const closeProject = (c: EngineConnection, project_id: string) =>
  request(c, "post", "/api/v1/projects/{project_id}/close", { path: { project_id } });

/** Open the project in the folder `path`; one the engine still holds open is closed for it. */
export async function openPath(c: EngineConnection, path: string): Promise<Project> {
  const open = () => request(c, "post", "/api/v1/projects/open", { body: { path } });
  try {
    return await open();
  } catch (error) {
    const problem = error instanceof EngineRequestError ? error.problem : undefined;
    const id = problem?.code === "PROJECT_ALREADY_OPEN" ? problem.params["project_id"] : undefined;
    if (typeof id !== "string") throw error;
    // After a reload of the window the engine still holds the project; closing it would cancel
    // its runs.
    const held = await request(c, "get", "/api/v1/projects/{project_id}", {
      path: { project_id: id },
    });
    if (held.path === path) return held;
    useProject.setState(NO_PROJECT); // from here on nothing is saved into it
    await closeProject(c, id);
    return open();
  }
}

/**
 * Change to the project that `open` opens, and `load` what the canvas is to show of it. The caller
 * shows both; until then no project is open here. When either step fails, the project that was
 * open is opened again, with what is on the canvas, and the error is thrown.
 */
export async function switchProject<T>(
  c: EngineConnection,
  open: () => Promise<Project>,
  load: (project: Project) => Promise<T>,
): Promise<[Project, T]> {
  const { project: old, isScratch } = useProject.getState();
  let opened: Project | null = null;
  try {
    opened = await open();
    useProject.setState(NO_PROJECT);
    return [opened, await load(opened)];
  } catch (error) {
    if (opened !== null || useProject.getState().project !== old) {
      await goBack(c, old, opened);
      // Still untitled: it must not pass for a saved project.
      if (old !== null && useProject.getState().project?.path === old.path) {
        useProject.setState({ isScratch });
      }
    }
    throw error;
  }
}

/** Undo a change of project that failed halfway; never throws. */
async function goBack(
  c: EngineConnection,
  old: Project | null,
  opened: Project | null,
): Promise<void> {
  if (opened !== null && opened.project_id !== old?.project_id) {
    await closeProject(c, opened.project_id).catch((error: unknown) => {
      console.error("[project] the new project stays open in the engine", error);
    });
  }
  if (old === null) return;
  let project: Project;
  try {
    project = await openPath(c, old.path);
  } catch (error) {
    console.error("[project] cannot go back", error);
    if (error instanceof EngineRequestError && error.status === 0) {
      useProject.setState({ project: old }); // the engine restarts: `reopenAfterRestart`
      return;
    }
    // The canvas was saved before; without its project it could not be saved again.
    useProject.setState(NO_PROJECT);
    usePipeline.setState(usePipeline.getInitialState());
    usePipeline.temporal.getState().clear();
    return;
  }
  useProject.setState({ save: "saved" });
  await resume(c, project).catch((error: unknown) => {
    console.error("[project] cannot save after going back", error); // the top bar shows it too
  });
}

/** Close the open project; when the engine names another open one (`409 PROJECT_ALREADY_OPEN`), close that and retry once. */
async function exclusive(c: EngineConnection, open: () => Promise<Project>): Promise<Project> {
  if (saving !== null) await saving; // let a save of the old project finish first
  const current = useProject.getState().project;
  if (current !== null) {
    await closeProject(c, current.project_id).catch((error: unknown) => {
      // 404: the engine no longer has it open (e.g. after an engine restart); nothing to close.
      if (!(error instanceof EngineRequestError && error.status === 404)) throw error;
    });
    useProject.setState(NO_PROJECT);
  }
  try {
    return await open();
  } catch (error) {
    const other = error instanceof EngineRequestError ? error.problem : undefined;
    const id = other?.code === "PROJECT_ALREADY_OPEN" ? other.params["project_id"] : undefined;
    if (typeof id !== "string") throw error;
    await closeProject(c, id);
    return open();
  }
}

function createPipeline(c: EngineConnection, project: Project): Promise<PipelineFile> {
  return request(c, "post", "/api/v1/projects/{project_id}/pipelines", {
    path: { project_id: project.project_id },
    body: { name: project.name, template_id: null },
  });
}

/** Whether the open project holds anything: blocks, data or more than its first pipeline. */
async function hasWork(project: Project): Promise<boolean> {
  const { nodes, execGroups, annotations } = usePipeline.getState();
  if (nodes.length + execGroups.length + annotations.length > 0) return true;
  try {
    const c = await getEngineConnection();
    const at = { path: { project_id: project.project_id } };
    const [{ datasets }, { pipelines }] = await Promise.all([
      request(c, "get", "/api/v1/projects/{project_id}/datasets", at),
      request(c, "get", "/api/v1/projects/{project_id}/pipelines", at),
    ]);
    return datasets.length > 0 || pipelines.length > 1;
  } catch (error) {
    console.error("[project] contents not read", error);
    return true; // rather one question too many than lost work
  }
}

/**
 * Before another project takes the place of an unsaved, untitled one: ask whether to save it.
 * "stay": cancelled, here or in the folder dialog. "discard": the user gave up what is in it.
 */
export async function leaveScratch(): Promise<"go" | "discard" | "stay"> {
  const { project, isScratch } = useProject.getState();
  if (!isScratch || project === null || !(await hasWork(project))) return "go";
  const choice = (await window.vibechem?.project?.confirmUnsaved?.()) ?? null;
  if (choice === null) return "go";
  if (choice !== "save") return choice === "discard" ? "discard" : "stay";
  await saveProject(i18n.t("project.pick_new"));
  return useProject.getState().isScratch ? "stay" : "go";
}

/** The folder of the open project when it is an untitled one, which goes once it is replaced. */
export function scratchPath(): string | null {
  const { project, isScratch } = useProject.getState();
  return isScratch ? (project?.path ?? null) : null;
}

/** Remove the folder of an untitled project that another project has replaced. */
export function dropScratch(path: string | null): void {
  // Picked again in the folder dialog, it is the open project now.
  if (path === null || useProject.getState().project?.path === path) return;
  window.vibechem?.project?.cleanupScratch(path).catch((error: unknown) => {
    console.warn("[project] the untitled project was not removed", error);
  });
}

/** The name a project gets from its folder. */
const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/**
 * Create a project in a chosen folder; what is on the canvas is saved into it, unless the user
 * has just discarded it with its untitled project.
 */
export async function newProject(title: string): Promise<void> {
  const left = await leaveScratch();
  if (left === "stay") return;
  const path = await pickFolder(title);
  if (path === null) return;
  const oldScratch = scratchPath();
  const c = await getEngineConnection();
  const name = folderName(path);
  const create = () =>
    // A folder with files in it gets the project in a new subfolder (plan_phase7.md §3.1).
    request(c, "post", "/api/v1/projects", { body: { path, name, create_subfolder: true } });
  const [project, doc] = await switchProject(
    c,
    () => exclusive(c, create),
    (made) => createPipeline(c, made),
  );
  const { pipeline_id, name: pipelineName, revision, format_version, created_at, updated_at } = doc;
  lastSaved = "";
  lastCompute = "";
  if (left === "discard") {
    usePipeline.setState(usePipeline.getInitialState());
    usePipeline.temporal.getState().clear();
  }
  useProject.setState({ project, isScratch: false });
  // The canvas stays; the next autosave writes it into the new pipeline.
  usePipeline.setState({
    meta: { pipeline_id, name: pipelineName, revision, format_version, created_at, updated_at },
  });
  dropScratch(oldScratch);
}

let pendingScratch: Promise<Project> | null = null;

/**
 * Return the open project, or create a temporary scratch ("Untitled") project so the user can
 * import data, try an example, or place blocks without first picking a folder.
 */
export async function ensureProject(): Promise<Project> {
  const existing = useProject.getState().project;
  if (existing !== null) return existing;
  if (pendingScratch !== null) return pendingScratch;
  pendingScratch = (async () => {
    const createScratch = window.vibechem?.project?.createScratch;
    if (createScratch === undefined) throw new EngineRequestError(0);
    const path = await createScratch();
    const c = await getEngineConnection();
    const name = i18n.t("project.untitled", { defaultValue: "Untitled project" });
    const create = () =>
      request(c, "post", "/api/v1/projects", {
        body: { path, name, create_subfolder: false },
      });
    const [project, doc] = await switchProject(
      c,
      () => exclusive(c, create),
      (made) => createPipeline(c, made),
    );
    const {
      pipeline_id,
      name: pipelineName,
      revision,
      format_version,
      created_at,
      updated_at,
    } = doc;
    lastSaved = "";
    lastCompute = "";
    useProject.setState({ project, isScratch: true, save: null, error: null });
    usePipeline.setState({
      meta: { pipeline_id, name: pipelineName, revision, format_version, created_at, updated_at },
    });
    return project;
  })().finally(() => {
    pendingScratch = null;
  });
  return pendingScratch;
}

/**
 * Save the open project: for a temporary scratch project, ask for a destination folder, adopt the
 * scratch directory there, and reopen it; for a normal project, flush pending edits.
 */
export async function saveProject(title: string): Promise<void> {
  const { project, isScratch } = useProject.getState();
  if (project === null) return;
  if (!isScratch) {
    await flush();
    toast.success(i18n.t("project.save.saved", { defaultValue: "Saved" }));
    return;
  }
  const target = await pickFolder(title);
  if (target === null) return;
  const adopt = window.vibechem?.project?.adoptScratch;
  if (adopt === undefined) throw new EngineRequestError(0);
  await flush();
  const c = await getEngineConnection();
  await closeProject(c, project.project_id).catch((error: unknown) => {
    if (!(error instanceof EngineRequestError && error.status === 404)) throw error;
  });
  useProject.setState(NO_PROJECT);
  let adoptedPath: string;
  try {
    adoptedPath = await adopt(project.path, target);
  } catch (error) {
    // Nothing was moved: go on with the untitled project, which is still unsaved.
    await goBack(c, project, null);
    if (useProject.getState().project !== null) useProject.setState({ isScratch: true });
    throw error;
  }
  const opened = await openPath(c, adoptedPath);
  useProject.setState({ project: opened, isScratch: false, save: "saved", error: null });
  await validate();
  // It is untitled no more. The project is safe already: a refused name is no failed save.
  await renameProject(folderName(adoptedPath)).catch((error: unknown) => {
    console.error("[project] not renamed after its folder", error);
  });
  toast.success(
    i18n.t("project.saved_to", {
      path: adoptedPath,
      defaultValue: "Project saved to {{path}}",
    }),
  );
}

/** Open the project in a chosen folder and load its first pipeline onto the canvas. */
export async function openProject(title: string): Promise<void> {
  if ((await leaveScratch()) === "stay") return;
  const path = await pickFolder(title);
  if (path === null) return;
  const oldScratch = scratchPath();
  const c = await getEngineConnection();
  const open = () => request(c, "post", "/api/v1/projects/open", { body: { path } });
  const load = async (opened: Project): Promise<PipelineFile> => {
    const at = { project_id: opened.project_id };
    const first = (await request(c, "get", "/api/v1/projects/{project_id}/pipelines", { path: at }))
      .pipelines[0];
    if (first === undefined) return createPipeline(c, opened);
    return request(c, "get", "/api/v1/projects/{project_id}/pipelines/{pipeline_id}", {
      path: { ...at, pipeline_id: first.pipeline_id },
    });
  };
  const [project, doc] = await switchProject(c, () => exclusive(c, open), load);
  usePipeline.getState().load(doc);
  // Loaded nodes carry their block versions, so no version list is needed here.
  const loadedDoc = toDocument(usePipeline.getState(), {});
  lastSaved = JSON.stringify(loadedDoc);
  lastCompute = loadedDoc === null ? "" : computeFingerprint(loadedDoc);
  useProject.setState({ project, isScratch: false, save: "saved", error: null });
  dropScratch(oldScratch);
  await validate();
}

/** Give the open project another name; its folder keeps the old one. */
export async function renameProject(name: string): Promise<void> {
  const { project } = useProject.getState();
  if (project === null) return;
  const c = await getEngineConnection();
  const renamed = await request(c, "patch", "/api/v1/projects/{project_id}", {
    path: { project_id: project.project_id },
    body: { name },
  });
  // A save or check in flight knows its project by the object: it ends before that changes.
  while (saving !== null) await saving;
  if (useProject.getState().project !== project) return;
  useProject.setState({ project: renamed });
  await validate();
}

/** Save the canvas if it differs from what the engine holds; one save at a time. */
async function save(versions: Readonly<Record<string, string>>): Promise<void> {
  if (saving !== null) {
    again = true;
    return;
  }
  const { project } = useProject.getState();
  const doc = toDocument(usePipeline.getState(), versions);
  if (project === null || doc === null) return;
  if (JSON.stringify(doc) === lastSaved) {
    // Nothing to write: an earlier failure no longer matters (e.g. after an undo).
    if (useProject.getState().save === "failed")
      useProject.setState({ save: "saved", error: null });
    // An edit undone before it was saved: ask about the marks it left.
    const stale = useProject.getState().checked?.staleNodes ?? [];
    if (doubtfulMarks(useRun.getState(), doc.pipeline_id, stale).length > 0) await validate();
    return;
  }
  const computeChanged = computeFingerprint(doc) !== lastCompute;
  useProject.setState({ save: "saving" });
  saving = (async () => {
    try {
      const c = await getEngineConnection();
      const stored = await request(
        c,
        "put",
        "/api/v1/projects/{project_id}/pipelines/{pipeline_id}",
        {
          path: { project_id: project.project_id, pipeline_id: doc.pipeline_id },
          header: { "if-match": String(doc.revision) },
          body: doc,
        },
      );
      if (useProject.getState().project !== project) return; // another project opened meanwhile
      const { revision, updated_at } = stored;
      // The canvas may show another pipeline by now (a tab switch): never write into that one.
      if (usePipeline.getState().meta?.pipeline_id === doc.pipeline_id) {
        lastSaved = JSON.stringify({ ...doc, revision, updated_at });
        if (computeChanged) lastCompute = computeFingerprint(doc);
        usePipeline.setState((s) => ({ meta: s.meta && { ...s.meta, revision, updated_at } }));
      }
      useProject.setState({ save: "saved", error: null });
      await validate();
    } catch (error) {
      useProject.setState({ save: "failed", error: error as Error, checked: null });
    }
  })();
  await saving;
  saving = null;
  if (again) {
    again = false;
    await save(versions);
  } else if (computeChanged && useProject.getState().checked?.valid === true) {
    const { runAuto } = await import("./execution");
    void runAuto();
  }
}

/** The engine was restarted: open the project again by its folder, and go on. */
export async function reopenAfterRestart(): Promise<void> {
  const old = useProject.getState().project;
  if (old === null) return;
  if (saving !== null) await saving; // a save the dead engine never answered has ended by now
  const c = await getEngineConnection();
  const project = await request(c, "post", "/api/v1/projects/open", { body: { path: old.path } });
  await resume(c, project);
}

/**
 * Go on with the canvas of `project`, which was just opened again: make the engine hold what the
 * canvas shows. Saved work is on disk; only edits made since the last save are written.
 */
async function resume(c: EngineConnection, project: Project): Promise<void> {
  useProject.setState({ project });
  const meta = usePipeline.getState().meta;
  if (meta !== null) {
    const disk = await request(c, "get", "/api/v1/projects/{project_id}/pipelines/{pipeline_id}", {
      path: { project_id: project.project_id, pipeline_id: meta.pipeline_id },
    });
    if (disk.revision !== meta.revision) {
      // A save reached the disk but its answer was lost: take the disk's revision, write the canvas.
      usePipeline.setState({
        meta: { ...meta, revision: disk.revision, updated_at: disk.updated_at },
      });
      lastSaved = "";
    }
  }
  await save(latestVersions);
  const { save: state, error } = useProject.getState();
  if (state === "failed") throw error ?? new Error("save failed"); // `save` never throws itself
  await validate();
}

/** Block versions of the last autosave set-up, for documents built outside the hook. */
let latestVersions: Readonly<Record<string, string>> = {};

/** The pipeline document of the canvas now (`null` while a block's version is unknown). */
export function currentDocument(): PipelineFile | null {
  return toDocument(usePipeline.getState(), latestVersions);
}

/**
 * Save what is on the canvas now and wait until the engine holds it (before the canvas switches
 * pipeline). Throws when it cannot be saved, so edits are never left only in memory.
 */
export async function flush(): Promise<void> {
  if (usePipeline.getState().meta === null) return;
  for (let tries = 0; tries < 3; tries++) {
    while (saving !== null) await saving;
    const doc = currentDocument();
    if (doc === null) throw new Error("the canvas cannot be saved yet: block versions are unknown");
    if (JSON.stringify(doc) === lastSaved) return;
    await save(latestVersions);
    const { save: state, error } = useProject.getState();
    if (state === "failed") throw error ?? new Error("save failed");
  }
  throw new Error("the canvas keeps changing while it is saved");
}

/** The canvas now equals what the engine holds (a pipeline just loaded or switched to). */
export function markSaved(): void {
  const doc = currentDocument();
  lastSaved = doc === null ? "" : JSON.stringify(doc);
  lastCompute = doc === null ? "" : computeFingerprint(doc);
}

type PipelineState = ReturnType<typeof usePipeline.getState>;

/**
 * Whether there is nothing new to save: selecting and measuring blocks is not in the document, and
 * its revision is what a save itself brings.
 */
function sameDocument(a: PipelineState, b: PipelineState): boolean {
  return (
    a.meta?.pipeline_id === b.meta?.pipeline_id &&
    a.meta?.name === b.meta?.name &&
    a.groups === b.groups &&
    a.execGroups === b.execGroups &&
    a.frames === b.frames &&
    a.annotations === b.annotations &&
    (a.nodes === b.nodes ||
      (a.nodes.length === b.nodes.length &&
        a.nodes.every((n, i) => {
          const other = b.nodes[i];
          return n.id === other?.id && n.data === other.data && n.position === other.position;
        }))) &&
    (a.edges === b.edges ||
      (a.edges.length === b.edges.length &&
        a.edges.every((e, i) => {
          const other = b.edges[i];
          return (
            e.id === other?.id &&
            e.source === other.source &&
            e.sourceHandle === other.sourceHandle &&
            e.target === other.target &&
            e.targetHandle === other.targetHandle
          );
        })))
  );
}

/** Autosave the canvas into the open project while the app runs (needs the block versions). */
export function useAutosave(): void {
  const blocks = useBlocks().data;
  useEffect(() => {
    if (blocks === undefined) return;
    const versions = Object.fromEntries(blocks.map((b) => [b.block_id, b.version]));
    latestVersions = versions;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isPeriodic = () => useAppPrefs.getState().autosave_interval_s > 0;
    const unsubscribe = usePipeline.subscribe((now, before) => {
      // After a failed save any change tries again.
      if (sameDocument(now, before) && useProject.getState().save !== "failed") return;
      // "Every 30 seconds" counts from the first change: steady work must not put it off.
      if (timer !== undefined && isPeriodic()) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void save(versions);
      }, autosaveDelayMs());
    });
    // A window closed while a periodic save is due stays until that is done. When it fails the top bar
    // says so, and the next try closes the window.
    const onUnload = (event: BeforeUnloadEvent) => {
      if (timer === undefined || !isPeriodic()) return;
      clearTimeout(timer);
      timer = undefined;
      event.preventDefault();
      flush().then(
        () => {
          window.close();
        },
        (error: unknown) => {
          console.error("[project] not saved before the window closes", error);
        },
      );
    };
    window.addEventListener("beforeunload", onUnload);
    void save(versions); // changes made before the block list arrived
    return () => {
      clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [blocks]);
}
