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

import { useProject, validate } from "./project";

export interface NodeRun {
  state: RunState;
  /** Share of the node's tasks done while it runs, 0–1. */
  progress?: number;
  /** A warning to verify since the last run started ("check this result", display only). */
  warning: boolean;
  /** The node reached `done` this session, so it holds results (they are session-only, §2.6). */
  stored: boolean;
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
}

export interface RunView {
  /** `seq` of the last event seen; `null` before the first. */
  seq: number | null;
  nodes: Readonly<Record<string, NodeRun>>;
  jobs: Readonly<Record<string, JobRun>>;
}

export const EMPTY: RunView = { seq: null, nodes: {}, jobs: {} };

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
  };
}

function setJob(view: RunView, runId: string, change: Partial<JobRun>): RunView {
  const prev = view.jobs[runId] ?? emptyJob(runId);
  return { ...view, jobs: { ...view.jobs, [runId]: { ...prev, ...change } } };
}

function setNode(view: RunView, id: string, change: Partial<NodeRun>): RunView {
  const node = { ...(view.nodes[id] ?? IDLE), ...change };
  if (change.state !== undefined && change.state !== "running") node.progress = undefined;
  if (node.state === "done") node.stored = true;
  return { ...view, nodes: { ...view.nodes, [id]: node } };
}

/** The view after one event; events of other projects only advance `seq`. */
export function applyEvent(view: RunView, event: EngineEvent, projectId: string): RunView {
  const next = { ...view, seq: event.seq };
  if (event.project_id !== projectId) return next;
  switch (event.type) {
    case "run.started": {
      const cleared: RunView = {
        ...next,
        nodes: Object.fromEntries(
          Object.entries(next.nodes).map(([id, n]) => [id, { ...n, warning: false }]),
        ),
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
      });
    }
    case "run.progress": {
      if (event.run_id === null) return next;
      const prev = next.jobs[event.run_id];
      return setJob(next, event.run_id, {
        status: prev?.status === "cancelling" ? "cancelling" : "running",
        doneTasks: event.data.done_tasks,
        totalTasks: event.data.total_tasks,
        etaS: event.data.eta_s,
      });
    }
    case "run.finished": {
      if (event.run_id === null) return next;
      const prev = next.jobs[event.run_id];
      const total = prev?.totalTasks ?? 0;
      return setJob(next, event.run_id, {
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
      });
    }
    case "node.state":
      return setNode(next, event.data.node_id, { state: event.data.state });
    case "node.progress": {
      const { node_id, done, total } = event.data;
      return setNode(next, node_id, { progress: total > 0 ? done / total : 0 });
    }
    case "log": {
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
    });
  }
  for (const n of snapshot.nodes) {
    next = setNode(next, n.node_id, { state: n.state });
    if (n.progress != null && n.state === "running") {
      next = setNode(next, n.node_id, {
        progress: n.progress.total > 0 ? n.progress.done / n.progress.total : 0,
      });
    }
  }
  return next;
}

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

/** Mark `done` nodes as `stale` immediately on a live parameter edit (confirmed by `validate`). */
export function markStale(nodeIds: readonly string[]): void {
  useRun.setState((view) => {
    let changed = false;
    const next: Record<string, NodeRun> = { ...view.nodes };
    for (const id of nodeIds) {
      const current = next[id];
      if (current !== undefined && current.state === "done") {
        next[id] = { ...current, state: "stale" };
        changed = true;
      }
    }
    return changed ? { ...view, nodes: next } : view;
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

/** Listen to `/events` while the app runs; node states of the open project go to `useRun`. */
export function useEngineEvents(): void {
  const queries = useQueryClient();
  useEffect(() => {
    let socket: WebSocket | null = null;
    let closed = false;
    // A newly opened project starts with no run states (results are session-only).
    const unsubscribe = useProject.subscribe((s, before) => {
      if (s.project?.project_id !== before.project?.project_id) {
        useRun.setState({ nodes: {}, jobs: {} });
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
          const projectId = useProject.getState().project?.project_id;
          const last = useRun.getState().seq;
          if (projectId === undefined) {
            useRun.setState({ seq: event.seq });
            return;
          }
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
          // shortcut: no reconnect; engine restart handling is T4.11.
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
  }, [queries]);
}
