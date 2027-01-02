// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/popoutLink.ts — keeps the pop-out windows (Data, Results, Block panel, the
// live preview of a block) and the main window in step (plan_phase7.md §8, §9; Stage 6.4).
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
import { type PopoutFocusTarget, useViewState, type ViewStateEntry } from "@/state/viewState";

import { type PanelDraft, usePanel } from "./panelState";

const CHANNEL = "vibechem.popout";
/** A burst of changes (a drag, run events) is sent as one state, ms. */
const SEND_MS = 30;
/** How long a pop-out waits for the main window to save, ms. */
const FLUSH_MS = 5000;

const KINDS: readonly string[] = ["data", "results", "panel", "preview"] satisfies PopoutKind[];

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
  if (kind === null || !KINDS.includes(kind) || !projectId) return null;
  return { kind: kind as PopoutKind, projectId, nodeId: query.get("nodeId") };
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
  /** The value under a moving slider of the Block panel, which the live preview follows. */
  panelDraft: PanelDraft | null;
  datasetsVersion: number;
  /** Counts engine restarts. */
  engine: number;
}

/** Blocks changed or added in a pop-out; the wires only when they changed too. */
interface Edit {
  type: "edit";
  seq: number;
  pipelineId: string | undefined;
  nodes: (Pick<PipelineNode, "id" | "data"> & Partial<Omit<PipelineNode, "id" | "data">>)[];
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
  /** Persistent UI view state mirrored bidirectionally across main and pop-out windows. */
  | { type: "view"; views: Readonly<Record<string, ViewStateEntry>>; replace?: boolean }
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
  | { type: "open-figure-composer" }
  | { type: "dock-back"; kind: PopoutKind; nodeId?: string | null };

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
    panelDraft: usePanel.getState().draft,
    datasetsVersion: useDatasetsVersion.getState().version,
    engine: useEngineStatus.getState().generation,
  };
}

const poppedOut = (): PopoutKind[] => [
  ...useDrawer.getState().poppedOut,
  ...(usePanel.getState().poppedOut ? (["panel"] as const) : []),
  ...(usePanel.getState().previewNodeId !== null ? (["preview"] as const) : []),
];

