// SPDX-License-Identifier: GPL-3.0-or-later
// The canvas around the blocks: control bar, Fit, minimap, selection bar and placing a block from the
// palette, in a real React Flow with a canvas box of a given size (jsdom has no layout).
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getViewportForBounds, Handle, Position, useStoreApi } from "@xyflow/react";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { useDrawer } from "@/drawer/drawerState";
import { BLOCK_DRAG_TYPE } from "@/library/dragType";
import { usePanel } from "@/panel/panelState";
import { SettingsMenu } from "@/settings/SettingsMenu";
import { useCanvasView } from "@/state/canvasView";
import { dispatchCommand } from "@/state/commands";
import { usePills, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useTabs } from "@/state/tabs";

const port = (port_id: string, port_type: string) => ({
  port_id,
  port_type,
  required: true,
  multiple: false,
});
vi.mock("@/library/useBlocks", () => ({ useBlocks: () => ({ data: blocks }) }));
vi.mock("@/drawer/useDatasets", () => ({ useDatasets: () => ({ data: undefined }) }));
vi.mock("./usePortTypes", () => {
  const portTypes = { data: { compatibility: [] }, error: null }; // one object, as the query has it
  return { usePortTypes: () => portTypes };
});
const project = vi.hoisted(() => ({ ensure: vi.fn(), openImport: vi.fn(), toast: vi.fn() }));
vi.mock("@/state/project", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ensureProject: project.ensure,
}));
vi.mock("@/data/importData", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openImportModal: project.openImport,
}));
vi.mock("sonner", () => ({ toast: { error: project.toast } }));
const redrawn = vi.hoisted(() => ({ blocks: [] as string[], wires: [] as string[] }));
const flowStore = vi.hoisted(() => ({ state: () => ({}) as object }));
vi.mock("./LibraryNode", () => ({
  LibraryNode: ({ id }: { id: string }) => {
    redrawn.blocks.push(id);
    flowStore.state = useStoreApi().getState;
    return <Handle id="spectra" type="source" position={Position.Right} />;
  },
}));
vi.mock("./ArcEdge", () => ({
  ArcEdge: ({ id }: { id: string }) => {
    redrawn.wires.push(id);
    return null;
  },
}));

const validation = {
  block_id: "validate.validation",
  block_class: "validate",
  title_key: "blocks.validate.validation.title",
  tooltip_key: "blocks.validate.validation.tip",
  search_key: "blocks.validate.validation.search",
  cost: "heavy",
  tier: "P0",
  inputs: [{ ...port("model", "Model"), multiple: true }],
  outputs: [port("results", "Results")],
};
const blocks = ["preprocess.snv", "model.pls", "preprocess.pareto"].map((block_id) => ({
  block_id,
  block_class: block_id.split(".")[0],
  title_key: `blocks.${block_id}.title`,
  tooltip_key: `blocks.${block_id}.tip`,
  search_key: `blocks.${block_id}.search`,
  cost: "light",
  tier: "P0",
  inputs: [port("spectra", "Spectra")],
  outputs: [port("spectra", "Spectra")],
}));

import { SkeletonCanvas } from "./SkeletonCanvas";

const BLOCK = { width: 180, height: 80 };
let canvas = { width: 1200, height: 700 };
const state = () => usePipeline.getState();
const button = (name: string) => screen.getByRole("button", { name });
const pressed = (name: string) => button(name).getAttribute("aria-pressed");
const minimap = () => document.querySelector(".react-flow__minimap");

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => canvas.width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => canvas.height);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, canvas.width, canvas.height),
  );
});
beforeEach(() => {
  canvas = { width: 1200, height: 700 };
  usePipeline.setState({
    meta: null,
    nodes: [],
    edges: [],
    groups: [],
    execGroups: [],
    frames: [],
    annotations: [],
    unplaced: 0,
    next: 1,
  });
  useTabs.setState({ views: {} }); // where the test before left the canvas
  useCanvasView.setState({
    entered: null,
    region: null,
    pickedGroup: null,
    focusMode: false,
    handMode: false,
    minimapVisible: true,
    tool: "select",
    notes: [],
  });
});
afterEach(() => {
  cleanup();
  useProject.setState({ project: null });
  vi.clearAllMocks();
});

/** Blocks at the given places, measured, the first `selected` of them selected. */
function draw(places: [number, number][], selected = 0) {
  for (const [x, y] of places) state().add("preprocess.snv", { x, y });
  usePipeline.setState((s) => ({
    nodes: s.nodes.map((n, i) => ({ ...n, measured: BLOCK, selected: i < selected })),
  }));
}

/** A port of a block, measured: jsdom has no layout to measure it in. */
const end = (type: "source" | "target") => ({
  id: "spectra",
  type,
  position: type === "source" ? Position.Right : Position.Left,
  x: type === "source" ? BLOCK.width : 0,
  y: BLOCK.height / 2,
  width: 6,
  height: 6,
});

