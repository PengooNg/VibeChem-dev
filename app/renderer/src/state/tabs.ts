// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/tabs.ts — canvas tabs: one per pipeline of the open project (UI_GUIDE.md
// §5, TASKS.md T4.06g).
//
// The canvas (`usePipeline`) holds one pipeline at a time. Leaving a tab saves it, keeps its drawn
// state (blocks, selection) in memory and shows the other one, so selection survives a switch.
// The tab order and each tab's viewport are session-only (not in the pipeline file). Closing a tab
// removes its pipeline from the project; the file goes to the system bin when the main process
// offers that (plan_phase7.md §2.3). A new tab starts blank or from a template
// (`POST …/pipelines` with a `template_id`, DATA_MODEL.md §2.6); starting from a template while
// the shown tab is still the untouched start canvas replaces that blank tab.
import { toast } from "sonner";
import { create } from "zustand";

import { type EngineConnection, getEngineConnection, request } from "@/api/client";
import i18n from "@/i18n";

import { currentDocument, flush, markSaved, useProject, validate } from "./project";
import { endBatch, type PipelineFile, usePills, usePipeline } from "./pipeline";
import { type JobRun, markCancelling, useRun } from "./run";

export interface Tab {
  pipeline_id: string;
  name: string;
}
export interface View {
  x: number;
  y: number;
  zoom: number;
}

interface TabsState {
  /** Every pipeline of the project; each one has a tab. */
  all: Tab[];
  /** Ids of the tabs, in the order shown. */
  open: string[];
  active: string | null;
  views: Readonly<Record<string, View>>;
  error: Error | null;
}

const EMPTY: TabsState = { all: [], open: [], active: null, views: {}, error: null };
export const useTabs = create<TabsState>()(() => EMPTY);

/**
 * What a tab that is not shown keeps: every field of the canvas store, so that a field added there
 * later is never left behind (or taken over by another tab), and how its pills were shown.
 */
interface Kept {
  canvas: Partial<ReturnType<typeof usePipeline.getState>>;
  pills: ReturnType<typeof usePills.getState>["views"];
}
const stash = new Map<string, Kept>();

const snapshot = (): Kept => ({
  canvas: Object.fromEntries(
    Object.entries(usePipeline.getState()).filter(([, value]) => typeof value !== "function"),
  ),
  pills: usePills.getState().views,
});

async function connection(): Promise<{ c: EngineConnection; project_id: string }> {
  const project = useProject.getState().project;
  if (project === null) throw new Error("no project open");
  return { c: await getEngineConnection(), project_id: project.project_id };
}

/** One tab action at a time: a quick second click waits for the first to finish switching. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Run `work` after the earlier actions; its failure is shown in the app bar instead of thrown.
 * Resolves to whether it worked.
 */
function guarded(work: () => Promise<void>): Promise<boolean> {
  const done = queue.then(async () => {
    try {
      useTabs.setState({ error: null });
      await work();
      return true;
    } catch (error) {
      console.error("[tabs]", error);
      useTabs.setState({ error: error instanceof Error ? error : new Error(String(error)) });
      return false;
    }
  });
  queue = done;
  return done;
}

/** Give a pipeline just made its tab, so it can be reached even if showing it then fails. */
function addTab({ pipeline_id, name }: PipelineFile): void {
  useTabs.setState((s) => ({
    all: [...s.all, { pipeline_id, name }],
    open: [...s.open, pipeline_id],
  }));
}

/** The project's pipelines became the tabs (after a project is opened or created, or closed). */
export function syncTabs(): Promise<boolean> {
  return guarded(async () => {
    stash.clear();
    const project = useProject.getState().project;
    if (project === null) return useTabs.setState(EMPTY);
    const { c, project_id } = await connection();
    const { pipelines } = await request(c, "get", "/api/v1/projects/{project_id}/pipelines", {
      path: { project_id },
    });
    if (useProject.getState().project !== project) return; // another project opened meanwhile
    const all = pipelines.map(({ pipeline_id, name }) => ({ pipeline_id, name }));
    const shown = usePipeline.getState().meta?.pipeline_id ?? all[0]?.pipeline_id ?? null;
    useTabs.setState({ ...EMPTY, all, open: all.map((t) => t.pipeline_id), active: shown });
  });
}

