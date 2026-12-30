// SPDX-License-Identifier: GPL-3.0-or-later
// Unit tests for ProgressPill: pill text per recorded event, click focus -> Jobs, Done 4s hide (T4.09b).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EngineEvent } from "@/api/client";
import i18n from "@/i18n";
import { useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { applyEvent, EMPTY, EMPTY_HUD, type RunView, useRun } from "@/state/run";

import { pillText } from "./format";
import { ProgressPill } from "./ProgressPill";

vi.mock("@/library/useBlocks", () => ({
  useBlocks: () => ({ data: [] }),
}));

const PROJECT = "prj_1";
let seq = 1;
function ev(type: string, data: Record<string, unknown>): EngineEvent {
  seq += 1;
  return {
    seq,
    ts: "2026-12-09T00:00:00Z",
    type,
    project_id: PROJECT,
    run_id: "run_1",
    data,
  } as EngineEvent;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useRun.setState(EMPTY);
  useExecution.setState({ autoRun: true, stoppedAutoRunNotice: false });
});

describe("pillText against recorded event stream", () => {
  it("names the running block and its place, then how the run ended", () => {
    const t = i18n.t.bind(i18n);
    const events: EngineEvent[] = [
      ev("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 3,
        cached_tasks: null,
      }),
      ev("node.state", { node_id: "nd_src", state: "done" }),
      ev("node.state", { node_id: "nd_snv", state: "queued" }),
      ev("node.state", { node_id: "nd_pls", state: "queued" }),
      ev("node.state", { node_id: "nd_snv", state: "running" }),
      ev("run.progress", { done_tasks: 1, total_tasks: 3, eta_s: 41 }),
      ev("node.state", { node_id: "nd_snv", state: "done" }),
      ev("node.state", { node_id: "nd_pls", state: "done" }),
      ev("run.finished", {
        status: "succeeded",
        duration_s: 12.8,
        failed_nodes: [],
        cached_tasks: 0,
      }),
    ];

    let view: RunView = EMPTY;
    for (const e of events.slice(0, 5)) view = applyEvent(view, e, PROJECT);
    expect(pillText(view.hud, "SNV", t)).toBe("Running SNV, 2 of 3");

    const progressEvent = events[5];
    expect(progressEvent).toBeDefined();
    if (progressEvent === undefined) return;
    view = applyEvent(view, progressEvent, PROJECT);
    expect(pillText(view.hud, "SNV", t)).toBe("Running SNV, 2 of 3 · about 41 s left");

    for (const e of events.slice(6)) view = applyEvent(view, e, PROJECT);
    expect(pillText(view.hud, "PLS", t)).toBe("Done in 13 s");

    let failed = applyEvent(
      EMPTY,
      ev("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 2,
        cached_tasks: null,
      }),
      PROJECT,
    );
    failed = applyEvent(failed, ev("node.state", { node_id: "nd_pls", state: "error" }), PROJECT);
    failed = applyEvent(
      failed,
      ev("run.finished", {
        status: "failed",
        duration_s: 1,
        failed_nodes: ["nd_pls"],
        cached_tasks: 0,
      }),
      PROJECT,
    );
    expect(pillText(failed.hud, "PLS", t)).toBe("Stopped at PLS");
  });
});

