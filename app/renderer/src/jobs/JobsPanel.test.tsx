// SPDX-License-Identifier: GPL-3.0-or-later
// Component tests for JobsPanel: progress/ETA from events, cancel, and CPU cores setting (T4.09).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { EngineRequestError, type Schemas } from "@/api/client";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";
import { useTabs } from "@/state/tabs";

import { CoresControl, JobsPanel } from "./JobsPanel";

const requestMock = vi.hoisted(() => vi.fn());

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: requestMock,
}));

const SETTINGS: Schemas["Settings"] = {
  language: "en",
  theme: "daylight",
  show_student_tips: true,
  cores_to_use: 3,
  memory_budget_fraction: 0.7,
  cache_cap_bytes: 5_368_709_120,
  default_seed: 69,
  auto_run_limit: "medium",
};

const SYSTEM: Schemas["SystemInfo"] = {
  engine_version: "0.2.0",
  python_version: "3.14.8",
  os: "windows",
  arch: "x86_64",
  cpu_cores_logical: 8,
  cpu_cores_physical: 4,
  memory_total_bytes: 16_000_000_000,
  memory_available_bytes: 8_000_000_000,
  native_kernels: { available: true, version: "0.1.0", fallback_active: [] },
  block_count: 20,
};

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CoresControl />
      <JobsPanel />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  requestMock.mockReset();
  useRun.setState(EMPTY);
  useProject.setState({ project: null, save: null, error: null });
  useTabs.setState({ all: [], open: [], active: null, views: {}, error: null });
});

