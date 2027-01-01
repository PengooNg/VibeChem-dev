// SPDX-License-Identifier: GPL-3.0-or-later
// Component tests for ExecutionToolbar: the two halves of its pill, Auto and Run/Stop. The export menu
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

  it("is one pill that fills the half at work: Auto while it is on, else Run", () => {
    render(<ExecutionToolbar />);
    const run = screen.getByRole("button", { name: "Run" });
    const group = screen.getByRole("group");
    expect(group.contains(auto()) && group.contains(run)).toBe(true);
    expect(group.classList).toContain("border-(--chrome-divider)");
    expect(classes(auto())).toContain("bg-primary");
    expect(classes(run)).toContain("bg-surface");
    fireEvent.click(auto());
    expect(classes(auto())).toContain("bg-surface-2");
    expect(classes(run)).toContain("bg-primary");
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