describe("control bar", () => {
  it("zooms, and fits with a 10 % margin (F-07)", async () => {
    draw([
      [0, 0],
      [1600, 300],
    ]);
    render(<SkeletonCanvas />);
    const zoom = () =>
      Number(
        /scale\(([\d.]+)\)/.exec(
          document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "",
        )?.[1],
      );
    const bounds = { x: 0, y: 0, width: 1780, height: 380 };
    const { zoom: fitted } = getViewportForBounds(bounds, 1200, 700, 0.25, 1.25, 0.1);
    // A new tab fits its blocks by itself. Each click below changes the zoom, so the next one never
    // starts before the last one is done.
    await waitFor(() => {
      expect(zoom()).toBeCloseTo(fitted, 3);
    });
    await new Promise((r) => setTimeout(r, 40));
    fireEvent.click(button("Zoom in"));
    await waitFor(() => {
      expect(zoom()).toBeCloseTo(fitted * 1.2, 3);
    });
    fireEvent.click(button("Fit all nodes"));
    await waitFor(() => {
      expect(zoom()).toBeCloseTo(fitted, 3);
    });
    fireEvent.click(button("Zoom out"));
    await waitFor(() => {
      expect(zoom()).toBeCloseTo(fitted / 1.2, 3);
    });
  });

  it("leaves the view alone when the first block is dropped on an empty canvas", async () => {
    render(<SkeletonCanvas />);
    await act(() => new Promise((done) => setTimeout(done, 80)));
    const view = () =>
      document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
    const before = view();
    act(() => {
      draw([[640, 300]]);
    });
    await act(() => new Promise((done) => setTimeout(done, 80)));
    expect(view()).toBe(before);
  });

  it("puts a group from the menu where it is dropped, not round the selected block", async () => {
    useProject.setState({ project: { project_id: "prj_1" } as never });
    draw([[0, 0]], 1);
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <SkeletonCanvas />
      </QueryClientProvider>,
    );
    const pane = container.querySelector(".react-flow");
    if (pane === null) throw new Error("no canvas");
    const viewport = () =>
      container.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "";
    await waitFor(() => {
      expect(viewport()).toContain("scale");
    });
    const at = { x: 640, y: 300 };
    const dataTransfer = { getData: () => "group:best_of", types: [BLOCK_DRAG_TYPE] };
    const drop = createEvent.drop(pane, { dataTransfer });
    Object.defineProperties(drop, { clientX: { value: at.x }, clientY: { value: at.y } });
    fireEvent(pane, drop);

    const [group] = state().execGroups;
    expect(group?.members).toEqual([]);
    const frame = container.querySelector<HTMLElement>(`[data-id="${group?.group_id ?? ""}"]`);
    const [, x, y, zoom] = (
      /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/.exec(viewport()) ?? []
    ).map(Number);
    if (x === undefined || y === undefined || zoom === undefined) throw new Error("no view");
    expect(frame?.style.transform).toBe(
      `translate(${String((at.x - x) / zoom)}px,${String((at.y - y) / zoom)}px)`,
    );
  });

  it("tidies up as one undo entry", () => {
    draw([
      [500, 500],
      [0, 0],
    ]);
    render(<SkeletonCanvas />);
    const before = state().nodes.map((n) => n.position);
    fireEvent.click(button("Tidy up"));
    expect(state().nodes.map((n) => n.position)).not.toEqual(before);
    act(() => {
      usePipeline.temporal.getState().undo();
    });
    expect(state().nodes.map((n) => n.position)).toEqual(before);
  });

  it("switches the hand tool, focus mode and the minimap, and shows which are on", () => {
    draw([[0, 0]]);
    render(<SkeletonCanvas />);
    const pane = () => document.querySelector(".react-flow__pane")?.classList;
    expect(pressed("Move the canvas")).toBe("false");
    expect(pane()?.contains("selection")).toBe(true); // a drag selects
    fireEvent.click(button("Move the canvas"));
    expect(pressed("Move the canvas")).toBe("true");
    expect(pane()?.contains("draggable")).toBe(true); // a drag pans
    expect(pane()?.contains("selection")).toBe(false);
    fireEvent.click(button("Focus mode"));
    expect(pressed("Focus mode")).toBe("true");
    expect(useCanvasView.getState().focusMode).toBe(true);
    expect(minimap()).not.toBeNull();
    fireEvent.click(button("Minimap"));
    expect(pressed("Minimap")).toBe("false");
    expect(minimap()).toBeNull();
  });

  it("has nothing to fit, tidy up or map on an empty canvas", () => {
    render(<SkeletonCanvas />);
    const NAMES = ["Fit all nodes", "Tidy up", "Minimap"];
    const disabled = () => NAMES.map((name) => button(name).hasAttribute("disabled"));
    expect(disabled()).toEqual([true, true, true]);
    act(() => {
      draw([[0, 0]]);
    });
    expect(disabled()).toEqual([false, false, false]);
  });

  it("closes the note tools on Esc, before the selection goes, and on a press elsewhere", () => {
    draw([[0, 0]], 1);
    render(<SkeletonCanvas />);
    const tools = () => screen.queryByRole("button", { name: "Text box" });
    fireEvent.click(button("Notes"));
    fireEvent.pointerDown(button("Arrow"));
    expect(tools()).not.toBeNull();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(tools()).toBeNull();
    expect(state().nodes[0]?.selected).toBe(true);
    fireEvent.click(button("Notes"));
    fireEvent.pointerDown(document.body);
    expect(tools()).toBeNull();
  });

  it("opens the Text box and Arrow tools; Esc goes back to selecting", () => {
    render(<SkeletonCanvas />);
    expect(screen.queryByRole("button", { name: "Text box" })).toBeNull();
    fireEvent.click(button("Notes"));
    fireEvent.click(button("Arrow"));
    expect(pressed("Arrow")).toBe("true");
    expect(screen.getByTestId("note-layer")).toBeDefined();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(pressed("Arrow")).toBe("false");
    fireEvent.click(button("Text box"));
    fireEvent.click(screen.getByTestId("note-layer"));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note text" }));
  });
});

