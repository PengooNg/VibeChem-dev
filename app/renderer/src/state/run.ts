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

export interface RunView {
  /** `seq` of the last event seen; `null` before the first. */
  seq: number | null;
  nodes: Readonly<Record<string, NodeRun>>;
}

export const EMPTY: RunView = { seq: null, nodes: {} };

const IDLE: NodeRun = { state: "idle", warning: false, stored: false };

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
    case "run.started":
      return {
        ...next,
        nodes: Object.fromEntries(
          Object.entries(next.nodes).map(([id, n]) => [id, { ...n, warning: false }]),
        ),
      };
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

/** Node states and progress of a run snapshot (after missed events). */
export function applySnapshot(
  view: RunView,
  snapshot: Pick<Schemas["RunSnapshot"], "nodes" | "last_seq">,
): RunView {
  let next: RunView = { ...view, seq: snapshot.last_seq ?? view.seq };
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
      if (s.project?.project_id !== before.project?.project_id) useRun.setState({ nodes: {} });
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
          if (event.type === "run.finished" && event.project_id === projectId) {
            void queries.invalidateQueries({ queryKey: ["outputs"] }); // "data here" shapes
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
