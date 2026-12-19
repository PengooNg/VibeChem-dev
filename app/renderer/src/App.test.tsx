// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/App.test.tsx
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "./api/client";
import { App } from "./App";
import { LANGUAGES, resources } from "./i18n";
import { useFigureComposer } from "./plots/figureComposer";
import { useCanvasView } from "./state/canvasView";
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
        : route === "/api/v1/templates"
          ? { templates: [] }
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
});

afterEach(() => {
  cleanup();
  useCanvasView.setState({ mode: "canvas", focusMode: false });
  usePipeline.setState({
    meta: null,
    nodes: [],
    edges: [],
    groups: [],
    frames: [],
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

    const toggle = screen.getByRole("button", { name: "Focus mode" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("complementary", { name: "Blocks" })).toBeDefined();
    expect(screen.getByRole("complementary", { name: "Inspector" })).toBeDefined();
    expect(screen.getByRole("tablist", { name: "Bottom drawer" })).toBeDefined();

    fireEvent.click(toggle);
    const exit = screen.getByRole("button", { name: "Leave focus mode" });
    expect(exit.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("complementary", { name: "Blocks" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Inspector" })).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Bottom drawer" })).toBeNull();

    fireEvent.click(exit);
    expect(screen.getByRole("button", { name: "Focus mode" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(screen.getByRole("complementary", { name: "Blocks" })).toBeDefined();
    expect(screen.getByRole("complementary", { name: "Inspector" })).toBeDefined();
    expect(screen.getByRole("tablist", { name: "Bottom drawer" })).toBeDefined();
  });

  it("switches Canvas/Guided from the header without changing the pipeline, undo or save", () => {
    useCanvasView.setState({ mode: "canvas", focusMode: false });
    usePipeline.setState({
      meta: null,
      nodes: [
        {
          id: "nd_1",
          type: "library",
          position: { x: 0, y: 0 },
          data: { blockId: "data.dataset", params: { dataset_id: "ds_1" } },
          selected: true,
        },
        {
          id: "nd_2",
          type: "library",
          position: { x: 200, y: 0 },
          data: { blockId: "preprocess.snv" },
        },
      ],
      edges: [{ id: "eg_1", source: "nd_1", target: "nd_2" }],
      groups: [
        {
          group_id: "grp_1",
          label: "Prep",
          node_ids: ["nd_1", "nd_2"],
          promoted_params: [],
          collapsed: false,
        },
      ],
      frames: [
        { frame_id: "frm_1", label: "All", node_ids: ["nd_1", "nd_2"], color: null, notes: null },
      ],
      unplaced: 0,
      next: 3,
    });
    useProject.setState({ project: null, save: "saved", error: null, checked: null });
    renderApp();
    const snapshot = () => {
      const { nodes, edges, groups, frames } = usePipeline.getState();
      return JSON.stringify({ nodes, edges, groups, frames });
    };
    const before = snapshot();
    const historyBefore = usePipeline.temporal.getState().pastStates.length;
    const saveBefore = useProject.getState().save;

    const canvas = screen.getByRole("button", { name: "Canvas" });
    const guided = screen.getByRole("button", { name: "Guided" });
    expect(canvas.getAttribute("aria-pressed")).toBe("true");
    expect(guided.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(guided);
    expect(useCanvasView.getState().mode).toBe("guided");
    expect(guided.getAttribute("aria-pressed")).toBe("true");
    expect(canvas.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("heading", { name: "Guided mode" })).toBeTruthy();
    expect(snapshot()).toBe(before);
    expect(useProject.getState().save).toBe(saveBefore);
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(historyBefore);

    fireEvent.click(canvas);
    expect(useCanvasView.getState().mode).toBe("canvas");
    expect(canvas.getAttribute("aria-pressed")).toBe("true");
    expect(guided.getAttribute("aria-pressed")).toBe("false");
    expect(snapshot()).toBe(before);
    expect(useProject.getState().save).toBe(saveBefore);
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(historyBefore);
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
