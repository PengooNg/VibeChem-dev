// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/hintTriggers.test.tsx — each of the six hints is called where its feature
// is first met and ends where the feature is used (plan_phase7.md §3.4): the real canvas, top bar,
// block node and drawer.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Position, ReactFlowProvider } from "@xyflow/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { SkeletonCanvas } from "@/canvas/SkeletonCanvas";
import { LibraryNode } from "@/canvas/LibraryNode";
import { useDrawer } from "@/drawer/drawerState";
import { RightDrawer } from "@/drawer/RightDrawer";
import { useExecution } from "@/state/execution";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY_HUD, useRun } from "@/state/run";
import { TopBar } from "@/ui/shell/TopBar";

import { bindHints, ignoreHint, useHints } from "./hintsState";
import { SETTLE_MS } from "./useHintTriggers";

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => new Promise(() => undefined), // no engine: runs stay unanswered
}));
const BLOCKS = vi.hoisted(() =>
  ["preprocess.snv", "model.pls"].map((block_id) => ({
    block_id,
    block_class: block_id.split(".")[0],
    title_key: `blocks.${block_id}.title`,
    fitted: false,
    cost: "heavy",
    inputs: [],
    outputs: [{ port_id: "spectra", port_type: "Spectra" }],
  })),
);
vi.mock("@/inspector/useBlockDetail", () => ({ useBlockDetail: () => ({ data: undefined }) }));
vi.mock("@/library/useBlocks", () => ({ useBlocks: () => ({ data: BLOCKS }) }));
vi.mock("@/canvas/usePortTypes", () => ({
  usePortTypes: () => ({ data: { compatibility: [] }, error: null }),
}));

