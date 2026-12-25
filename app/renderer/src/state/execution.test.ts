// SPDX-License-Identifier: GPL-3.0-or-later
// Unit tests for T4.09b execution state: HUD event stream, nextStaleNode, auto_run.
import type { Edge } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError, type EngineEvent } from "@/api/client";
import i18next, { LANGUAGES } from "@/i18n";

import { useCanvasView } from "./canvasView";
import {
  cancelActiveRun,
  explainRunRefusal,
  exportPipelineJson,
  exportProjectVcz,
  exportPython,
  nextStaleNode,
  runAuto,
  uiLanguage,
  useExecution,
} from "./execution";
import { type PipelineNode, toDocument, usePipeline } from "./pipeline";
import { computeFingerprint, markSaved, useProject } from "./project";
import { applyEvent, EMPTY, type RunView, useRun } from "./run";

const requestMock = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: toastSuccess } }));

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: requestMock,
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

describe("HUD state from recorded event stream", () => {
  it("tracks active node, done/total counts, node progress, ETA, and terminal states", () => {
    const stream: EngineEvent[] = [
      ev("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 4,
        cached_tasks: null,
      }),
      ev("node.state", { node_id: "nd_src", state: "done" }),
      ev("node.state", { node_id: "nd_snv", state: "queued" }),
      ev("node.state", { node_id: "nd_pls", state: "queued" }),
      ev("node.state", { node_id: "nd_snv", state: "running" }),
      ev("node.state", { node_id: "nd_snv", state: "done" }),
      ev("node.state", { node_id: "nd_pls", state: "running" }),
      ev("node.progress", { node_id: "nd_pls", done: 3, total: 10, eta_s: 14 }),
      ev("run.progress", { done_tasks: 2, total_tasks: 4, eta_s: 12 }),
      ev("node.state", { node_id: "nd_pls", state: "done" }),
      ev("run.finished", {
        status: "succeeded",
        duration_s: 12.8,
        failed_nodes: [],
        cached_tasks: 0,
      }),
    ];

    let view: RunView = EMPTY;
    // After run.started + queued + nd_snv running (no node.progress -> indeterminate)
    for (const e of stream.slice(0, 5)) view = applyEvent(view, e, PROJECT);
    expect(view.hud.kind).toBe("running");
    expect(view.hud.activeNodeId).toBe("nd_snv");
    expect(view.hud.activeNodeProgress).toBeNull();
    expect(view.hud.doneNodes).toEqual(["nd_src"]);
    expect(view.hud.runNodes).toEqual(["nd_src", "nd_snv", "nd_pls"]);

    // After nd_pls node.progress + run.progress
    for (const e of stream.slice(5, 9)) view = applyEvent(view, e, PROJECT);
    expect(view.hud.activeNodeId).toBe("nd_pls");
    expect(view.hud.activeNodeProgress).toBeCloseTo(0.3);
    expect(view.hud.etaS).toBe(12);
    expect(view.hud.doneNodes).toEqual(["nd_src", "nd_snv"]);

    // After run.finished succeeded
    for (const e of stream.slice(9)) view = applyEvent(view, e, PROJECT);
    expect(view.hud.kind).toBe("done");
    expect(view.hud.durationS).toBe(12.8);
    expect(view.hud.doneNodes).toEqual(["nd_src", "nd_snv", "nd_pls"]);
    expect(view.hud.etaS).toBeNull();
  });

  it("sets error kind and failedNodeId when a run fails, and idle on cancel", () => {
    let view = applyEvent(
      EMPTY,
      ev("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 2,
        cached_tasks: null,
      }),
      PROJECT,
    );
    view = applyEvent(view, ev("node.state", { node_id: "nd_pls", state: "error" }), PROJECT);
    view = applyEvent(
      view,
      ev("run.finished", {
        status: "failed",
        duration_s: 1.5,
        failed_nodes: ["nd_pls"],
        cached_tasks: 0,
      }),
      PROJECT,
    );
    expect(view.hud.kind).toBe("error");
    expect(view.hud.failedNodeId).toBe("nd_pls");

    let cancelled = applyEvent(
      EMPTY,
      ev("run.started", {
        pipeline_id: "ppl_1",
        revision: 1,
        planned_tasks: 2,
        cached_tasks: null,
      }),
      PROJECT,
    );
    cancelled = applyEvent(
      cancelled,
      ev("run.finished", {
        status: "cancelled",
        duration_s: 0.4,
        failed_nodes: [],
        cached_tasks: 0,
      }),
      PROJECT,
    );
    expect(cancelled.hud.kind).toBe("idle");
  });
});