/** Show pipeline `id` on the canvas; `doc` is its document when the caller already has it. */
async function show(id: string, doc?: PipelineFile): Promise<void> {
  const { active } = useTabs.getState();
  if (id === active) return;
  const kept = stash.get(id);
  if (kept === undefined && doc === undefined) {
    const { c, project_id } = await connection();
    doc = await request(c, "get", "/api/v1/projects/{project_id}/pipelines/{pipeline_id}", {
      path: { project_id, pipeline_id: id },
    });
  }
  endBatch(); // close any in-flight drag before flushing and stashing (N1)
  await flush(); // a failed save leaves the old canvas showing; the bar says why
  // Stash under the pipeline the canvas really holds (the shown tab may have changed meanwhile).
  const shown = usePipeline.getState().meta?.pipeline_id ?? active;
  if (shown !== null) stash.set(shown, snapshot());
  if (kept !== undefined) {
    usePipeline.setState(kept.canvas);
    usePipeline.temporal.getState().clear();
    usePills.setState({ views: kept.pills, focus: null });
  } else if (doc !== undefined) usePipeline.getState().load(doc);
  markSaved();
  useProject.setState({ checked: null }); // the badge belonged to the tab just left
  void validate();
  useTabs.setState((s) => ({ active: id, open: s.open.includes(id) ? s.open : [...s.open, id] }));
}

/** Show tab `id`. */
export const activate = (id: string) => guarded(() => show(id));

/** Whether the canvas is still the untouched start canvas: no edges, notes or groups, and only Dataset blocks. */
export function isStartCanvas(
  nodes: readonly { data: { blockId: string } }[],
  edges: readonly unknown[],
  annotations: readonly unknown[] = [],
  execGroups: readonly unknown[] = [],
): boolean {
  return (
    edges.length === 0 &&
    annotations.length === 0 &&
    execGroups.length === 0 &&
    nodes.every((n) => n.data.blockId === "data.dataset")
  );
}

/** A new pipeline from template `templateId` (named `name`); a blank previous tab is replaced. */
export const newFromTemplate = (templateId: string, name: string) =>
  guarded(async () => {
    if (useProject.getState().project === null) return;
    const previous = useTabs.getState().active;
    const current = usePipeline.getState();
    const previousBlank = isStartCanvas(
      current.nodes,
      current.edges,
      current.annotations,
      current.execGroups,
    );
    const canvasDataset = usePipeline
      .getState()
      .nodes.find((n) => n.data.blockId === "data.dataset")?.data.params?.["dataset_id"];
    const { c, project_id } = await connection();
    // The canvas Dataset block's id counts only when the project has it (a fresh block holds the
    // placeholder "dataset"); otherwise the project's latest dataset.
    const { datasets } = await request(c, "get", "/api/v1/projects/{project_id}/datasets", {
      path: { project_id },
    });
    const known = datasets.some((d) => d.dataset_id === canvasDataset);
    const datasetId = known ? (canvasDataset as string) : (datasets.at(-1)?.dataset_id ?? null);
    const doc = await request(c, "post", "/api/v1/projects/{project_id}/pipelines", {
      path: { project_id },
      body: { name, template_id: templateId, dataset_id: datasetId },
    });
    addTab(doc);
    await show(doc.pipeline_id, doc);
    if (previous !== null && previous !== doc.pipeline_id && previousBlank) {
      // Inline remove: `remove` is itself guarded and would wait for this action forever.
      await request(c, "delete", "/api/v1/projects/{project_id}/pipelines/{pipeline_id}", {
        path: { project_id, pipeline_id: previous },
      });
      stash.delete(previous);
      useTabs.setState((s) => ({
        all: s.all.filter((t) => t.pipeline_id !== previous),
        open: s.open.filter((x) => x !== previous),
      }));
    }
    if (datasetId === null) return;
    // The template has its data: Auto-run computes it at once (F-05). No save starts that run,
    // because the canvas already equals what the engine holds.
    await validate();
    const shown = usePipeline.getState().meta?.pipeline_id;
    if (shown !== doc.pipeline_id || useProject.getState().checked?.valid !== true) return;
    const { runAuto } = await import("./execution");
    void runAuto();
  });