describe("what is dropped on the canvas", () => {
  const show = async () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <SkeletonCanvas />
      </QueryClientProvider>,
    );
    await act(() => new Promise((done) => setTimeout(done, 60)));
    const pane = container.querySelector(".react-flow");
    if (pane === null) throw new Error("no canvas");
    return pane;
  };
  const drop = (on: Element, dataTransfer: object) => {
    const event = createEvent.drop(on, { dataTransfer });
    Object.defineProperties(event, { clientX: { value: 640 }, clientY: { value: 300 } });
    fireEvent(on, event);
  };
  const entry = (id: string) => ({ getData: () => id, types: [BLOCK_DRAG_TYPE] });
  const made = { project_id: "prj_new" };
  const settle = () => act(() => new Promise((done) => setTimeout(done, 20)));

  it("waits for a project before it adds a block", async () => {
    let open: (project: object) => void = () => undefined;
    project.ensure.mockReturnValue(new Promise((done) => (open = done)));
    drop(await show(), entry("preprocess.snv"));
    expect(project.ensure).toHaveBeenCalledOnce();
    await settle();
    expect(state().nodes).toEqual([]);
    open(made);
    await settle();
    expect(state().nodes.map((n) => n.data.blockId)).toEqual(["preprocess.snv"]);
  });

  it("adds nothing when there can be no project, and says why", async () => {
    project.ensure.mockRejectedValue(new Error("no disk"));
    const pane = await show();
    drop(pane, entry("preprocess.snv"));
    drop(pane, entry("group:one_of"));
    await settle();
    expect(state().nodes).toEqual([]);
    expect(state().execGroups).toEqual([]);
    expect(project.toast).toHaveBeenCalledTimes(2);
  });

  it("adds a block at once to the open project", async () => {
    useProject.setState({ project: made as never });
    drop(await show(), entry("preprocess.snv"));
    expect(state().nodes).toHaveLength(1);
    expect(project.ensure).not.toHaveBeenCalled();
  });

  it("imports files, in a new project when none is open", async () => {
    project.ensure.mockResolvedValue(made);
    project.openImport.mockResolvedValue(undefined);
    vi.stubGlobal("vibechem", { pathForFile: (file: File) => `C:/data/${file.name}` });
    const pane = await show();
    const files = [new File([], "a.csv"), new File([], "b.csv")];
    const over = createEvent.dragOver(pane, { dataTransfer: { types: ["Files"] } });
    fireEvent(pane, over);
    expect(over.defaultPrevented).toBe(true); // else no drop comes
    fireEvent.dragEnter(pane, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByTestId("file-drop").textContent).toBe("Drop files here to import them");
    drop(pane, { types: ["Files"], files, getData: () => "" });
    expect(screen.queryByTestId("file-drop")).toBeNull();
    await settle();
    expect(project.openImport).toHaveBeenCalledExactlyOnceWith({
      projectId: "prj_new",
      paths: ["C:/data/a.csv", "C:/data/b.csv"],
    });
    // What has no place on the disk (a picture out of a browser) cannot be read.
    vi.stubGlobal("vibechem", { pathForFile: () => "" });
    drop(pane, { types: ["Files"], files, getData: () => "" });
    expect(project.toast).toHaveBeenCalledWith(expect.stringContaining("could not be located"));
    expect(project.openImport).toHaveBeenCalledOnce();
    vi.stubGlobal("vibechem", undefined);
  });

  it("takes a test on a model or on Validation, and refuses it elsewhere", async () => {
    const [snv, model, ...others] = blocks;
    const pls = {
      ...model,
      inputs: [{ ...port("spectra", "Spectra"), requires: ["y"] }],
      outputs: [port("model", "Model")],
    };
    blocks.splice(0, blocks.length, ...([snv, pls, validation] as unknown as typeof blocks));
    state().add("model.pls", { x: 0, y: 0 });
    state().add("preprocess.snv", { x: 0, y: 300 });
    usePipeline.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, measured: BLOCK })) }));
    const pane = await show();
    const on = (id: string) => pane.querySelector(`.react-flow__node[data-id="${id}"]`) as Element;
    drop(on("nd_1"), entry("test:loo"));
    const added = () => state().nodes.find((n) => n.data.blockId === "validate.validation");
    expect(added()?.data.tests?.map((t) => t["type"])).toEqual(["loo"]);
    expect(state().edges).toMatchObject([{ source: "nd_1", target: added()?.id }]);
    await settle();
    drop(on(added()?.id ?? ""), entry("test:permutation"));
    expect(added()?.data.tests?.map((t) => t["type"])).toEqual(["loo", "permutation"]);
    expect(project.toast).not.toHaveBeenCalled();
    drop(on("nd_2"), entry("test:loo"));
    drop(pane, entry("test:loo"));
    expect(project.toast.mock.calls).toEqual([
      ["Drop a test on Validation or on a model."],
      ["Drop a test on Validation or on a model."],
    ]);
    expect(state().nodes).toHaveLength(3);
    expect(project.ensure).not.toHaveBeenCalled(); // a refusal makes no project
    blocks.splice(0, blocks.length, ...([snv, model, ...others] as typeof blocks));
  });
});

