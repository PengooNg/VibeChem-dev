// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.test.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "./api/client";
import { App } from "./App";
import { closeImport, openChangeDataSource, useImport } from "./data/importData";
import { emptySettings, useProfiles } from "./hints/profilesState";
import { LANGUAGES, resources } from "./i18n";
import { useDrawer } from "./drawer/drawerState";
import { usePanel } from "./panel/panelState";
import { openBlockPanel } from "./panel/popoutLink";
import { useFigureComposer } from "./plots/figureComposer";
import { useCanvasView } from "./state/canvasView";
import { COMMANDS, dispatchCommand } from "./state/commands";
import { useExecution } from "./state/execution";
import { usePipeline } from "./state/pipeline";
import { useProject } from "./state/project";
import { useRecents } from "./state/recents";
import { useRun } from "./state/run";
import { useTabs } from "./state/tabs";

// The block library has its own tests; here the engine lists no blocks.
const engine = vi.hoisted(() => ({
  datasets: [] as object[],
  /** What the block library lists. */
  blocks: [] as object[],
  /** The project `POST /projects/open` answers with. */
  opened: null as object | null,
  /** The outputs of every block, and the full figure of each. */
  outputs: [] as object[],
  figure: {} as object,
}));
const request = vi.hoisted(() => vi.fn());
vi.mock("./api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));
request.mockImplementation((_connection: unknown, method: unknown, route: string) => {
  if (method === "post" && route === "/api/v1/projects/{project_id}/pipelines") {
    return Promise.resolve({
      format_version: 3,
      pipeline_id: "ppl_rec",
      name: "pipeline",
      revision: 0,
      nodes: [],
      edges: [],
      groups: [],
      frames: [],
      annotations: [],
      created_at: "2026-12-30T00:00:00Z",
      updated_at: "2026-12-30T00:00:00Z",
    });
  }
  return Promise.resolve(
    route === "/api/v1/projects/open"
      ? engine.opened
      : route === "/api/v1/projects/{project_id}/pipelines"
        ? { pipelines: [] }
        : route === "/api/v1/projects/{project_id}/datasets"
          ? { datasets: engine.datasets }
          : route === "/api/v1/templates"
            ? { templates: [], warnings: [] }
            : route === "/api/v1/port-types"
              ? { port_types: [], compatibility: [] }
              : route === "/api/v1/blocks/{block_id}"
                ? { block_id: "model.pls", title_key: "x", inputs: [], outputs: [], params: [] }
                : route.endsWith("/outputs")
                  ? { outputs: engine.outputs }
                  : route.endsWith("/figure")
                    ? engine.figure
                    : { blocks: engine.blocks },
  );
});

const libraryBlock = (id: string, blockClass: string) => ({
  block_id: id,
  block_class: blockClass,
  title_key: `blocks.${id}.title`,
  tooltip_key: `blocks.${id}.tip`,
  search_key: `blocks.${id}.search`,
  version: "1.0.0",
  inputs: [],
  outputs: [],
});

/** All dotted keys of a nested string table, e.g. ["app.name", "toolbar.run"]. */
function keys(table: object, prefix = ""): string[] {
  return Object.entries(table).flatMap(([k, v]) =>
    typeof v === "object" && v !== null ? keys(v as object, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

function renderApp() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  // React Flow measures nodes with ResizeObserver, which jsdom lacks.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // Nor does it have the matrix React Flow reads the zoom from when a block is on the canvas.
  vi.stubGlobal(
    "DOMMatrixReadOnly",
    class {
      m22 = 1;
    },
  );
});

afterEach(() => {
  cleanup();
  request.mockClear();
  engine.datasets = [];
  engine.blocks = [];
  engine.opened = null;
  engine.outputs = [];
  useCanvasView.setState({ focusMode: false, region: null });
  useDrawer.setState(useDrawer.getInitialState(), true);
  usePanel.setState({ open: false, nodeId: null, poppedOut: false });
  useProfiles.setState({ list: null, failed: false });
  useRecents.setState({ projects: [], files: [] });
  useTabs.setState(useTabs.getInitialState(), true);
  usePipeline.setState({
    meta: null,
    nodes: [],
    edges: [],
    groups: [],
    frames: [],
    annotations: [],
    unplaced: 0,
    next: 1,
  });
  useProject.setState({ project: null, save: null, error: null, checked: null });
});

describe("App", () => {
  it("starts with an empty canvas and Run disabled until a pipeline is drawn", () => {
    renderApp();
    expect(screen.queryAllByTitle("Not run yet")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Run" }).hasAttribute("disabled")).toBe(true);
    // The bottom drawer (Spectra, Plots, Figure, Jobs) is gone: the canvas has the full height.
    expect(screen.queryByRole("tablist", { name: "Bottom drawer" })).toBeNull();
    for (const name of ["Spectra", "Plots", "Figure", "Jobs"]) {
      expect(screen.queryByRole("tab", { name })).toBeNull();
    }
  });

  it("shows a failed run start under the app bar until it is dismissed", () => {
    useExecution.setState({ error: new EngineRequestError(500) });
    renderApp();
    expect(screen.getByRole("alert").querySelector("span")?.textContent).toContain(
      "could not do this",
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("focus mode hides the library and right drawer, and restores them", () => {
    useCanvasView.setState({ focusMode: false });
    renderApp();

    expect(screen.getByRole("complementary", { name: "Nodes" })).toBeDefined();
    expect(screen.getByRole("complementary", { name: "Data and results" })).toBeDefined();

    act(() => {
      dispatchCommand("view.focus_mode");
    });
    expect(useCanvasView.getState().focusMode).toBe(true);
    expect(screen.queryByRole("complementary", { name: "Nodes" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Data and results" })).toBeNull();

    act(() => {
      dispatchCommand("view.focus_mode");
    });
    expect(useCanvasView.getState().focusMode).toBe(false);
    expect(screen.getByRole("complementary", { name: "Nodes" })).toBeDefined();
    expect(screen.getByRole("complementary", { name: "Data and results" })).toBeDefined();
  });

  it("opens a block in the panel, its docs in the drawer, and offers a window of its own", async () => {
    const openPopout = vi.fn(() => Promise.resolve());
    window.vibechem = { openPopout, closePopout: vi.fn(() => Promise.resolve()) } as never;
    useProject.setState({ project: { project_id: "prj_1" } as never });
    renderApp();
    await waitFor(() => {
      expect(useTabs.getState().open).toEqual([]);
    });
    act(() => {
      usePipeline.getState().add("preprocess.snv");
      openBlockPanel("nd_1");
    });
    const panel = screen.getByRole("dialog", { name: "Standard normal variate (SNV)" });
    // Both float inside the canvas's own box.
    expect(panel.closest("main")).not.toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Help for this node" }));
    expect(screen.getByRole("tab", { name: "Docs" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(panel).getByRole("button", { name: "Open in a separate window" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Standard normal variate (SNV)" })).toBeNull();
    });
    expect(openPopout).toHaveBeenCalledWith("panel", { projectId: "prj_1", nodeId: "nd_1" });
    delete window.vibechem;
  });

  it("has one floating card at a time on a narrow canvas", () => {
    renderApp();
    act(() => {
      usePipeline.getState().add("preprocess.snv");
    });
    const width = vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(560);
    const shown = () => [usePanel.getState().open, useDrawer.getState().open];
    act(() => {
      openBlockPanel("nd_1");
    });
    act(() => {
      useDrawer.getState().openTab("docs");
    });
    expect(shown()).toEqual([false, true]);
    act(() => {
      openBlockPanel("nd_1");
    });
    expect(shown()).toEqual([true, false]);
    width.mockReturnValue(1040);
    act(() => {
      useDrawer.getState().openTab("docs");
    });
    expect(shown()).toEqual([true, true]);
    width.mockRestore();
  });

  it("shows a selected frame's settings in the panel's place", () => {
    renderApp();
    act(() => {
      usePipeline.getState().add("preprocess.snv");
      openBlockPanel("nd_1");
      const id = usePipeline.getState().addFrame(["nd_1"], "Clean-up");
      useCanvasView.getState().select({ kind: "frame", id: id ?? "" });
    });
    const card = screen.getByRole("region", { name: "Frame settings" });
    expect(within(card).getByDisplayValue("Clean-up")).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Standard normal variate (SNV)" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Close the panel" }));
    expect(screen.queryByRole("region", { name: "Frame settings" })).toBeNull();
  });

  it("makes the untitled project before the first block of the library goes on the canvas", async () => {
    let made: (path: string) => void = () => undefined;
    const createScratch = vi.fn(() => new Promise<string>((resolve) => (made = resolve)));
    window.vibechem = { project: { createScratch } } as never;
    engine.blocks = [libraryBlock("preprocess.snv", "preprocess")];
    renderApp();
    const [entry] = await screen.findAllByRole("button", { name: "Standard normal variate (SNV)" });
    fireEvent.click(entry as HTMLElement);
    await waitFor(() => expect(createScratch).toHaveBeenCalledOnce());
    expect(usePipeline.getState().nodes).toEqual([]);
    await act(async () => {
      made("/user/scratch/untitled-1");
      await Promise.resolve();
    });
    await waitFor(() => expect(usePipeline.getState().nodes).toHaveLength(1));
    expect(useProject.getState().isScratch).toBe(true);
    useProject.setState({ isScratch: false });
    delete window.vibechem;
  });

  it("adds a test of the library to the only Validation block, else in a new one", async () => {
    engine.blocks = [libraryBlock("validate.validation", "validate")];
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Permutation" }));
    const tests = () => usePipeline.getState().nodes.map((n) => n.data.tests);
    expect(tests()).toEqual([[{ id: "t1", type: "permutation" }]]);
    fireEvent.click(screen.getByRole("button", { name: "k-fold CV" }));
    expect(tests()).toEqual([
      [
        { id: "t1", type: "permutation" },
        { id: "t2", type: "kfold", params: { k: 5 } },
      ],
    ]);
  });

  it("tells the main process while closing would lose an untitled project", async () => {
    const setUnsavedScratch = vi.fn(() => Promise.resolve());
    window.vibechem = { project: { setUnsavedScratch } } as never;
    useProject.setState({ project: { project_id: "prj_1" } as never, isScratch: true });
    renderApp();
    expect(setUnsavedScratch).toHaveBeenLastCalledWith(false);
    act(() => void usePipeline.getState().add("preprocess.snv"));
    expect(setUnsavedScratch).toHaveBeenLastCalledWith(true);
    act(() => {
      useProject.setState({ isScratch: false });
    });
    await waitFor(() => expect(setUnsavedScratch).toHaveBeenLastCalledWith(false));
    delete window.vibechem;
  });

  it("toggles the block library from the unified view.toggle_library command", () => {
    renderApp();
    expect(screen.getByRole("complementary", { name: "Nodes" })).toBeDefined();
    act(() => {
      dispatchCommand("view.toggle_library");
    });
    expect(screen.queryByRole("complementary", { name: "Nodes" })).toBeNull();
    act(() => {
      dispatchCommand("view.toggle_library");
    });
    expect(screen.getByRole("complementary", { name: "Nodes" })).toBeDefined();
  });

  it("shows a refused Run's reason in the banner and clears it on Dismiss (R101 (h))", () => {
    useExecution.setState({ error: null, refusalKey: "execution.refuse.no_project" });
    renderApp();

    const alert = screen.getByRole("alert");
    expect(alert.querySelector("span")?.textContent).toBe("Open or create a project first.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useExecution.getState().refusalKey).toBeNull();
  });

  it("does not show an empty-canvas import error in another project", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    renderApp();

    fireEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Import data" }));
    await screen.findByRole("alert");

    useProject.setState({ project: { project_id: "prj_2" } as never });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("dismisses a project-bar import error, and a later save failure stays visible beside it (R127 (a))", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never, save: null, error: null });
    renderApp();
    const bar = screen.getByRole("banner");
    fireEvent.click(within(bar).getByRole("button", { name: "Import data" }));
    const openAlert = await within(bar).findByRole("alert");
    expect(openAlert.textContent).toContain("not responding");

    // A save failure that arrives later is shown next to the import error, never hidden behind it.
    act(() => {
      useProject.setState({ save: "failed", error: new EngineRequestError(500) });
    });
    const alerts = within(bar).getAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(alerts[0]?.textContent).toContain("not responding");
    expect(alerts[1]?.textContent).toContain("could not do this");

    fireEvent.click(within(bar).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(within(bar).queryByText(/not responding/)).toBeNull();
    });
    expect(within(bar).getByRole("alert").textContent).toContain("could not do this");
  });

  it("shows the import window in focus mode, and its read error only there", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    window.vibechem = { pickDataFile: () => Promise.resolve("a.csv") } as never;
    renderApp();
    act(() => {
      useCanvasView.setState({ focusMode: true });
    });
    // The mocked engine's answer is no preview: the read fails.
    fireEvent.click(
      within(screen.getByRole("banner")).getByRole("button", { name: "Import data" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Import data" });
    expect(await within(dialog).findByRole("alert")).toBeDefined();
    act(closeImport);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull(); // nor does the bar or start screen repeat it
    delete window.vibechem;
  });

  it("goes from Change data source to an import for the same block", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    renderApp();
    act(() => {
      usePipeline.getState().add("data.dataset");
    });
    act(() => {
      openChangeDataSource("nd_1");
    });
    const dialog = await screen.findByRole("dialog", { name: "Change data source" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Import other data…" }));
    expect(await screen.findByRole("dialog", { name: "Import data" })).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Change data source" })).toBeNull();
    expect(useImport.getState().pending).toMatchObject({
      targetNodeId: "nd_1",
      projectId: "prj_1",
    });
    await new Promise((resolve) => setTimeout(resolve, 20)); // the closed window's focus timer
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    act(closeImport);
  });

  it("closes Settings on Esc and gives focus back to the Settings button (R127 (b))", () => {
    renderApp();
    const button = screen.getByRole("button", { name: "Settings" });
    fireEvent.click(button);
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeDefined();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("opens the figure composer in a dialog from File → Export → Figures, and closes it on Esc", () => {
    renderApp();
    // A figure belongs to a project: without one the command does nothing.
    act(() => {
      expect(dispatchCommand("file.export_figure")).toBe(false);
    });
    expect(screen.queryByRole("dialog", { name: "Figure composer" })).toBeNull();
    act(() => {
      useProject.setState({ project: { project_id: "prj_1" } as never });
    });
    act(() => {
      expect(dispatchCommand("file.export_figure")).toBe(true);
    });
    const dialog = screen.getByRole("dialog", { name: "Figure composer" });
    // The hint names the button and the tab as they are labelled (audit F24).
    expect(within(dialog).getByText(/“Add to figure” in the Results tab/)).toBeDefined();
    fireEvent.keyDown(within(dialog).getByRole("button", { name: "Close" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Figure composer" })).toBeNull();
  });

  it("starts the figure composer with the plot of the selected block (audit F24)", async () => {
    engine.outputs = [
      { port_id: "figure", port_type: "Figure", result_key: "rk_1", summary: { n_series: 1 } },
    ];
    engine.figure = {
      kind: "line",
      title: "Drift",
      series: [{ type: "line", panel: 0, name: "", x: [1, 2], y: [3, 4] }],
    };
    useProject.setState({ project: { project_id: "prj_1" } as never });
    renderApp();
    await waitFor(() => {
      expect(useTabs.getState().open).toEqual([]);
    });
    act(() => {
      useRun.setState({ nodes: { nd_1: { state: "done", warning: false, stored: true } } });
      usePipeline.setState({
        meta: { pipeline_id: "ppl_1" } as never,
        nodes: [
          {
            id: "nd_1",
            type: "library",
            position: { x: 0, y: 0 },
            data: { blockId: "plot.line" },
            selected: true,
          },
        ],
      });
    });
    act(() => {
      dispatchCommand("file.export_figure");
    });
    const dialog = screen.getByRole("dialog", { name: "Figure composer" });
    expect(await within(dialog).findByText("Drift")).toBeDefined();
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(1);
    useRun.setState(useRun.getInitialState(), true);
  });

  it("empties the figure composer on project change", () => {
    renderApp();
    act(() => {
      useFigureComposer.getState().addPanel({
        id: "p0",
        kind: "line",
        series: [{ x: [0, 1], y: [0, 1] }],
        invert_x: false,
      });
    });
    expect(useFigureComposer.getState().panels).toHaveLength(1);
    act(() => {
      useProject.setState({ project: { project_id: "prj_9" } as never });
    });
    expect(useFigureComposer.getState().panels).toHaveLength(0);
  });

  it("shows or hides the right drawer from view.toggle_drawer", () => {
    renderApp();
    expect(useDrawer.getState().open).toBe(false);
    act(() => {
      dispatchCommand("view.toggle_drawer");
    });
    expect(useDrawer.getState().open).toBe(true);
    act(() => {
      dispatchCommand("view.toggle_drawer");
    });
    expect(useDrawer.getState().open).toBe(false);
  });

  it("opens the job list under the resource meter from the progress pill", () => {
    useRun.setState({ hud: { ...useRun.getState().hud, kind: "done", durationS: 1 } });
    renderApp();
    fireEvent.click(screen.getByTestId("progress-pill"));
    expect(screen.getByRole("dialog", { name: "System resources" })).toBeDefined();
    useRun.setState(useRun.getInitialState(), true);
  });

  it("exports the selected model from File → Export → Model, and only a model it can", async () => {
    const saveFile = vi.fn(() => Promise.resolve(null)); // the user cancels
    vi.stubGlobal("vibechem", { saveFile });
    useProject.setState({ project: { project_id: "prj_1" } as never });
    renderApp();
    await waitFor(() => {
      expect(useTabs.getState().open).toEqual([]);
    });
    const select = (blockId: string) => {
      act(() => {
        usePipeline.setState({
          meta: { pipeline_id: "ppl_1" } as never,
          nodes: [
            {
              id: "nd_1",
              type: "library",
              position: { x: 0, y: 0 },
              data: { blockId, label: "Octane" },
              selected: true,
            },
          ],
        });
      });
    };
    select("preprocess.snv");
    expect(COMMANDS["file.export_model"].isEnabled()).toBe(false);
    select("model.pls");
    // A model without a stored result has nothing to save yet.
    expect(COMMANDS["file.export_model"].isEnabled()).toBe(false);
    act(() => {
      useRun.setState({ nodes: { nd_1: { state: "done", warning: false, stored: true } } });
    });
    expect(COMMANDS["file.export_model"].isEnabled()).toBe(true);
    act(() => {
      dispatchCommand("file.export_model");
    });
    expect(saveFile).toHaveBeenCalledWith(expect.any(String), "Octane.vcm", "vcm");
    useRun.setState(useRun.getInitialState(), true);
    vi.unstubAllGlobals();
  });

  it("opens Report a problem from the Help command", async () => {
    renderApp();
    act(() => {
      dispatchCommand("help.report_problem");
    });
    expect(await screen.findByRole("dialog", { name: "Report a problem" })).toBeTruthy();
  });

  it("opens the newest recent project from file.open_recent", async () => {
    engine.opened = { project_id: "prj_rec", path: "/projects/rec", name: "rec" };
    useRecents.setState({ projects: ["/projects/rec"] });
    renderApp();
    act(() => {
      expect(dispatchCommand("file.open_recent")).toBe(true);
    });
    await waitFor(() => expect(useProject.getState().project?.project_id).toBe("prj_rec"));
    expect(request).toHaveBeenCalledWith(expect.anything(), "post", "/api/v1/projects/open", {
      body: { path: "/projects/rec" },
    });
  });

  it("opens Export report with the active profile's default file type", () => {
    useProfiles.setState({
      list: {
        profiles: [
          {
            id: "a",
            name: "Ann",
            settings: {
              ...emptySettings(),
              reports: { choices: { type: "pdf" }, templates: [] },
            },
          },
        ],
        activeId: "a",
      },
      failed: false,
    });
    useProject.setState({ project: { project_id: "prj_1" } as never });
    renderApp();
    act(() => {
      usePipeline.setState({
        meta: { pipeline_id: "ppl_1" } as never,
        nodes: [
          {
            id: "nd_1",
            type: "library",
            position: { x: 0, y: 0 },
            data: { blockId: "data.dataset" },
          },
        ],
      });
    });
    act(() => {
      expect(dispatchCommand("file.export_report_html")).toBe(true);
    });
    const dialog = screen.getByRole("dialog", { name: "Export report" });
    expect(
      within(dialog).getByRole<HTMLSelectElement>("combobox", { name: "File type" }).value,
    ).toBe("pdf");
  });

  it("restores the project of a crashed session and keeps track of where the user is", async () => {
    engine.opened = { project_id: "prj_1", path: "/projects/a", name: "a" };
    const dismissRecovery = vi.fn(() => Promise.resolve());
    const setRecoveryPlace = vi.fn(() => Promise.resolve());
    window.vibechem = {
      recoveryStatus: () =>
        Promise.resolve({ lastProjectPath: "/projects/a", lastPipelineId: "ppl_1" }),
      dismissRecovery,
      setRecoveryPlace,
    } as never;
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Restore my work" }));
    await waitFor(() => expect(dismissRecovery).toHaveBeenCalledOnce());
    expect(useProject.getState().project?.path).toBe("/projects/a");
    expect(setRecoveryPlace).toHaveBeenLastCalledWith({
      lastProjectPath: "/projects/a",
      lastPipelineId: null,
    });
    delete window.vibechem;
  });

  it("renders the brand logo beside the VibeChem heading without duplicating the accessible name", () => {
    renderApp();
    const heading = screen.getByRole("heading", { name: "VibeChem" });
    const img = heading.querySelector("img");
    expect(img).not.toBeNull();
    expect(img?.getAttribute("aria-hidden")).toBe("true");
    expect(img?.getAttribute("src")).toBeTruthy();
  });
});

describe("i18n string files", () => {
  it("have the same keys in en, ja and vi", () => {
    const en = keys(resources.en).sort();
    for (const lng of LANGUAGES) {
      expect(keys(resources[lng]).sort()).toEqual(en);
    }
  });

  it("give every block search aliases (search_key, DATA_MODEL.md §2.3)", () => {
    const en = keys(resources.en);
    const titled = en.filter((k) => /^common\.blocks\.[^.]+\.[^.]+\.title$/.test(k));
    expect(titled.length).toBeGreaterThan(0);
    for (const k of titled) expect(en).toContain(k.replace(/title$/, "search"));
  });
});
