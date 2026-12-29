// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/execution.ts — execution toolbar actions, auto-run lane, topological
// next-block lookup, and canvas focus requests (TASKS.md T4.09b; UI_GUIDE.md §5, §8).
import type { Edge } from "@xyflow/react";
import { toast } from "sonner";
import { create } from "zustand";

import { EngineRequestError, getEngineConnection, request } from "@/api/client";
import { pollExport } from "@/api/exportPoll";
import { ranManually } from "@/hints/hintsState";
import i18next, { type Language, LANGUAGES } from "@/i18n";
import { fileBasename } from "@/predict/predictData";

import { selectedTargets, useCanvasView } from "./canvasView";
import { type PipelineNode, usePipeline } from "./pipeline";
import { currentDocument, flush, useProject } from "./project";
import { markCancelling, type NodeRun, refuseLockedRun, useRun } from "./run";

export type RunLane = "manual" | "auto";

interface ExecutionState {
  /** Auto-run light blocks on edit/connect (default on, UI_GUIDE.md §8). */
  autoRun: boolean;
  /** Active manual run id: no second one starts meanwhile. */
  manualRunId: string | null;
  /** Active auto-run id. Stop is enabled while a run of either lane is active. */
  autoRunId: string | null;
  /** Request to pan/centre the canvas on a node (from ProgressPill click). */
  focusNodeRequest: { nodeId: string; seq: number } | null;
  /** Last explicit execution error (auto-run validation errors are quiet). */
  error: Error | null;
  /** Why a Run action refused to start (R101 (h)), or what a project export left out; `null` when
   *  there is nothing to explain. */
  refusalKey: string | null;
  /** Stop has switched Auto-run off; shown until dismissed or Auto-run is on again. */
  stoppedAutoRunNotice: boolean;
  toggleAutoRun: () => void;
  setAutoRunEnabled: (enabled: boolean) => void;
  requestFocusNode: (nodeId: string) => void;
  setRefusal: (key: string | null) => void;
  clearError: () => void;
  dismissStoppedNotice: () => void;
}

export const useExecution = create<ExecutionState>()((set) => ({
  autoRun: true,
  manualRunId: null,
  autoRunId: null,
  focusNodeRequest: null,
  error: null,
  refusalKey: null,
  stoppedAutoRunNotice: false,
  toggleAutoRun: () => {
    set((s) => ({ autoRun: !s.autoRun, stoppedAutoRunNotice: false }));
  },
  setAutoRunEnabled: (enabled) => {
    set({ autoRun: enabled, stoppedAutoRunNotice: false });
  },
  requestFocusNode: (nodeId) => {
    set((s) => ({ focusNodeRequest: { nodeId, seq: (s.focusNodeRequest?.seq ?? 0) + 1 } }));
  },
  setRefusal: (key) => {
    set({ refusalKey: key });
  },
  clearError: () => {
    set({ error: null, refusalKey: null });
  },
  dismissStoppedNotice: () => {
    set({ stoppedAutoRunNotice: false });
  },
}));

