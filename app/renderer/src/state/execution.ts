// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/execution.ts — execution toolbar actions, auto-run lane, topological
// next-block lookup, and canvas focus requests (TASKS.md T4.09b; UI_GUIDE.md §5, §8).
import type { Edge } from "@xyflow/react";
import { create } from "zustand";

import { EngineRequestError, getEngineConnection, request } from "@/api/client";
import { pollExport } from "@/api/exportPoll";
import { ranManually } from "@/hints/hintsState";
import i18next from "@/i18n";

import { selectedTargets, useCanvasView } from "./canvasView";
import { type PipelineNode, usePipeline } from "./pipeline";
import { currentDocument, flush, useProject } from "./project";
import { markCancelling, type NodeRun, refuseLockedRun, useRun } from "./run";

export type RunLane = "manual" | "auto";

interface ExecutionState {
  /** Auto-run light blocks on edit/connect (default on, UI_GUIDE.md §8). */
  autoRun: boolean;
  /** Active manual run id; Stop is enabled only while a manual run is active. */
  manualRunId: string | null;
  /** Request to pan/centre the canvas on a node (from ProgressPill click). */
  focusNodeRequest: { nodeId: string; seq: number } | null;
  /** Last explicit execution error (auto-run validation errors are quiet). */
  error: Error | null;
  /** Why a Run action refused to start (R101 (h)); `null` when there is nothing to explain. */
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

// Clear manualRunId once that run reaches a terminal status or project closes.
useRun.subscribe((state) => {
  const activeId = useExecution.getState().manualRunId;
  if (activeId === null) return;
  const job = state.jobs[activeId];
  if (
    job !== undefined &&
    (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled")
  ) {
    useExecution.setState({ manualRunId: null });
  }
});

useProject.subscribe((s, before) => {
  if (s.project?.project_id !== before.project?.project_id) {
    useExecution.setState({ manualRunId: null, error: null, refusalKey: null });
  }
});

// A refused run names a block of the pipeline it was started on.
usePipeline.subscribe((s, before) => {
  if (s.meta?.pipeline_id !== before.meta?.pipeline_id) {
    useExecution.setState({ error: null, refusalKey: null });
  }
});

/** Format elapsed seconds as fixed-width `MM:SS.d` (e.g. `00:04.2`, `00:12.8`). */
export function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const tenths = Math.floor(safe * 10);
  const mins = Math.floor(tenths / 600);
  const secs = Math.floor((tenths % 600) / 10);
  const frac = tenths % 10;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(frac)}`;
}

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
    if (lane === "manual") {
      useExecution.setState({ manualRunId: res.run_id });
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
 * Stop: cancel the active manual run (or a specific runId) and switch Auto-run off, so the next
 * edit does not start the work again. The same for the top bar, the menu and a block's own Stop.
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

/** Current UI language limited to the report export locales, falling back to `en`. */
export function uiLanguage(): "en" | "ja" | "vi" {
  const lng = i18next.language;
  return lng === "ja" || lng === "vi" ? lng : "en";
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
  return true;
}

/** Export the open project as a `.vcz` archive via `POST /projects/{id}/exports` (DATA_MODEL §2.9). */
export async function exportProjectVcz(dialogTitle: string): Promise<string | null> {
  const project = useProject.getState().project;
  if (project === null) return null;
  if (window.vibechem === undefined) {
    useExecution.setState({ error: new EngineRequestError(0) });
    return null;
  }
  useExecution.setState({ error: null });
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
    return res.export_id;
  } catch (error) {
    useExecution.setState({ error: error as Error });
    return null;
  }
}

/** Base file name `<pipelineName>-<nodeLabel or node_id>` shared by the report exports. */
function reportBaseName(nodeId: string): string {
  const meta = usePipeline.getState().meta;
  const node = usePipeline.getState().nodes.find((n) => n.id === nodeId);
  const pipelineName = safeFileName(meta?.name ?? "", "pipeline");
  const nodeName = safeFileName(node?.data.label ?? nodeId, nodeId);
  return `${pipelineName}-${nodeName}`;
}

/** Export the whole pipeline as a runnable Python script (DATA_MODEL §2.9; T6.14b). */
export async function exportPython(dialogTitle: string): Promise<string | null> {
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
    return await pollExport(c, project.project_id, job);
  } catch (error) {
    useExecution.setState({ error: error as Error });
    return null;
  }
}

/** Export one finished node as a self-contained HTML report (DATA_MODEL §2.9). */
export async function exportReport(
  dialogTitle: string,
  language: "en" | "ja" | "vi",
  nodeId: string,
): Promise<string | null> {
  const project = useProject.getState().project;
  const meta = usePipeline.getState().meta;
  if (project === null || meta === null) return null;
  const bridge = window.vibechem;
  if (bridge === undefined) {
    useExecution.setState({ error: new EngineRequestError(0) });
    return null;
  }
  useExecution.setState({ error: null });
  try {
    const base = reportBaseName(nodeId);
    const outputPath = await bridge.saveFile(dialogTitle, `${base}.html`, "html");
    if (outputPath === null) return null;
    await flush();
    const c = await getEngineConnection();
    const job = await request(c, "post", "/api/v1/projects/{project_id}/exports", {
      path: { project_id: project.project_id },
      body: {
        kind: "report",
        format: "html",
        pipeline_id: meta.pipeline_id,
        node_id: nodeId,
        output_path: outputPath,
        options: { language },
      },
    });
    return await pollExport(c, project.project_id, job);
  } catch (error) {
    useExecution.setState({ error: error as Error });
    return null;
  }
}

/**
 * Export one finished node as a PDF report: the engine writes HTML to a temporary path, the
 * main process prints it to `pdfPath`, and the temp files are discarded on any error.
 */
export async function exportReportPdf(
  dialogTitle: string,
  language: "en" | "ja" | "vi",
  nodeId: string,
): Promise<string | null> {
  const project = useProject.getState().project;
  const meta = usePipeline.getState().meta;
  if (project === null || meta === null) return null;
  const bridge = window.vibechem;
  if (bridge === undefined) {
    useExecution.setState({ error: new EngineRequestError(0) });
    return null;
  }
  const { reportTempPath, printReportPdf } = bridge;
  const discardReport = bridge.discardReport?.bind(bridge);
  if (reportTempPath === undefined || printReportPdf === undefined || discardReport === undefined) {
    useExecution.setState({ error: new EngineRequestError(0) });
    return null;
  }
  useExecution.setState({ error: null });
  try {
    const base = reportBaseName(nodeId);
    const pdfPath = await bridge.saveFile(dialogTitle, `${base}.pdf`, "pdf");
    if (pdfPath === null) return null;
    const htmlPath = await reportTempPath();
    await flush();
    const c = await getEngineConnection();
    const job = await request(c, "post", "/api/v1/projects/{project_id}/exports", {
      path: { project_id: project.project_id },
      body: {
        kind: "report",
        format: "html",
        pipeline_id: meta.pipeline_id,
        node_id: nodeId,
        output_path: htmlPath,
        options: { language },
      },
    });
    await pollExport(c, project.project_id, job);
    await printReportPdf(pdfPath);
    return pdfPath;
  } catch (error) {
    try {
      await discardReport();
    } catch {
      // Report the original export error.
    }
    useExecution.setState({ error: error as Error });
    return null;
  }
}
