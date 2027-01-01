// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/run.ts — node run states of the open project, from the `/events`
// WebSocket (DATA_MODEL.md §3; UI_GUIDE.md §2.3).
//
// `applyEvent` is pure so a recorded stream can be replayed in a test. A `seq` gap means missed
// events: the run snapshot (`GET …/runs/{run_id}`, §2.7) is the recovery path.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { create } from "zustand";

import type { RunState } from "@/canvas/BlockWidget";
import {
  type EngineConnection,
  type EngineEvent,
  getEngineConnection,
  request,
  type Schemas,
} from "@/api/client";
import i18n from "@/i18n";
import type { EngineCrash } from "@/shell/CrashRecoveryBanner";

import { useEngineStatus } from "./engineStatus";
import { type PipelineNode, usePipeline } from "./pipeline";
import { useProject, validate } from "./project";

/** Why a node failed: the coded error of its `node.state` `error` event; `code` null when uncoded. */
export interface NodeError {
  code: string | null;
  messageKey: string | null;
  params: Readonly<Record<string, unknown>>;
}

export interface NodeRun {
  state: RunState;
  /** Set while `state` is `error` (DATA_MODEL.md §3 `node.state`). */
  error?: NodeError;
  /** Share of the node's tasks done while it runs, 0–1. */
  progress?: number;
  /** A warning to verify since the last run started ("check this result", display only). */
  warning: boolean;
  /** The node reached `done` this session, so it holds results (they are session-only, §2.6). */
  stored: boolean;
  /** The pipeline whose run computed it: node ids repeat between pipelines. */
  ranIn?: string | undefined;
  /** `stale` only because of an edit on the canvas (`markStale`): an undo can take that back. */
  marked?: boolean | undefined;
}

export type JobStatus = Schemas["RunSnapshot"]["status"] | "cancelling";

export interface JobRun {
  runId: string;
  pipelineId: string;
  status: JobStatus;
  doneTasks: number;
  totalTasks: number;
  etaS: number | null;
  coresUsed: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationS: number | null;
  cachedTasks: number | null;
  failedNodes: readonly string[];
  /** Why the run failed: the first failed node's error (R106 (1)), else its error log (R124). */
  failure: NodeError | null;
}

export interface HudState {
  kind: "idle" | "running" | "done" | "error";
  runId: string | null;
  startedAtMs: number | null;
  durationS: number | null;
  activeNodeId: string | null;
  /** `null` when the running node has not emitted `node.progress` (indeterminate bar). */
  activeNodeProgress: number | null;
  /** ETA from `run.progress` / `node.progress` `eta_s` only; never fabricated. */
  etaS: number | null;
  runNodes: readonly string[];
  doneNodes: readonly string[];
  failedNodeId: string | null;
  /** Why the run failed; without a `failedNodeId` no block is to blame (R124). */
  failure: NodeError | null;
}

export const EMPTY_HUD: HudState = {
  kind: "idle",
  runId: null,
  startedAtMs: null,
  durationS: null,
  activeNodeId: null,
  activeNodeProgress: null,
  etaS: null,
  runNodes: [],
  doneNodes: [],
  failedNodeId: null,
  failure: null,
};

export interface RunView {
  /** `seq` of the last event applied; `null` before the first. */
  seq: number | null;
  nodes: Readonly<Record<string, NodeRun>>;
  jobs: Readonly<Record<string, JobRun>>;
  hud: HudState;
}

export const EMPTY: RunView = { seq: null, nodes: {}, jobs: {}, hud: EMPTY_HUD };

const IDLE: NodeRun = { state: "idle", warning: false, stored: false };

function emptyJob(runId: string): JobRun {
  return {
    runId,
    pipelineId: "",
    status: "queued",
    doneTasks: 0,
    totalTasks: 0,
    etaS: null,
    coresUsed: null,
    startedAt: null,
    finishedAt: null,
    durationS: null,
    cachedTasks: null,
    failedNodes: [],
    failure: null,
  };
}

