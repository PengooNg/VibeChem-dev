// SPDX-License-Identifier: GPL-3.0-or-later
// The floating Right drawer: icon strip, four tabs, problems, pop-out windows and height.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Table, tableToIPC, vectorFromArray } from "apache-arrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useLearn } from "@/learn/state";
import { useCanvasView } from "@/state/canvasView";
import { usePanel } from "@/panel/panelState";
import { useExecution } from "@/state/execution";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY_HUD, useRun } from "@/state/run";

import { useDrawer } from "./drawerState";
import { RightDrawer, type RightDrawerProps } from "./RightDrawer";

const engine = vi.hoisted(() => ({ request: vi.fn(), requestArrow: vi.fn() }));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: engine.request,
  requestArrow: engine.requestArrow,
}));
vi.mock("@/learn/LearnPanel", () => ({
  default: ({
    blockId,
    onSelectBlock,
  }: {
    blockId: string | null;
    onSelectBlock: (id: string) => void;
  }) => (
    <button
      type="button"
      onClick={() => {
        onSelectBlock("model.pls");
      }}
    >
      {`docs of ${String(blockId)}`}
    </button>
  ),
}));

const node = (id: string, blockId: string, selected = false): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  selected,
  data: { blockId },
});
const dataset = (name: string, samples: number) => ({
  dataset_id: `ds_${name}`,
  result_key: `res_${name}`,
  name,
  n_samples: samples,
  n_variables: 1557,
  signal_unit: "absorbance",
  axis: { unit: "nm", min: 1100, max: 2498, step: 0.9 },
});
const issue = (severity: "error" | "warning", node_id: string | null) => ({
  code: "PIPELINE_REQUIRED_INPUT_MISSING",
  message_key: "errors.pipeline.required_input_missing",
  node_id,
  port_id: "spectra",
  params: {},
  severity,
});
const setIssues = (...issues: ReturnType<typeof issue>[]) => {
  useProject.setState({ checked: { valid: false, leakageSafe: true, staleNodes: [], issues } });
};

