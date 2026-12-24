// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.test.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "./api/client";
import { App } from "./App";
import { closeImport, openChangeDataSource, useImport } from "./data/importData";
import { LANGUAGES, resources } from "./i18n";
import { useFigureComposer } from "./plots/figureComposer";
import { useCanvasView } from "./state/canvasView";
import { dispatchCommand } from "./state/commands";
import { useExecution } from "./state/execution";
import { usePipeline } from "./state/pipeline";
import { useProject } from "./state/project";

// uPlot needs a real canvas; the e2e tests cover drawing.
vi.mock("./plots/SpectraOutput", () => ({ SpectraOutput: () => null }));

// The block library has its own tests; here the engine lists no blocks.
vi.mock("./api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: (_connection: unknown, _method: unknown, route: string) =>
    Promise.resolve(
      route === "/api/v1/projects/{project_id}/pipelines"
        ? { pipelines: [] }
        : route === "/api/v1/projects/{project_id}/datasets"
          ? { datasets: [] }
          : route === "/api/v1/templates"
            ? { templates: [], warnings: [] }
            : route === "/api/v1/port-types"
              ? { port_types: [], compatibility: [] }
              : { blocks: [] },
    ),
}));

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
  useCanvasView.setState({ focusMode: false });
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
    expect(screen.getByRole("tab", { name: "Spectra" }).getAttribute("aria-selected")).toBe("true");
  });

  it("shows a failed run start under the app bar until it is dismissed", () => {
    useExecution.setState({ error: new EngineRequestError(500) });
    renderApp();
    expect(screen.getByRole("alert").querySelector("span")?.textContent).toBe(
      "The engine returned an error (HTTP 500).",
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("focus mode hides the library, inspector dock and bottom drawer, and restores them", () => {
    useCanvasView.setState({ focusMode: false });
    renderApp();

    expect(screen.getByRole("complementary", { name: "Blocks" })).toBeDefined();
    expect(screen.getByRole("complementary", { name: "Inspector" })).toBeDefined();
    expect(screen.getByRole("tablist", { name: "Bottom drawer" })).toBeDefined();

    act(() => {
      dispatchCommand("view.focus_mode");
    });
    expect(useCanvasView.getState().focusMode).toBe(true);
    expect(screen.queryByRole("complementary", { name: "Blocks" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Inspector" })).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Bottom drawer" })).toBeNull();

    act(() => {
      dispatchCommand("view.focus_mode");
    });
    expect(useCanvasView.getState().focusMode).toBe(false);
    expect(screen.getByRole("complementary", { name: "Blocks" })).toBeDefined();
    expect(screen.getByRole("complementary", { name: "Inspector" })).toBeDefined();
    expect(screen.getByRole("tablist", { name: "Bottom drawer" })).toBeDefined();
  });

  it("toggles the block library from the unified view.toggle_library command", () => {
    renderApp();
    expect(screen.getByRole("complementary", { name: "Blocks" })).toBeDefined();
    act(() => {
      dispatchCommand("view.toggle_library");
    });
    expect(screen.queryByRole("complementary", { name: "Blocks" })).toBeNull();
    act(() => {
      dispatchCommand("view.toggle_library");
    });
    expect(screen.getByRole("complementary", { name: "Blocks" })).toBeDefined();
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

  it("resizes the bottom drawer with ArrowUp/ArrowDown and persists the height (R106 S4 (18))", () => {
    window.localStorage.removeItem("vibechem.drawerHeight");
    useCanvasView.setState({ focusMode: false });
    renderApp();

    const separator = screen.getByRole("separator", { name: "Resize drawer" });
    expect(separator.getAttribute("aria-valuenow")).toBe("240");
    fireEvent.keyDown(separator, { key: "ArrowUp" });
    expect(separator.getAttribute("aria-valuenow")).toBe("256");
    expect(window.localStorage.getItem("vibechem.drawerHeight")).toBe("256");
    fireEvent.keyDown(separator, { key: "ArrowDown" });
    expect(separator.getAttribute("aria-valuenow")).toBe("240");
    expect(window.localStorage.getItem("vibechem.drawerHeight")).toBe("240");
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
    expect(openAlert.textContent).toContain("Cannot reach the engine");

    // A save failure that arrives later is shown next to the import error, never hidden behind it.
    act(() => {
      useProject.setState({ save: "failed", error: new EngineRequestError(500) });
    });
    const alerts = within(bar).getAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(alerts[0]?.textContent).toContain("Cannot reach the engine");
    expect(alerts[1]?.textContent).toBe("The engine returned an error (HTTP 500).");

    fireEvent.click(within(bar).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(within(bar).queryByText(/Cannot reach the engine/)).toBeNull();
    });
    expect(within(bar).getByRole("alert").textContent).toBe(
      "The engine returned an error (HTTP 500).",
    );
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
    fireEvent.click(within(dialog).getByRole("button", { name: "Import new source…" }));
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
    expect(screen.getByRole("group", { name: "Settings" })).toBeDefined();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Settings" })).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("shows the figure composer in the bottom drawer and resets it on project change", () => {
    renderApp();
    fireEvent.click(screen.getByRole("tab", { name: "Figure" }));
    expect(screen.getByText(/Add a panel from the exploration view/)).toBeDefined();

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