function setJob(view: RunView, runId: string, change: Partial<JobRun>): RunView {
  const prev = view.jobs[runId] ?? emptyJob(runId);
  return { ...view, jobs: { ...view.jobs, [runId]: { ...prev, ...change } } };
}

function setNode(view: RunView, id: string, change: Partial<NodeRun>): RunView {
  const node = { ...(view.nodes[id] ?? IDLE), ...change };
  if (change.state !== undefined && change.state !== "running") node.progress = undefined;
  if (change.state !== undefined && change.state !== "error") node.error = undefined;
  if (change.state !== undefined) node.marked = undefined;
  if (node.state === "done") node.stored = true;
  return { ...view, nodes: { ...view.nodes, [id]: node } };
}

export function nodeError(data: {
  code?: string | null;
  message_key?: string | null;
  params?: Readonly<Record<string, unknown>> | null;
}): NodeError {
  return {
    code: data.code ?? null,
    messageKey: data.message_key ?? null,
    params: data.params ?? {},
  };
}

/** The failed nodes of a run snapshot and the first one's error (missed `run.finished`). */
export function failedOf(
  nodes: Schemas["RunSnapshot"]["nodes"],
): Pick<JobRun, "failedNodes" | "failure"> {
  const failed = nodes.filter((n) => n.state === "error");
  return {
    failedNodes: failed.map((n) => n.node_id),
    failure: failed[0] === undefined ? null : nodeError(failed[0]),
  };
}