describe("minimap (F-12)", () => {
  it("is 120 × 80 px, answers the menu command, and carries no React Flow watermark", () => {
    draw([[0, 0]]);
    render(<SkeletonCanvas />);
    expect((minimap() as HTMLElement).style.width).toBe("120px");
    expect((minimap() as HTMLElement).style.height).toBe("80px");
    expect(document.querySelector(".react-flow__attribution")).toBeNull();
    act(() => void dispatchCommand("view.toggle_minimap"));
    expect(minimap()).toBeNull();
    act(() => void dispatchCommand("view.toggle_minimap"));
    expect(minimap()).not.toBeNull();
  });

  it("anchors at bottom-left without shifting for the drawer, and CanvasControls slides smoothly above/below it", () => {
    draw([[0, 0]]);
    render(<SkeletonCanvas />);
    const controls = screen.getByRole("toolbar", { name: "Canvas controls" });
    expect(controls.getAttribute("aria-orientation")).toBe("vertical");
    expect(controls.className).toContain("flex-col");
    expect(controls.className).toContain("left-3");
    expect(controls.className).toContain("bottom-[calc(80px+1.25rem)]");
    expect(controls.className).toContain("transition-[bottom]");
    expect(controls.className).toContain("motion-reduce:transition-none");
    expect(minimap()?.getAttribute("class")).toContain("origin-bottom-left");
    expect(minimap()?.getAttribute("class")).toContain("left");
    expect(minimap()?.getAttribute("class")).not.toContain("right-[");
    act(() => {
      useDrawer.getState().openTab("data");
    });
    expect(minimap()).not.toBeNull();
    expect(minimap()?.getAttribute("class")).not.toContain("right-[");
    fireEvent.click(button("Minimap"));
    expect(minimap()).toBeNull();
    expect(controls.className).toContain("bottom-3");
    expect(controls.className).not.toContain("bottom-[calc(80px+1.25rem)]");
    act(() => {
      useDrawer.getState().close();
    });
  });

  it("hides when the canvas has no blocks", () => {
    render(<SkeletonCanvas />);
    expect(minimap()).toBeNull();
  });

  it("goes away on a narrow canvas (< 680 px)", () => {
    draw([[0, 0]]);
    canvas = { width: 679, height: 700 };
    render(<SkeletonCanvas />);
    expect(minimap()).toBeNull();
    expect(button("Minimap").hasAttribute("disabled")).toBe(true);
  });
});

describe("selection bar", () => {
  it("floats above the box around the selected blocks, kept inside the canvas", () => {
    draw(
      [
        [100, 300],
        [500, 200],
      ],
      2,
    );
    render(<SkeletonCanvas />);
    // The box runs from x 100 to 680 and starts at y 200 (zoom 1): centred on 390, 8 px above 200.
    const bar = screen.getByRole("toolbar", { name: "Arrange selected nodes" });
    expect(bar.style.translate).toBe(
      "clamp(8px, calc(390px - 50%), calc(1192px - 100%)) clamp(8px, calc(192px - 100%), calc(692px - 100%))",
    );
  });
});

describe("selection bar without room above", () => {
  it("stands under the selected blocks instead of on them", () => {
    draw(
      [
        [100, 20],
        [500, 20],
      ],
      2,
    );
    render(<SkeletonCanvas />);
    const bar = screen.getByRole("toolbar", { name: "Arrange selected nodes" });
    // The blocks end at y 100: 8 px below that.
    expect(bar.style.translate).toContain("clamp(8px, calc(108px), calc(692px - 100%))");
    expect(bar.className).toContain("z-(--z-panel)");
  });
});

