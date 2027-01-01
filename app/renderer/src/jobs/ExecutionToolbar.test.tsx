// SPDX-License-Identifier: GPL-3.0-or-later
// Component tests for ExecutionToolbar: the two segments of its tray, Auto and Run/Stop. The export menu
// is tested with the top bar (ui/shell/TopBar.test.tsx).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { useShowTips } from "@/settings/appSettings";
import { useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";

import { ExecutionToolbar } from "./ExecutionToolbar";

vi.mock("@/library/useBlocks", () => ({ useBlocks: () => ({ data: undefined }) }));

const requestMock = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: requestMock,
}));

const auto = () => screen.getByRole("button", { name: /^Auto-run is/ });
const classes = (element: HTMLElement) => element.className.split(" ");

const node = { id: "nd_1", type: "library", position: { x: 0, y: 0 }, data: { blockId: "x" } };

beforeEach(() => {
  requestMock.mockResolvedValue({ status: "cancelling" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  requestMock.mockReset();
  useShowTips.setState({ showStudentTips: true });
  useExecution.setState({
    autoRun: true,
    manualRunId: null,
    error: null,
    stoppedAutoRunNotice: false,
  });
  useProject.setState({ project: null, save: null, error: null, checked: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
  useRun.setState(EMPTY);
});

describe("ExecutionToolbar", () => {
  it("has a named Auto toggle that follows the store", () => {
    render(<ExecutionToolbar />);
    expect(auto().textContent).toBe("Auto");
    expect(auto().getAttribute("aria-label")).toMatch(/^Auto-run is on/);
    expect(auto().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(auto());
    expect(useExecution.getState().autoRun).toBe(false);
    expect(auto().getAttribute("aria-pressed")).toBe("false");
    expect(auto().getAttribute("aria-label")).toMatch(/^Auto-run is off/);
    act(() => {
      useExecution.getState().toggleAutoRun();
    });
    expect(auto().getAttribute("aria-pressed")).toBe("true");
  });

  it("is a recessed tray with a raised card on the segment in charge: Auto while on, else Run", () => {
    render(<ExecutionToolbar />);
    const run = screen.getByRole("button", { name: "Run" });
    const group = screen.getByRole("group");
    expect(group.contains(auto()) && group.contains(run)).toBe(true);
    for (const name of ["h-8", "rounded-[8px]", "border-(--run-tray-border)", "bg-(--run-tray)"])
      expect(classes(group)).toContain(name);
    expect(group.children).toHaveLength(2); // no line between the segments
    expect(auto().querySelector(".lucide-refresh-cw")).not.toBeNull();
    const card = ["bg-(--run-card)", "border-(--run-card-border)", "text-(--run-active-fg)"];
    expect(classes(auto())).toEqual(expect.arrayContaining(card));
    expect(classes(run)).toContain("bg-transparent");
    fireEvent.click(auto());
    expect(classes(auto())).toContain("bg-transparent");
    expect(classes(run)).toEqual(expect.arrayContaining(card));
    // One weight and one border in every state: a click never moves anything.
    for (const button of [auto(), run])
      expect(classes(button)).toEqual(expect.arrayContaining(["font-semibold", "border"]));
  });

  describe("the number of nodes that wait for Run", () => {
    const badge = () => screen.getByRole("button", { name: "Run" }).querySelector(".tabular-nums");
    const isSolid = () =>
      classes(screen.getByRole("button", { name: "Run" })).includes("bg-primary");
    const named = (id: string, data: object = {}) => ({
      ...node,
      id,
      data: { ...node.data, ...data },
    });
    const limits = (wait_reason: string | null) => ({ fits: 1, values: 1, wait_reason });
    const show = (
      nodes: readonly object[],
      checked: object = {},
      runs: Readonly<Record<string, string>> = {},
    ) => {
      useProject.setState({
        project: { project_id: "prj_1" } as never,
        checked: { leakageSafe: true, staleNodes: [], issues: [], ...checked } as never,
      });
      usePipeline.setState({ nodes: nodes as never });
      useRun.setState({
        ...EMPTY,
        nodes: Object.fromEntries(
          Object.entries(runs).map(([id, state]) => [id, { state, warning: false, stored: false }]),
        ) as never,
      });
      render(<ExecutionToolbar />);
    };

    it("counts what never ran or is out of date, and fills Run, while Auto-run is off", () => {
      useExecution.setState({ autoRun: false });
      const nodes = [named("new"), named("edited"), named("listed"), named("fresh")];
      show(nodes, { staleNodes: ["listed"] }, { edited: "stale", listed: "done", fresh: "done" });
      expect(badge()?.textContent).toBe("3");
      expect(isSolid()).toBe(true);
      expect(screen.getByRole("button", { name: "Run" }).textContent).toBe("Run3");
    });

    it("shows none once all is done, and none while a run goes on", () => {
      useExecution.setState({ autoRun: false });
      show([named("a")]);
      expect(badge()?.textContent).toBe("1");
      act(() => {
        useRun.setState({ nodes: { a: { state: "done", warning: false, stored: true } } });
      });
      expect(badge()).toBeNull();
      expect(isSolid()).toBe(false);
      act(() => {
        useRun.setState({ nodes: {} });
        useExecution.setState({ manualRunId: "run_1" });
      });
      const stop = screen.getByRole("button", { name: "Stop" });
      expect(classes(stop)).toEqual(expect.arrayContaining(["bg-foreground", "text-surface"]));
    });

    it("counts only what Auto-run leaves, with all that is built from it, while it is on", () => {
      usePipeline.setState({ edges: [{ id: "e", source: "big", target: "after" }] });
      show([named("light"), named("big"), named("after"), named("pinned", { autoRun: false })], {
        limits: { light: limits(null), big: limits("fits"), after: limits(null) },
      });
      expect(badge()?.textContent).toBe("3");
    });

    it("leaves out datasets, locked nodes and what they hold up, and a check that is not there", () => {
      useExecution.setState({ autoRun: false });
      usePipeline.setState({
        edges: [
          { id: "e1", source: "empty", target: "held" },
          { id: "e2", source: "wrong", target: "held2" },
        ],
      });
      show(
        [
          named("full", { blockId: "data.dataset", params: { dataset_id: "ds_1" } }),
          named("empty", { blockId: "data.dataset", params: {} }),
          named("held"),
          named("wrong"),
          named("held2"),
          named("ready"),
        ],
        { issues: [{ severity: "error", code: "BLOCK_PARAM_INVALID", node_id: "wrong" }] },
      );
      expect(badge()?.textContent).toBe("1");
      act(() => {
        useProject.setState({ checked: null });
      });
      expect(badge()).toBeNull();
    });
  });

  it("shows Run with its text, disabled until a project has blocks", () => {
    render(<ExecutionToolbar />);
    const run = screen.getByRole("button", { name: "Run" });
    expect(run.textContent).toBe("Run");
    expect(run.hasAttribute("disabled")).toBe(true);
    act(() => {
      useProject.setState({ project: { project_id: "prj_1" } as never });
    });
    expect(run.hasAttribute("disabled")).toBe(true);
    act(() => {
      usePipeline.setState({ nodes: [node] as never });
    });
    expect(run.hasAttribute("disabled")).toBe(false);
  });

  it("turns the same button into Stop during a manual run and back, keeping the focus", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    usePipeline.setState({ nodes: [node] as never });
    render(<ExecutionToolbar />);
    const button = screen.getByRole("button", { name: "Run" });
    button.focus();
    act(() => {
      useExecution.setState({ manualRunId: "run_1" });
    });
    expect(screen.getByRole("button", { name: "Stop" })).toBe(button);
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(classes(button)).toContain("bg-foreground"); // ink
    expect(classes(button)).not.toContain("bg-state-error"); // red is for errors (C6)
    expect(classes(button)).not.toContain("bg-primary");
    await waitFor(() => {
      expect(button.textContent).toBe("Stop");
    });
    act(() => {
      useExecution.setState({ manualRunId: null });
    });
    expect(screen.getByRole("button", { name: "Run" })).toBe(button);
  });

  it("Stop cancels the run and switches Auto-run off", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    useExecution.setState({ manualRunId: "run_1" });
    render(<ExecutionToolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(useExecution.getState()).toMatchObject({ autoRun: false, stoppedAutoRunNotice: true });
    expect(auto().getAttribute("aria-pressed")).toBe("false");
    expect(useRun.getState().jobs["run_1"]?.status).toBe("cancelling");
    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith(
        { port: 1, token: "t" },
        "delete",
        "/api/v1/projects/{project_id}/runs/{run_id}",
        { path: { project_id: "prj_1", run_id: "run_1" } },
      );
    });
  });

  it("shows Stop while an auto run is active, not only a manual one", () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    usePipeline.setState({ nodes: [node] as never });
    useRun.setState({
      ...EMPTY,
      jobs: {
        run_auto: {
          runId: "run_auto",
          pipelineId: "ppl_1",
          status: "running",
          doneTasks: 1,
          totalTasks: 3,
          etaS: null,
          coresUsed: null,
          startedAt: null,
          finishedAt: null,
          durationS: null,
          cachedTasks: null,
          failedNodes: [],
          failure: null,
        },
      },
    });
    render(<ExecutionToolbar />);
    expect(screen.getByRole("button", { name: "Stop" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
  });

  it("keeps the disabled Run reason visible when student tips are off", async () => {
    useShowTips.setState({ showStudentTips: false });
    vi.useFakeTimers();
    render(<ExecutionToolbar />);
    const run = screen.getByRole("button", { name: "Run" });
    fireEvent.pointerEnter(run, { pointerType: "mouse" });
    fireEvent.pointerMove(run, { pointerType: "mouse" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(screen.getByRole("tooltip").textContent).toContain(
      "Open a project and add nodes first.",
    );
  });

  it("does not take the second click of a double click on Run for a Stop", () => {
    useExecution.setState({ manualRunId: "run_1" });
    render(<ExecutionToolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }), { detail: 2 });
    expect(useExecution.getState().autoRun).toBe(true);
    expect(requestMock).not.toHaveBeenCalled();
  });
});