describe("nextStaleNode", () => {
  const mkNode = (id: string, blockId: string): PipelineNode => ({
    id,
    type: "library",
    position: { x: 0, y: 0 },
    data: { blockId },
  });

  it("returns the first stale/idle computing block in topological order", () => {
    const nodes = [
      mkNode("nd_pls", "model.pls"),
      mkNode("nd_src", "data.dataset"),
      mkNode("nd_snv", "preprocess.snv"),
    ];
    const edges: Edge[] = [
      { id: "e1", source: "nd_src", target: "nd_snv" },
      { id: "e2", source: "nd_snv", target: "nd_pls" },
    ];
    expect(nextStaleNode(nodes, edges, [], {})).toBe("nd_snv");
    expect(
      nextStaleNode(nodes, edges, ["nd_pls"], {
        nd_snv: { state: "done", warning: false, stored: true },
        nd_pls: { state: "done", warning: false, stored: true },
      }),
    ).toBe("nd_pls");
    expect(
      nextStaleNode(nodes, edges, [], {
        nd_snv: { state: "done", warning: false, stored: true },
        nd_pls: { state: "done", warning: false, stored: true },
      }),
    ).toBeNull();
  });
});

describe("pipeline autoRun pin", () => {
  it("persists auto_run through setAutoRun, toDocument, and load", () => {
    usePipeline.getState().load({
      pipeline_id: "ppl_1",
      name: "Test",
      revision: 1,
      format_version: 3,
      created_at: "2026-12-09T00:00:00Z",
      updated_at: "2026-12-09T00:00:00Z",
      nodes: [
        {
          node_id: "nd_1",
          block_id: "model.pls",
          block_version: "1.1.0",
          params: {},
          position: { x: 0, y: 0 },
          label: null,
          auto_run: true,
        },
      ],
      edges: [],
    });
    expect(usePipeline.getState().nodes[0]?.data.autoRun).toBe(true);
    usePipeline.getState().setAutoRun("nd_1", false);
    const doc = toDocument(usePipeline.getState(), {});
    expect(doc?.nodes[0]?.auto_run).toBe(false);
  });
});

describe("a refused run's message", () => {
  it("goes away when another pipeline is shown", () => {
    useExecution.setState({ error: new Error("refused") });
    usePipeline.getState().load({
      format_version: 3,
      pipeline_id: "pl_other",
      name: "Other",
      revision: 1,
      nodes: [],
      edges: [],
      created_at: "2026-12-11T00:00:00Z",
      updated_at: "2026-12-11T00:00:00Z",
    });
    expect(useExecution.getState().error).toBeNull();
  });
});

const RUN_DOC = {
  pipeline_id: "ppl_1",
  name: "Test",
  revision: 1,
  format_version: 3 as const,
  created_at: "2026-12-16T00:00:00Z",
  updated_at: "2026-12-16T00:00:00Z",
  groups: [],
  frames: [],
  nodes: [
    {
      node_id: "nd_1",
      block_id: "model.pls",
      block_version: "1.1.0",
      params: {},
      position: { x: 0, y: 0 },
      label: null,
    },
  ],
  edges: [],
};

function prepareRun(checked: readonly string[]) {
  requestMock.mockReset();
  requestMock.mockResolvedValue({ run_id: "run_auto" });
  useProject.setState({
    project: { project_id: "prj_1" } as ReturnType<typeof useProject.getState>["project"],
    checked: { valid: true, leakageSafe: true, staleNodes: checked, issues: [] },
  });
  usePipeline.getState().load(RUN_DOC);
  markSaved();
  useExecution.setState({ autoRun: true, manualRunId: null, error: null, refusalKey: null });
}

