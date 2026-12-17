// SPDX-License-Identifier: GPL-3.0-or-later
// Component tests for ExecutionToolbar: accessible names, Auto-run toggle, Stop guard (T4.09b).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { markSaved, useProject } from "@/state/project";
import { useRun } from "@/state/run";

import { ExecutionToolbar } from "./ExecutionToolbar";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete window.vibechem;
  useExecution.setState({ autoRun: true, manualRunId: null, focusNodeRequest: null, error: null });
  useProject.setState({ project: null, save: null, error: null, checked: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
  useRun.setState({ nodes: {} });
});

describe("ExecutionToolbar", () => {
  it("renders icon-only buttons with accessible names and toggles Auto-run", () => {
    render(<ExecutionToolbar />);

    const runBtn = screen.getByRole("button", { name: "Run" });
    expect(runBtn.textContent).toBe("");
    // No project and no drawn pipeline: nothing to run.
    expect(runBtn.hasAttribute("disabled")).toBe(true);

    expect(screen.getByRole("button", { name: "Run to selected" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "Run next block" }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(screen.getByRole("button", { name: "Stop" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /Pause/i })).toBeNull();

    const autoBtn = screen.getByRole("button", { name: "Auto-run light blocks: on" });
    expect(autoBtn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(autoBtn);
    expect(useExecution.getState().autoRun).toBe(false);
    expect(
      screen
        .getByRole("button", { name: "Auto-run light blocks: off" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("enables Stop only while a manual run is active", () => {
    useExecution.setState({ manualRunId: "run_manual_1" });
    render(<ExecutionToolbar />);
    expect(screen.getByRole("button", { name: "Stop" }).hasAttribute("disabled")).toBe(false);
  });

  it("opens the Export menu and exports a project .vcz archive", async () => {
    useProject.setState({
      project: {
        project_id: "prj_export",
        name: "My Demo",
        path: "/tmp/demo",
        format_version: 1,
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
        datasets: [],
        pipelines: ["ppl_1"],
      },
    });
    const saveFile = vi.fn().mockResolvedValue("/tmp/My_Demo.vcz");
    window.vibechem = {
      engine: vi.fn().mockResolvedValue({ port: 4321, token: "tok" }),
      pickFolder: vi.fn().mockResolvedValue(null),
      pickDataFile: vi.fn().mockResolvedValue(null),
      saveFile,
      setTheme: vi.fn().mockResolvedValue(undefined),
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ export_id: "exp_1", status: "queued" }), {
        status: 202,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(<ExecutionToolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(screen.getByRole("menuitem", { name: "Export pipeline (.vcp.json)" })).toBeDefined();

    fireEvent.click(screen.getByRole("menuitem", { name: "Export project (.vcz)" }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    expect(saveFile).toHaveBeenCalledWith("Export VibeChem project archive", "My_Demo.vcz");
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:4321/api/v1/projects/prj_export/exports");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "project",
      format: "vcz",
      output_path: "/tmp/My_Demo.vcz",
      options: { include_cache: false },
    });
  });

  it("does not call the engine when the .vcz save dialog is cancelled", async () => {
    useProject.setState({
      project: {
        project_id: "prj_cancel",
        name: "Demo",
        path: "/tmp/demo",
        format_version: 1,
        created_at: "2026-12-09T00:00:00Z",
        updated_at: "2026-12-09T00:00:00Z",
        datasets: [],
        pipelines: ["ppl_1"],
      },
    });
    window.vibechem = {
      engine: vi.fn().mockResolvedValue({ port: 4321, token: "tok" }),
      pickFolder: vi.fn().mockResolvedValue(null),
      pickDataFile: vi.fn().mockResolvedValue(null),
      saveFile: vi.fn().mockResolvedValue(null),
      setTheme: vi.fn().mockResolvedValue(undefined),
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(<ExecutionToolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Export project (.vcz)" }));

    await waitFor(() => {
      expect(window.vibechem?.saveFile).toHaveBeenCalledTimes(1);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

const EXPORT_PROJECT = {
  project_id: "prj_export",
  name: "My Demo",
  path: "/tmp/demo",
  format_version: 1,
  created_at: "2026-12-09T00:00:00Z",
  updated_at: "2026-12-09T00:00:00Z",
  datasets: [],
  pipelines: ["ppl_1"],
};

const EXPORT_DOC = {
  pipeline_id: "ppl_1",
  name: "My Demo",
  revision: 1,
  format_version: 2 as const,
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
    {
      node_id: "nd_2",
      block_id: "preprocess.snv",
      block_version: "1.0.0",
      params: {},
      position: { x: 200, y: 0 },
      label: null,
    },
  ],
  edges: [],
};

type VibechemBridge = NonNullable<Window["vibechem"]>;

function stubBridge(overrides: Partial<VibechemBridge> = {}): VibechemBridge {
  const bridge: VibechemBridge = {
    engine: vi.fn().mockResolvedValue({ port: 4321, token: "tok" }),
    pickFolder: vi.fn().mockResolvedValue(null),
    pickDataFile: vi.fn().mockResolvedValue(null),
    saveFile: vi.fn().mockResolvedValue("/tmp/My_Demo.py"),
    setTheme: vi.fn().mockResolvedValue(undefined),
    reportTempPath: vi.fn().mockResolvedValue("/tmp/vibechem-report.html"),
    printReportPdf: vi.fn().mockResolvedValue(undefined),
    discardReport: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  window.vibechem = bridge;
  return bridge;
}

function openExportMenu(selected: string[] = []) {
  useProject.setState({ project: EXPORT_PROJECT, checked: null });
  usePipeline.getState().load(EXPORT_DOC);
  if (selected.length > 0) {
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, selected: selected.includes(n.id) })),
    }));
  }
  markSaved();
  render(<ExecutionToolbar />);
  fireEvent.click(screen.getByRole("button", { name: "Export" }));
}

function exportResponse(outputPath: string): Response {
  return new Response(
    JSON.stringify({ export_id: "exp_1", status: "succeeded", output_path: outputPath }),
    { status: 202, headers: { "Content-Type": "application/json" } },
  );
}

describe("ExecutionToolbar export menu (T6.14b cp2)", () => {
  it("shows the Python and report export items alongside the existing two", () => {
    stubBridge();
    openExportMenu();

    expect(screen.getByRole("menuitem", { name: "Export pipeline (.vcp.json)" })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: "Export project (.vcz)" })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: /Python script \(\.py\)/ })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: /Report \(HTML\)/ })).toBeDefined();
    expect(screen.getByRole("menuitem", { name: /Report \(PDF\)/ })).toBeDefined();
  });

  it("disables the report items with a visible reason until exactly one finished block is selected", () => {
    stubBridge();
    openExportMenu();

    const htmlItem = screen.getByRole("menuitem", { name: /Report \(HTML\)/ });
    const pdfItem = screen.getByRole("menuitem", { name: /Report \(PDF\)/ });
    expect(htmlItem.hasAttribute("disabled")).toBe(true);
    expect(pdfItem.hasAttribute("disabled")).toBe(true);
    expect(screen.getAllByText("Select one finished block")).toHaveLength(2);

    // Two selected, even if both finished: still disabled.
    act(() => {
      useRun.setState({
        nodes: {
          nd_1: { state: "done", warning: false, stored: true },
          nd_2: { state: "done", warning: false, stored: true },
        },
      });
      usePipeline.setState((s) => ({
        nodes: s.nodes.map((n) => ({ ...n, selected: true })),
      }));
    });
    expect(screen.getByRole("menuitem", { name: /Report \(HTML\)/ }).hasAttribute("disabled")).toBe(
      true,
    );

    // One selected but not finished: disabled.
    act(() => {
      usePipeline.setState((s) => ({
        nodes: s.nodes.map((n) => ({ ...n, selected: n.id === "nd_1" })),
      }));
      useRun.setState({
        nodes: {
          nd_1: { state: "running", warning: false, stored: false },
          nd_2: { state: "done", warning: false, stored: true },
        },
      });
    });
    expect(screen.getByRole("menuitem", { name: /Report \(HTML\)/ }).hasAttribute("disabled")).toBe(
      true,
    );

    // Exactly one selected and finished: enabled, reason gone.
    act(() => {
      useRun.setState({
        nodes: {
          nd_1: { state: "done", warning: false, stored: true },
          nd_2: { state: "done", warning: false, stored: true },
        },
      });
    });
    expect(screen.getByRole("menuitem", { name: /Report \(HTML\)/ }).hasAttribute("disabled")).toBe(
      false,
    );
    expect(screen.getByRole("menuitem", { name: /Report \(PDF\)/ }).hasAttribute("disabled")).toBe(
      false,
    );
    expect(screen.queryByText("Select one finished block")).toBeNull();
  });

  it("enables the Python item when a project is open and the pipeline has nodes", () => {
    stubBridge();
    openExportMenu();
    expect(
      screen.getByRole("menuitem", { name: /Python script \(\.py\)/ }).hasAttribute("disabled"),
    ).toBe(false);
  });

  it("clicks Python script and posts the exact python export body", async () => {
    const saveFile = vi.fn().mockResolvedValue("/tmp/My_Demo.py");
    stubBridge({ saveFile });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(exportResponse("/tmp/My_Demo.py"));
    openExportMenu();

    fireEvent.click(screen.getByRole("menuitem", { name: /Python script \(\.py\)/ }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    expect(saveFile).toHaveBeenCalledWith("Export Python script", "My_Demo.py", "py");
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:4321/api/v1/projects/prj_export/exports");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "python",
      format: "py",
      pipeline_id: "ppl_1",
      output_path: "/tmp/My_Demo.py",
      options: {},
    });
  });

  it("clicks Report (HTML) and posts the report export body with the UI language", async () => {
    const saveFile = vi.fn().mockResolvedValue("/tmp/My_Demo-nd_1.html");
    stubBridge({ saveFile });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(exportResponse("/tmp/My_Demo-nd_1.html"));
    openExportMenu(["nd_1"]);
    act(() => {
      useRun.setState({ nodes: { nd_1: { state: "done", warning: false, stored: true } } });
    });

    fireEvent.click(screen.getByRole("menuitem", { name: /Report \(HTML\)/ }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    expect(saveFile).toHaveBeenCalledWith("Export HTML report", "My_Demo-nd_1.html", "html");
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "report",
      format: "html",
      pipeline_id: "ppl_1",
      node_id: "nd_1",
      output_path: "/tmp/My_Demo-nd_1.html",
      options: { language: "en" },
    });
  });

  it("clicks Report (PDF): exports to the temp path and prints the chosen PDF", async () => {
    const saveFile = vi.fn().mockResolvedValue("/tmp/My_Demo-nd_1.pdf");
    const reportTempPath = vi.fn().mockResolvedValue("/tmp/vibechem-report-1.html");
    const printReportPdf = vi.fn().mockResolvedValue(undefined);
    const discardReport = vi.fn().mockResolvedValue(undefined);
    stubBridge({ saveFile, reportTempPath, printReportPdf, discardReport });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(exportResponse("/tmp/vibechem-report-1.html"));
    openExportMenu(["nd_1"]);
    act(() => {
      useRun.setState({ nodes: { nd_1: { state: "done", warning: false, stored: true } } });
    });

    fireEvent.click(screen.getByRole("menuitem", { name: /Report \(PDF\)/ }));

    await waitFor(() => {
      expect(printReportPdf).toHaveBeenCalledWith("/tmp/My_Demo-nd_1.pdf");
    });
    expect(saveFile).toHaveBeenCalledWith("Export PDF report", "My_Demo-nd_1.pdf", "pdf");
    expect(reportTempPath).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "report",
      format: "html",
      pipeline_id: "ppl_1",
      node_id: "nd_1",
      output_path: "/tmp/vibechem-report-1.html",
      options: { language: "en" },
    });
    expect(discardReport).not.toHaveBeenCalled();
  });

  it("does not call the engine when the Python or report save dialog is cancelled", async () => {
    const saveFile = vi.fn().mockResolvedValue(null);
    stubBridge({ saveFile });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    openExportMenu(["nd_1"]);
    act(() => {
      useRun.setState({ nodes: { nd_1: { state: "done", warning: false, stored: true } } });
    });

    fireEvent.click(screen.getByRole("menuitem", { name: /Python script \(\.py\)/ }));
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(1);
    });
    // Reopen the menu for the report item.
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Report \(HTML\)/ }));
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(2);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