/** Save pipeline `id` as a user template of the open project (DATA_MODEL.md §2.6). */
export const saveAsTemplate = (id: string) =>
  guarded(async () => {
    await show(id);
    await flush(); // the engine reads the stored pipeline, not the canvas
    const tab = useTabs.getState().all.find((t) => t.pipeline_id === id);
    if (tab === undefined) throw new Error("tab not found");
    const { c, project_id } = await connection();
    await request(
      c,
      "post",
      "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/save-as-template",
      { path: { project_id, pipeline_id: id }, body: { name: tab.name } },
    );
  });

/** A new blank pipeline in its own tab. */
export const newTab = () =>
  guarded(async () => {
    if (useProject.getState().project === null) return;
    const { c, project_id } = await connection();
    const n = useTabs.getState().all.length + 1;
    const doc = await request(c, "post", "/api/v1/projects/{project_id}/pipelines", {
      path: { project_id },
      body: { name: i18n.t("tabs.new_name", { n }), template_id: null },
    });
    addTab(doc);
    await show(doc.pipeline_id, doc);
  });

/** Copy tab `id` into a new pipeline and show it. */
export const duplicate = (id: string) =>
  guarded(async () => {
    await show(id);
    const doc = currentDocument();
    const source = useTabs.getState().all.find((t) => t.pipeline_id === id);
    if (doc === null || source === undefined) throw new Error("nothing to copy yet");
    const { c, project_id } = await connection();
    const made = await request(c, "post", "/api/v1/projects/{project_id}/pipelines", {
      path: { project_id },
      body: { name: i18n.t("tabs.copy_name", { name: source.name }), template_id: null },
    });
    const at = { project_id, pipeline_id: made.pipeline_id };
    const stored = await request(
      c,
      "put",
      "/api/v1/projects/{project_id}/pipelines/{pipeline_id}",
      {
        path: at,
        header: { "if-match": String(made.revision) },
        body: {
          ...doc,
          ...made,
          nodes: doc.nodes,
          edges: doc.edges,
          groups: doc.groups,
          frames: doc.frames,
          annotations: doc.annotations,
        },
      },
    ).catch(async (error: unknown) => {
      // No blank copy is left behind in the project.
      await request(c, "delete", "/api/v1/projects/{project_id}/pipelines/{pipeline_id}", {
        path: at,
      }).catch(() => undefined);
      throw error;
    });
    addTab(stored);
    await show(stored.pipeline_id, stored);
  });

/** Rename tab `id`; the canvas autosave writes it. */
export const rename = (id: string, name: string) =>
  guarded(async () => {
    const trimmed = name.trim();
    if (trimmed === "") return;
    await show(id);
    usePipeline.setState((s) => ({ meta: s.meta && { ...s.meta, name: trimmed } }));
    useTabs.setState((s) => ({
      all: s.all.map((t) => (t.pipeline_id === id ? { ...t, name: trimmed } : t)),
    }));
  });

/** The tab next to `id` among the open ones (the one left of it, else the first). */
function neighbour(open: readonly string[], id: string): string | undefined {
  const at = open.indexOf(id);
  return open[at > 0 ? at - 1 : 1];
}

/** Put the tabs in the order `ids`; unknown ids are ignored, tabs not named keep their order after. */
export function reorderTabs(ids: readonly string[]): void {
  useTabs.setState((s) => ({
    open: [...new Set([...ids, ...s.open])].filter((id) => s.open.includes(id)),
  }));
}