describe("shortcut sheet", () => {
  it("closes on a press outside and claims Esc", () => {
    render(<SkeletonCanvas />);
    const open = () => {
      fireEvent.keyDown(document.body, { key: "?" });
      return screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    };
    fireEvent.pointerDown(open());
    expect(screen.queryByRole("dialog")).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
    open();
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(false); // prevented
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("gives the focus back to what had it", () => {
    draw([[0, 0]]);
    render(<SkeletonCanvas />);
    const opener = button("Zoom in");
    opener.focus();
    fireEvent.keyDown(opener, { key: "?" });
    expect(document.activeElement).toBe(button("Close shortcuts"));
    fireEvent.click(button("Close shortcuts"));
    expect(document.activeElement).toBe(opener);
  });
});

describe("wires", () => {
  const show = async () => {
    draw([
      [0, 0],
      [400, 0],
    ]);
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, handles: [end("source"), end("target")] })),
      edges: [
        {
          id: "eg_9",
          source: "nd_1",
          sourceHandle: "spectra",
          target: "nd_2",
          targetHandle: "spectra",
        },
      ],
    }));
    render(<SkeletonCanvas />);
    return waitFor(() => {
      const wire = document.querySelector(".react-flow__edge");
      if (wire === null) throw new Error("no wire");
      return wire;
    });
  };

  it("are announced with what they carry", async () => {
    expect((await show()).getAttribute("aria-label")).toBe(
      "Connection from Standard normal variate (SNV) to Standard normal variate (SNV): Spectra → Spectra",
    );
  });

  it("open Edit links on Enter and from their menu, which can also take them away", async () => {
    const wire = await show();
    fireEvent.keyDown(wire, { key: "Enter" });
    const cancel = async () => {
      expect(await screen.findByRole("dialog", { name: "Edit links" })).toBeDefined();
      fireEvent.click(button("Cancel"));
      await waitFor(() => {
        expect(document.activeElement).toBe(wire); // the focus comes back to the wire
      });
    };
    await cancel();
    fireEvent.contextMenu(wire);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit links…" }));
    await cancel();
    fireEvent.contextMenu(wire);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Disconnect" }));
    expect(state().edges).toEqual([]);
    act(() => {
      usePipeline.temporal.getState().undo();
    });
    expect(state().edges).toHaveLength(1);
  });

  it("open Edit links on a double-click, also when only one pair of ports fits", async () => {
    fireEvent.doubleClick(await show());
    fireEvent.click(await screen.findByRole("button", { name: /^Disconnect Spectra/ }));
    expect(state().edges).toHaveLength(1); // not before Done
    fireEvent.click(button("Done"));
    expect(state().edges).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("palette", () => {
  const pick = async () => {
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    fireEvent.click(await screen.findByRole("option", { name: /Partial least squares \(PLS\)/ }));
  };

  it("does not offer blocks that a newer one replaces", async () => {
    render(<SkeletonCanvas />);
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    expect(
      await screen.findByRole("option", { name: /Partial least squares \(PLS\)/ }),
    ).toBeDefined();
    expect(screen.queryByRole("option", { name: /pareto/i })).toBeNull();
  });

  it("puts a block in the middle of the view", async () => {
    render(<SkeletonCanvas />);
    await pick();
    expect(state().nodes[0]?.position).toEqual({ x: 504, y: 294 });
  });

  it("puts it beside the selected block and wires it on", async () => {
    draw([[100, 100]], 1);
    render(<SkeletonCanvas />);
    await pick();
    expect(state().nodes[1]?.position).toEqual({ x: 300, y: 100 });
    expect(state().edges).toMatchObject([{ source: "nd_1", target: "nd_2" }]);
  });
});

describe("executable groups", () => {
  it("have their settings on the frame", async () => {
    draw([
      [0, 0],
      [400, 0],
    ]);
    usePipeline.setState({
      execGroups: [{ group_id: "grp_1", kind: "best_of", members: ["nd_1", "nd_2"] }],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SkeletonCanvas />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByLabelText("Scaling comes last"));
    expect(state().execGroups[0]).toMatchObject({ scaling_last: false });
  });
});

describe("the Block panel", () => {
  const drawn = (id: string) =>
    waitFor(() => {
      const element = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
      if (element === null) throw new Error(`no ${id}`);
      return element;
    });
  const panel = () => usePanel.getState();
  const onOpenChangeDataSource = vi.fn();
  /** A Dataset (nd_1), and two other blocks. */
  const show = () => {
    draw([
      [0, 0],
      [400, 0],
      [800, 0],
    ]);
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n, i) => (i === 0 ? { ...n, data: { blockId: "data.dataset" } } : n)),
    }));
    render(<SkeletonCanvas onOpenChangeDataSource={onOpenChangeDataSource} />);
  };
  beforeEach(() => {
    panel().closePanel();
    onOpenChangeDataSource.mockClear();
  });

  it("opens on a double-click for every block, including Dataset", async () => {
    show();
    fireEvent.doubleClick(await drawn("nd_1"));
    expect(panel()).toMatchObject({ open: true, nodeId: "nd_1" });
    expect(onOpenChangeDataSource).not.toHaveBeenCalled();
    expect(state().nodes.map((n) => n.selected)).toEqual([true, false, false]);
    fireEvent.doubleClick(await drawn("nd_2"));
    expect(panel()).toMatchObject({ open: true, nodeId: "nd_2" });
    expect(onOpenChangeDataSource).not.toHaveBeenCalled();
  });

  it("opens on Enter on a block, or on the canvas with one block selected", async () => {
    show();
    fireEvent.keyDown(await drawn("nd_3"), { key: "Enter" });
    expect(panel()).toMatchObject({ open: true, nodeId: "nd_3" });
    act(() => {
      panel().closePanel();
    });
    fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true }); // run all
    fireEvent.keyDown(button("Zoom in"), { key: "Enter" }); // presses the button
    expect(panel().open).toBe(false);
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(panel()).toMatchObject({ open: true, nodeId: "nd_3" });
  });

  it("follows a click only while it is open, and not a click that adds to the selection", async () => {
    show();
    fireEvent.click(await drawn("nd_2"));
    expect(panel().open).toBe(false);
    fireEvent.doubleClick(await drawn("nd_2"));
    fireEvent.click(await drawn("nd_3"), { ctrlKey: true });
    expect(panel().nodeId).toBe("nd_2");
    fireEvent.click(await drawn("nd_3"));
    expect(panel()).toMatchObject({ open: true, nodeId: "nd_3" });
  });

  it("opens from the Block settings command, and closes when its block is deleted", () => {
    show();
    act(() => {
      state().onNodesChange([{ type: "select", id: "nd_2", selected: true }]);
    });
    act(() => {
      useCanvasView.getState().setFocusMode(true);
    });
    act(() => void dispatchCommand("block.open_settings"));
    expect(panel()).toMatchObject({ open: true, nodeId: "nd_2" });
    expect(useCanvasView.getState().focusMode).toBe(false);
    act(() => {
      state().onNodesChange([{ type: "remove", id: "nd_2" }]);
    });
    expect(panel()).toMatchObject({ open: false, nodeId: null });
  });

  it("takes Esc before the group around it does", () => {
    show();
    act(() => {
      const id = state().group(["nd_2", "nd_3"], "G");
      useCanvasView.getState().enter(id ?? "");
      panel().openPanel("nd_2");
    });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useCanvasView.getState().entered).not.toBeNull();
    act(() => {
      panel().closePanel(); // the panel's own Esc
    });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useCanvasView.getState().entered).toBeNull();
  });
});

