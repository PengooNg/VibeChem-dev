// SPDX-License-Identifier: GPL-3.0-or-later
// Component tests for ExecutionToolbar: accessible names, Auto-run toggle, Stop guard (T4.09b).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import "@/i18n";
import { useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

import { ExecutionToolbar } from "./ExecutionToolbar";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete window.vibechem;
  useExecution.setState({ autoRun: true, manualRunId: null, focusNodeRequest: null, error: null });
  useProject.setState({ project: null, save: null, error: null, checked: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
});

describe("ExecutionToolbar", () => {
  it("renders icon-only buttons with accessible names and toggles Auto-run", () => {
    const onFallbackRun = vi.fn();
    render(<ExecutionToolbar onFallbackRun={onFallbackRun} fallbackRunning={false} />);

    const runBtn = screen.getByRole("button", { name: "Run" });
    expect(runBtn.textContent).toBe("");
    fireEvent.click(runBtn);
    expect(onFallbackRun).toHaveBeenCalledTimes(1);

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
    render(<ExecutionToolbar onFallbackRun={vi.fn()} fallbackRunning={false} />);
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
      saveFile,
      setTheme: vi.fn().mockResolvedValue(undefined),
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ export_id: "exp_1", status: "queued" }), {
        status: 202,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(<ExecutionToolbar onFallbackRun={vi.fn()} fallbackRunning={false} />);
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
      saveFile: vi.fn().mockResolvedValue(null),
      setTheme: vi.fn().mockResolvedValue(undefined),
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(<ExecutionToolbar onFallbackRun={vi.fn()} fallbackRunning={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Export project (.vcz)" }));

    await waitFor(() => {
      expect(window.vibechem?.saveFile).toHaveBeenCalledTimes(1);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
