// SPDX-License-Identifier: GPL-3.0-or-later
// Component tests for the window frame: TitleBar, TopBar, the "Auto-run is off" banner, Settings.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "@/api/client";
import i18n from "@/i18n";
import { usePredict } from "@/predict/predictData";
import { registerCommandHandler } from "@/state/commands";
import { useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { markSaved, useProject } from "@/state/project";
import { EMPTY, EMPTY_HUD, useRun } from "@/state/run";

import { TitleBar } from "./TitleBar";
import { TopBar, type TopBarProps } from "./TopBar";

const requestMock = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: requestMock,
}));
vi.mock("@/library/useBlocks", () => ({ useBlocks: () => ({ data: undefined }) }));

const PROJECT = {
  project_id: "prj_1",
  name: "My Demo",
  path: "projects/my demo",
  format_version: 1,
  created_at: "2026-12-09T00:00:00Z",
  updated_at: "2026-12-09T00:00:00Z",
  datasets: [],
  pipelines: ["ppl_1"],
};
const block = (node_id: string, block_id: string) => ({
  node_id,
  block_id,
  block_version: "1.0.0",
  params: {},
  position: { x: 0, y: 0 },
  label: null,
});
const DOC = {
  pipeline_id: "ppl_1",
  name: "My Demo",
  revision: 1,
  format_version: 3 as const,
  created_at: "2026-12-16T00:00:00Z",
  updated_at: "2026-12-16T00:00:00Z",
  groups: [],
  frames: [],
  nodes: [block("nd_1", "model.pls"), block("nd_2", "preprocess.snv")],
  edges: [],
};
const DONE = { state: "done" as const, warning: false, stored: true };

type Bridge = NonNullable<Window["vibechem"]>;
function bridge(parts: Partial<Bridge>): void {
  window.vibechem = parts as Bridge;
}

function renderBar(props: Partial<TopBarProps> = {}) {
  const onOpenJobs = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TopBar onOpenJobs={onOpenJobs} {...props} />
    </QueryClientProvider>,
  );
  return onOpenJobs;
}

function openPipeline(selected: readonly string[] = []) {
  useProject.setState({ project: PROJECT });
  usePipeline.getState().load(DOC);
  usePipeline.setState((s) => ({
    nodes: s.nodes.map((n) => ({ ...n, selected: selected.includes(n.id) })),
  }));
  markSaved();
}

/** Open the menu of a split button; returns how to find its items by name. */
async function openMenu(name: string) {
  fireEvent.keyDown(screen.getByRole("button", { name }), { key: "Enter" });
  await screen.findByRole("menu");
  return (item: string | RegExp) => screen.getByRole("menuitem", { name: item });
}
const isOff = (item: HTMLElement) => item.getAttribute("aria-disabled") === "true";

/** Bodies sent to the exports route. */
const exportsPosted = () =>
  requestMock.mock.calls
    .filter((call) => String(call[2]).endsWith("exports"))
    .map((call) => (call[3] as { body: unknown }).body);