describe("a click on the empty canvas", () => {
  const show = async () => {
    draw([
      [0, 0],
      [400, 0],
    ]);
    render(<SkeletonCanvas />);
    await waitFor(() => {
      expect(document.querySelectorAll(".react-flow__node")).toHaveLength(2);
    });
  };
  const clickNode = (id: string) =>
    fireEvent.click(document.querySelector(`.react-flow__node[data-id="${id}"]`) as Element);
  /** Where a drag selects, React Flow takes a press and release in place as the click. */
  const clickPane = () => {
    const pane = document.querySelector(".react-flow__pane") as Element;
    fireEvent.pointerDown(pane, { button: 0, isPrimary: true });
    fireEvent.pointerUp(pane, { button: 0, isPrimary: true });
  };
  afterEach(() => {
    useDrawer.getState().close();
    usePanel.getState().closePanel();
    usePills.setState({ focus: null });
  });

  it("closes the Right drawer; a click on another block keeps it open for that one", async () => {
    await show();
    clickNode("nd_1");
    act(() => {
      useDrawer.getState().openTab("results");
    });
    clickNode("nd_2");
    expect(useDrawer.getState()).toMatchObject({ open: true, tab: "results" });
    expect(state().nodes.map((n) => n.selected)).toEqual([false, true]);
    clickPane();
    expect(useDrawer.getState().open).toBe(false);
  });

  it("lets go of the picked pill, also while the Block panel is open", async () => {
    await show();
    act(() => {
      usePanel.getState().openPanel("nd_1");
      usePills.setState({ focus: { nodeId: "nd_1", pillId: "t2" } });
    });
    clickNode("nd_1");
    expect(usePills.getState().focus).toEqual({ nodeId: "nd_1", pillId: "t2" });
    clickPane();
    expect(usePills.getState().focus).toBeNull();
    expect(usePanel.getState()).toMatchObject({ open: true, nodeId: "nd_1" });
  });
});

describe("Esc clears the selection (audit F16)", () => {
  const selected = () => state().nodes.filter((n) => n.selected === true).length;
  const esc = (target: Element = document.body, more = {}) =>
    fireEvent.keyDown(target, { key: "Escape", ...more });
  const show = () => {
    draw(
      [
        [0, 0],
        [400, 0],
      ],
      2,
    );
    render(<SkeletonCanvas />);
  };
  beforeEach(() => {
    usePanel.getState().closePanel();
  });

  it("after Select all, wherever the focus is; blocks, wires and the region", () => {
    show();
    act(() => {
      state().connect({
        source: "nd_1",
        sourceHandle: "spectra",
        target: "nd_2",
        targetHandle: "spectra",
      });
      state().onEdgesChange(
        state().edges.map((e) => ({ type: "select", id: e.id, selected: true })),
      );
      useCanvasView.setState({ region: { kind: "frame", id: "frm_1" } });
    });
    esc();
    expect(selected()).toBe(0);
    expect(state().edges.some((e) => e.selected === true)).toBe(false);
    expect(useCanvasView.getState().region).toBeNull();
    act(() => void dispatchCommand("edit.select_all"));
    expect(selected()).toBe(2);
    esc(button("Zoom in"));
    expect(selected()).toBe(0);
  });

  it("not while typing or composing", () => {
    show();
    const field = document.body.appendChild(document.createElement("input"));
    esc(field);
    field.remove();
    esc(document.body, { isComposing: true });
    expect(selected()).toBe(2);
  });

  it("not before the palette, the shortcut sheet, the panel or a menu is closed", async () => {
    show();
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    esc(await screen.findByRole("combobox"));
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(selected()).toBe(2);
    fireEvent.keyDown(document.body, { key: "?" });
    esc();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(selected()).toBe(2);
    act(() => {
      usePanel.getState().openPanel("nd_1");
    });
    esc();
    expect(selected()).toBe(2);
    act(() => {
      usePanel.getState().closePanel();
    });
    // The settings menu closes on the same key.
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SettingsMenu />
      </QueryClientProvider>,
    );
    fireEvent.click(button("Settings"));
    esc();
    expect(screen.queryByRole("group", { name: "Settings" })).toBeNull();
    expect(selected()).toBe(2);
    // A floating hint does not use the key.
    const hint = document.body.appendChild(document.createElement("div"));
    hint.dataset.layer = "float";
    esc();
    hint.remove();
    expect(selected()).toBe(0);
  });

  it("leaves a group first", () => {
    show();
    act(() => {
      useCanvasView.getState().enter(state().group(["nd_1", "nd_2"], "G") ?? "");
    });
    esc();
    expect(useCanvasView.getState().entered).toBeNull();
    expect(selected()).toBe(2);
    esc();
    expect(selected()).toBe(0);
  });
});