/** `nodeId`: the block a live preview belongs to. */
const setPoppedOut = (kind: PopoutKind, out: boolean, nodeId?: string): void => {
  if (kind === "panel") usePanel.getState().setPoppedOut(out);
  else if (kind === "preview") usePanel.setState({ previewNodeId: out ? (nodeId ?? null) : null });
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

export const popoutFocusKey = (kind: PopoutKind): string => `popout:focus:${kind}`;

/** Show `kind` in a window of its own; the tab leaves the main window once it is open. */
export async function popOut(
  kind: PopoutKind,
  nodeId?: string,
  focus?: PopoutFocusTarget,
): Promise<void> {
  const projectId = useProject.getState().project?.project_id;
  if (projectId === undefined || window.vibechem?.openPopout === undefined) return;
  if (focus !== undefined) {
    useViewState.getState().setView(popoutFocusKey(kind), {
      elementKey: focus.elementKey,
      ...(focus.title === undefined ? {} : { title: focus.title }),
    });
  } else {
    useViewState.getState().clearView(popoutFocusKey(kind));
  }
  try {
    await window.vibechem.openPopout(kind, { projectId, ...(nodeId && { nodeId }) });
    setPoppedOut(kind, true, nodeId);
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
  const existingIds = new Set(now.nodes.map((n) => n.id));
  const data = new Map(nodes.map((n) => [n.id, n.data]));
  const added: PipelineNode[] = nodes
    .filter((n) => !existingIds.has(n.id))
    .map((n) => ({
      type: "library",
      position: { x: 0, y: 0 },
      ...n,
    }));
  const changed = now.nodes.filter((n) => {
    const next = data.get(n.id);
    return next !== undefined && !sameValue(next.params ?? {}, n.data.params ?? {});
  });
  usePipeline.setState({
    nodes: [...now.nodes.map((n) => ({ ...n, data: data.get(n.id) ?? n.data })), ...added],
    ...(edges === undefined ? {} : { edges }),
  });
  const wires = usePipeline.getState().edges;
  markStale([
    ...changed.flatMap((n) => downstreamNodeIds(n.id, wires)),
    ...added.flatMap((n) => downstreamNodeIds(n.id, wires)),
  ]);
}

function diffViews(
  now: Readonly<Record<string, ViewStateEntry>>,
  before: Readonly<Record<string, ViewStateEntry>>,
): Record<string, ViewStateEntry> | null {
  const diff: Record<string, ViewStateEntry> = {};
  let hasDiff = false;
  for (const [key, value] of Object.entries(now)) {
    if (before[key] !== value) {
      diff[key] = value;
      hasDiff = true;
    }
  }
  return hasDiff ? diff : null;
}

/** Serves the pop-out windows while the main window is open (once, in App). */
export function usePopoutHost(): void {
  useEffect(() => {
    if (window.vibechem?.openPopout === undefined) return;
    const { channel, post } = openChannel();
    let ack = 0;
    let sent: unknown[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let applyingView = false;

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
          // Send full view map BEFORE initial state so pop-out mounts with zero reset.
          post({ type: "view", views: useViewState.getState().views, replace: true });
          send();
          break;
        case "view":
          applyingView = true;
          if (data.replace === true) useViewState.getState().replaceViews(data.views);
          else useViewState.getState().mergeViews(data.views);
          applyingView = false;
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
        case "dock-back":
          useViewState.getState().clearView(popoutFocusKey(data.kind));
          if (data.kind === "panel") {
            usePanel.getState().setPoppedOut(false);
            const targetId = data.nodeId ?? usePanel.getState().nodeId;
            if (targetId !== null) usePanel.getState().openPanel(targetId);
          } else if (data.kind === "preview") {
            const targetId = data.nodeId ?? usePanel.getState().previewNodeId;
            setPoppedOut("preview", false);
            if (targetId !== null) usePanel.getState().openPanel(targetId);
          } else {
            useDrawer.getState().returnPoppedOut(data.kind);
            useDrawer.getState().openTab(data.kind);
          }
          closePopOut(data.kind);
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
      useViewState.subscribe((now, before) => {
        if (applyingView || poppedOut().length === 0 || now.views === before.views) return;
        const diff = diffViews(now.views, before.views);
        if (diff !== null) post({ type: "view", views: diff });
      }),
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
      // A live preview stays with its block: gone with it, or with its pipeline (ids start again there).
      usePipeline.subscribe((now, before) => {
        const { previewNodeId } = usePanel.getState();
        if (previewNodeId === null) return;
        const same = now.meta?.pipeline_id === before.meta?.pipeline_id;
        if (same && now.nodes.some((n) => n.id === previewNodeId)) return;
        setPoppedOut("preview", false);
        closePopOut("preview");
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
  /** Return this tab/panel to the main window with all state preserved, then close this window. */
  dockBack: () => void;
  close: () => void;
}

/** The connection of the pop-out window this script runs in, if any. */
let activeLink: PopoutLink | null = null;

/** Whether this script is running inside a pop-out window. */
export function isPopoutWindow(): boolean {
  return activeLink !== null || popoutTarget(window.location.search) !== null;
}

/** Return the active pop-out window to the main window (no-op in the main window). */
export function requestDockBack(): void {
  activeLink?.dockBack();
}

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
  let applyingView = false;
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
    else if (kind !== "preview" && chosen.length === 1) focus = chosen[0]?.id ?? focus;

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
    if (kind === "preview") usePanel.setState({ nodeId: focus, draft: next.panelDraft });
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
      .filter((n) => !old.has(n.id) || old.get(n.id) !== n.data)
      .map((n) => (old.has(n.id) ? { id: n.id, data: n.data } : n));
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
    else if (data.type === "view") {
      applyingView = true;
      if (data.replace === true) useViewState.getState().replaceViews(data.views);
      else useViewState.getState().mergeViews(data.views);
      applyingView = false;
    } else if (data.type === "flushed") waiting.get(data.id)?.(data.failure);
  };
  const stops = [
    usePipeline.subscribe(() => {
      if (applying || queued) return;
      queued = true;
      queueMicrotask(sendEdit);
    }),
    useViewState.subscribe((now, before) => {
      if (applyingView || now.views === before.views) return;
      const diff = diffViews(now.views, before.views);
      if (diff !== null) post({ type: "view", views: diff });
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
    dockBack: () => {
      post({ type: "dock-back", kind, nodeId: focus });
      window.close();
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
