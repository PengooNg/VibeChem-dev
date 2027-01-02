// SPDX-License-Identifier: GPL-3.0-or-later
// Component tests for the window frame: TitleBar, TopBar, the "Auto-run off" pill, Settings.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "@/api/client";
import i18n from "@/i18n";
import { usePredict } from "@/predict/predictData";
import { useTheme } from "@/settings/theme";
import { registerCommandHandler } from "@/state/commands";
import { useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { markSaved, useProject } from "@/state/project";
import { useRecents } from "@/state/recents";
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

  it("saves an untitled project with one click on its name", async () => {
    const pickFolder = vi.fn(() => Promise.resolve(null));
    bridge({ pickFolder });
    openPipeline();
    useProject.setState({ isScratch: true });
    render(<TitleBar />);
    const button = screen.getByRole("button", { name: "Untitled project · Unsaved" });
    expect(button.title).toContain("not saved yet");
    fireEvent.click(button);
    await waitFor(() => expect(pickFolder).toHaveBeenCalledOnce());
    useProject.setState({ isScratch: false });
  });

  it("shows the project folder in the file manager, and says when it cannot", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const showInFolder = vi.fn(() => Promise.reject(new Error("gone")));
    bridge({ project: { showInFolder } as never });
    openPipeline();
    render(<TitleBar />);
    fireEvent.click(screen.getByRole("button", { name: "My Demo" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show in folder" }));
    expect(showInFolder).toHaveBeenCalledWith("projects/my demo");
    expect((await screen.findByRole("alert")).textContent).toContain("could not be opened");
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
    const popover = screen.getByRole("dialog", { name: "Project" });
    expect(within(popover).getByText(PROJECT.path)).toBeDefined();
    fireEvent.keyDown(popover, { key: "Escape" });
    await waitFor(() => {
      expect(document.activeElement).toBe(name);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the name of the project", () => {
  it("is changed from the title bar, and only when it is another one", async () => {
    useProject.setState({ project: PROJECT, isScratch: false });
    render(<TitleBar />);
    fireEvent.click(screen.getByRole("button", { name: "My Demo" }));
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Project name" });
    const rename = screen.getByRole<HTMLButtonElement>("button", { name: "Rename" });
    expect(field.value).toBe("My Demo");
    expect(rename.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "  " } });
    expect(rename.disabled).toBe(true);
    fireEvent.change(field, { target: { value: " Honey " } });
    expect(rename.disabled).toBe(false);
    requestMock.mockImplementation((_c: unknown, method: string) =>
      Promise.resolve(
        method === "patch"
          ? { ...PROJECT, name: "Honey" }
          : { valid: true, leakage_safe: true, stale_nodes: [], issues: [] },
      ),
    );
    fireEvent.click(rename);
    expect(await screen.findByRole("button", { name: "Honey" })).toBeTruthy();
    expect(requestMock.mock.calls[0]?.slice(1)).toEqual([
      "patch",
      "/api/v1/projects/{project_id}",
      { path: { project_id: "prj_1" }, body: { name: "Honey" } },
    ]);
  });
});

describe("recent projects and files", () => {
  afterEach(() => {
    useRecents.setState({ projects: [], files: [] });
  });

  it("are in the menus of Open and Import data, without the open project", async () => {
    useProject.setState({ project: PROJECT });
    useRecents.setState({ projects: [PROJECT.path, "C:/lab/Oil"], files: ["C:/data/honey.csv"] });
    renderBar();
    const project = await openMenu("More project options");
    expect(project(/^Oil/).textContent).toBe("OilC:/lab");
    expect(screen.queryByText(PROJECT.path.split("/").at(-1) ?? "")).toBeNull();
    cleanup();
    renderBar();
    const file = await openMenu("More ways to bring in data");
    expect(file(/^honey/).textContent).toBe("honey.csvC:/data");
  });
});

describe("TopBar actions", () => {
  it("names every primary action in text and leaves the retired buttons out", () => {
    renderBar();
    expect(screen.getByRole("button", { name: "Import data" }).textContent).toBe("Import data");
    expect(screen.getByRole("button", { name: "Open project" }).textContent).toBe("Open");
    expect(screen.getByRole("button", { name: "Save & Export" }).textContent).toBe("Save & Export");
    expect(screen.getByRole("button", { name: "Run" }).textContent).toBe("Run");
    for (const name of ["Predict", "Guided", "Export", "Run next node", "Group selected nodes"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("without a project, only Open works and the all-disabled menus cannot open", () => {
    renderBar();
    for (const name of ["Import data", "Save & Export", "Run"]) {
      expect(screen.getByRole("button", { name }).hasAttribute("disabled")).toBe(true);
    }
    expect(screen.getByRole("button", { name: "Open project" }).hasAttribute("disabled")).toBe(
      false,
    );
    for (const menuName of ["More ways to bring in data", "Save and export options"]) {
      const trigger = screen.getByRole("button", { name: menuName });
      expect(trigger.hasAttribute("disabled")).toBe(true);
      fireEvent.keyDown(trigger, { key: "Enter" });
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
    }
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("exports a model or figures from Save & Export once App gives the commands", async () => {
    const model = vi.fn();
    const figure = vi.fn();
    openPipeline();
    renderBar();
    let item = await openMenu("Save and export options");
    expect(isOff(item(/Export model/))).toBe(true);
    expect(item(/Export model/).textContent).toContain("Select a model");
    let stops: (() => void)[] = [];
    act(() => {
      stops = [
        registerCommandHandler("file.export_model", model),
        registerCommandHandler("file.export_figure", figure),
      ];
    });
    fireEvent.click(item(/Export model/));
    expect(model).toHaveBeenCalledOnce();
    // The closing menu hands the focus back to its button before it can be opened again.
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Save and export options" }),
      );
    });
    item = await openMenu("Save and export options");
    fireEvent.click(item(/Export figures/));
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
    expect((await screen.findByRole("alert")).textContent).toContain("could not do this");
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
    fireEvent.click(item(/Import data/));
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
    fireEvent.click(item("Example datasets"));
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

  it("opens a project copy from the menu beside Open", async () => {
    const pickProjectArchive = vi.fn().mockResolvedValue(null);
    bridge({ pickProjectArchive } as Partial<Bridge>);
    renderBar();
    const item = await openMenu("More project options");
    fireEvent.click(item(/Open project copy/));
    await waitFor(() => {
      expect(pickProjectArchive).toHaveBeenCalledWith(
        "Choose a project copy (.vcz)",
        "VibeChem project copy",
      );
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
    expect(screen.getByRole("alert").textContent).toContain("could not do this");
  });

  it("needs a block for the script and for a report, with one report item for all formats", async () => {
    openPipeline();
    renderBar();
    const item = await openMenu("Save and export options");
    expect(screen.getAllByRole("menuitem", { name: /Export .*report/i })).toHaveLength(1);
    for (const name of [/Export Python script/, /Export report/]) {
      expect(isOff(item(name))).toBe(false); // no selection and no run: the dialog asks what to cover
    }
    act(() => {
      usePipeline.setState({ nodes: [] });
    });
    for (const name of [/Export Python script/, /Export report/]) {
      expect(item(name).textContent).toContain("Add nodes to the pipeline first.");
    }
  });

  it.each([
    [
      /Save project copy \(\.vcz\)/,
      "Save project copy",
      "My_Demo.vcz",
      { kind: "project", format: "vcz", options: { include_cache: false } },
    ],
    [
      /Export Python script/,
      "Export Python script",
      "My_Demo.py",
      { kind: "python", format: "py", pipeline_id: "ppl_1", options: {} },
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

  it("hands Export report… to the app's report dialog", async () => {
    const open = vi.fn();
    const unregister = registerCommandHandler("file.export_report_html", open);
    openPipeline();
    renderBar();
    const item = await openMenu("Save and export options");
    fireEvent.click(item(/Export report…/));
    expect(open).toHaveBeenCalledOnce();
    unregister();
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

describe("Stop and the Auto-run notice in the pill", () => {
  it("Stop says that Auto-run is off, until it is turned back on", () => {
    openPipeline();
    useExecution.setState({ manualRunId: "run_1" });
    renderBar();
    expect(screen.queryByText("Stopped. Auto-run is now off.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain("Stopped. Auto-run is now off.");
    expect(within(notice).getByText("Stopped · Auto-run off")).toBeDefined();
    // In the ribbon, not over the canvas.
    expect(notice.closest(".bg-chrome-bg")).not.toBeNull();
    const auto = screen.getByRole("button", { name: /^Auto-run is/ });
    expect(auto.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Turn back on" }));
    expect(auto.getAttribute("aria-pressed")).toBe("true");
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
  it("is one recessed frame with a line towards the canvas, and its buttons stand up from it", () => {
    openPipeline();
    renderBar();
    const raised = /shadow-\(--shadow-(control|solid)\)/;
    for (const name of ["Import data", "Open project", "Save & Export", "Settings"])
      expect(screen.getByRole("button", { name }).className, name).toMatch(raised);
    // Auto | Run stands up too, as one capsule.
    expect(screen.getByRole("group", { name: "Run" }).className).toMatch(raised);
    const frame = screen.getByRole("button", { name: "Run" }).closest(".bg-chrome-bg");
    for (const name of ["border-b", "border-(--chrome-divider)"])
      expect(frame?.classList).toContain(name);
  });

  it("shows why a run failed when no block did, and opens the runs (R124)", () => {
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
    expect(pill.textContent).toMatch(/out of memory/i);
    fireEvent.click(pill);
    expect(onOpenJobs).toHaveBeenCalledTimes(1);
  });

  it("always fills Import data in its own blue and Run in the accent", () => {
    const has = (name: string, color: string) =>
      screen.getByRole("button", { name }).className.split(" ").includes(color);
    const filled = () => [has("Import data", "bg-(--import-action)"), has("Run", "bg-primary")];
    useProject.setState({ project: PROJECT });
    useExecution.setState({ autoRun: true });
    renderBar();
    expect(filled()).toEqual([true, true]);
    act(() => {
      useExecution.setState({ autoRun: false });
    });
    expect(filled()).toEqual([true, true]);
  });

  it("lays every message of the app over the middle of the bar", () => {
    renderBar({ notices: <div role="status">A note</div> });
    const stack = screen.getByText("A note").parentElement;
    for (const name of ["absolute", "inset-x-0", "items-center", "pointer-events-none"])
      expect(stack?.classList).toContain(name);
    expect(stack?.closest(".bg-chrome-bg")).not.toBeNull();
  });

  it("switches day and night in Settings, and nowhere else in the bar", () => {
    useTheme.setState({ theme: "daylight" });
    renderBar();
    expect(screen.queryByRole("button", { name: /theme/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("switch", { name: "Night theme" }));
    expect(useTheme.getState().theme).toBe("moonlight");
  });

  it("keeps the theme and quick controls inside Settings, and hides the menu bar wrapper when absent", () => {
    renderBar();
    expect(screen.queryByRole("menubar")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Night theme" })).toBeNull();
    const button = screen.getByRole("button", { name: "Settings" });
    fireEvent.click(button);
    const panel = within(screen.getByRole("dialog", { name: "Settings" }));
    expect(panel.getByRole("switch", { name: "Night theme" })).toBeDefined();
    expect(panel.getByRole("switch", { name: "Auto-run" })).toBeDefined();
    expect(panel.getByRole("combobox", { name: "CPU cores to use" })).toBeDefined();
    expect(panel.queryByRole("checkbox")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
