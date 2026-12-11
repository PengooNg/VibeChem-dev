// SPDX-License-Identifier: GPL-3.0-or-later
// The engine crashed and was restarted: notice, interrupted runs, project reopened (T4.11).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleEngineStatus, useEngineStatus } from "./engineStatus";
import { usePipeline } from "./pipeline";
import { useProject } from "./project";
import { EMPTY, useRun } from "./run";

const PROJECT = {
  project_id: "prj_1",
  name: "Demo",
  path: "demo-folder",
  format_version: 1,
  created_at: "2026-12-09T00:00:00Z",
  updated_at: "2026-12-09T00:00:00Z",
  datasets: [],
  pipelines: ["ppl_1"],
};
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  useEngineStatus.setState({ notice: null, generation: 0 });
  useProject.setState({ project: PROJECT, save: "saved", error: null, checked: null });
  window.vibechem = {
    engine: vi.fn().mockResolvedValue({ port: 5000, token: "tok" }),
    pickFolder: vi.fn(),
    saveFile: vi.fn(),
    pickDataFile: vi.fn(),
    setTheme: vi.fn(),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  useProject.setState({ project: null, save: null, error: null, checked: null });
  usePipeline.setState({ meta: null });
  useRun.setState(EMPTY);
});

describe("handleEngineStatus", () => {
  it("shows the notice and fails the active run when the engine stops", async () => {
    useRun.setState({
      seq: 40,
      nodes: {
        nd_1: { state: "running", warning: false, stored: true, progress: 0.4 },
        nd_2: { state: "queued", warning: false, stored: false },
        nd_3: { state: "done", warning: false, stored: true },
      },
      jobs: {
        run_1: {
          runId: "run_1",
          pipelineId: "ppl_1",
          status: "running",
          doneTasks: 1,
          totalTasks: 3,
          etaS: 4,
          coresUsed: 2,
          startedAt: "2026-12-09T00:00:00Z",
          finishedAt: null,
          durationS: null,
          cachedTasks: null,
          failedNodes: [],
          failure: null,
        },
      },
      hud: { ...EMPTY.hud, kind: "running", runId: "run_1" },
    });
    await handleEngineStatus("restarting", vi.fn());
    expect(useEngineStatus.getState().notice).toBe("restarting");
    const view = useRun.getState();
    expect(view.jobs["run_1"]?.status).toBe("failed");
    expect(view.nodes["nd_1"]?.state).toBe("stale"); // had results before
    expect(view.nodes["nd_2"]?.state).toBe("idle");
    expect(view.nodes["nd_3"]?.state).toBe("done");
    expect(view.hud.kind).toBe("idle");
    expect(view.seq).toBeNull();
  });

  it("reopens the project by its folder and tells the user", async () => {
    const refresh = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(PROJECT));
    await handleEngineStatus("restarted", refresh);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:5000/api/v1/projects/open");
    expect(JSON.parse(String(init.body))).toEqual({ path: "demo-folder" });
    expect(useEngineStatus.getState()).toMatchObject({ notice: "reopened", generation: 1 });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says so when the project cannot be reopened", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 500 }));
    await handleEngineStatus("restarted", vi.fn());
    expect(useEngineStatus.getState().notice).toBe("reopen_failed");
  });

  it("shows the final notice when the engine could not be restarted", async () => {
    await handleEngineStatus("failed", vi.fn());
    expect(useEngineStatus.getState().notice).toBe("failed");
  });

  it("ignores a message it does not know", async () => {
    await handleEngineStatus("whatever", vi.fn());
    expect(useEngineStatus.getState().notice).toBeNull();
  });
});