describe("ProgressPill component", () => {
  it("becomes the Auto-run notice when a run is stopped, and gives way to the next run", () => {
    const hud = { ...EMPTY_HUD, kind: "running" as const, runId: "run_1", startedAtMs: 0 };
    const job = (status: "running" | "cancelling") => ({ run_1: { status } }) as never;
    const pill = () => screen.queryByTestId("progress-pill");
    const notice = () => screen.queryByRole("status");
    useRun.setState({ ...EMPTY, hud, jobs: job("running") });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProgressPill onFocusNode={vi.fn()} onOpenJobs={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(pill()).not.toBeNull();
    // At once, while the engine is still stopping the run.
    act(() => {
      useExecution.setState({ autoRun: false, stoppedAutoRunNotice: true });
      useRun.setState({ jobs: job("cancelling") });
    });
    expect(pill()).toBeNull();
    expect(notice()?.textContent).toContain("Stopped · Auto-run off");
    act(() => useRun.setState(EMPTY));
    expect(notice()).not.toBeNull();
    // A run started by hand is what matters now.
    act(() => useRun.setState({ hud, jobs: job("running") }));
    expect(notice()).toBeNull();
    expect(pill()?.textContent).toContain("Running");
  });

  it("goes when Auto-run is turned back on, or when it is dismissed with Auto-run left off", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProgressPill onFocusNode={vi.fn()} onOpenJobs={vi.fn()} />
      </QueryClientProvider>,
    );
    for (const [name, autoRun] of [
      ["Turn back on", true],
      ["Dismiss", false],
    ] as const) {
      act(() => useExecution.setState({ autoRun: false, stoppedAutoRunNotice: true }));
      fireEvent.click(screen.getByRole("button", { name }));
      expect(screen.queryByRole("status")).toBeNull();
      expect(useExecution.getState().autoRun).toBe(autoRun);
    }
  });

  it("says that a run started and how it ended, but not every step between (R127 (e))", () => {
    vi.useFakeTimers();
    const hud = (more: object) => {
      act(() => {
        useRun.setState({ ...EMPTY, hud: { ...EMPTY_HUD, runId: "run_1", ...more } });
      });
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProgressPill onFocusNode={vi.fn()} onOpenJobs={vi.fn()} />
      </QueryClientProvider>,
    );
    const region = screen.getByTestId("run-announce"); // there before its first message
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");
    hud({ kind: "running", startedAtMs: Date.now(), runNodes: ["nd_1"] });
    expect(region.textContent).toBe("Running");
    hud({ kind: "running", runNodes: ["nd_1", "nd_2"], doneNodes: ["nd_1"] });
    expect(region.textContent).toBe("Running");
    hud({ kind: "done", durationS: 3, runNodes: ["nd_1"], doneNodes: ["nd_1"] });
    expect(region.textContent).toBe("Done in 3 s");
    hud({ kind: "error", failedNodeId: "nd_1" });
    expect(region.textContent).toBe("Failed");
  });

  it("names the running search node, and shows no full bar or zero time left while running", () => {
    usePipeline.setState({
      nodes: [
        {
          id: "nd_search",
          type: "block",
          position: { x: 0, y: 0 },
          data: { blockId: "validate.grid_search", label: "My search", params: {} },
        },
      ] as unknown as ReturnType<typeof usePipeline.getState>["nodes"],
    });
    useRun.setState({
      ...EMPTY,
      nodes: { nd_search: { state: "running", warning: false, stored: false } },
      hud: {
        ...EMPTY_HUD,
        kind: "running",
        runId: "run_1",
        activeNodeId: "nd_pls",
        activeNodeProgress: 1,
        etaS: 0,
      },
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProgressPill onFocusNode={vi.fn()} onOpenJobs={vi.fn()} />
      </QueryClientProvider>,
    );
    const pill = screen.getByTestId("progress-pill");
    expect(pill.textContent).toContain("My search");
    expect(pill.title).not.toContain("left");
    expect(pill.querySelector('[style*="width"]')).toBeNull(); // indeterminate bar
    usePipeline.setState({ nodes: [] });
  });

  it("shows the reason of a run that failed without a failed block; a click opens Jobs (R124)", () => {
    const onFocusNode = vi.fn();
    const onOpenJobs = vi.fn();
    useRun.setState({
      ...EMPTY,
      hud: {
        ...EMPTY_HUD,
        kind: "error",
        runId: "run_1",
        activeNodeId: "nd_pls",
        failure: {
          code: "RUN_OUT_OF_MEMORY",
          messageKey: "errors.run.out_of_memory",
          params: {},
        },
      },
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProgressPill onFocusNode={onFocusNode} onOpenJobs={onOpenJobs} />
      </QueryClientProvider>,
    );
    const pill = screen.getByTestId("progress-pill");
    expect(pill.textContent).toMatch(/out of memory/i);
    expect(pill.title).toMatch(/out of memory/i);
    fireEvent.click(pill);
    expect(onFocusNode).not.toHaveBeenCalled();
    expect(onOpenJobs).toHaveBeenCalledTimes(1);
  });

  it("shows the live elapsed clock while running, not only in a hover title", () => {
    vi.useFakeTimers();
    const now = Date.now();
    useRun.setState({
      ...EMPTY,
      hud: {
        ...EMPTY_HUD,
        kind: "running",
        runId: "run_1",
        startedAtMs: now,
        runNodes: ["nd_1"],
        doneNodes: [],
        etaS: 41,
      },
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ProgressPill onFocusNode={vi.fn()} onOpenJobs={vi.fn()} />
      </QueryClientProvider>,
    );
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    const pill = screen.getByTestId("progress-pill");
    expect(pill.textContent).toContain("about 41 s left");
    const clock = screen.getByTestId("pill-elapsed");
    expect(clock.textContent).toBe("3.0 s");
    act(() => {
      vi.advanceTimersByTime(59_000);
    });
    expect(clock.textContent).toBe("1:02");
    expect(clock.classList).toContain("min-w-[9ch]"); // the room of the longest time (C16)
    usePipeline.setState({ nodes: [] });
  });

  it("focuses the running node on first click, opens Jobs on second click, and hides Done after 4 s", () => {
    vi.useFakeTimers();
    const onFocusNode = vi.fn();
    const onOpenJobs = vi.fn();
    useRun.setState({
      ...EMPTY,
      hud: {
        kind: "running",
        runId: "run_1",
        startedAtMs: Date.now(),
        durationS: null,
        activeNodeId: "nd_pls",
        activeNodeProgress: 0.4,
        etaS: null,
        runNodes: ["nd_src", "nd_pls"],
        doneNodes: ["nd_src"],
        failedNodeId: null,
        failure: null,
      },
    });
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <ProgressPill onFocusNode={onFocusNode} onOpenJobs={onOpenJobs} />
      </QueryClientProvider>,
    );

    const pill = screen.getByTestId("progress-pill");
    fireEvent.click(pill);
    expect(onFocusNode).toHaveBeenCalledWith("nd_pls");
    expect(onOpenJobs).not.toHaveBeenCalled();

    fireEvent.click(pill);
    expect(onOpenJobs).toHaveBeenCalledTimes(1);

    act(() => {
      useRun.setState((s) => ({
        ...s,
        hud: { ...s.hud, kind: "done", durationS: 3.2, doneNodes: ["nd_src", "nd_pls"] },
      }));
    });
    expect(screen.getByTestId("progress-pill").textContent).toBe("Done in 3 s");

    act(() => {
      vi.advanceTimersByTime(4100);
    });
    expect(screen.queryByTestId("progress-pill")).toBeNull();
  });
});