const node = (id: string, blockId = "preprocess.snv"): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId },
  measured: { width: 112, height: 58 },
  // jsdom has no layout: where React Flow would have measured the dot a wire starts from.
  handles: [
    { id: "spectra", type: "source", position: Position.Right, x: 112, y: 29, width: 6, height: 6 },
  ],
});
const active = () => useHints.getState().activeHint;
const seen = () => useHints.getState().seenHints;
const draw = (...nodes: PipelineNode[]) => {
  act(() => {
    usePipeline.setState({ nodes, edges: [] });
  });
};
const settle = () => act(() => vi.advanceTimersByTime(SETTLE_MS));
/** Ignores the hint that is up, so the next one can be seen. */
const next = () => {
  act(() => {
    const id = active();
    if (id !== null) ignoreHint(id);
  });
};
const withQueries = (children: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const pointer = (target: Element, type: string, button: number, x: number, buttons = 1) => {
  fireEvent(target, new MouseEvent(type, { bubbles: true, button, buttons, clientX: x }));
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // jsdom has no layout: React Flow measures the boxes of nodes and handles before it connects.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(50);
  document.elementFromPoint = () => null;
  Object.assign(window, {
    DOMMatrixReadOnly: class {
      m22 = 1;
    },
  });
});
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  bindHints(null);
  useProject.setState({ project: null, save: null, error: null, checked: null });
  useRun.setState({ nodes: {}, jobs: {}, hud: EMPTY_HUD });
  useExecution.setState({ autoRun: true, manualRunId: null, stoppedAutoRunNotice: false });
  useDrawer.setState({ open: false, poppedOut: [] });
  usePipeline.setState({ meta: null, nodes: [], edges: [], groups: [], execGroups: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("canvas hints", () => {
  const canvas = () => {
    render(withQueries(<SkeletonCanvas />));
    const pane = document.querySelector(".react-flow__pane");
    if (pane === null) throw new Error("no canvas");
    return pane;
  };

  it("double_click_block: with the first block that is not a dataset, until one is opened", () => {
    canvas();
    draw(node("d", "data.dataset"));
    settle();
    expect(active()).toBeNull();
    draw(node("d", "data.dataset"), node("a"));
    settle();
    expect(active()).toBe("double_click_block");
    expect(useHints.getState().anchor?.getAttribute("data-id")).toBe("a");
    fireEvent.doubleClick(document.querySelector('.react-flow__node[data-id="a"]') ?? document);
    expect(active()).toBeNull();
    expect(seen()).toContain("double_click_block");
  });

  it("drag_from_port: two blocks and no wire, until a wire is started", () => {
    canvas();
    draw(node("a"), node("b"));
    settle();
    next(); // double_click_block came first
    draw(node("a"), node("b"), node("c", "data.dataset"));
    settle();
    expect(active()).toBe("drag_from_port");
    const anchor = useHints.getState().anchor;
    expect(anchor?.classList.contains("source")).toBe(true);
    fireEvent.mouseDown(anchor ?? document, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.mouseMove(document, { buttons: 1, clientX: 40, clientY: 40 });
    fireEvent.mouseUp(document);
    expect(seen()).toContain("drag_from_port");
  });

  it("middle_button_pan: on a zoom, until a middle-button drag", () => {
    const pane = canvas();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(active()).toBe("middle_button_pan");
    next();
    pointer(pane, "pointerdown", 1, 0, 4);
    expect(seen()).not.toContain("middle_button_pan"); // a click is not a pan
    pointer(pane, "pointermove", 1, 30, 4);
    expect(seen()).toContain("middle_button_pan");
  });

  it("middle_button_pan: with three blocks, on Ctrl+wheel, and ended by Space + drag", () => {
    const pane = canvas();
    fireEvent.wheel(pane, { ctrlKey: true, deltaY: -10 });
    expect(active()).toBe("middle_button_pan");
    act(() => {
      bindHints(null);
    });
    draw(node("a", "data.dataset"), node("b", "data.dataset"), node("c", "data.dataset"));
    useHints.setState({ seenHints: ["drag_from_port"] });
    settle();
    expect(useHints.getState().anchor?.classList.contains("react-flow")).toBe(true);
    pointer(pane, "pointerdown", 0, 0);
    pointer(pane, "pointermove", 0, 30);
    expect(seen()).not.toContain("middle_button_pan"); // a selection box
    fireEvent.keyDown(window, { code: "Space" });
    pointer(pane, "pointerdown", 0, 0);
    pointer(pane, "pointermove", 0, 30);
    fireEvent.keyUp(window, { code: "Space" });
    expect(seen()).toContain("middle_button_pan");
  });
});

it("stop_autorun_off: beside the switch after Stop, until Auto-run is on again", () => {
  render(withQueries(<TopBar onOpenJobs={() => undefined} />));
  act(() => {
    useExecution.setState({ autoRun: false, stoppedAutoRunNotice: true });
  });
  expect(active()).toBe("stop_autorun_off");
  const autoRun = screen.getByRole("button", { name: /^Auto-run is/ });
  expect(useHints.getState().anchor).toBe(autoRun);
  fireEvent.click(autoRun);
  expect(seen()).toContain("stop_autorun_off");
});

describe("block_waiting", () => {
  const project = { project_id: "prj_1" } as NonNullable<
    ReturnType<typeof useProject.getState>["project"]
  >;
  const block = (wait_reason: "fits" | null) => {
    useProject.setState({
      project,
      checked: {
        valid: true,
        leakageSafe: true,
        staleNodes: [],
        issues: [],
        limits: {
          a: { auto_run: wait_reason === null, wait_reason, fits: 900, fits_limit: 100 },
        },
      } as unknown as NonNullable<ReturnType<typeof useProject.getState>["checked"]>,
    });
    draw(node("a"));
    render(
      <ReactFlowProvider>
        <div className="react-flow__node" data-testid="node">
          <LibraryNode
            {...({
              id: "a",
              data: { blockId: "preprocess.snv" },
              selected: false,
              sourcePosition: Position.Right,
            } as unknown as Parameters<typeof LibraryNode>[0])}
          />
        </div>
      </ReactFlowProvider>,
    );
    settle();
  };

  it("is beside a block over the limit, until that block is run by hand", () => {
    block("fits");
    expect(active()).toBe("block_waiting");
    expect(useHints.getState().anchor).toBe(screen.getByTestId("node"));
    fireEvent.click(screen.getByTestId("ring-run-control"));
    expect(seen()).toContain("block_waiting");
  });

  it("stays away from a block inside the limits", () => {
    block(null);
    expect(active()).toBeNull();
  });
});

it("drag_plot_out: beside Pop out once there is a result, until it is pressed", () => {
  const onPopOut = vi.fn();
  render(withQueries(<RightDrawer onPopOut={onPopOut} />));
  act(() => {
    useDrawer.getState().openTab("results");
  });
  draw({ ...node("a"), selected: true });
  settle();
  expect(active()).toBeNull(); // nothing to show yet
  act(() => {
    useRun.setState({ nodes: { a: { state: "done", warning: false, stored: false } } });
  });
  settle();
  expect(active()).toBe("drag_plot_out");
  const button = screen.getByRole("button", { name: "Pop out" });
  expect(useHints.getState().anchor).toBe(button);
  fireEvent.click(button);
  expect(onPopOut).toHaveBeenCalledWith("results");
  expect(seen()).toContain("drag_plot_out");
});