describe("Esc while a wire is drawn", () => {
  it("claims the key, so that an open Block panel stays", () => {
    draw([[0, 0]]);
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, handles: [end("source")] })),
    }));
    render(<SkeletonCanvas />);
    const port = document.querySelector(".react-flow__handle");
    if (port === null) throw new Error("no port");
    document.elementFromPoint = () => port;
    fireEvent.mouseDown(port, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.mouseMove(document, { clientX: 40, clientY: 40 });
    expect(document.querySelector(".react-flow__connection")).not.toBeNull();
    // `false`: the key was claimed (`preventDefault`).
    expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(false);
    expect(document.querySelector(".react-flow__connection")).toBeNull();
    Reflect.deleteProperty(document, "elementFromPoint"); // jsdom has none
  });
});

describe("Block menu commands on the canvas", () => {
  it("renames the selected block, and opens the data source only when App offers it", () => {
    draw([[0, 0]], 1);
    render(<SkeletonCanvas />);
    act(() => {
      expect(dispatchCommand("block.change_source")).toBe(false);
      expect(dispatchCommand("block.rename")).toBe(true);
    });
    expect(screen.getByRole("textbox", { name: "Rename node" })).toBeDefined();
  });

  it("gives Change data source the selected Dataset block", () => {
    state().add("data.dataset", { x: 0, y: 0 });
    usePipeline.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: true })) }));
    const open = vi.fn();
    render(<SkeletonCanvas onOpenChangeDataSource={open} />);
    act(() => {
      expect(dispatchCommand("block.change_source")).toBe(true);
    });
    expect(open).toHaveBeenCalledWith("nd_1");
  });
});

describe("many blocks (audit F21)", () => {
  it.each(["", "with a group"])(
    "redraws only the block that changes, and its wires %s",
    (group) => {
      draw(Array.from({ length: 40 }, (_, i) => [200 * (i % 10), 120 * Math.floor(i / 10)]));
      const ids = state().nodes.map((n) => n.id);
      const [moved = "", mate = ""] = ids.slice(20);
      usePipeline.setState((s) => ({
        nodes: s.nodes.map((n) => ({ ...n, handles: [end("source"), end("target")] })),
        edges: ids.slice(1).map((id, i) => ({
          id: `to-${id}`,
          source: ids[i] ?? "",
          sourceHandle: "spectra",
          target: id,
          targetHandle: "spectra",
        })),
      }));
      if (group !== "") state().addExecGroup("best_of", ids.slice(0, 2));
      render(
        <QueryClientProvider client={new QueryClient()}>
          <SkeletonCanvas />
        </QueryClientProvider>,
      );
      expect(new Set(redrawn.blocks).size).toBe(40);
      expect(new Set(redrawn.wires).size).toBeGreaterThan(35);
      redrawn.blocks = [];
      redrawn.wires = [];
      act(() => {
        state().onNodesChange([
          { type: "position", id: moved, position: { x: 30, y: 700 }, dragging: true },
        ]);
      });
      expect(redrawn.blocks).toEqual([moved]);
      expect(redrawn.wires).toEqual([`to-${moved}`, `to-${mate}`]);
      redrawn.wires = [];
      act(() => {
        state().setParam(moved, "ddof", 0);
      });
      expect(redrawn.wires).toEqual([]);
      redrawn.blocks = [];
      redrawn.wires = [];
      act(() => {
        state().onEdgesChange([{ type: "remove", id: `to-${moved}` }]);
      });
      expect(redrawn.wires).toEqual([]);
      redrawn.blocks = [];
      act(() => {
        usePanel.getState().openPanel(moved);
        usePanel.getState().closePanel();
      });
      expect(redrawn.blocks).toEqual([]);
      expect(redrawn.wires).toEqual([]);
    },
  );

  it("gives React Flow the same handlers after a change: a new one wakes every block", () => {
    draw([
      [0, 0],
      [200, 0],
    ]);
    render(<SkeletonCanvas />);
    const before = { ...flowStore.state() };
    act(() => {
      state().setParam("nd_1", "ddof", 0);
    });
    const now = flowStore.state();
    const changed = Object.entries(before)
      .filter(([name, value]) => typeof value === "function" && now[name as never] !== value)
      .map(([name]) => name);
    expect(before).toHaveProperty("onConnectEnd", expect.any(Function));
    expect(changed).toEqual([]);
  });
});

describe("connections behind block cards", () => {
  it("keeps the edges layer at z-index 0 without raising it over block cards", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const css = fs.readFileSync(path.resolve(import.meta.dirname, "../index.css"), "utf8");
    const nodesRule = /\.react-flow\s+\.react-flow__nodes\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const edgesRule = /\.react-flow\s+\.react-flow__edges\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(nodesRule).toMatch(/z-index:\s*auto/);
    expect(edgesRule).toMatch(/z-index:\s*0\b/);
    expect(edgesRule).not.toMatch(/z-index:\s*[1-9]/);
  });
});

