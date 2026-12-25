// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/popoutLink.ts — keeps the pop-out windows (Data, Results, Block panel) and
// the main window in step (plan_phase7.md §8, §9; Stage 6.4).
//
// The main window alone owns the pipeline: it saves, runs and undoes. A pop-out window holds a copy
// of its stores, sent over a BroadcastChannel (same origin only), so every component works there
// unchanged; what the user edits in a pop-out goes back as a message and the main window applies it.
import type { QueryClient } from "@tanstack/react-query";
import type { Edge } from "@xyflow/react";
import { useEffect } from "react";

import { EngineRequestError, type PopoutKind, type Problem } from "@/api/client";
import {
  notifyDatasetsChanged,
  openChangeDataSource,
  useDatasetsVersion,
  useDataSourceChange,
} from "@/data/importData";
import { useDrawer } from "@/drawer/drawerState";
import { showNode } from "@/drawer/nodes";
import { downstreamNodeIds, sameValue } from "@/inspector/schema";
import { useLearn } from "@/learn/state";
import { type FigurePanel, useFigureComposer } from "@/plots/figureComposer";
import { useAppPrefs, type Prefs } from "@/settings/appSettings";
import { useEngineStatus } from "@/state/engineStatus";
import {
  type ExecGroup,
  type Group,
  type PipelineMeta,
  type PipelineNode,
  usePipeline,
} from "@/state/pipeline";
import { type Checked, flush, type Project, useProject } from "@/state/project";
import { type HudState, markStale, type NodeRun, useRun } from "@/state/run";

import { usePanel } from "./panelState";

const CHANNEL = "vibechem.popout";
/** A burst of changes (a drag, run events) is sent as one state, ms. */
const SEND_MS = 30;
/** How long a pop-out waits for the main window to save, ms. */
const FLUSH_MS = 5000;

/** What a pop-out window shows, from its address (main/popout.ts). */
export interface PopoutTarget {
  kind: PopoutKind;
  projectId: string;
  nodeId: string | null;
}

/** The pop-out of a page address, or `null` for the main window. */
export function popoutTarget(search: string): PopoutTarget | null {
  const query = new URLSearchParams(search);
  const kind = query.get("popout");
  const projectId = query.get("projectId");
  if ((kind !== "data" && kind !== "results" && kind !== "panel") || !projectId) return null;
  return { kind, projectId, nodeId: query.get("nodeId") };
}

/** The main window's stores, as far as a pop-out shows them. */
interface Shared {
  project: Project | null;
  checked: Checked | null;
  meta: PipelineMeta | null;
  nodes: PipelineNode[];
  edges: Edge[];
  groups: Group[];
  /** Executable groups (Best of / One of / All of) keep their members in a pop-out. */
  execGroups: ExecGroup[];
  runs: Readonly<Record<string, NodeRun>>;
  hud: HudState;
  /** Number format and appearance preferences of the app. */
  prefs: Prefs;
  /** The block of the Block panel. */
  panelNodeId: string | null;
  datasetsVersion: number;
  /** Counts engine restarts. */
  engine: number;
}

/** Blocks changed in a pop-out; the wires only when they changed too. */
interface Edit {
  type: "edit";
  seq: number;
  pipelineId: string | undefined;
  nodes: Pick<PipelineNode, "id" | "data">[];
  edges?: Edge[];
}

/** Why the main window could not save; an `Error` loses its class on the way over the channel. */
interface SaveFailure {
  message: string;
  /** Of an `EngineRequestError`. */
  status?: number;
  problem?: Problem | undefined;
}

type Message =
  | { type: "hello" }
  /** `ack`: the last `Edit.seq` this state holds. */
  | { type: "state"; ack: number; shared: Shared }
  | Edit
  | { type: "flush"; id: string }
  | { type: "flushed"; id: string; failure?: SaveFailure }
  | { type: "docs"; blockId: string }
  | { type: "change-source"; nodeId: string }
  | { type: "datasets-changed" }
  | { type: "focus-node"; nodeId: string }
  | { type: "add-figure-panel"; panel: FigurePanel }
  | { type: "open-figure-composer" };