describe("computeFingerprint visual-only guard (R106 S4 (16))", () => {
  it("ignores visual-only changes (position, groups, frames, notes) and detects param/edge changes", () => {
    const base = computeFingerprint(RUN_DOC);
    const visualOnly = computeFingerprint({
      ...RUN_DOC,
      groups: [{ group_id: "gp_1", label: "Group 1", node_ids: ["nd_1"], collapsed: false }],
      frames: [{ frame_id: "fr_1", label: "Frame 1", node_ids: ["nd_1"], notes: "note" }],
      nodes: RUN_DOC.nodes.map((n) => ({
        ...n,
        position: { x: 400, y: 250 },
        notes: "visual note",
      })),
    });
    expect(visualOnly).toBe(base);

    const paramChanged = computeFingerprint({
      ...RUN_DOC,
      nodes: RUN_DOC.nodes.map((n) => ({ ...n, params: { n_components: 5 } })),
    });
    expect(paramChanged).not.toBe(base);
  });

  it("posts an auto run when runAuto is called on a valid pipeline", async () => {
    prepareRun([]);
    await runAuto();
    expect(requestMock).toHaveBeenCalledWith(
      { port: 1, token: "t" },
      "post",
      "/api/v1/projects/{project_id}/runs",
      expect.objectContaining({
        path: { project_id: "prj_1" },
        body: expect.objectContaining({ lane: "auto", targets: [], pipeline_id: "ppl_1" }),
      }),
    );
  });
});

describe("run refusal (R101 (h))", () => {
  beforeEach(() => {
    requestMock.mockReset();
    useExecution.setState({ autoRun: true, manualRunId: null, error: null, refusalKey: null });
    useProject.setState({ project: null, checked: null });
    usePipeline.setState({ meta: null, nodes: [], edges: [], groups: [], frames: [] });
    useCanvasView.setState({ entered: null, region: null, focusMode: false });
  });

  it("sets a refusal key and clearError clears both error and refusal", () => {
    useExecution.getState().setRefusal("execution.refuse.no_project");
    expect(useExecution.getState().refusalKey).toBe("execution.refuse.no_project");
    useExecution.setState({ error: new Error("refused") });
    useExecution.getState().clearError();
    expect(useExecution.getState().error).toBeNull();
    expect(useExecution.getState().refusalKey).toBeNull();
  });

  it("explains a missing project, an empty pipeline and a missing selection", () => {
    expect(explainRunRefusal("all")).toBe("execution.refuse.no_project");
    expect(useExecution.getState().refusalKey).toBe("execution.refuse.no_project");
    useProject.setState({
      project: { project_id: "prj_1" } as ReturnType<typeof useProject.getState>["project"],
    });
    expect(explainRunRefusal("all")).toBe("execution.refuse.empty_pipeline");
    usePipeline.getState().load(RUN_DOC);
    expect(explainRunRefusal("all")).toBeNull();
    expect(useExecution.getState().refusalKey).toBeNull();
    expect(explainRunRefusal("selected")).toBe("execution.refuse.no_selection");
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, selected: true })),
    }));
    expect(explainRunRefusal("selected")).toBeNull();
  });

  it("clears the refusal on project change, pipeline change and when a run starts", async () => {
    useExecution.getState().setRefusal("execution.refuse.no_project");
    useProject.setState({
      project: { project_id: "prj_2" } as ReturnType<typeof useProject.getState>["project"],
    });
    expect(useExecution.getState().refusalKey).toBeNull();

    useExecution.getState().setRefusal("execution.refuse.empty_pipeline");
    usePipeline.getState().load({ ...RUN_DOC, pipeline_id: "ppl_other" });
    expect(useExecution.getState().refusalKey).toBeNull();

    prepareRun(["nd_1"]);
    useExecution.getState().setRefusal("execution.refuse.no_selection");
    await runAuto();
    expect(useExecution.getState().refusalKey).toBeNull();
  });
});

type VibechemBridge = NonNullable<Window["vibechem"]>;