describe("the Right drawer over the selected block", () => {
  const view = () => {
    const [, x, y, zoom] = (
      /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/.exec(
        document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "",
      ) ?? []
    ).map(Number);
    return { x: x ?? 0, y: y ?? 0, zoom: zoom ?? 1 };
  };
  const settle = () => act(() => new Promise((done) => setTimeout(done, 400)));
  /** The open card, as App.tsx puts it: at the right of a canvas 1200 px wide. */
  let drawer: HTMLElement;
  const BOX = { offsetLeft: 724, offsetTop: 12, offsetWidth: 464, offsetHeight: 500 };
  beforeEach(() => {
    drawer = document.createElement("aside");
    drawer.innerHTML = '<div id="right-drawer-panel"></div>';
    for (const [key, value] of Object.entries(BOX)) {
      Object.defineProperty(drawer, key, { value });
    }
    document.body.append(drawer);
  });
  afterEach(() => {
    drawer.remove();
    useDrawer.getState().close();
    delete document.documentElement.dataset["motion"];
  });

  /**
   * Two blocks, fitted by the canvas when it opens: the right one then lies where the drawer comes,
   * the left one does not. `selected`: how many of them, the one at `first` first.
   */
  async function show(selected = 1, first = 800) {
    draw(
      [
        [first, 100],
        [800 - first, 100],
      ],
      selected,
    );
    render(<SkeletonCanvas />);
    await waitFor(() => {
      expect(view().zoom).not.toBe(1);
    });
    await settle();
    return view();
  }
  const open = () => {
    act(() => {
      useDrawer.getState().openTab("data");
    });
  };
  /** How far left the view goes: the right block ends at 980 canvas px, 16 px clear of the drawer. */
  const cleared = (before: ReturnType<typeof view>) => BOX.offsetLeft - 16 - 980 * before.zoom;

  it("moves the view left just enough to clear it", async () => {
    const before = await show();
    open();
    await waitFor(() => {
      expect(view().x).toBeCloseTo(cleared(before), 3);
    });
    expect(view().y).toBeCloseTo(before.y, 3);
    expect(view().zoom).toBeCloseTo(before.zoom, 5);
  });

  it.each([
    ["the block is left of it", 1, 0],
    ["no block is selected", 0, 800],
    ["several blocks are selected", 2, 800],
  ])("leaves the view alone when %s", async (_, selected, first) => {
    const before = await show(selected, first);
    open();
    await settle();
    expect(view()).toEqual(before);
  });

  it("jumps with reduced motion", async () => {
    document.documentElement.dataset["motion"] = "reduced";
    const before = await show();
    open();
    // At once: no frame of a pan is waited for.
    expect(view().x).toBeCloseTo(cleared(before), 3);
  });
});

describe("auto-pan when the Block panel opens", () => {
  const view = () => {
    const [, x, y, zoom] = (
      /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/.exec(
        document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "",
      ) ?? []
    ).map(Number);
    return { x: x ?? 0, y: y ?? 0, zoom: zoom ?? 1 };
  };
  const settle = () => act(() => new Promise((done) => setTimeout(done, 400)));
  let dialog: HTMLElement;

  beforeEach(() => {
    usePanel.getState().closePanel();
    usePanel.getState().setPoppedOut(false);
    dialog = document.createElement("section");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-expanded", "false");
    // Floating panel occupying y=260..644 inside a 1200×700 canvas.
    Object.defineProperty(dialog, "offsetTop", { value: 260 });
    Object.defineProperty(dialog, "offsetHeight", { value: 384 });
    document.body.append(dialog);
  });
  afterEach(() => {
    dialog.remove();
    usePanel.getState().closePanel();
    usePanel.getState().setPoppedOut(false);
    delete document.documentElement.dataset["motion"];
  });

  async function renderPair() {
    // nd_1 sits near the top (already clear of the panel); nd_2 sits near the bottom (covered).
    draw([
      [200, 40],
      [200, 480],
    ]);
    render(<SkeletonCanvas />);
    await waitFor(() => {
      expect(view().zoom).not.toBe(1);
    });
    await settle();
    return view();
  }

  it("pans upward so a node near the bottom clears the floating panel by 16 px", async () => {
    const before = await renderPair();
    // Before opening, nd_2's bottom edge lies below panelTop (260).
    const beforeBottom = (480 + BLOCK.height) * before.zoom + before.y;
    expect(beforeBottom).toBeGreaterThan(260 - 16);

    act(() => {
      usePanel.getState().openPanel("nd_2");
    });

    const expectedY = 260 - 16 - (480 + BLOCK.height) * before.zoom;
    await waitFor(() => {
      expect(view().y).toBeCloseTo(expectedY, 3);
    });
    expect(view().zoom).toBeCloseTo(before.zoom, 5);
    const afterBottom = (480 + BLOCK.height) * view().zoom + view().y;
    expect(afterBottom).toBeLessThanOrEqual(260 - 16 + 0.01);
  });

  it("jumps immediately under reduced motion and ignores popped-out panels", async () => {
    document.documentElement.dataset["motion"] = "reduced";
    const before = await renderPair();
    act(() => {
      usePanel.getState().setPoppedOut(true);
      usePanel.getState().openPanel("nd_2");
    });
    expect(view()).toEqual(before);

    act(() => {
      usePanel.getState().setPoppedOut(false);
    });
    const expectedY = 260 - 16 - (480 + BLOCK.height) * before.zoom;
    expect(view().y).toBeCloseTo(expectedY, 3);
  });

  it("leaves the viewport alone when the active node is already visible above the panel", async () => {
    document.documentElement.dataset["motion"] = "reduced";
    const before = await renderPair();
    const nd1Top = 40 * before.zoom + before.y;
    const nd1Bottom = (40 + BLOCK.height) * before.zoom + before.y;
    expect(nd1Top).toBeGreaterThanOrEqual(16);
    expect(nd1Bottom).toBeLessThanOrEqual(260 - 16);

    act(() => {
      usePanel.getState().openPanel("nd_1");
    });
    expect(view()).toEqual(before);
  });
});