function openChannel(): { post: (message: Message) => void; channel: BroadcastChannel } {
  const channel = new BroadcastChannel(CHANNEL);
  return {
    channel,
    post: (message) => {
      channel.postMessage(message);
    },
  };
}

function toFailure(cause: unknown): SaveFailure {
  if (cause instanceof EngineRequestError) {
    return { message: cause.message, status: cause.status, problem: cause.problem };
  }
  return { message: cause instanceof Error ? cause.message : String(cause) };
}
const toError = ({ message, status, problem }: SaveFailure): Error =>
  status === undefined ? new Error(message) : new EngineRequestError(status, problem);

// --- The main window ---------------------------------------------------------------------------

function shared(): Shared {
  const { project, checked } = useProject.getState();
  const { meta, nodes, edges, groups, execGroups } = usePipeline.getState();
  const { nodes: runs, hud } = useRun.getState();
  return {
    project,
    checked,
    meta,
    nodes,
    edges,
    groups,
    execGroups,
    runs,
    hud,
    prefs: useAppPrefs.getState(),
    panelNodeId: usePanel.getState().nodeId,
    datasetsVersion: useDatasetsVersion.getState().version,
    engine: useEngineStatus.getState().generation,
  };
}

const poppedOut = (): PopoutKind[] => [
  ...useDrawer.getState().poppedOut,
  ...(usePanel.getState().poppedOut ? (["panel"] as const) : []),
];

const setPoppedOut = (kind: PopoutKind, out: boolean): void => {
  if (kind === "panel") usePanel.getState().setPoppedOut(out);
  else if (out) useDrawer.getState().markPoppedOut(kind);
  else useDrawer.getState().returnPoppedOut(kind);
};

const report = (error: unknown): void => {
  console.error("[popout]", error);
};

/** Open the figure composer in the main window; the commands module loads lazily (import cycle). */
function openFigureComposer(): void {
  void import("@/state/commands").then(({ dispatchCommand }) => {
    dispatchCommand("file.export_figure");
  });
}

/** Show `kind` in a window of its own; the tab leaves the main window once it is open. */
export async function popOut(kind: PopoutKind, nodeId?: string): Promise<void> {
  const projectId = useProject.getState().project?.project_id;
  if (projectId === undefined || window.vibechem?.openPopout === undefined) return;
  try {
    await window.vibechem.openPopout(kind, { projectId, ...(nodeId && { nodeId }) });
    setPoppedOut(kind, true);
    if (kind === "panel") panelTarget = nodeId;
  } catch (error) {
    report(error);
  }
}

/** Close the window of `kind`; `popout:closed` then brings its tab back. */
export function closePopOut(kind: PopoutKind): void {
  window.vibechem?.closePopout?.(kind).catch(report);
}

/** The block the panel's window was opened with: the same address only brings it to the front. */
let panelTarget: string | undefined;

/** Open the Block panel on a block, where the panel is: on the canvas, or in its window. */
export function openBlockPanel(nodeId: string): void {
  usePanel.getState().openPanel(nodeId);
  if (usePanel.getState().poppedOut) void popOut("panel", panelTarget);
}

function applyEdit({ pipelineId, nodes, edges }: Edit): void {
  const now = usePipeline.getState();
  if (now.meta?.pipeline_id !== pipelineId) return; // another tab is shown by now
  const data = new Map(nodes.map((n) => [n.id, n.data]));
  const changed = now.nodes.filter((n) => {
    const next = data.get(n.id);
    return next !== undefined && !sameValue(next.params ?? {}, n.data.params ?? {});
  });
  usePipeline.setState({
    nodes: now.nodes.map((n) => ({ ...n, data: data.get(n.id) ?? n.data })),
    ...(edges === undefined ? {} : { edges }),
  });
  const wires = usePipeline.getState().edges;
  markStale(changed.flatMap((n) => downstreamNodeIds(n.id, wires)));
}