/** The view after one event; events of other projects only advance `seq`. */
export function applyEvent(view: RunView, event: EngineEvent, projectId: string): RunView {
  const next = { ...view, seq: event.seq };
  if (event.project_id !== projectId) return next;
  switch (event.type) {
    case "run.started": {
      const parsedTs = Date.parse(event.ts);
      const cleared: RunView = {
        ...next,
        nodes: Object.fromEntries(
          // A block without one stays the same object, so its card is not drawn again.
          Object.entries(next.nodes).map(([id, n]) => [
            id,
            n.warning ? { ...n, warning: false } : n,
          ]),
        ),
        hud: {
          ...EMPTY_HUD,
          kind: "running",
          runId: event.run_id,
          startedAtMs: Number.isFinite(parsedTs) ? parsedTs : Date.now(),
        },
      };
      if (event.run_id === null) return cleared;
      const prev = cleared.jobs[event.run_id];
      return setJob(cleared, event.run_id, {
        pipelineId: event.data.pipeline_id,
        status: "running",
        doneTasks: 0,
        totalTasks: event.data.planned_tasks,
        etaS: null,
        coresUsed: prev?.coresUsed ?? null,
        startedAt: prev?.startedAt ?? event.ts,
        finishedAt: null,
        durationS: null,
        cachedTasks: event.data.cached_tasks,
        failedNodes: [],
        failure: null,
      });
    }
    case "run.progress": {
      const withHud: RunView =
        next.hud.kind === "running"
          ? { ...next, hud: { ...next.hud, etaS: event.data.eta_s } }
          : next;
      if (event.run_id === null) return withHud;
      const prev = withHud.jobs[event.run_id];
      return setJob(withHud, event.run_id, {
        status: prev?.status === "cancelling" ? "cancelling" : "running",
        doneTasks: event.data.done_tasks,
        totalTasks: event.data.total_tasks,
        etaS: event.data.eta_s,
      });
    }
    case "run.finished": {
      const prev = event.run_id === null ? undefined : next.jobs[event.run_id];
      const failure =
        event.data.status === "failed"
          ? (next.nodes[event.data.failed_nodes[0] ?? ""]?.error ?? prev?.failure ?? null)
          : null;
      // A logged reason without a failed node blames no block (R124).
      const failedNodeId =
        event.data.failed_nodes[0] ??
        next.hud.failedNodeId ??
        (failure === null ? next.hud.activeNodeId : null);
      const nextHud: HudState =
        event.data.status === "succeeded"
          ? {
              ...next.hud,
              kind: "done",
              durationS: event.data.duration_s,
              activeNodeProgress: null,
              etaS: null,
            }
          : event.data.status === "failed"
            ? {
                ...next.hud,
                kind: "error",
                durationS: event.data.duration_s,
                activeNodeProgress: null,
                etaS: null,
                failedNodeId,
                failure,
              }
            : { ...EMPTY_HUD };
      const withHud: RunView = { ...next, hud: nextHud };
      if (event.run_id === null) return withHud;
      const total = prev?.totalTasks ?? 0;
      return setJob(withHud, event.run_id, {
        status: event.data.status,
        doneTasks:
          event.data.status === "succeeded"
            ? Math.max(prev?.doneTasks ?? 0, total)
            : (prev?.doneTasks ?? 0),
        etaS: null,
        finishedAt: event.ts,
        durationS: event.data.duration_s,
        cachedTasks: event.data.cached_tasks,
        failedNodes: event.data.failed_nodes,
        failure,
      });
    }
    case "node.state": {
      const updated = setNode(next, event.data.node_id, {
        state: event.data.state,
        ...(event.data.state === "error" ? { error: nodeError(event.data) } : {}),
        ...(event.data.state === "done"
          ? { ranIn: next.jobs[event.run_id ?? ""]?.pipelineId }
          : {}),
      });
      if (updated.hud.kind !== "running") return updated;
      const nid = event.data.node_id;
      const runNodes = updated.hud.runNodes.includes(nid)
        ? updated.hud.runNodes
        : [...updated.hud.runNodes, nid];
      const doneNodes =
        event.data.state === "done" && !updated.hud.doneNodes.includes(nid)
          ? [...updated.hud.doneNodes, nid]
          : updated.hud.doneNodes;
      const activeNodeId =
        event.data.state === "running" || event.data.state === "error"
          ? nid
          : updated.hud.activeNodeId;
      const activeNodeProgress =
        event.data.state === "running"
          ? null
          : event.data.state === "done" && updated.hud.activeNodeId === nid
            ? null
            : updated.hud.activeNodeProgress;
      const failedNodeId = event.data.state === "error" ? nid : updated.hud.failedNodeId;
      return {
        ...updated,
        hud: {
          ...updated.hud,
          runNodes,
          doneNodes,
          activeNodeId,
          activeNodeProgress,
          failedNodeId,
        },
      };
    }
    case "node.progress": {
      const { node_id, done, total, eta_s } = event.data;
      const ratio = total > 0 ? done / total : 0;
      const updated = setNode(next, node_id, { progress: ratio });
      if (updated.hud.kind !== "running") return updated;
      return {
        ...updated,
        hud: {
          ...updated.hud,
          activeNodeId: node_id,
          activeNodeProgress: ratio,
          etaS: eta_s ?? updated.hud.etaS,
        },
      };
    }
    case "log": {
      // Why the run is about to fail although no node did; `run.finished` follows (R124).
      if (event.data.level === "error" && event.run_id !== null) {
        return setJob(next, event.run_id, { failure: nodeError(event.data) });
      }
      const node = event.data.node_id;
      return event.data.level === "warning" && typeof node === "string"
        ? setNode(next, node, { warning: true })
        : next;
    }
    default:
      return next;
  }
}

