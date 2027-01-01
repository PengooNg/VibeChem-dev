// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/StartScreen.test.tsx — the way in when the canvas is empty
// (plan_phase7.md §3.4, F-11, U07).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n";

import { EngineRequestError, type ExampleDatasetInfo } from "@/api/client";
import { notifyDatasetsChanged } from "@/data/importData";
import { BLOCK_DRAG_TYPE } from "@/library/dragType";
import { usePipeline } from "@/state/pipeline";
import { useRecents } from "@/state/recents";

import { StartScreen, type StartScreenProps } from "./StartScreen";

const engine = vi.hoisted(() => ({
  datasets: [] as object[],
  error: null as Error | null,
  routes: [] as string[],
}));
const dispatch = vi.hoisted(() => vi.fn());

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: (_c: unknown, _method: string, route: string) => {
    engine.routes.push(route);
    if (route !== "/api/v1/projects/{project_id}/datasets")
      return Promise.resolve({
        templates: [
          {
            template_id: "tpl_explore_pca",
            kind: "builtin",
            title_key: "templates.explore_pca.title",
            name: null,
            description_key: "templates.explore_pca.description",
            task: "exploration",
            n_nodes: 3,
          },
        ],
        warnings: [],
      });
    return engine.error === null
      ? Promise.resolve({ datasets: engine.datasets })
      : Promise.reject(engine.error);
  },
}));
vi.mock("@/state/commands", () => ({ dispatchCommand: dispatch }));

const GASOLINE = { dataset_id: "ds_1", name: "Gasoline NIR", n_samples: 60, n_variables: 401 };
const CORN = { dataset_id: "ds_2", name: "Corn", n_samples: 80, n_variables: 1557 };

function show(props: Partial<StartScreenProps> = {}) {
  const onImport = vi.fn();
  const onExampleData = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <StartScreen
        projectId="prj_1"
        importError={null}
        onImport={onImport}
        onExampleData={onExampleData}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { onImport, onExampleData };
}

/** The buttons of the example datasets. */
const examples = () =>
  within(screen.getByRole("list", { name: "Example datasets" })).getAllByRole("button");

/** Levels of the headings, in reading order. */
const levels = () => screen.getAllByRole("heading").map((h) => Number(h.tagName.slice(1)));

beforeEach(() => {
  engine.datasets = [];
  engine.error = null;
  engine.routes = [];
  dispatch.mockReset();
  usePipeline.setState({ meta: null, nodes: [], edges: [], unplaced: 0, next: 1 });
  usePipeline.temporal.getState().clear();
});

afterEach(() => {
  cleanup();
});

describe("StartScreen under something being dragged", () => {
  const card = () => screen.getByTestId("start-card").className;
  const send = (type: string, types: string[], more = {}) => {
    const event = new Event(type, { bubbles: true });
    Object.assign(event, { dataTransfer: { types, getData: () => "preprocess.snv" }, ...more });
    act(() => void document.body.dispatchEvent(event));
  };

  it("lets a block through to the canvas behind it, until the drag ends", () => {
    show();
    expect(card()).toContain("pointer-events-auto");
    send("dragstart", [BLOCK_DRAG_TYPE]);
    expect(card()).toContain("pointer-events-none");
    expect(card()).not.toContain("pointer-events-auto");
    send("dragend", [BLOCK_DRAG_TYPE]);
    expect(card()).toContain("pointer-events-auto");
    send("dragstart", ["text/plain"]);
    expect(card()).toContain("pointer-events-auto");
  });

  it("makes room for files, until they are let go or leave the window", () => {
    show();
    const isAway = () => screen.getByTestId("start-card").parentElement?.className;
    for (const end of ["drop", "dragleave"]) {
      send("dragenter", ["Files"]);
      expect(isAway()).toContain("invisible");
      // From one element to another is not out of the window.
      send("dragleave", ["Files"], { relatedTarget: document.body });
      expect(isAway()).toContain("invisible");
      send(end, ["Files"], { relatedTarget: null });
      expect(isAway()).not.toContain("invisible");
    }
    // A picture dragged from a plot of the app looks like a file, but is none to import.
    send("dragstart", ["Files"]);
    send("dragenter", ["Files"]);
    expect(isAway()).not.toContain("invisible");
    send("dragend", ["Files"]);
  });
});