/** Serves the pop-out windows while the main window is open (once, in App). */
export function usePopoutHost(): void {
  useEffect(() => {
    if (window.vibechem?.openPopout === undefined) return;
    const { channel, post } = openChannel();
    let ack = 0;
    let sent: unknown[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;

    const send = (): void => {
      clearTimeout(timer);
      timer = undefined;
      const state = shared();
      sent = Object.values(state);
      post({ type: "state", ack, shared: state });
    };
    const changed = (): void => {
      if (timer !== undefined || poppedOut().length === 0) return;
      timer = setTimeout(() => {
        timer = undefined;
        // Most run events carry only machine load, which no pop-out shows.
        if (Object.values(shared()).some((part, i) => part !== sent[i])) send();
      }, SEND_MS);
    };

    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      switch (data.type) {
        case "hello":
          send();
          break;
        case "edit":
          applyEdit(data);
          ack = data.seq;
          send();
          break;
        case "flush":
          flush().then(
            () => {
              post({ type: "flushed", id: data.id });
            },
            (cause: unknown) => {
              report(cause);
              post({ type: "flushed", id: data.id, failure: toFailure(cause) });
            },
          );
          break;
        case "docs":
          useLearn.getState().openLearn(data.blockId);
          break;
        case "change-source":
          openChangeDataSource(data.nodeId);
          break;
        case "datasets-changed":
          notifyDatasetsChanged();
          break;
        case "focus-node":
          showNode(data.nodeId);
          break;
        case "add-figure-panel":
          useFigureComposer.getState().addPanel(data.panel);
          break;
        case "open-figure-composer":
          openFigureComposer();
          break;
      }
    };

    const stores: { subscribe: (listener: () => void) => () => void }[] = [
      useProject,
      usePipeline,
      useRun,
      usePanel,
      useDatasetsVersion,
      useEngineStatus,
      useAppPrefs,
    ];
    const stops = [
      ...stores.map((store) => store.subscribe(changed)),
      window.vibechem.onPopoutClosed?.((kind) => {
        setPoppedOut(kind, false);
      }),
      // A pop-out belongs to one project, and the panel's window to an open panel.
      useProject.subscribe((now, before) => {
        if (now.project?.project_id !== before.project?.project_id) {
          poppedOut().forEach(closePopOut);
        }
      }),
      usePanel.subscribe((now, before) => {
        if (before.open && !now.open && now.poppedOut) closePopOut("panel");
      }),
    ];
    return () => {
      clearTimeout(timer);
      for (const stop of stops) stop?.();
      channel.close();
    };
  }, []);
}

// --- A pop-out window --------------------------------------------------------------------------

export interface PopoutLink {
  /**
   * The main window saves the pipeline, so the engine knows what this window shows. Rejects when
   * the save fails or gets no answer.
   */
  flush: () => Promise<void>;
  openDocs: (blockId: string) => void;
  /** Select a block and centre the canvas on it in the main window. */
  focusNode: (nodeId: string) => void;
  /** Add a panel to the main window's Figure Composer. */
  addFigurePanel: (panel: FigurePanel) => void;
  openFigureComposer: () => void;
  close: () => void;
}

/** The connection of the pop-out window this script runs in, if any. */
let activeLink: PopoutLink | null = null;

/** Focus a block where the canvas is: here in the main window, or there from a pop-out. */
export function requestFocusNode(nodeId: string): void {
  if (activeLink !== null) activeLink.focusNode(nodeId);
  else showNode(nodeId);
}

/** Add a panel to the Figure Composer of the main window (or this one when it is the main window). */
export function requestAddFigurePanel(panel: FigurePanel): void {
  if (activeLink !== null) activeLink.addFigurePanel(panel);
  else useFigureComposer.getState().addPanel(panel);
}

/** Open the Figure Composer in the main window (or this one when it is the main window). */
export function requestOpenFigureComposer(): void {
  if (activeLink !== null) activeLink.openFigureComposer();
  else openFigureComposer();
}

