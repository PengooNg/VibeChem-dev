// SPDX-License-Identifier: GPL-3.0-or-later
// Pop-out windows: what the main window sends, applies and closes, and what a pop-out copies and sends
// back. One end is real, the other a bare BroadcastChannel (both ends would share the stores).
import "@/i18n";

import { QueryClient } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError, type PopoutKind } from "@/api/client";
import { useDrawer } from "@/drawer/drawerState";
import { useLearn } from "@/learn/state";
import { useFigureComposer } from "@/plots/figureComposer";
import { registerCommandHandler } from "@/state/commands";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY_HUD, useRun } from "@/state/run";
import { useAppPrefs } from "@/settings/appSettings";
import { useViewState } from "@/state/viewState";

import { usePanel } from "./panelState";
import {
  closePopOut,
  connectPopout,
  openBlockPanel,
  popOut,
  type PopoutLink,
  popoutTarget,
  usePopoutHost,
} from "./popoutLink";

const flush = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/state/project", async (original) => ({
  ...(await original<typeof import("@/state/project")>()),
  flush,
}));

interface Received {
  type: string;
  ack?: number;
  seq?: number;
  nodes?: { id: string; data: { params?: Record<string, unknown> } }[];
  shared?: { nodes: PipelineNode[]; panelNodeId: string | null };
  [key: string]: unknown;
}
const node = (id: string, blockId: string, selected = false): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  selected,
  data: { blockId, params: {} },
});
const project = { project_id: "prj_1" } as never;
const meta = { pipeline_id: "ppl_1" } as never;

let peer: BroadcastChannel;
let received: Received[];
const states = () => received.filter((m) => m.type === "state");
const params = (id: string) => usePipeline.getState().nodes.find((n) => n.id === id)?.data.params;

beforeEach(() => {
  received = [];
  peer = new BroadcastChannel("vibechem.popout");
  peer.onmessage = ({ data }: MessageEvent<Received>) => {
    received.push(data);
  };
  useProject.setState({ project, checked: null });
  usePipeline.setState({
    meta,
    nodes: [node("nd_1", "preprocess.snv", true), node("nd_2", "model.pls")],
    edges: [{ id: "eg_1", source: "nd_1", target: "nd_2" }],
    groups: [],
  });
});
afterEach(() => {
  cleanup();
  peer.close();
  delete window.vibechem;
  useDrawer.setState(useDrawer.getInitialState(), true);
  usePanel.setState({
    open: false,
    nodeId: null,
    poppedOut: false,
    previewNodeId: null,
    draft: null,
  });
  usePipeline.setState({ meta: null, nodes: [], edges: [], groups: [] });
  useProject.setState({ project: null, checked: null });
  useRun.setState({ nodes: {}, hud: EMPTY_HUD });
  useLearn.getState().reset();
  useViewState.getState().reset();
  useAppPrefs.setState({ decimal_sign: "point", sig_figs: 4 });
  flush.mockClear();
});

describe("popoutTarget", () => {
  it("reads the address of a pop-out, and nothing else", () => {
    expect(popoutTarget("?popout=panel&projectId=prj_1&nodeId=nd_2")).toEqual({
      kind: "panel",
      projectId: "prj_1",
      nodeId: "nd_2",
    });
    expect(popoutTarget("?popout=data&projectId=prj_1")?.nodeId).toBeNull();
    expect(popoutTarget("?popout=preview&projectId=prj_1&nodeId=nd_2")?.kind).toBe("preview");
    for (const search of ["", "?lng=ja", "?popout=data", "?popout=jobs&projectId=prj_1"]) {
      expect(popoutTarget(search)).toBeNull();
    }
  });
});