/** Whether pipeline `id` has no blocks, groups or free notes. One not loaded this session counts as not empty. */
export function isTabEmpty(id: string): boolean {
  const source = id === useTabs.getState().active ? usePipeline.getState() : stash.get(id)?.canvas;
  return (
    source !== undefined &&
    [source.nodes, source.annotations, source.execGroups].every((list) => list?.length === 0)
  );
}

/** Move a backup copy of pipeline `id` to the system bin; propagates failure so no file is lost silently. */
async function trashFile(id: string, displayName?: string): Promise<boolean> {
  const trash = window.vibechem?.trashPipelineFile;
  const path = useProject.getState().project?.path;
  if (trash === undefined || path === undefined) return false;
  return await trash(path, id, displayName);
}

/** Stop what still runs in pipeline `id`, which is about to go; Auto-run stays as it is. */
async function stopRuns(c: EngineConnection, project_id: string, id: string): Promise<void> {
  const active = Object.values(useRun.getState().jobs).filter(
    (j) => j.pipelineId === id && (j.status === "queued" || j.status === "running"),
  );
  for (const { runId } of active) {
    markCancelling(runId);
    try {
      await request(c, "delete", "/api/v1/projects/{project_id}/runs/{run_id}", {
        path: { project_id, run_id: runId },
      });
    } catch (error) {
      console.error("[tabs] run not stopped", error); // it may just have ended
    }
  }
}

/** Remove pipeline `id` from the project (the caller has confirmed). The last pipeline stays. */
export const remove = (id: string) =>
  guarded(async () => {
    const { all, open, active } = useTabs.getState();
    if (all.length <= 1) return;
    // Switch first: leaving saves the canvas, which must not write a pipeline about to go.
    if (active === id) {
      await show(neighbour(open, id) ?? (all.find((t) => t.pipeline_id !== id) as Tab).pipeline_id);
    }
    const { c, project_id } = await connection();
    const tab = useTabs.getState().all.find((t) => t.pipeline_id === id);
    const trashed = await trashFile(id, tab?.name);
    await stopRuns(c, project_id, id);
    await request(c, "delete", "/api/v1/projects/{project_id}/pipelines/{pipeline_id}", {
      path: { project_id, pipeline_id: id },
    });
    stash.delete(id);
    useTabs.setState((s) => ({
      all: s.all.filter((t) => t.pipeline_id !== id),
      open: s.open.filter((x) => x !== id),
    }));
    if (trashed && tab !== undefined) {
      toast.success(
        i18n.t("tabs.trashed", { name: tab.name, defaultValue: "Moved {{name}} to trash" }),
      );
    }
  });

/** Closing a tab removes its pipeline; there is no hidden list of closed ones. */
export const close = remove;

/** Show the open tab `by` places after (or before) the shown one, wrapping round. */
export const step = (by: 1 | -1) => {
  const { open, active } = useTabs.getState();
  const at = active === null ? -1 : open.indexOf(active);
  const to = open[(at + by + open.length) % open.length];
  return to === undefined ? Promise.resolve() : activate(to);
};

/** Remember where the shown tab's viewport is. */
export function keepView(view: View): void {
  const { active } = useTabs.getState();
  if (active !== null) useTabs.setState((s) => ({ views: { ...s.views, [active]: view } }));
}

export type TabMark = "running" | "error";

/** Mark of pipeline `id`: its latest run of this session when that is active or failed. */
export function tabMark(jobs: Readonly<Record<string, JobRun>>, id: string): TabMark | undefined {
  // Jobs are kept in the order their runs started.
  const last = Object.values(jobs)
    .filter((j) => j.pipelineId === id)
    .at(-1);
  if (last?.status === "failed") return "error";
  const active =
    last?.status === "queued" || last?.status === "running" || last?.status === "cancelling";
  return active ? "running" : undefined;
}