function show(props: RightDrawerProps = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RightDrawer {...props} />
    </QueryClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const drawer = () => screen.getByRole("complementary", { name: "Data and results" });
const openTab = (name: Parameters<ReturnType<typeof useDrawer.getState>["openTab"]>[0]) => {
  act(() => {
    useDrawer.getState().openTab(name);
  });
};

beforeEach(() => {
  engine.request.mockReset();
  engine.requestArrow.mockReset();
  engine.request.mockImplementation((_c: unknown, _m: unknown, route: string) =>
    Promise.resolve(
      route.endsWith("/datasets")
        ? { datasets: [dataset("Honey", 240), dataset("Apple", 60)] }
        : {
            outputs: [
              {
                port_id: "table",
                port_type: "Table",
                result_key: "res_t",
                summary: { shape: [2, 3], columns: [{ name: "p", dtype: "float64", unit: null }] },
              },
            ],
          },
    ),
  );
  engine.requestArrow.mockResolvedValue(
    tableToIPC(new Table({ p: vectorFromArray(Float64Array.from([0.5, Number.NaN])) })),
  );
  usePipeline.setState({
    meta: { pipeline_id: "ppl" } as never,
    nodes: [node("nd_1", "preprocess.snv"), node("nd_2", "stats.ttest")],
    edges: [],
    groups: [],
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useDrawer.setState(useDrawer.getInitialState(), true);
  useLearn.getState().reset();
  usePipeline.setState({ meta: null, nodes: [], edges: [], groups: [] });
  useProject.setState({ project: null, checked: null });
  useRun.setState({ nodes: {}, hud: EMPTY_HUD });
  useExecution.setState({ focusNodeRequest: null });
  useCanvasView.setState({ entered: null });
});

describe("drawer state", () => {
  it("toggles a tab, keeps the height in range and lists a window once", () => {
    const s = useDrawer.getState;
    expect(s()).toMatchObject({ open: false, heightPct: 55, poppedOut: [] });
    s().toggleTab("docs");
    expect(s()).toMatchObject({ open: true, tab: "docs" });
    s().toggleTab("data");
    expect(s()).toMatchObject({ open: true, tab: "data" });
    s().toggleTab("data");
    expect(s().open).toBe(false);
    s().setHeightPct(5);
    expect(s().heightPct).toBe(25);
    s().setHeightPct(100);
    expect(s().heightPct).toBe(85);
    s().setHeightPct(Number.NaN);
    expect(s().heightPct).toBe(85);
    s().markPoppedOut("data");
    s().markPoppedOut("data");
    expect(s().poppedOut).toEqual(["data"]);
    s().returnPoppedOut("data");
    expect(s().poppedOut).toEqual([]);
  });
});

/** The look of a floating card (UI_GUIDE.md §1.3). */
const CARD = ["rounded-lg", "border", "border-border", "bg-surface", "shadow-float"];

describe("floating card", () => {
  it("has its tabs on a recessed strip above a hairline", () => {
    show();
    openTab("data");
    for (const name of CARD) expect(drawer().classList).toContain(name);
    for (const name of ["bg-surface-2", "border-b"])
      expect(screen.getByRole("tablist").parentElement?.classList).toContain(name);
    const closeBtn = button("Close the panel");
    expect(closeBtn.querySelector('[data-icon="rest"]')).toBeTruthy();
    expect(closeBtn.querySelector('[data-icon="hover"]')).toBeTruthy();
  });
});

describe("closed", () => {
  it("is a floating strip of four named buttons without a badge, each of which opens it", () => {
    show();
    expect(
      within(drawer())
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Data", "Results", "Docs", "Problems"]);
    expect(drawer().className).toContain("absolute");
    for (const name of CARD) expect(drawer().classList).toContain(name);
    expect(document.querySelector("[data-severity]")).toBeNull();
  });

  it("counts problems: amber for warnings only, red once there is an error", () => {
    setIssues(issue("warning", "nd_1"));
    show();
    const badge = () => document.querySelector("[data-severity]");
    expect(button("Problems 1")).toBeTruthy();
    expect(badge()?.getAttribute("data-severity")).toBe("warning");
    act(() => {
      useRun.setState({ nodes: { nd_2: { state: "error", warning: false, stored: false } } });
    });
    expect(button("Problems 2")).toBeTruthy();
    expect(badge()?.getAttribute("data-severity")).toBe("error");
    expect(badge()?.textContent).toBe("2");
  });

  it("names the open Problems tab by the text it shows", () => {
    setIssues(issue("error", "nd_1"), issue("warning", "nd_2"));
    show();
    openTab("data");
    expect(tab("Problems 2").hasAttribute("aria-label")).toBe(false);
  });

  it("opens on the pressed tab and closes again, and the focus follows", () => {
    show();
    fireEvent.click(button("Results"));
    expect(tab("Results").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("Results"));
    fireEvent.click(button("Close the panel"));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(document.activeElement).toBe(button("Results"));
  });
});

describe("tabs", () => {
  it("switches between all four, by click and by arrow key", async () => {
    show();
    openTab("data");
    expect(screen.getByText("Open a project to see its data.")).toBeTruthy();
    fireEvent.click(tab("Results"));
    expect(screen.getByText("Select one node on the canvas to see its results.")).toBeTruthy();
    fireEvent.click(tab("Docs"));
    expect(await screen.findByText("docs of null")).toBeTruthy();
    fireEvent.keyDown(tab("Docs"), { key: "ArrowRight" });
    expect(screen.getByText("No problems found.")).toBeTruthy();
    expect(document.activeElement).toBe(tab("Problems"));
    fireEvent.keyDown(tab("Problems"), { key: "ArrowRight" });
    expect(tab("Data").getAttribute("aria-selected")).toBe("true");
  });

  it("has one indicator, on the chosen tab", () => {
    show();
    openTab("data");
    const indicators = () => document.querySelectorAll("[data-tab-indicator]");
    expect(indicators()).toHaveLength(1);
    expect(tab("Data").contains(indicators()[0] ?? null)).toBe(true);
    fireEvent.click(tab("Results"), { detail: 1 });
    expect(indicators()).toHaveLength(1);
    expect(tab("Results").contains(indicators()[0] ?? null)).toBe(true);
  });

  it("closes at once from the keyboard, and after it has left from the mouse", async () => {
    show();
    openTab("problems");
    fireEvent.click(button("Close the panel"), { detail: 1 });
    expect(useDrawer.getState().open).toBe(true);
    await waitFor(() => {
      expect(useDrawer.getState().open).toBe(false);
    });
    openTab("problems");
    fireEvent.click(button("Close the panel"));
    expect(useDrawer.getState().open).toBe(false);
  });

  it("stays open when it is reopened after another close cut the leaving short", async () => {
    show();
    openTab("problems");
    fireEvent.click(button("Close the panel"), { detail: 1 });
    act(() => {
      useDrawer.getState().close();
    });
    openTab("problems");
    await new Promise((done) => setTimeout(done, 300));
    expect(useDrawer.getState().open).toBe(true);
    expect(drawer().hasAttribute("inert")).toBe(false);
  });

  it("does not steal focus from another control focused during the closing slide", async () => {
    show();
    openTab("problems");
    const outside = document.createElement("button");
    outside.textContent = "Outside";
    document.body.append(outside);
    try {
      fireEvent.click(button("Close the panel"), { detail: 1 });
      outside.focus();
      expect(document.activeElement).toBe(outside);
      await waitFor(() => {
        expect(useDrawer.getState().open).toBe(false);
      });
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it("Results follows the selected block", () => {
    usePipeline.setState({ nodes: [node("nd_1", "preprocess.snv", true)] });
    show();
    openTab("results");
    expect(screen.getByRole("heading", { name: "Standard normal variate (SNV)" })).toBeTruthy();
    expect(screen.getByText("Run this node to see its results.")).toBeTruthy();
  });

  it("Docs follows the selection, a block picked in it, and a Learn more link", async () => {
    usePipeline.setState({ nodes: [node("nd_1", "preprocess.snv", true)] });
    show();
    openTab("docs");
    fireEvent.click(await screen.findByText("docs of preprocess.snv"));
    expect(screen.getByText("docs of model.pls")).toBeTruthy();
    act(() => {
      useLearn.getState().openLearn("explore.pca");
    });
    expect(screen.getByText("docs of explore.pca")).toBeTruthy();
    act(() => {
      usePipeline.setState({ nodes: [node("nd_2", "stats.ttest", true)] });
    });
    expect(screen.getByText("docs of stats.ttest")).toBeTruthy();
  });
});

describe("Data", () => {
  const names = (section: string) =>
    within(screen.getByRole("region", { name: section }))
      .getAllByRole("listitem")
      .map((li) => li.querySelector("[title]")?.getAttribute("title"));

  beforeEach(() => {
    useProject.setState({ project: { project_id: "prj" } as never });
    useRun.setState({ nodes: { nd_2: { state: "done", warning: false, stored: true } } });
  });

  it("says in one line what each dataset and result holds", async () => {
    show();
    openTab("data");
    await screen.findByRole("region", { name: "Outputs" });
    expect(names("Datasets")).toEqual(["Apple", "Honey"]);
    const honey = button(/Honey/).textContent;
    expect(honey).toContain("240 samples with 1,557 variables");
    expect(honey).toContain("1,100 to 2,498\u2009nm");
    // Three or more items get the search and sort bar.
    expect(screen.getByRole("searchbox", { name: "Search data" })).toBeTruthy();
    expect(names("Outputs")).toHaveLength(1);
  });

  it("sorts both ways and searches a long list", async () => {
    const more = Array.from({ length: 8 }, (_, i) => dataset(`Rice ${String(i)}`, 100));
    engine.request.mockImplementation((_c: unknown, _m: unknown, route: string) =>
      Promise.resolve(
        route.endsWith("/datasets")
          ? { datasets: [dataset("Honey", 240), dataset("Apple", 60), ...more] }
          : { outputs: [] },
      ),
    );
    show();
    openTab("data");
    await screen.findByRole("region", { name: "Datasets" });
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "size" } });
    expect(names("Datasets")[0]).toBe("Apple");
    fireEvent.click(button("Descending order"));
    expect(names("Datasets")[0]).toBe("Honey");
    const filter = screen.getByRole("searchbox", { name: "Search data" });
    fireEvent.change(filter, { target: { value: "hon" } });
    expect(names("Datasets")).toEqual(["Honey"]);
    fireEvent.change(filter, { target: { value: "zzz" } });
    expect(screen.getByText("Nothing has this name.")).toBeTruthy();
  });

  it("opens an item in place, and then says how many values are missing", async () => {
    show();
    openTab("data");
    const outputs = await screen.findByRole("region", { name: "Outputs" });
    const item = within(outputs).getByRole("button", { expanded: false });
    expect(item.textContent).not.toContain("Missing");
    expect(engine.requestArrow).not.toHaveBeenCalled();
    fireEvent.click(item);
    expect(await screen.findByRole("columnheader", { name: "p" })).toBeTruthy();
    await waitFor(() => {
      expect(item.textContent).toContain("Missing values: 1");
    });
    fireEvent.click(item);
    expect(screen.queryByRole("columnheader")).toBeNull();
  });
});

describe("Problems", () => {
  it("lists errors first in plain words, and a click selects and centres the block", () => {
    setIssues(issue("warning", "nd_1"), issue("error", null));
    useRun.setState({ nodes: { nd_2: { state: "error", warning: false, stored: false } } });
    usePipeline.setState({
      nodes: [node("nd_1", "preprocess.snv"), node("nd_2", "stats.ttest", true)],
    });
    useCanvasView.setState({ entered: "grp_other" });
    show();
    openTab("problems");
    const items = screen.getAllByRole("listitem");
    expect(items.map((li) => within(li).getByRole("img").getAttribute("aria-label"))).toEqual([
      "Error",
      "Error",
      "Warning",
    ]);
    expect(items[0]?.textContent).toContain("unexpected error");
    // A problem of the whole pipeline has no block to show.
    expect(items[1]?.textContent).toContain("Pipeline");
    expect(within(items[1] as HTMLElement).queryByRole("button")).toBeNull();

    // A missing connection is made on the canvas, a failed block is put right in its settings.
    expect(items[2]?.textContent).toContain("Show node");
    fireEvent.click(within(items[0] as HTMLElement).getByRole("button", { name: /Open settings/ }));
    expect(usePanel.getState()).toMatchObject({ open: true, nodeId: "nd_2" });
    usePanel.setState({ open: false, nodeId: null });

    fireEvent.click(button(/SNV/));
    expect(usePanel.getState().open).toBe(false);
    expect(usePipeline.getState().nodes.map((n) => n.selected)).toEqual([true, false]);
    expect(useExecution.getState().focusNodeRequest?.nodeId).toBe("nd_1");
    expect(useCanvasView.getState().entered).toBeNull();
  });

  it("names the blocks that calculate differently since the project was saved, in one note", () => {
    setIssues({
      ...issue("warning", null),
      code: "PIPELINE_BLOCK_VERSION_CHANGED",
      message_key: "warnings.pipeline.block_version_changed",
      params: { node_ids: ["nd_1", "nd_2", "nd_3"] },
    });
    usePipeline.setState({
      nodes: [
        node("nd_1", "preprocess.despike"),
        node("nd_2", "model.pls"),
        node("nd_3", "model.pls"),
      ],
    });
    show();
    openTab("problems");
    const [only, ...more] = screen.getAllByRole("listitem");
    expect(more).toEqual([]);
    expect(only?.textContent).toContain("saved with: Spike removal, Partial least squares (PLS).");
  });
});

describe("separate windows", () => {
  it("offers Pop out on Data and Results only, and only when the host can", () => {
    const onPopOut = vi.fn();
    show({ onPopOut });
    openTab("results");
    fireEvent.click(button("Pop out"));
    expect(onPopOut).toHaveBeenCalledWith("results");
    for (const id of ["docs", "problems"] as const) {
      openTab(id);
      expect(screen.queryByRole("button", { name: "Pop out" })).toBeNull();
    }
    cleanup();
    show();
    openTab("data");
    expect(screen.queryByRole("button", { name: "Pop out" })).toBeNull();
  });

  it("leaves a note while the tab is out, and brings it back", () => {
    const onBringBack = vi.fn();
    useDrawer.getState().markPoppedOut("results");
    show({ onPopOut: vi.fn(), onBringBack });
    openTab("results");
    expect(screen.getByText("Open in a separate window")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pop out" })).toBeNull();
    fireEvent.click(button("Dock back"));
    expect(onBringBack).toHaveBeenCalledWith("results");
    expect(useDrawer.getState().poppedOut).toEqual([]);
    expect(screen.getByText(/Select one node/)).toBeTruthy();
    expect(document.activeElement).toBe(tab("Results"));
  });

  it("puts the tab back when its window closes", () => {
    useDrawer.getState().markPoppedOut("results");
    show();
    openTab("results");
    act(() => {
      useDrawer.getState().returnPoppedOut("results");
    });
    expect(screen.queryByText("Open in a separate window")).toBeNull();
  });
});

describe("height", () => {
  it("follows the content from 55 % to 85 % until the user drags the bottom edge", () => {
    show();
    openTab("problems");
    const card = drawer();
    expect(card.style.minHeight).toBe("55%");
    expect(card.style.maxHeight).toBe("85%");
    expect(card.style.height).toBe("");
    // jsdom lays nothing out: a 1000 px canvas with a 400 px card.
    vi.spyOn(card.parentElement as HTMLElement, "clientHeight", "get").mockReturnValue(1000);
    vi.spyOn(card, "offsetHeight", "get").mockReturnValue(400);
    const handle = screen.getByRole("separator", { name: "Resize the panel" });
    const pointer = (type: string, clientY: number) => {
      fireEvent(handle, new MouseEvent(type, { bubbles: true, cancelable: true, clientY }));
    };
    pointer("pointerdown", 400);
    pointer("pointermove", 600);
    expect(card.style.height).toBe("60%");
    expect(card.style.minHeight).toBe("");
    expect(card.style.maxHeight).toBe("");
    expect(handle.getAttribute("aria-valuenow")).toBe("60");
    expect(useDrawer.getState().resized).toBe(false); // the plots are not drawn again meanwhile
    pointer("pointermove", 1500);
    expect(card.style.height).toBe("85%");
    pointer("pointerup", 1500);
    expect(useDrawer.getState()).toMatchObject({ heightPct: 85, resized: true });
    pointer("pointermove", 500);
    expect(card.style.height).toBe("85%");
  });

  it("moves in steps with ArrowUp and ArrowDown", () => {
    show();
    openTab("problems");
    const handle = screen.getByRole("separator", { name: "Resize the panel" });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(handle.getAttribute("aria-valuenow")).toBe("60");
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(handle.getAttribute("aria-valuenow")).toBe("50");
    expect(drawer().style.height).toBe("50%");
  });
});