describe("JobsPanel", () => {
  it("shows empty state when no project is open and renders CPU cores setting", async () => {
    requestMock.mockImplementation((_c: unknown, method: string, path: string) => {
      if (method === "get" && path === "/api/v1/system") return Promise.resolve(SYSTEM);
      if (method === "get" && path === "/api/v1/settings") return Promise.resolve(SETTINGS);
      return Promise.resolve({ runs: [] });
    });

    renderPanel();
    expect(screen.getByText("Open a project to see its runs.")).toBeDefined();
    const select = (await screen.findByLabelText("CPU cores to use")) as HTMLSelectElement;
    await waitFor(() => {
      expect(select.value).toBe("3");
    });
    expect(screen.getByRole("option", { name: "1 (default)" })).toBeDefined();
  });

  it("never shows a finished bar or no time left while the run is active", () => {
    useProject.setState({
      project: { project_id: "prj_1" } as ReturnType<typeof useProject.getState>["project"],
      save: "saved",
      error: null,
    });
    useRun.setState({
      ...EMPTY,
      jobs: {
        run_1: {
          runId: "run_1",
          pipelineId: "ppl_1",
          status: "running",
          doneTasks: 10,
          totalTasks: 10,
          etaS: 0,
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
    requestMock.mockImplementation(() => new Promise(() => undefined));

    renderPanel();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
    expect(screen.queryByText(/10 of 10/)).toBeNull();
    expect(screen.getByText("Finishing…")).toBeDefined();
  });

  it("shows a finished run as done, without a bar, and never a raw run id (F-14)", () => {
    useProject.setState({
      project: { project_id: "prj_1" } as ReturnType<typeof useProject.getState>["project"],
      save: "saved",
      error: null,
    });
    const job = {
      runId: "run_0d9c",
      pipelineId: "ppl_gone",
      status: "succeeded" as const,
      doneTasks: 0,
      totalTasks: 0,
      etaS: null,
      coresUsed: 1,
      startedAt: null,
      finishedAt: null,
      durationS: 0.1,
      cachedTasks: 3,
      failedNodes: [],
      failure: null,
    };
    useRun.setState({ ...EMPTY, jobs: { run_0d9c: job } });
    requestMock.mockImplementation(() => new Promise(() => undefined));

    renderPanel();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText("Done")).toBeDefined();
    expect(screen.getByText("1 core")).toBeDefined();
    expect(screen.getByText("Pipeline")).toBeDefined();
    expect(screen.queryByText(/run_0d9c/)).toBeNull();
  });

  it("shows how long failed and stopped runs took, with the cores they used", () => {
    useProject.setState({
      project: { project_id: "prj_1" } as ReturnType<typeof useProject.getState>["project"],
      save: "saved",
      error: null,
    });
    const job = (runId: string, status: "failed" | "cancelled", durationS: number) => ({
      runId,
      pipelineId: "ppl_gone",
      status,
      doneTasks: 2,
      totalTasks: 4,
      etaS: null,
      coresUsed: 3,
      startedAt: null,
      finishedAt: null,
      durationS,
      cachedTasks: null,
      failedNodes: [],
      failure: null,
    });
    useRun.setState({
      ...EMPTY,
      jobs: {
        run_f: job("run_f", "failed", 5),
        run_c: job("run_c", "cancelled", 12.5),
      },
    });
    requestMock.mockImplementation(() => new Promise(() => undefined));

    renderPanel();
    expect(screen.getByText("Failed in 5 s")).toBeDefined();
    expect(screen.getByText("Stopped in 13 s")).toBeDefined();
    expect(screen.getAllByText("3 cores")).toHaveLength(2);
  });

  it("shows live progress and ETA from WebSocket events and cancels via DELETE", async () => {
    useProject.setState({
      project: {
        project_id: "prj_1",
        name: "Demo",
        path: "/tmp/demo",
        format_version: 1,
        created_at: "2026-12-08T00:00:00Z",
        updated_at: "2026-12-08T00:00:00Z",
        datasets: [],
        pipelines: ["ppl_1"],
      },
      save: "saved",
      error: null,
    });
    useTabs.setState({
      all: [{ pipeline_id: "ppl_1", name: "NIR PLS CV" }],
      open: ["ppl_1"],
      active: "ppl_1",
    });
    useRun.setState({
      seq: 12,
      nodes: {},
      jobs: {
        run_1: {
          runId: "run_1",
          pipelineId: "ppl_1",
          status: "running",
          doneTasks: 5,
          totalTasks: 10,
          etaS: 41,
          coresUsed: 7,
          startedAt: "2026-12-08T10:00:00Z",
          finishedAt: null,
          durationS: null,
          cachedTasks: null,
          failedNodes: [],
          failure: null,
        },
      },
    });

    requestMock.mockImplementation((_c: unknown, method: string, path: string) => {
      if (method === "get" && path === "/api/v1/system") return Promise.resolve(SYSTEM);
      if (method === "get" && path === "/api/v1/settings") return Promise.resolve(SETTINGS);
      if (method === "get" && path === "/api/v1/projects/{project_id}/runs") {
        return Promise.resolve({ runs: [] });
      }
      if (method === "delete" && path === "/api/v1/projects/{project_id}/runs/{run_id}") {
        return Promise.resolve({ status: "cancelling" });
      }
      return Promise.resolve({});
    });

    renderPanel();
    expect(screen.getByText("NIR PLS CV")).toBeDefined();
    expect(screen.getByText("5 of 10, about 41 s left")).toBeDefined();
    expect(screen.getByText("7 cores")).toBeDefined();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith(
        { port: 1, token: "t" },
        "delete",
        "/api/v1/projects/{project_id}/runs/{run_id}",
        { path: { project_id: "prj_1", run_id: "run_1" } },
      );
    });
    expect(useRun.getState().jobs["run_1"]?.status).toBe("cancelling");
  });

  it("sends updated cores_to_use to PUT /settings and shows errors on failure", async () => {
    requestMock.mockImplementation(
      (_c: unknown, method: string, path: string, opts?: { body?: Schemas["Settings"] }) => {
        if (method === "get" && path === "/api/v1/system") return Promise.resolve(SYSTEM);
        if (method === "get" && path === "/api/v1/settings") return Promise.resolve(SETTINGS);
        if (method === "put" && path === "/api/v1/settings") {
          return Promise.resolve(opts?.body);
        }
        return Promise.resolve({ runs: [] });
      },
    );

    renderPanel();
    const select = (await screen.findByLabelText("CPU cores to use")) as HTMLSelectElement;
    await waitFor(() => {
      expect(select.disabled).toBe(false);
    });
    fireEvent.change(select, { target: { value: "4" } });

    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith({ port: 1, token: "t" }, "put", "/api/v1/settings", {
        body: { ...SETTINGS, cores_to_use: 4 },
      });
    });

    requestMock.mockImplementation((_c: unknown, method: string, path: string) => {
      if (method === "get" && path === "/api/v1/system") return Promise.resolve(SYSTEM);
      if (method === "get" && path === "/api/v1/settings") return Promise.resolve(SETTINGS);
      if (method === "put" && path === "/api/v1/settings") {
        return Promise.reject(new EngineRequestError(500));
      }
      return Promise.resolve({ runs: [] });
    });
    fireEvent.change(select, { target: { value: "2" } });
    expect((await screen.findByRole("alert")).textContent).toContain("could not do this");
  });
});