describe("the main window", () => {
  let closed: (kind: PopoutKind) => void;
  const openPopout = vi.fn(() => Promise.resolve());
  const closePopout = vi.fn((kind: PopoutKind) => {
    closed(kind);
    return Promise.resolve();
  });
  beforeEach(() => {
    openPopout.mockClear();
    closePopout.mockClear();
    window.vibechem = {
      openPopout,
      closePopout,
      onPopoutClosed: (listener: (kind: PopoutKind) => void) => {
        closed = listener;
        return () => undefined;
      },
    } as unknown as NonNullable<Window["vibechem"]>;
    renderHook(() => {
      usePopoutHost();
    });
  });

  it("moves a tab to its window and takes it back when the window closes", async () => {
    await popOut("results", "nd_1");
    expect(openPopout).toHaveBeenCalledWith("results", { projectId: "prj_1", nodeId: "nd_1" });
    expect(useDrawer.getState().poppedOut).toEqual(["results"]);
    closed("results"); // the user pressed the window's own X
    expect(useDrawer.getState().poppedOut).toEqual([]);
  });

  it("keeps the tab when the window does not open", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    openPopout.mockRejectedValueOnce(new Error("no"));
    await popOut("data");
    expect(useDrawer.getState().poppedOut).toEqual([]);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("shows the panel's window again for the next block, at its first address", async () => {
    openBlockPanel("nd_1");
    await popOut("panel", "nd_1");
    expect(usePanel.getState()).toMatchObject({ open: true, poppedOut: true });
    openBlockPanel("nd_2");
    expect(usePanel.getState().nodeId).toBe("nd_2"); // sent to the window as state
    expect(openPopout).toHaveBeenLastCalledWith("panel", { projectId: "prj_1", nodeId: "nd_1" });
    closed("panel");
    expect(usePanel.getState()).toMatchObject({ open: true, nodeId: "nd_2", poppedOut: false });
  });

  it("closes the windows when the project or the panel closes", async () => {
    openBlockPanel("nd_1");
    await popOut("panel", "nd_1");
    await popOut("data");
    usePanel.getState().closePanel();
    expect(closePopout.mock.calls).toEqual([["panel"]]);
    expect(usePanel.getState()).toMatchObject({ open: false, poppedOut: false });
    useProject.setState({ project: null });
    expect(closePopout.mock.calls).toEqual([["panel"], ["data"]]);
  });

  it("answers a new window, and then sends every change once", async () => {
    peer.postMessage({ type: "hello" });
    await waitFor(() => {
      expect(states()).toHaveLength(1);
    });
    usePipeline.getState().setParam("nd_1", "ddof", 0);
    await new Promise((r) => setTimeout(r, 60));
    expect(states()).toHaveLength(1); // no window is out: nobody listens
    await popOut("data");
    usePipeline.getState().setParam("nd_1", "ddof", 1);
    usePipeline.getState().setParam("nd_2", "n_components", 3);
    await waitFor(() => {
      expect(states()).toHaveLength(2);
    });
    expect(states()[1]?.shared?.nodes[1]?.data.params).toEqual({ n_components: 3 });
    useRun.setState({ seq: 7 }); // machine load
    await new Promise((r) => setTimeout(r, 60));
    expect(states()).toHaveLength(2);
  });

  it("applies an edit as its own, and marks what follows as out of date", async () => {
    useRun.setState({
      nodes: {
        nd_1: { state: "done", warning: false, stored: true },
        nd_2: { state: "done", warning: false, stored: true },
      },
    });
    const edit = {
      type: "edit",
      seq: 1,
      pipelineId: "ppl_1",
      nodes: [{ id: "nd_1", data: { blockId: "preprocess.snv", params: { ddof: 0 } } }],
    };
    peer.postMessage(edit);
    await waitFor(() => {
      expect(states()[0]?.ack).toBe(1);
    });
    expect(params("nd_1")).toEqual({ ddof: 0 });
    expect(Object.values(useRun.getState().nodes).map((n) => n.state)).toEqual(["stale", "stale"]);
    usePipeline.temporal.getState().undo();
    expect(params("nd_1")).toEqual({});

    peer.postMessage({ ...edit, seq: 2, pipelineId: "ppl_other" }); // the tab changed meanwhile
    await waitFor(() => {
      expect(states()[1]?.ack).toBe(2);
    });
    expect(params("nd_1")).toEqual({});
  });

  it("accepts newly added nodes in applyEdit (e.g. Duplicate model / Wire into one)", async () => {
    const added = node("nd_3", "model.pls");
    peer.postMessage({
      type: "edit",
      seq: 1,
      pipelineId: "ppl_1",
      nodes: [added],
      edges: [
        { id: "eg_1", source: "nd_1", target: "nd_2" },
        { id: "eg_2", source: "nd_1", target: "nd_3" },
      ],
    });
    await waitFor(() => {
      expect(usePipeline.getState().nodes.map((n) => n.id)).toEqual(["nd_1", "nd_2", "nd_3"]);
    });
    expect(usePipeline.getState().edges).toHaveLength(2);
  });

  it("mirrors viewState bidirectionally and sends views before initial state on hello", async () => {
    useViewState.getState().setView("data:prj_1", { filter: "honey", sort: "size" });
    peer.postMessage({ type: "hello" });
    await waitFor(() => {
      expect(received.length).toBeGreaterThanOrEqual(2);
    });
    expect(received[0]).toEqual({
      type: "view",
      views: { "data:prj_1": { filter: "honey", sort: "size" } },
      replace: true,
    });
    expect(received[1]?.type).toBe("state");

    // Pop-out sends a view update back to main window.
    peer.postMessage({
      type: "view",
      views: { "viewer:rk_1": { showMeanSd: true, showPeaks: true } },
    });
    await waitFor(() => {
      expect(useViewState.getState().views["viewer:rk_1"]).toEqual({
        showMeanSd: true,
        showPeaks: true,
      });
    });

    // Main window sends a view update out while popped out.
    await popOut("data");
    useViewState.getState().setView("data:prj_1", { filter: "apple" });
    await waitFor(() => {
      expect(received).toContainEqual({
        type: "view",
        views: { "data:prj_1": { filter: "apple", sort: "size" } },
      });
    });
  });

  it("re-opens drawer tab on dock-back", async () => {
    await popOut("results", "nd_1");
    useDrawer.getState().close();
    peer.postMessage({ type: "dock-back", kind: "results", nodeId: "nd_1" });
    await waitFor(() => {
      expect(useDrawer.getState()).toMatchObject({ open: true, tab: "results", poppedOut: [] });
    });
  });

  it("moves the live preview of one block to its window, and back to its panel", async () => {
    openBlockPanel("nd_1");
    await popOut("preview", "nd_1");
    expect(openPopout).toHaveBeenCalledWith("preview", { projectId: "prj_1", nodeId: "nd_1" });
    expect(usePanel.getState()).toMatchObject({
      open: true,
      poppedOut: false,
      previewNodeId: "nd_1",
    });
    // It follows a slider on its way, not only what is saved.
    const draft = { nodeId: "nd_1", paramId: "ddof", value: 1 };
    usePanel.setState({ draft });
    await waitFor(() => {
      expect(states().at(-1)?.shared).toMatchObject({ panelDraft: draft });
    });
    usePanel.getState().closePanel(); // the preview stays
    expect(closePopout).not.toHaveBeenCalled();
    peer.postMessage({ type: "dock-back", kind: "preview", nodeId: "nd_1" });
    await waitFor(() => {
      expect(closePopout.mock.calls).toEqual([["preview"]]);
    });
    expect(usePanel.getState()).toMatchObject({ open: true, nodeId: "nd_1", previewNodeId: null });
  });

  it("closes the live preview with its block, its pipeline or its window", async () => {
    await popOut("preview", "nd_1");
    usePipeline.getState().setParam("nd_1", "ddof", 1);
    expect(closePopout).not.toHaveBeenCalled();
    usePipeline.setState((s) => ({ nodes: s.nodes.filter((n) => n.id !== "nd_1") }));
    expect(closePopout).toHaveBeenCalledOnce();
    await popOut("preview", "nd_2");
    usePipeline.setState({ meta: { pipeline_id: "ppl_2" } as never }); // its nd_2 is another block
    expect(closePopout).toHaveBeenCalledTimes(2);
    expect(usePanel.getState().previewNodeId).toBeNull();
    await popOut("preview", "nd_2");
    closed("preview");
    expect(usePanel.getState().previewNodeId).toBeNull();
  });

  it("saves and opens the docs for a pop-out", async () => {
    peer.postMessage({ type: "flush", id: "a" });
    peer.postMessage({ type: "docs", blockId: "preprocess.snv" });
    await waitFor(() => {
      expect(received).toContainEqual({ type: "flushed", id: "a" });
      expect(useLearn.getState().blockId).toBe("preprocess.snv");
    });
    expect(flush).toHaveBeenCalledOnce();
  });

  it("tells a pop-out that the save failed, and why", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const problem = { code: "PIPELINE_REVISION_CONFLICT" } as never;
    flush.mockRejectedValueOnce(new EngineRequestError(409, problem));
    peer.postMessage({ type: "flush", id: "a" });
    await waitFor(() => {
      expect(received).toHaveLength(1);
    });
    expect(received[0]).toMatchObject({
      type: "flushed",
      id: "a",
      failure: { status: 409, problem: { code: "PIPELINE_REVISION_CONFLICT" } },
    });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("focuses a node and adds a figure panel on the main canvas", async () => {
    peer.postMessage({ type: "focus-node", nodeId: "nd_2" });
    await waitFor(() => {
      expect(usePipeline.getState().nodes.find((n) => n.id === "nd_2")?.selected).toBe(true);
    });
    const panel = {
      id: "p1",
      kind: "line" as const,
      series: [{ x: [0, 1], y: [0, 1] }],
      invert_x: false,
    };
    peer.postMessage({ type: "add-figure-panel", panel });
    await waitFor(() => {
      expect(useFigureComposer.getState().panels).toEqual([panel]);
    });
    const opened = vi.fn();
    const stop = registerCommandHandler("file.export_figure", opened);
    peer.postMessage({ type: "open-figure-composer" });
    await waitFor(() => {
      expect(opened).toHaveBeenCalled();
    });
    stop();
    useFigureComposer.getState().reset();
  });
});

describe("a pop-out window", () => {
  const queries = new QueryClient();
  const onReady = vi.fn();
  let link: PopoutLink;
  const connect = (search: string) => {
    const target = popoutTarget(search);
    if (target === null) throw new Error("bad address");
    usePipeline.setState({ meta: null, nodes: [], edges: [] });
    useProject.setState({ project: null });
    link = connectPopout(target, queries, onReady);
  };
  const state = (ack: number, change: object = {}) => {
    peer.postMessage({
      type: "state",
      ack,
      shared: {
        project,
        checked: null,
        meta,
        nodes: [node("nd_1", "preprocess.snv", true), node("nd_2", "model.pls")],
        edges: [],
        groups: [],
        execGroups: [],
        runs: {},
        hud: EMPTY_HUD,
        prefs: useAppPrefs.getState(),
        panelNodeId: null,
        datasetsVersion: 0,
        engine: 0,
        ...change,
      },
    });
  };
  const selected = () =>
    usePipeline
      .getState()
      .nodes.filter((n) => n.selected)
      .map((n) => n.id);
  beforeEach(() => {
    onReady.mockClear();
  });
  afterEach(() => {
    link.close();
  });

  it("asks for the state, then shows the selected block and keeps it when none is", async () => {
    connect("?popout=results&projectId=prj_1&nodeId=nd_2");
    await waitFor(() => {
      expect(received).toEqual([{ type: "hello" }]);
    });
    state(0, { project: { project_id: "prj_other" } });
    state(0);
    await waitFor(() => {
      expect(selected()).toEqual(["nd_1"]);
    });
    expect(onReady).toHaveBeenCalledOnce();
    state(0, { nodes: [node("nd_1", "preprocess.snv"), node("nd_2", "model.pls")], edges: [{}] });
    await waitFor(() => {
      expect(usePipeline.getState().edges).toHaveLength(1);
    });
    expect(selected()).toEqual(["nd_1"]);
    expect(received).toHaveLength(1); // a copied state is not an edit
  });

  it("keeps executable groups and preferences in step with the main window", async () => {
    connect("?popout=results&projectId=prj_1&nodeId=nd_2");
    const group = {
      group_id: "eg_1",
      kind: "best_of" as const,
      members: ["nd_1", "nd_2"],
    };
    state(0, {
      execGroups: [group],
      prefs: { ...useAppPrefs.getState(), decimal_sign: "comma", sig_figs: 6 },
    });
    await waitFor(() => {
      expect(usePipeline.getState().execGroups).toEqual([group]);
      expect(useAppPrefs.getState().decimal_sign).toBe("comma");
      expect(useAppPrefs.getState().sig_figs).toBe(6);
    });
  });

  it("focuses a node and adds a figure panel in the main window from a pop-out", async () => {
    connect("?popout=results&projectId=prj_1&nodeId=nd_2");
    link.focusNode("nd_1");
    const panel = {
      id: "p1",
      kind: "line" as const,
      series: [{ x: [0, 1], y: [0, 1] }],
      invert_x: false,
    };
    link.addFigurePanel(panel);
    link.openFigureComposer();
    await waitFor(() => {
      expect(received).toContainEqual({ type: "focus-node", nodeId: "nd_1" });
      expect(received).toContainEqual({ type: "add-figure-panel", panel });
      expect(received).toContainEqual({ type: "open-figure-composer" });
    });
  });

  it("follows the panel's block, sends edits, and ignores a state older than them", async () => {
    connect("?popout=panel&projectId=prj_1&nodeId=nd_1");
    state(4, { panelNodeId: "nd_2" });
    await waitFor(() => {
      expect(usePanel.getState()).toMatchObject({ open: true, nodeId: "nd_2" });
    });
    usePipeline.getState().setParam("nd_2", "n_components", 3);
    usePipeline.getState().setNote("nd_2", "why 3");
    await waitFor(() => {
      expect(received.at(-1)?.type).toBe("edit");
    });
    expect(received.filter((m) => m.type === "edit")).toEqual([
      {
        type: "edit",
        seq: 5,
        pipelineId: "ppl_1",
        nodes: [
          {
            id: "nd_2",
            data: { blockId: "model.pls", params: { n_components: 3 }, notes: "why 3" },
          },
        ],
      },
    ]);
    state(4, { panelNodeId: "nd_2" });
    state(5, { panelNodeId: "nd_1", nodes: [node("nd_1", "preprocess.snv")] });
    await waitFor(() => {
      expect(usePanel.getState().nodeId).toBe("nd_1");
    });
    expect(params("nd_2")).toBeUndefined();
  });

  it("keeps a live preview on its block, whatever is chosen or open in the main window", async () => {
    connect("?popout=preview&projectId=prj_1&nodeId=nd_2");
    const panelDraft = { nodeId: "nd_2", paramId: "n_components", value: 4 };
    state(0, { panelNodeId: "nd_1", panelDraft });
    await waitFor(() => {
      expect(usePanel.getState()).toMatchObject({ nodeId: "nd_2", draft: panelDraft });
    });
  });

  it("refreshes stored results after a run, and waits for the main window to save", async () => {
    connect("?popout=data&projectId=prj_1");
    const refresh = vi.spyOn(queries, "invalidateQueries");
    state(0, { hud: { ...EMPTY_HUD, kind: "running", runId: "run_1" } });
    await waitFor(() => {
      expect(onReady).toHaveBeenCalledOnce();
    });
    refresh.mockClear();
    state(0, { hud: { ...EMPTY_HUD, kind: "done", runId: "run_1" } });
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledWith({ queryKey: ["outputs"] });
    });
    const saved = link.flush();
    await waitFor(() => {
      expect(received.at(-1)?.type).toBe("flush");
    });
    peer.postMessage({ type: "flushed", id: received.at(-1)?.["id"] });
    await saved;
  });

  it("does not take a failed save, or no answer, for a save", async () => {
    connect("?popout=panel&projectId=prj_1&nodeId=nd_1");
    const failed = link.flush().catch((error: unknown) => error);
    await waitFor(() => {
      expect(received.at(-1)?.type).toBe("flush");
    });
    peer.postMessage({
      type: "flushed",
      id: received.at(-1)?.["id"],
      failure: { message: "no", status: 409, problem: { code: "PIPELINE_REVISION_CONFLICT" } },
    });
    const error = await failed;
    expect(error).toBeInstanceOf(EngineRequestError);
    expect(error).toMatchObject({ status: 409, problem: { code: "PIPELINE_REVISION_CONFLICT" } });

    vi.useFakeTimers();
    try {
      const silent = expect(link.flush()).rejects.toThrow("did not answer");
      await vi.advanceTimersByTimeAsync(5000);
      await silent;
    } finally {
      vi.useRealTimers();
    }
  });

  it("forgets its block when the main window shows another pipeline", async () => {
    connect("?popout=results&projectId=prj_1&nodeId=nd_1");
    const unselected = [node("nd_1", "stats.ttest"), node("nd_2", "model.pls")];
    state(0, { nodes: unselected });
    await waitFor(() => {
      expect(selected()).toEqual(["nd_1"]);
    });
    state(0, { meta: { pipeline_id: "ppl_2" }, nodes: unselected });
    await waitFor(() => {
      expect(usePipeline.getState().meta?.pipeline_id).toBe("ppl_2");
    });
    expect(selected()).toEqual([]); // the other pipeline's nd_1 is another block
  });
});

it("closing a window that cannot be closed is only logged", () => {
  expect(() => {
    closePopOut("data");
  }).not.toThrow();
});