describe("StartScreen without a project", () => {
  it("offers Import, the examples, Open and New project, and asks the engine for nothing", () => {
    const { onImport, onExampleData } = show({ projectId: undefined });
    expect(screen.getByRole("heading", { name: "Welcome to VibeChem", level: 2 })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    fireEvent.click(screen.getByRole("button", { name: "Open project" }));
    expect(dispatch.mock.calls).toEqual([["file.new_project"], ["file.open_project"]]);
    const importButton = screen.getByRole("button", { name: "Import data" });
    expect(importButton.classList).toContain("bg-(--import-action)");
    expect(importButton.classList).not.toContain("bg-primary");
    fireEvent.click(importButton);
    expect(onImport).toHaveBeenCalledOnce();
    for (const button of examples()) fireEvent.click(button);
    expect(onExampleData.mock.calls).toEqual([
      ["general_table"],
      ["olive_oil_ftir"],
      ["wheat_nir"],
      ["polymer_raman"],
      ["nir_transfer"],
    ]);
    expect(screen.queryByRole("heading", { name: "Start from a template" })).toBeNull();
    expect(engine.routes).toEqual([]);
  });

  it("shows why an import failed", () => {
    show({ projectId: undefined, importError: new EngineRequestError(500) });
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("names, sizes and labels the examples as the main process has them", async () => {
    // From the Vite root and not a literal: the web tsconfig has no Node types.
    const module = "/main/exampleData.ts";
    const { EXAMPLE_DATASETS } = (await import(/* @vite-ignore */ module)) as {
      EXAMPLE_DATASETS: ExampleDatasetInfo[];
    };
    show({ projectId: undefined });
    const cards = examples().map((button) => button.textContent);
    expect(cards).toHaveLength(EXAMPLE_DATASETS.length);
    for (const [i, { title, nSamples, nVariables, synthetic }] of EXAMPLE_DATASETS.entries()) {
      expect(cards[i]?.startsWith(title)).toBe(true);
      expect(cards[i]).toContain(
        `${String(nSamples)} samples with ${String(nVariables)} variables`,
      );
      expect(cards[i]?.includes("Illustrative")).toBe(synthetic);
    }
  });
});

describe("recent projects", () => {
  afterEach(() => {
    delete window.vibechem;
    useRecents.setState({ projects: [] });
  });

  it("are listed by name and folder while no project is open, and can be removed", () => {
    useRecents.setState({ projects: ["C:/lab/Honey NIR", "C:/lab/Oil"] });
    show({ projectId: undefined });
    const list = screen.getByRole("list", { name: "Recent projects" });
    const openButtons = within(list)
      .getAllByRole("listitem")
      .map((item) => within(item).getAllByRole("button")[0]);
    expect(openButtons.map((row) => row?.textContent)).toEqual(["Honey NIRC:/lab", "OilC:/lab"]);
    expect(openButtons[0]?.title).toBe("C:/lab/Honey NIR");

    fireEvent.click(within(list).getByRole("button", { name: "Remove Honey NIR from the list" }));
    expect(useRecents.getState().projects).toEqual(["C:/lab/Oil"]);
    // With a key (`detail` is 0) the focus stays in the list.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Remove Oil from the list");

    cleanup();
    show();
    expect(screen.queryByRole("list", { name: "Recent projects" })).toBeNull();
  });

  it("prunes deleted project folders on mount via window.vibechem.pathsExist", async () => {
    useRecents.setState({ projects: ["C:/lab/Honey NIR", "C:/lab/Deleted"] });
    const pathsExist = vi.fn().mockResolvedValue(["C:/lab/Honey NIR"]);
    window.vibechem = { pathsExist } as unknown as NonNullable<Window["vibechem"]>;

    show({ projectId: undefined });
    await waitFor(() => {
      expect(useRecents.getState().projects).toEqual(["C:/lab/Honey NIR"]);
    });
    expect(pathsExist).toHaveBeenCalledWith(["C:/lab/Honey NIR", "C:/lab/Deleted"]);
  });
});

describe("StartScreen with an empty project", () => {
  it("imports data and shows the templates, without an empty dataset list", async () => {
    const { onImport, onExampleData } = show();
    await screen.findByRole("button", { name: /^Explore: PCA/ });
    fireEvent.click(screen.getByRole("button", { name: "Import data" }));
    expect(onImport).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: /^Wheat flour NIR/ }));
    expect(onExampleData.mock.calls).toEqual([["wheat_nir"]]);
    expect(screen.getByRole("button", { name: "Open project" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New project" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Start from a template" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Use data of this project" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows why an import failed", () => {
    show({ importError: new EngineRequestError(500) });
    expect(screen.getByRole("alert").textContent).toBe(
      "VibeChem could not do this. Try again; if it fails again, restart VibeChem.",
    );
  });

  it("shows a failed dataset list as an alert", async () => {
    engine.error = new EngineRequestError(500);
    show();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "VibeChem could not do this. Try again; if it fails again, restart VibeChem.",
    );
  });
});

describe("StartScreen with datasets in the project", () => {
  it("lists them by name and size, with headings in order", async () => {
    engine.datasets = [GASOLINE, CORN];
    show();
    const list = await screen.findByRole("list", { name: "Use data of this project" });
    expect(
      within(list)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Gasoline NIR (60 samples)", "Corn (80 samples)"]);
    expect(levels()).toEqual([2, 3, 3, 2]);
  });

  it("puts the clicked dataset on the canvas as one undo step", async () => {
    engine.datasets = [GASOLINE, CORN];
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Corn/ }));
    expect(usePipeline.getState().nodes.map((n) => n.data)).toEqual([
      { blockId: "data.dataset", params: { dataset_id: "ds_2" } },
    ]);
    act(() => {
      usePipeline.temporal.getState().undo();
    });
    expect(usePipeline.getState().nodes).toEqual([]);
  });

  it("gives the block a port for each output of the dataset, in the same undo step", async () => {
    engine.datasets = [{ ...CORN, outputs: [{ port_id: "nir" }, { port_id: "uv" }] }];
    show();
    fireEvent.click(await screen.findByRole("button", { name: /^Corn/ }));
    expect(usePipeline.getState().nodes[0]?.data.params).toEqual({
      dataset_id: "ds_2",
      output_ports: "nir,uv",
    });
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
  });

  it("reads the list again when the datasets change", async () => {
    engine.datasets = [GASOLINE];
    show();
    await screen.findByRole("button", { name: /^Gasoline NIR/ });
    engine.datasets = [GASOLINE, CORN];
    act(notifyDatasetsChanged);
    expect(await screen.findByRole("button", { name: /^Corn/ })).toBeTruthy();
  });
});