/** Node states, progress and job metadata of a run snapshot (after missed events). */
export function applySnapshot(
  view: RunView,
  snapshot: Pick<Schemas["RunSnapshot"], "nodes" | "last_seq"> &
    Partial<Omit<Schemas["RunSnapshot"], "nodes" | "last_seq">>,
): RunView {
  let next: RunView = { ...view, seq: snapshot.last_seq ?? view.seq };
  if (snapshot.run_id !== undefined) {
    const prev = next.jobs[snapshot.run_id];
    const active = snapshot.status === "queued" || snapshot.status === "running";
    const failed = failedOf(snapshot.nodes);
    next = setJob(next, snapshot.run_id, {
      pipelineId: snapshot.pipeline_id ?? prev?.pipelineId ?? "",
      status:
        prev?.status === "cancelling" && active
          ? "cancelling"
          : (snapshot.status ?? prev?.status ?? "queued"),
      doneTasks: snapshot.progress?.done_tasks ?? prev?.doneTasks ?? 0,
      totalTasks: snapshot.progress?.total_tasks ?? prev?.totalTasks ?? 0,
      etaS: snapshot.progress?.eta_s ?? null,
      coresUsed: snapshot.cores_used ?? prev?.coresUsed ?? null,
      startedAt: snapshot.started_at ?? prev?.startedAt ?? null,
      finishedAt: snapshot.finished_at ?? prev?.finishedAt ?? null,
      // A snapshot does not carry a failure outside the nodes: keep the logged one (R124).
      ...(snapshot.status === "failed"
        ? { ...failed, failure: failed.failure ?? prev?.failure ?? null }
        : {}),
    });
  }
  for (const n of snapshot.nodes) {
    next = setNode(next, n.node_id, {
      state: n.state,
      ...(n.state === "error" ? { error: nodeError(n) } : {}),
      ...(n.state === "done" ? { ranIn: snapshot.pipeline_id } : {}),
    });
    if (n.progress != null && n.state === "running") {
      next = setNode(next, n.node_id, {
        progress: n.progress.total > 0 ? n.progress.done / n.progress.total : 0,
      });
    }
  }
  return next;
}

export type SystemUsage = Schemas["SystemUsageData"];
export type GpuUsage = Schemas["GpuUsage"];

export interface SystemUsageState {
  usage: SystemUsage | null;
}

/** Latest whole-machine CPU/RAM/GPU telemetry from `system.usage` (DATA_MODEL.md §8.6). */
export const useSystemUsage = create<SystemUsageState>()(() => ({ usage: null }));

export const useRun = create<RunView>()(() => EMPTY);

/** Mark an active run as cancelling immediately while awaiting `run.finished`. */
export function markCancelling(runId: string): void {
  useRun.setState((view) => {
    const current = view.jobs[runId];
    if (current !== undefined && current.status !== "queued" && current.status !== "running") {
      return view;
    }
    return setJob(view, runId, { status: "cancelling" });
  });
}

/**
 * The engine died: runs that were active failed, nodes that were running or queued hold nothing,
 * and the event counter starts again with the new engine.
 */
export function interruptRuns(): void {
  const finishedAt = new Date().toISOString();
  useRun.setState((view) => {
    const jobs = Object.fromEntries(
      Object.entries(view.jobs).map(([id, job]) => [
        id,
        job.status === "queued" || job.status === "running" || job.status === "cancelling"
          ? { ...job, status: "failed" as const, etaS: null, finishedAt }
          : job,
      ]),
    );
    // The results went with the engine: no undo brings them back (`ranIn`).
    const nodes = Object.fromEntries(
      Object.entries(view.nodes).map(([id, n]) => [
        id,
        n.state === "running" || n.state === "queued"
          ? {
              ...n,
              state: n.stored ? ("stale" as const) : ("idle" as const),
              progress: undefined,
              ranIn: undefined,
            }
          : { ...n, ranIn: undefined },
      ]),
    );
    return { ...view, seq: null, jobs, nodes, hud: EMPTY_HUD };
  });
}

/** Mark `done` nodes as `stale` immediately on a live parameter edit (confirmed by `validate`). */
export function markStale(nodeIds: readonly string[]): void {
  useRun.setState((view) => {
    let changed = false;
    const next: Record<string, NodeRun> = { ...view.nodes };
    for (const id of nodeIds) {
      const current = next[id];
      if (current !== undefined && current.state === "done") {
        next[id] = { ...current, state: "stale", marked: true };
        changed = true;
      }
    }
    return changed ? { ...view, nodes: next } : view;
  });
}