/** Whether the engine has said that a run is over. */
function isOver(runId: string): boolean {
  const status = useRun.getState().jobs[runId]?.status;
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

// Clear the id of a run once it reaches a terminal status or the project closes.
useRun.subscribe(() => {
  const { manualRunId, autoRunId } = useExecution.getState();
  if (manualRunId !== null && isOver(manualRunId)) useExecution.setState({ manualRunId: null });
  if (autoRunId !== null && isOver(autoRunId)) useExecution.setState({ autoRunId: null });
});

useProject.subscribe((s, before) => {
  if (s.project?.project_id !== before.project?.project_id) {
    useExecution.setState({ manualRunId: null, autoRunId: null, error: null, refusalKey: null });
  }
});

// A refused run names a block of the pipeline it was started on.
usePipeline.subscribe((s, before) => {
  if (s.meta?.pipeline_id !== before.meta?.pipeline_id) {
    useExecution.setState({ error: null, refusalKey: null });
  }
});

/**
 * First stale or uncomputed computing block in topological order ("Run next block", UI_GUIDE §8).
 * Returns `null` when every computing block is already `done` (or the pipeline is empty).
 */
export function nextStaleNode(
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
  staleNodes: readonly string[],
  nodeStates: Readonly<Record<string, NodeRun>>,
): string | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  for (const n of nodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
  }
  for (const e of edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    outgoing.get(e.source)?.push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }
  const queue = nodes.filter((n) => (inDegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  const ordered: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined) break;
    ordered.push(id);
    for (const next of outgoing.get(id) ?? []) {
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }
  for (const n of nodes) {
    if (!ordered.includes(n.id)) ordered.push(n.id);
  }
  const staleSet = new Set(staleNodes);
  for (const id of ordered) {
    const node = byId.get(id);
    if (node === undefined || node.data.blockId === "data.dataset") continue;
    const st = nodeStates[id]?.state ?? "idle";
    if (staleSet.has(id) || st !== "done") return id;
  }
  return null;
}

/** Start a real engine run on the open project's active pipeline (flushes pending autosave first). */
export async function startRun(options: {
  targets?: readonly string[];
  lane?: RunLane;
}): Promise<string | null> {
  const lane = options.lane ?? "manual";
  const project = useProject.getState().project;
  if (project === null) return null;
  if (lane === "manual" && useExecution.getState().manualRunId !== null) return null;
  useExecution.setState({ refusalKey: null });
  if (lane === "manual") {
    useExecution.setState({ error: null, refusalKey: null });
    ranManually(options.targets ?? []); // before the run state redraws the waiting blocks
  }
  try {
    await flush();
    const meta = usePipeline.getState().meta;
    if (meta === null) return null;
    // A block that stopped the engine twice is not run again before the app restarts.
    if (refuseLockedRun(meta.pipeline_id, options.targets ?? [])) return null;
    const c = await getEngineConnection();
    const res = await request(c, "post", "/api/v1/projects/{project_id}/runs", {
      path: { project_id: project.project_id },
      body: {
        pipeline_id: meta.pipeline_id,
        revision: meta.revision,
        targets: [...(options.targets ?? [])],
        mode: "incremental",
        lane,
        cores: null,
        seed: null,
      },
    });
    // An accepted run, of either lane, ends an earlier refusal.
    useExecution.setState({ error: null, refusalKey: null });
    // A short run can be over before the engine's answer to its start arrives.
    if (!isOver(res.run_id)) {
      useExecution.setState(
        lane === "manual" ? { manualRunId: res.run_id } : { autoRunId: res.run_id },
      );
    }
    return res.run_id;
  } catch (error) {
    if (lane === "manual") {
      useExecution.setState({ error: error as Error });
    } else if (!(
      error instanceof EngineRequestError &&
      (error.status === 422 || error.status === 409)
    )) {
      console.error("[auto-run]", error);
    }
    return null;
  }
}

/** Trigger an auto-lane run when Auto-run is enabled and a valid pipeline is saved. */
export async function runAuto(): Promise<void> {
  if (!useExecution.getState().autoRun) return;
  if (useExecution.getState().manualRunId !== null) return;
  if (usePipeline.getState().nodes.length === 0) return;
  await startRun({ targets: [], lane: "auto" });
}

/**
 * Explain why "Run all" or "Run to selected" would do nothing (R101 (h)); sets the refusal key
 * and returns it, or clears it and returns `null` when the action can start.
 */
export function explainRunRefusal(kind: "all" | "selected"): string | null {
  const project = useProject.getState().project;
  const { nodes, groups, frames } = usePipeline.getState();
  const { region } = useCanvasView.getState();
  let key: string | null = null;
  if (project === null) key = "execution.refuse.no_project";
  else if (nodes.length === 0) key = "execution.refuse.empty_pipeline";
  else if (kind === "selected" && selectedTargets(nodes, groups, frames, region).length === 0) {
    key = "execution.refuse.no_selection";
  }
  useExecution.getState().setRefusal(key);
  return key;
}

/**
 * Stop: cancel the active run (or a specific runId) and switch Auto-run off, so the next edit does
 * not start the work again. The same for the top bar, the menu and a block's own Stop.
 */
export async function cancelActiveRun(runId?: string): Promise<void> {
  if (useExecution.getState().autoRun) {
    useExecution.setState({ autoRun: false, stoppedAutoRunNotice: true });
  }
  const project = useProject.getState().project;
  if (project === null) return;
  const targetId =
    runId ??
    useExecution.getState().manualRunId ??
    useExecution.getState().autoRunId ??
    Object.values(useRun.getState().jobs).find(
      (j) => j.status === "queued" || j.status === "running",
    )?.runId;
  if (targetId === undefined) return;
  markCancelling(targetId);
  try {
    const c = await getEngineConnection();
    await request(c, "delete", "/api/v1/projects/{project_id}/runs/{run_id}", {
      path: { project_id: project.project_id, run_id: targetId },
    });
  } catch (error) {
    useExecution.setState({ error: error as Error });
  }
}

/** Sanitise a name for a saved file: keep `[a-zA-Z0-9._-]`, fall back when empty. */
export function safeFileName(name: string, fallback: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || fallback;
}

/** Current UI language, which the engine also writes reports in; `en` when it is not one of ours. */
export function uiLanguage(): Language {
  return LANGUAGES.find((language) => language === i18next.language) ?? "en";
}

/** Says that a file was written; a failure shows under the app bar instead. */
function toastSaved(path: string): void {
  toast.success(i18next.t("predict.saved_model", { file: fileBasename(path) }));
}

/** The exports under way, from the choice of the file on: a second click must not write it twice. */
const exporting = new Set<"vcz" | "py">();
async function onlyOnce<T>(kind: "vcz" | "py", work: () => Promise<T>): Promise<T | null> {
  if (exporting.has(kind)) return null;
  exporting.add(kind);
  try {
    return await work();
  } finally {
    exporting.delete(kind);
  }
}

/** Download the current pipeline document as a `.vcp.json` file. */
export function exportPipelineJson(): boolean {
  const doc = currentDocument();
  if (doc === null) return false;
  const safeName = safeFileName(doc.name, "pipeline");
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeName}.vcp.json`;
  link.click();
  URL.revokeObjectURL(url);
  toastSaved(link.download);
  return true;
}

/** Export the open project as a `.vcz` archive via `POST /projects/{id}/exports` (DATA_MODEL §2.9). */
export const exportProjectVcz = (dialogTitle: string): Promise<string | null> =>
  onlyOnce("vcz", () => writeProjectVcz(dialogTitle));

async function writeProjectVcz(dialogTitle: string): Promise<string | null> {
  const project = useProject.getState().project;
  if (project === null) return null;
  if (window.vibechem === undefined) {
    useExecution.setState({ error: new EngineRequestError(0) });
    return null;
  }
  useExecution.setState({ error: null, refusalKey: null });
  const safeName = safeFileName(project.name, "project");
  try {
    const outputPath = await window.vibechem.saveFile(dialogTitle, `${safeName}.vcz`);
    if (outputPath === null) return null;
    await flush();
    const c = await getEngineConnection();
    const res = await request(c, "post", "/api/v1/projects/{project_id}/exports", {
      path: { project_id: project.project_id },
      body: {
        kind: "project",
        format: "vcz",
        output_path: outputPath,
        options: { include_cache: false },
      },
    });
    // The archive is written in the background: wait, to say what failed or was left out.
    await pollExport(c, project.project_id, res, { maxPolls: 4000 });
    const done = await request(c, "get", "/api/v1/projects/{project_id}/exports/{export_id}", {
      path: { project_id: project.project_id, export_id: res.export_id },
    });
    const warnings = done.preflight?.["warnings"];
    if (Array.isArray(warnings) && warnings.includes("LINKED_FILES_SKIPPED")) {
      useExecution.setState({ refusalKey: "warnings.linked.files_skipped" });
    }
    toastSaved(outputPath);
    return res.export_id;
  } catch (error) {
    useExecution.setState({ error: error as Error });
    return null;
  }
}

/** Export the whole pipeline as a runnable Python script (DATA_MODEL §2.9; T6.14b). */
export const exportPython = (dialogTitle: string): Promise<string | null> =>
  onlyOnce("py", () => writePython(dialogTitle));

async function writePython(dialogTitle: string): Promise<string | null> {
  const project = useProject.getState().project;
  const meta = usePipeline.getState().meta;
  if (project === null || meta === null) return null;
  const bridge = window.vibechem;
  if (bridge === undefined) {
    useExecution.setState({ error: new EngineRequestError(0) });
    return null;
  }
  useExecution.setState({ error: null });
  const safeName = safeFileName(meta.name, "pipeline");
  try {
    const outputPath = await bridge.saveFile(dialogTitle, `${safeName}.py`, "py");
    if (outputPath === null) return null;
    await flush();
    const c = await getEngineConnection();
    const job = await request(c, "post", "/api/v1/projects/{project_id}/exports", {
      path: { project_id: project.project_id },
      body: {
        kind: "python",
        format: "py",
        pipeline_id: meta.pipeline_id,
        output_path: outputPath,
        options: {},
      },
    });
    const written = await pollExport(c, project.project_id, job);
    toastSaved(written);
    return written;
  } catch (error) {
    useExecution.setState({ error: error as Error });
    return null;
  }
}