beforeEach(async () => {
  await i18n.changeLanguage("en");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView ??= () => undefined;
  requestMock.mockImplementation((_c: unknown, _method: string, path: string) =>
    Promise.resolve(
      path.endsWith("exports")
        ? { export_id: "exp_1", status: "succeeded", output_path: "out" }
        : { runs: [] },
    ),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  requestMock.mockReset();
  delete window.vibechem;
  useExecution.setState({
    autoRun: true,
    manualRunId: null,
    error: null,
    refusalKey: null,
    stoppedAutoRunNotice: false,
  });
  useProject.setState({ project: null, save: null, error: null, checked: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
  usePredict.setState({ open: false });
  useRun.setState(EMPTY);
});

describe("TitleBar", () => {
  it("shows the logo in the VibeChem heading, and that no project is open", () => {
    render(<TitleBar />);
    const logo = screen.getByRole("heading", { name: "VibeChem" }).querySelector("img");
    expect(logo?.getAttribute("src")).toBeTruthy();
    expect(logo?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByText("No project open")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([
    ["saved", "Saved"],
    ["saving", "Saving…"],
    ["failed", "Save failed"],
  ] as const)("shows the save state %s", (save, text) => {
    useProject.setState({ project: PROJECT, save });
    render(<TitleBar />);
    expect(screen.getByRole("status").textContent).toBe(text);
  });

  it("opens the project folder from the project name; Escape closes it", async () => {
    useProject.setState({ project: PROJECT });
    render(<TitleBar />);
    const name = screen.getByRole("button", { name: "My Demo" });
    fireEvent.click(name);
    const popover = screen.getByRole("dialog", { name: "Project folder" });
    expect(within(popover).getByText(PROJECT.path)).toBeDefined();
    fireEvent.keyDown(popover, { key: "Escape" });
    await waitFor(() => {
      expect(document.activeElement).toBe(name);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("TopBar actions", () => {
  it("names every primary action in text and leaves the retired buttons out", () => {
    renderBar();
    expect(screen.getByRole("button", { name: "Import data" }).textContent).toBe("Import data");
    expect(screen.getByRole("button", { name: "Open project" }).textContent).toBe("Open");
    expect(screen.getByRole("button", { name: "Save & Export" }).textContent).toBe("Save & Export");
    expect(screen.getByRole("button", { name: "Run" }).textContent).toBe("Run");
    for (const name of ["Predict", "Guided", "Export", "Run next block", "Group selected blocks"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("without a project, only Open works and every menu item says why it does not", async () => {
    renderBar();
    for (const name of ["Import data", "Save & Export", "Run"]) {
      expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    }
    expect(screen.getByRole("button", { name: "Open project" }).hasAttribute("disabled")).toBe(
      false,
    );
    await openMenu("Save and export options");
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(8);
    for (const item of items) {
      expect(isOff(item)).toBe(true);
      expect(item.textContent).toContain("Open or create a project first.");
    }
  });

  it("exports a model or figures from Save & Export once App gives the commands", async () => {
    const model = vi.fn();
    const figure = vi.fn();
    openPipeline();
    renderBar();
    let item = await openMenu("Save and export options");
    expect(isOff(item(/Model \(\.vcm\)/))).toBe(true);
    expect(item(/Model \(\.vcm\)/).textContent).toContain("No model selected");
    let stops: (() => void)[] = [];
    act(() => {
      stops = [
        registerCommandHandler("file.export_model", model),
        registerCommandHandler("file.export_figure", figure),
      ];
    });
    fireEvent.click(item(/Model \(\.vcm\)/));
    expect(model).toHaveBeenCalledOnce();
    // The closing menu hands the focus back to its button before it can be opened again.
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Save and export options" }),
      );
    });
    item = await openMenu("Save and export options");
    fireEvent.click(item(/Figures/));
    expect(figure).toHaveBeenCalledOnce();
    act(() => {
      for (const stop of stops) stop();
    });
  });

  it("imports a data file; a failure is dismissible and goes with its project", async () => {
    const pickDataFile = vi.fn().mockResolvedValue("nir.csv");
    bridge({ pickDataFile });
    requestMock.mockRejectedValue(new EngineRequestError(500));
    openPipeline();
    renderBar();
    fireEvent.click(screen.getByRole("button", { name: "Import data" }));
    expect((await screen.findByRole("alert")).textContent).toContain("HTTP 500");
    expect(pickDataFile).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Import data" }));
    await screen.findByRole("alert");
    act(() => {
      useProject.setState({ project: { ...PROJECT, project_id: "prj_2" } });
    });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("gives the focus back to the Import button after an import from its menu", async () => {
    bridge({ pickDataFile: vi.fn().mockResolvedValue(null) });
    openPipeline();
    renderBar();
    const { useImport } = await import("@/data/importData");
    const item = await openMenu("More ways to bring in data");
    fireEvent.click(item(/Import files/));
    await waitFor(() => {
      expect(useImport.getState().opener).toBe(screen.getByRole("button", { name: "Import data" }));
    });
  });

  it("applies a saved model and opens the example data from the import menu", async () => {
    useProject.setState({ project: PROJECT });
    const onExampleData = vi.fn();
    renderBar({ onExampleData });
    let item = await openMenu("More ways to bring in data");
    fireEvent.click(item("Apply a saved model (.vcm)"));
    expect(usePredict.getState().open).toBe(true);
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull();
    });
    item = await openMenu("More ways to bring in data");
    expect(item("Close predict panel")).toBeDefined();
    fireEvent.click(item("Example data"));
    expect(onExampleData).toHaveBeenCalledTimes(1);
  });

  it("opens and creates projects from the Open button", async () => {
    const pickFolder = vi.fn().mockResolvedValue(null);
    bridge({ pickFolder });
    renderBar();
    const open = screen.getByRole("button", { name: "Open project" });
    fireEvent.click(open);
    await waitFor(() => {
      expect(pickFolder).toHaveBeenLastCalledWith("Choose a project folder");
    });
    await waitFor(() => {
      expect(open.hasAttribute("disabled")).toBe(false);
    });
    const item = await openMenu("More project options");
    fireEvent.click(item(/New project/));
    await waitFor(() => {
      expect(pickFolder).toHaveBeenLastCalledWith("Choose an empty folder for the new project");
    });
  });
});

describe("Save & Export", () => {
  it("saves the edited pipeline on the main click", async () => {
    openPipeline();
    renderBar();
    act(() => {
      usePipeline.setState((s) => ({
        nodes: s.nodes.map((n) => ({ ...n, position: { x: 5, y: 5 } })),
      }));
    });
    fireEvent.click(screen.getByRole("button", { name: "Save & Export" }));
    await waitFor(() => {
      expect(requestMock).toHaveBeenCalledWith(
        { port: 1, token: "t" },
        "put",
        "/api/v1/projects/{project_id}/pipelines/{pipeline_id}",
        expect.objectContaining({ path: { project_id: "prj_1", pipeline_id: "ppl_1" } }),
      );
    });
  });

  it("shows a save failure in words", () => {
    useProject.setState({ project: PROJECT, save: "failed", error: new EngineRequestError(500) });
    renderBar();
    expect(screen.getByRole("alert").textContent).toBe("The engine returned an error (HTTP 500).");
  });

  it("needs a block for the script and one finished selected block for a report", async () => {
    openPipeline(["nd_1", "nd_2"]);
    useRun.setState({ nodes: { nd_1: DONE, nd_2: DONE } });
    renderBar();
    const item = await openMenu("Save and export options");
    expect(isOff(item("Export Python script (.py)"))).toBe(false);
    expect(isOff(item(/Export HTML report/))).toBe(true);
    expect(screen.getAllByText("Select one finished block")).toHaveLength(2);
    act(() => {
      usePipeline.setState((s) => ({
        nodes: s.nodes.map((n) => ({ ...n, selected: n.id === "nd_1" })),
      }));
    });
    expect(isOff(item("Export HTML report"))).toBe(false);
    expect(isOff(item("Export PDF report"))).toBe(false);
    act(() => {
      useRun.setState({ nodes: { nd_1: { ...DONE, state: "running" } } });
    });
    expect(isOff(item(/Export HTML report/))).toBe(true);
    act(() => {
      usePipeline.setState({ nodes: [] });
    });
    expect(item(/Export Python script/).textContent).toContain("Add blocks to the pipeline first.");
  });

  it.each([
    [
      /Save project copy \(\.vcz\)/,
      "Export VibeChem project archive",
      "My_Demo.vcz",
      { kind: "project", format: "vcz", options: { include_cache: false } },
    ],
    [
      /Export Python script/,
      "Export Python script",
      "My_Demo.py",
      { kind: "python", format: "py", pipeline_id: "ppl_1", options: {} },
    ],
    [
      /Export HTML report/,
      "Export HTML report",
      "My_Demo-nd_1.html",
      {
        kind: "report",
        format: "html",
        pipeline_id: "ppl_1",
        node_id: "nd_1",
        options: { language: "en" },
      },
    ],
  ])("exports with %s", async (name, title, file, body) => {
    const saveFile = vi.fn().mockResolvedValue("out");
    bridge({ saveFile });
    openPipeline(["nd_1"]);
    useRun.setState({ nodes: { nd_1: DONE } });
    renderBar();
    const item = await openMenu("Save and export options");
    fireEvent.click(item(name));
    await waitFor(() => {
      expect(exportsPosted()).toEqual([{ ...body, output_path: "out" }]);
    });
    expect(saveFile.mock.calls[0]?.slice(0, 2)).toEqual([title, file]);
  });

  it("exports a PDF report through the temporary HTML file", async () => {
    const printReportPdf = vi.fn().mockResolvedValue(undefined);
    const discardReport = vi.fn().mockResolvedValue(undefined);
    bridge({
      saveFile: vi.fn().mockResolvedValue("report.pdf"),
      reportTempPath: vi.fn().mockResolvedValue("report.html"),
      printReportPdf,
      discardReport,
    });
    openPipeline(["nd_1"]);
    useRun.setState({ nodes: { nd_1: DONE } });
    renderBar();
    const item = await openMenu("Save and export options");
    fireEvent.click(item(/Export PDF report/));
    await waitFor(() => {
      expect(printReportPdf).toHaveBeenCalledWith("report.pdf");
    });
    expect(exportsPosted()).toMatchObject([{ kind: "report", output_path: "report.html" }]);
    expect(discardReport).not.toHaveBeenCalled();
  });

  it("asks the engine for nothing when the save dialog is cancelled", async () => {
    const saveFile = vi.fn().mockResolvedValue(null);
    bridge({ saveFile });
    openPipeline();
    renderBar();
    const item = await openMenu("Save and export options");
    fireEvent.click(item(/Export Python script/));
    await waitFor(() => {
      expect(saveFile).toHaveBeenCalledTimes(1);
    });
    expect(exportsPosted()).toEqual([]);
  });
});

describe("Stop and the Auto-run banner", () => {
  it("Stop says that Auto-run is off, until it is turned back on", () => {
    openPipeline();
    useExecution.setState({ manualRunId: "run_1" });
    renderBar();
    expect(screen.queryByText("Stopped. Auto-run is now off.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getByRole("status").textContent).toContain("Stopped. Auto-run is now off.");
    const auto = screen.getByRole("switch", { name: "Auto-run" });
    expect(auto.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Turn back on" }));
    expect(auto.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("can be dismissed with Auto-run left off", () => {
    useExecution.setState({ autoRun: false, stoppedAutoRunNotice: true });
    renderBar();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(useExecution.getState().autoRun).toBe(false);
  });
});

describe("the rest of the bar", () => {
  it("shows why a run failed when no block did, and opens Jobs (R124)", () => {
    useRun.setState({
      hud: {
        ...EMPTY_HUD,
        kind: "error",
        failure: {
          code: "RUN_OUT_OF_MEMORY",
          messageKey: "errors.run.out_of_memory",
          params: {},
        },
      },
    });
    const onOpenJobs = renderBar();
    const pill = screen.getByTestId("progress-pill");
    expect(pill.textContent).toContain("Out of memory");
    fireEvent.click(pill);
    expect(onOpenJobs).toHaveBeenCalledTimes(1);
  });

  it("keeps the theme inside Settings, where every on/off setting is a switch", () => {
    renderBar();
    expect(screen.queryByRole("switch", { name: "Night theme" })).toBeNull();
    const button = screen.getByRole("button", { name: "Settings" });
    fireEvent.click(button);
    const panel = within(screen.getByRole("group", { name: "Settings" }));
    for (const name of ["Night theme", "Auto-run", "Show tips for students"]) {
      expect(panel.getByRole("switch", { name })).toBeDefined();
    }
    expect(panel.queryByRole("checkbox")).toBeNull();
    expect(panel.getByRole("combobox", { name: "CPU cores to use" })).toBeDefined();
    fireEvent.click(panel.getByRole("switch", { name: "Auto-run" }));
    expect(useExecution.getState().autoRun).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Settings" })).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