/** The blocks computed in this pipeline that `markStale` marked and `staleNodes` does not list. */
export function doubtfulMarks(
  { nodes }: RunView,
  pipelineId: string,
  staleNodes: readonly string[],
): string[] {
  return Object.entries(nodes)
    .filter(([id, n]) => n.marked === true && n.ranIn === pipelineId && !staleNodes.includes(id))
    .map(([id]) => id);
}

/**
 * Take back the marks of an edit that was undone; `staleNodes` is what the engine says about the
 * document on the canvas. During a run the engine gives live states instead of stale ones, so the
 * marks then wait for the answer after `run.finished`.
 */
export function clearUndoneMarks(pipelineId: string, staleNodes: readonly string[]): void {
  useRun.setState((view) => {
    const active = Object.values(view.jobs).some(
      (j) => j.status === "queued" || j.status === "running" || j.status === "cancelling",
    );
    if (active) return view;
    return doubtfulMarks(view, pipelineId, staleNodes).reduce(
      (next, id) => setNode(next, id, { state: "done" }),
      view,
    );
  });
}

async function resync(c: EngineConnection, projectId: string, runId: string): Promise<void> {
  const snapshot = await request(c, "get", "/api/v1/projects/{project_id}/runs/{run_id}", {
    path: { project_id: projectId, run_id: runId },
  });
  if (useProject.getState().project?.project_id === projectId) {
    useRun.setState((view) => applySnapshot(view, snapshot));
  }
}

interface CrashState {
  /** The block to name in the notice (plan_phase7.md §12.6). */
  crash: (EngineCrash & { pipelineId: string }) | null;
  /** `<pipeline id>/<node id>` of each block that stopped the engine twice: not run again. */
  lockedByCrash: Readonly<Record<string, true>>;
}

export const useCrashes = create<CrashState>()(() => ({ crash: null, lockedByCrash: {} }));

const nameOf = (node: PipelineNode): string =>
  node.data.label ??
  i18n.t(`blocks.${node.data.blockId}.title`, { defaultValue: node.data.blockId });

/**
 * True, and names the block, when a run of `targets` (none: every block) would compute a block
 * that is locked.
 */
export function refuseLockedRun(pipelineId: string, targets: readonly string[]): boolean {
  const { lockedByCrash } = useCrashes.getState();
  const { nodes, edges } = usePipeline.getState();
  // A run also computes what its targets are built from; a set visits what is added to it.
  const computed = new Set(targets.length > 0 ? targets : nodes.map((n) => n.id));
  for (const id of computed) {
    for (const edge of edges) if (edge.target === id) computed.add(edge.source);
  }
  const node = nodes.find((n) => computed.has(n.id) && lockedByCrash[`${pipelineId}/${n.id}`]);
  if (node === undefined) return false;
  useCrashes.setState({
    crash: {
      crashedNodeId: node.id,
      crashedBlockName: nameOf(node),
      crashCountForNode: 2,
      locked: true,
      pipelineId,
    },
  });
  return true;
}

/** The running block as the main process was last told, and the pipeline of the last one. */
let reported: string | null = null;
let reportedPipeline = "";

/** Tell the main process which block runs, so a crash of the engine is blamed on it. */
function reportActiveNode({ nodes, jobs, hud }: RunView): void {
  const running = (id: string): boolean => nodes[id]?.state === "running";
  const id =
    hud.activeNodeId !== null && running(hud.activeNodeId)
      ? hud.activeNodeId
      : (Object.keys(nodes).find(running) ?? null);
  if (id === reported) return;
  reported = id;
  let name: string | undefined;
  if (id !== null) {
    const { meta, nodes: blocks } = usePipeline.getState();
    reportedPipeline = jobs[hud.runId ?? ""]?.pipelineId || (meta?.pipeline_id ?? "");
    // Node ids repeat between pipelines: only the shown one can give its name.
    const block =
      meta?.pipeline_id === reportedPipeline ? blocks.find((n) => n.id === id) : undefined;
    name = block === undefined ? id : nameOf(block);
  }
  window.vibechem?.setActiveNode?.(id, name)?.catch((error: unknown) => {
    console.error("[events] running block not reported", error);
  });
}