function stubBridge(overrides: Partial<VibechemBridge> = {}): VibechemBridge {
  const bridge: VibechemBridge = {
    engine: vi.fn().mockResolvedValue({ port: 1, token: "t" }),
    pickFolder: vi.fn().mockResolvedValue(null),
    pickDataFile: vi.fn().mockResolvedValue(null),
    saveFile: vi.fn().mockResolvedValue("/tmp/import-test.py"),
    setTheme: vi.fn().mockResolvedValue(undefined),
    reportTempPath: vi.fn().mockResolvedValue("/tmp/vibechem-report.html"),
    printReportPdf: vi.fn().mockResolvedValue(undefined),
    discardReport: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  window.vibechem = bridge;
  return bridge;
}

describe("pipeline export functions (T6.14b cp2)", () => {
  beforeEach(() => {
    requestMock.mockReset();
    toastSuccess.mockReset();
    useProject.setState({
      project: {
        project_id: "prj_1",
        name: "Test Project",
        path: "/tmp/test",
        format_version: 1,
        created_at: "2026-12-16T00:00:00Z",
        updated_at: "2026-12-16T00:00:00Z",
        datasets: [],
        pipelines: ["ppl_1"],
      } as ReturnType<typeof useProject.getState>["project"],
      checked: null,
      save: null,
      error: null,
    });
    usePipeline.getState().load(RUN_DOC);
    markSaved();
    useExecution.setState({ error: null });
  });

  afterEach(() => {
    delete window.vibechem;
  });

  it("exportPython saves a .py file, posts kind python, and returns the output path", async () => {
    const saveFile = vi.fn().mockResolvedValue("/tmp/Test.py");
    stubBridge({ saveFile });
    requestMock.mockResolvedValue({
      export_id: "exp_py",
      status: "succeeded",
      output_path: "/tmp/Test.py",
    });

    const result = await exportPython("Export Python script");

    expect(result).toBe("/tmp/Test.py");
    expect(saveFile).toHaveBeenCalledWith("Export Python script", "Test.py", "py");
    expect(requestMock).toHaveBeenCalledWith(
      { port: 1, token: "t" },
      "post",
      "/api/v1/projects/{project_id}/exports",
      {
        path: { project_id: "prj_1" },
        body: {
          kind: "python",
          format: "py",
          pipeline_id: "ppl_1",
          output_path: "/tmp/Test.py",
          options: {},
        },
      },
    );
    expect(useExecution.getState().error).toBeNull();
    expect(toastSuccess).toHaveBeenCalledExactlyOnceWith("Saved to Test.py");
  });

  it("writes one script at a time, and another one after that", async () => {
    let choose: (path: string | null) => void = () => undefined;
    const saveFile = vi.fn(() => new Promise<string | null>((done) => (choose = done)));
    stubBridge({ saveFile });
    const first = exportPython("Export");
    await expect(exportPython("Export")).resolves.toBeNull(); // the first one still asks for a file
    expect(saveFile).toHaveBeenCalledTimes(1);
    choose(null);
    await first;
    const second = exportPython("Export");
    expect(saveFile).toHaveBeenCalledTimes(2);
    choose(null);
    await second;
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("says that the pipeline file was saved", () => {
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    expect(exportPipelineJson()).toBe(true);
    expect(toastSuccess).toHaveBeenCalledExactlyOnceWith("Saved to Test.vcp.json");
  });

  it("exportPython does nothing when the save dialog is cancelled", async () => {
    const saveFile = vi.fn().mockResolvedValue(null);
    stubBridge({ saveFile });

    const result = await exportPython("Export Python script");

    expect(result).toBeNull();
    expect(saveFile).toHaveBeenCalledTimes(1);
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("sets EngineRequestError(0) when the desktop bridge is missing", async () => {
    const result = await exportPython("Export Python script");

    expect(result).toBeNull();
    expect(useExecution.getState().error).toBeInstanceOf(EngineRequestError);
    expect((useExecution.getState().error as EngineRequestError).status).toBe(0);
  });
});

describe("the id of an auto-run", () => {
  const job = (status: string) => ({ run_auto: { runId: "run_auto", status } }) as never;

  beforeEach(() => {
    requestMock.mockReset();
    useProject.setState({ project: { project_id: PROJECT, name: "p" } as never });
    usePipeline.getState().load(RUN_DOC);
    markSaved();
    useRun.setState({ jobs: {} });
    useExecution.setState({ autoRun: true, manualRunId: null, autoRunId: null });
    requestMock.mockResolvedValue({ run_id: "run_auto" });
  });
  afterEach(() => {
    useRun.setState({ jobs: {} });
    useProject.setState({ project: null });
  });

  it("is kept while it runs, is what Stop ends, and goes when it is over", async () => {
    await runAuto();
    expect(useExecution.getState()).toMatchObject({ autoRunId: "run_auto", manualRunId: null });
    await cancelActiveRun();
    expect(requestMock).toHaveBeenLastCalledWith(
      expect.anything(),
      "delete",
      "/api/v1/projects/{project_id}/runs/{run_id}",
      { path: { project_id: PROJECT, run_id: "run_auto" } },
    );
    useRun.setState({ jobs: job("cancelled") });
    expect(useExecution.getState().autoRunId).toBeNull();
  });

  it("is not kept for a run that was over before the engine answered", async () => {
    useRun.setState({ jobs: job("succeeded") });
    await runAuto();
    expect(useExecution.getState().autoRunId).toBeNull();
  });
});

describe("Stop switches Auto-run off (plan_phase7.md §6.5)", () => {
  beforeEach(() => {
    useExecution.setState({ autoRun: true, manualRunId: null, stoppedAutoRunNotice: false });
  });
  afterEach(() => {
    useExecution.setState({ autoRun: true, manualRunId: null, stoppedAutoRunNotice: false });
  });

  it("says so once, until Auto-run is on again or the notice is dismissed", async () => {
    await cancelActiveRun();
    expect(useExecution.getState()).toMatchObject({ autoRun: false, stoppedAutoRunNotice: true });
    useExecution.getState().setAutoRunEnabled(true);
    expect(useExecution.getState()).toMatchObject({ autoRun: true, stoppedAutoRunNotice: false });

    await cancelActiveRun();
    useExecution.getState().toggleAutoRun();
    expect(useExecution.getState()).toMatchObject({ autoRun: true, stoppedAutoRunNotice: false });

    await cancelActiveRun();
    useExecution.getState().dismissStoppedNotice();
    expect(useExecution.getState()).toMatchObject({ autoRun: false, stoppedAutoRunNotice: false });
  });

  it("shows no notice when Auto-run was off already", async () => {
    useExecution.setState({ autoRun: false });
    await cancelActiveRun();
    expect(useExecution.getState().stoppedAutoRunNotice).toBe(false);
  });
});

describe("uiLanguage", () => {
  afterEach(async () => {
    await i18next.changeLanguage("en");
  });

  it.each(LANGUAGES)("asks for reports in the language of the app: %s", async (language) => {
    await i18next.changeLanguage(language);
    expect(uiLanguage()).toBe(language);
  });
});

describe("exportProjectVcz", () => {
  const job = { export_id: "exp_1", output_path: "/out/p.vcz", status: "succeeded" };

  beforeEach(() => {
    requestMock.mockReset();
    toastSuccess.mockReset();
    window.vibechem = {
      saveFile: () => Promise.resolve("/out/p.vcz"),
    } as unknown as NonNullable<typeof window.vibechem>;
    useProject.setState({ project: { project_id: PROJECT, name: "p" } as never });
    usePipeline.setState({ meta: null });
    useExecution.setState({ error: null, refusalKey: null });
  });
  afterEach(() => {
    delete window.vibechem;
    useProject.setState({ project: null });
  });

  it("says that linked files were left out", async () => {
    requestMock.mockImplementation((_c: unknown, method: string) =>
      Promise.resolve(
        method === "post" ? job : { ...job, preflight: { warnings: ["LINKED_FILES_SKIPPED"] } },
      ),
    );
    const [first, second] = [exportProjectVcz("Export"), exportProjectVcz("Export")];
    await expect(second).resolves.toBeNull(); // one archive at a time
    await expect(first).resolves.toBe("exp_1");
    expect(toastSuccess).toHaveBeenCalledExactlyOnceWith("Saved to p.vcz");
    expect(useExecution.getState().refusalKey).toBe("warnings.linked.files_skipped");
  });

  it("shows the failure of the background job", async () => {
    requestMock.mockResolvedValue({ ...job, status: "failed", error: null });
    await expect(exportProjectVcz("Export")).resolves.toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(useExecution.getState().error).toBeInstanceOf(EngineRequestError);
  });
});