/** Copies the main window's stores into this window's, and sends back what the user edits here. */
export function connectPopout(
  target: PopoutTarget,
  queries: QueryClient,
  onReady: () => void,
): PopoutLink {
  const { channel, post } = openChannel();
  const { kind } = target;
  let focus = target.nodeId;
  /** The last edit sent; `null` until the main window has answered. */
  let seq: number | null = null;
  let applying = false;
  let queued = false;
  let base = usePipeline.getState();
  const waiting = new Map<string, (failure?: SaveFailure) => void>();

  const apply = (ack: number, next: Shared): void => {
    if (next.project?.project_id !== target.projectId) return; // this window is about to close
    if (seq !== null && ack < seq) return; // older than an edit made here
    const before = { hud: useRun.getState().hud, engine: useEngineStatus.getState().generation };
    const chosen = next.nodes.filter((n) => n.selected === true);
    // Block ids start again in every pipeline: `nd_1` is another block there.
    const pipelineId = usePipeline.getState().meta?.pipeline_id;
    if (seq !== null && next.meta?.pipeline_id !== pipelineId) focus = null;
    if (kind === "panel") focus = next.panelNodeId ?? focus;
    else if (chosen.length === 1) focus = chosen[0]?.id ?? focus;

    applying = true;
    useProject.setState({ project: next.project, checked: next.checked });
    usePipeline.setState({
      meta: next.meta,
      nodes: next.nodes.map((n) => ({ ...n, selected: n.id === focus })),
      edges: next.edges,
      groups: next.groups,
      execGroups: next.execGroups ?? [],
    });
    useRun.setState({ nodes: next.runs, hud: next.hud });
    if (next.prefs !== undefined) useAppPrefs.setState(next.prefs);
    useDatasetsVersion.setState({ version: next.datasetsVersion });
    useEngineStatus.setState({ generation: next.engine });
    if (kind === "panel") usePanel.setState({ open: true, nodeId: focus });
    applying = false;
    base = usePipeline.getState();

    // The main window drops its cached engine answers at the same moments (state/run.ts).
    const ended = before.hud.kind === "running" && next.hud.kind !== "running";
    if (before.engine !== next.engine) void queries.invalidateQueries();
    else if (ended || before.hud.runId !== next.hud.runId) {
      void queries.invalidateQueries({ queryKey: ["outputs"] });
    }
    if (seq === null) {
      seq = ack;
      onReady();
    }
  };

  /** One message for one action, also when it changes the store more than once. */
  const sendEdit = (): void => {
    queued = false;
    if (seq === null) return;
    const now = usePipeline.getState();
    const old = new Map(base.nodes.map((n) => [n.id, n.data]));
    const nodes = now.nodes
      .filter((n) => old.get(n.id) !== n.data)
      .map(({ id, data }) => ({ id, data }));
    const rewired = now.edges !== base.edges;
    base = now;
    if (nodes.length === 0 && !rewired) return;
    seq += 1;
    post({
      type: "edit",
      seq,
      pipelineId: now.meta?.pipeline_id,
      nodes,
      ...(rewired ? { edges: now.edges } : {}),
    });
  };

  channel.onmessage = ({ data }: MessageEvent<Message>) => {
    if (data.type === "state") apply(data.ack, data.shared);
    else if (data.type === "flushed") waiting.get(data.id)?.(data.failure);
  };
  const stops = [
    usePipeline.subscribe(() => {
      if (applying || queued) return;
      queued = true;
      queueMicrotask(sendEdit);
    }),
    useDatasetsVersion.subscribe(() => {
      if (!applying) post({ type: "datasets-changed" });
    }),
    // Its dialog is in the main window.
    useDataSourceChange.subscribe(({ nodeId }) => {
      if (nodeId !== null) post({ type: "change-source", nodeId });
    }),
  ];
  post({ type: "hello" });

  const link: PopoutLink = {
    flush: () =>
      new Promise((resolve, reject) => {
        const id = crypto.randomUUID();
        const done = (failure?: SaveFailure): void => {
          clearTimeout(timer);
          waiting.delete(id);
          if (failure === undefined) resolve();
          else reject(toError(failure));
        };
        const timer = setTimeout(() => {
          done({ message: "the main window did not answer in time" });
        }, FLUSH_MS);
        waiting.set(id, done);
        post({ type: "flush", id });
      }),
    openDocs: (blockId) => {
      post({ type: "docs", blockId });
    },
    focusNode: (nodeId) => {
      post({ type: "focus-node", nodeId });
    },
    addFigurePanel: (panel) => {
      post({ type: "add-figure-panel", panel });
    },
    openFigureComposer: () => {
      post({ type: "open-figure-composer" });
    },
    close: () => {
      for (const stop of stops) stop();
      if (activeLink === link) activeLink = null;
      channel.close();
    },
  };
  activeLink = link;
  return link;
}