/** An engine status message that may carry the block that was running when the engine ended. */
export function handleEngineCrash(status: unknown, crash?: unknown): void {
  if (typeof crash !== "object" || crash === null) return;
  const blamed = { ...(crash as EngineCrash), pipelineId: reportedPipeline };
  if (blamed.locked) {
    useCrashes.setState((s) => ({
      lockedByCrash: {
        ...s.lockedByCrash,
        [`${blamed.pipelineId}/${blamed.crashedNodeId}`]: true,
      },
    }));
  }
  // "Run again" needs an engine, so the notice waits until the restart is over.
  if (status !== "restarting") useCrashes.setState({ crash: blamed });
}

/** Listen to `/events` while the app runs; node states of the open project go to `useRun`. */
export function useEngineEvents(): void {
  const queries = useQueryClient();
  const generation = useEngineStatus((s) => s.generation); // a new engine has a new port
  useEffect(() => {
    const stopReporting = useRun.subscribe(reportActiveNode);
    const stopStatus = window.vibechem?.onEngineStatus?.(handleEngineCrash);
    return () => {
      stopReporting();
      stopStatus?.();
    };
  }, []);
  useEffect(() => {
    let socket: WebSocket | null = null;
    let closed = false;
    // Not in the store: `system.usage` comes every second and would wake every reader of it.
    let lastSeq: number | null = null;
    // A newly opened project starts with no run states (results are session-only).
    const unsubscribe = useProject.subscribe((s, before) => {
      if (s.project?.project_id !== before.project?.project_id) {
        useRun.setState({ nodes: {}, jobs: {}, hud: EMPTY_HUD });
      }
    });
    void getEngineConnection()
      .then((c) => {
        if (closed) return;
        const ws = new WebSocket(`ws://127.0.0.1:${String(c.port)}/api/v1/events`);
        socket = ws;
        ws.onopen = () => {
          ws.send(JSON.stringify({ type: "auth", token: c.token }));
        };
        ws.onmessage = (message) => {
          let event: EngineEvent | { type: "pong" };
          try {
            event = JSON.parse(String(message.data)) as typeof event;
          } catch (error) {
            console.error("[events] unreadable message", error);
            return;
          }
          if (!("seq" in event)) return;
          const last = lastSeq;
          lastSeq = event.seq;
          if (event.type === "system.usage") {
            useSystemUsage.setState({ usage: event.data });
            return;
          }
          const projectId = useProject.getState().project?.project_id;
          if (projectId === undefined) return;
          useRun.setState((view) => applyEvent(view, event, projectId));
          if (event.type === "run.started" && event.project_id === projectId) {
            void queries.invalidateQueries({ queryKey: ["runs", projectId] });
          }
          if (event.type === "run.finished" && event.project_id === projectId) {
            void queries.invalidateQueries({ queryKey: ["outputs"] }); // "data here" shapes
            void queries.invalidateQueries({ queryKey: ["runs", projectId] });
            void validate(); // stale nodes after the run
          }
          if (last !== null && event.seq !== last + 1 && event.run_id !== null) {
            resync(c, projectId, event.run_id).catch((error: unknown) => {
              console.error("[events] resync failed", error);
            });
          }
        };
        ws.onclose = (close) => {
          // A restarted engine has a new port: `generation` opens a new socket (engineStatus.ts).
          if (!closed) console.error("[events] connection closed", close.code);
        };
      })
      .catch((error: unknown) => {
        console.error("[events] no engine connection", error);
      });
    return () => {
      closed = true;
      unsubscribe();
      socket?.close();
    };
  }, [queries, generation]);
}
