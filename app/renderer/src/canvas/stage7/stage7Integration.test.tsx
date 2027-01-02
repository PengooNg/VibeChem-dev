// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/stage7Integration.test.tsx — Stage 7 in the live app: the real canvas,
// panel and library on the real stores, with an engine that answers from memory (plan_phase7.md §6, §9).
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Edge } from "@xyflow/react";
import { tableFromArrays, tableToIPC } from "apache-arrow";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { BlockSummary } from "@/library/useBlocks";
import { BlockLibrary } from "@/library/BlockLibrary";
import { BLOCK_DRAG_TYPE } from "@/library/dragType";
import { BlockPanel } from "@/panel/BlockPanel";
import { usePanel } from "@/panel/panelState";
import { useExecution } from "@/state/execution";
import {
  chainedEdges,
  type ExecGroup,
  type PipelineFile,
  type PipelineNode,
  toDocument,
  usePills,
  usePipeline,
} from "@/state/pipeline";
import { computeFingerprint, type NodeLimits, useProject } from "@/state/project";
import { EMPTY_HUD, useRun } from "@/state/run";

const engine = vi.hoisted(() => ({ request: vi.fn(), requestArrow: vi.fn() }));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: engine.request,
  requestArrow: engine.requestArrow,
}));
const startRun = vi.hoisted(() => vi.fn());
vi.mock("@/state/execution", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startRun,
}));

const block = (
  block_id: string,
  inputs: readonly [string, string, string[]?][],
  outputs: readonly [string, string][],
  cost: "light" | "heavy" = "light",
): BlockSummary => ({
  block_id,
  block_class: block_id.split(".")[0] ?? "",
  title_key: `blocks.${block_id}.title`,
  tooltip_key: `blocks.${block_id}.tip`,
  search_key: `blocks.${block_id}.search`,
  icon: "",
  fitted: false,
  cost,
  tier: "P0",
  version: "1.0.0",
  inputs: inputs.map(([port_id, port_type, requires]) => ({
    port_id,
    port_type: port_type as "Spectra",
    required: true,
    multiple: block_id === "validate.validation",
    refit_per_fold: false,
    requires: requires ?? [],
  })) as unknown as BlockSummary["inputs"],
  outputs: outputs.map(([port_id, port_type]) => ({
    port_id,
    port_type: port_type as "Spectra",
  })),
});
const STEP: [[string, string][], [string, string][]] = [
  [["spectra", "Spectra"]],
  [["spectra", "Spectra"]],
];
const BLOCKS: readonly BlockSummary[] = [
  block("data.dataset", [], [["spectra", "Spectra"]]),
  block("preprocess.snv", ...STEP),
  block("preprocess.msc", ...STEP),
  block("preprocess.savgol", ...STEP),
  block("model.pls", [["spectra", "Spectra", ["y"]]], [["model", "Model"]], "heavy"),
  block("validate.kfold", [["spectra", "Spectra"]], [["folds", "Folds"]]),
  block(
    "validate.validation",
    [["model", "Model"]],
    [
      ["results", "Results"],
      ["model", "Model"],
    ],
    "heavy",
  ),
];

const node = (id: string, blockId: string, x: number, y = 0, data = {}): PipelineNode => ({
  id,
  type: "library",
  position: { x, y },
  data: { blockId, ...data },
});
const wire = (source: string, target: string, port = "spectra"): Edge => ({
  id: `${source}-${target}`,
  source,
  sourceHandle: port,
  target,
  targetHandle: port,
});
const DATA = node("nd_1", "data.dataset", 0, 0, { params: { dataset_id: "ds_1" } });
const LIMITS: NodeLimits = {
  fits: 6,
  values: 252_000,
  fits_limit: 1000,
  values_limit: 100_000_000,
  memory_bytes: 1,
  free_memory: 8,
  wait_reason: null,
};
/** One row of `summary.models`, with the fields runners/validation.py gives it. */
const model = (node_id: string, more = {}) => ({
  node_id,
  block_id: "model.pls",
  status: "succeeded",
  error: null,
  task_type: "regression",
  y_columns: ["octane"],
  upstream_steps: [],
  n_combinations: 1,
  fold_errors: [
    { fold: 0, repeat: 0, n: 2, rmse: { octane: 0.3 } },
    { fold: 1, repeat: 0, n: 2, rmse: { octane: 0.1 } },
  ],
  rmsecv: 0.25,
  accuracy: null,
  p_value: null,
  is_best: true,
  rmsep: null,
  accuracy_p: null,
  r2: 0.97,
  n_components: 4,
  bias: 0.01,
  slope: 0.99,
  rpd: 5.9,
  perm_p: null,
  runtime_s: 0.5,
  ...more,
});
let summary: object = {};
const results = (models: object[], more = {}) => ({
  kind: "kfold",
  leakage_safe: true,
  metrics: { rmsecv: 0.25 },
  y_unit: "RON",
  models,
  ...more,
});

const state = () => usePipeline.getState();
const undoSteps = () => usePipeline.temporal.getState().pastStates.length;
const find = (id: string) => state().nodes.find((n) => n.id === id);
const ways = () =>
  state()
    .edges.map((e) => `${e.source}>${e.target}`)
    .sort();

function draw(nodes: PipelineNode[], edges: Edge[], execGroups: ExecGroup[] = []) {
  usePipeline.setState({ nodes, edges, execGroups, next: 50 });
  usePipeline.temporal.getState().clear();
}
const checked = (more: object = {}) => {
  useProject.setState({
    checked: { valid: true, leakageSafe: false, staleNodes: [], issues: [], ...more },
  });
};
const ran = (...ids: string[]) => {
  useRun.setState({
    nodes: Object.fromEntries(
      ids.map((id) => [id, { state: "done" as const, warning: false, stored: true }]),
    ),
  });
};
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

import { SkeletonCanvas } from "../SkeletonCanvas";
import { CLEARANCE, OPEN_WIDTH } from "./pillLayout";

async function showCanvas() {
  render(<SkeletonCanvas />, { wrapper });
  await waitFor(() => {
    expect(
      document.querySelector('[data-testid="block-widget"], [data-testid="exec-group"]'),
    ).not.toBeNull();
  });
  // The opening fit may still come; a drag that it falls into would end somewhere else.
  const view = () => document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
  const unfitted = view();
  let before: string | undefined;
  let waits = 0;
  do {
    before = view();
    await act(() => new Promise((done) => setTimeout(done, 60)));
    waits += 1;
  } while (view() !== before || (before === unfitted && waits < 10));
}
const drawn = (id: string) => {
  const found = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`);
  if (found === null) throw new Error(`${id} is not drawn`);
  return found;
};
/** Where React Flow puts a node. */
const at = (id: string) =>
  /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(drawn(id).style.transform)?.slice(1).map(Number);
const pillsOf = (id: string) =>
  [...drawn(id).querySelectorAll<HTMLElement>("[data-pill]")].map((el) => el.textContent);

beforeAll(() => {
  // Reports every element once, so React Flow measures its nodes and shows them.
  globalThis.ResizeObserver = class {
    constructor(private readonly report: ResizeObserverCallback) {}
    observe(target: Element) {
      queueMicrotask(() => {
        this.report([{ target } as ResizeObserverEntry], this);
      });
    }
    unobserve() {}
    disconnect() {}
  };
  // The canvas scale, which jsdom cannot read from a transform.
  vi.stubGlobal(
    "DOMMatrixReadOnly",
    class {
      m22 = 1;
    },
  );
  Element.prototype.scrollIntoView ??= () => {};
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1200);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(700);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(0, 0, 1200, 700),
  );
});
beforeEach(() => {
  summary = results([]);
  startRun.mockClear();
  engine.request.mockImplementation((_c: unknown, _m: unknown, route: string) =>
    Promise.resolve(
      route === "/api/v1/blocks"
        ? { blocks: BLOCKS }
        : route === "/api/v1/port-types"
          ? { port_types: [], compatibility: [] }
          : route === "/api/v1/projects/{project_id}/datasets"
            ? { datasets: [] }
            : route === "/api/v1/blocks/{block_id}"
              ? {
                  block_id: "validate.validation",
                  title_key: "x",
                  inputs: [{}],
                  outputs: [],
                  params: [],
                }
              : {
                  outputs: [
                    { port_id: "results", port_type: "Results", result_key: "res_1", summary },
                  ],
                },
    ),
  );
  engine.requestArrow.mockResolvedValue(
    tableToIPC(
      tableFromArrays({
        row_index: Int32Array.from([10, 12, 11, 13]),
        sample_id: ["a", "c", "b", "d"],
        fold: Int32Array.from([0, 0, 1, 1]),
        repeat: Int32Array.from([0, 0, 0, 0]),
        y_true_octane: Float64Array.from([1, 2, 3, 4]),
        y_pred_octane: Float64Array.from([1, 2, 3, 5]),
      }),
    ),
  );
  usePipeline.setState({ meta: { pipeline_id: "ppl_1" } as never, groups: [], frames: [] });
  usePills.setState({ views: {}, open: [], focus: null });
  useProject.setState({ project: { project_id: "prj_1" } as never });
  checked();
  useRun.setState({ nodes: {}, hud: EMPTY_HUD });
  useExecution.setState({ autoRun: true, manualRunId: null });
});
afterEach(() => {
  cleanup();
  usePanel.getState().closePanel();
  useProject.setState({ project: null, checked: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [], execGroups: [], next: 1 });
});

/** Data → PLS → Validation, a block below Validation and one beside it. */
const withValidation = (data = {}) => {
  draw(
    [
      DATA,
      node("nd_2", "model.pls", 200),
      node("nd_3", "validate.validation", 400, 0, data),
      node("nd_4", "preprocess.snv", 400, 100),
      node("nd_5", "preprocess.snv", 544, 0),
    ],
    [wire("nd_1", "nd_2"), wire("nd_2", "nd_3", "model")],
  );
};

describe("pills on the canvas", () => {
  it("draws Validation with its tests, and keeps the node's handles, Run and test ids", async () => {
    withValidation({
      tests: [
        { id: "a", type: "kfold", params: { k: 4 }, inner: { id: "b", type: "kfold", params: {} } },
        { id: "c", type: "permutation", params: {} },
      ],
    });
    await showCanvas();
    expect(pillsOf("nd_3")).toEqual(["4-foldRMSECV", "5-foldLV", "Permutation testp-value"]);
    const val = drawn("nd_3");
    const handles = [...val.querySelectorAll(".react-flow__handle")].map((h) =>
      h.getAttribute("data-handleid"),
    );
    expect(handles).toEqual(["model", "results", "model"]);
    expect(within(val).getAllByTestId("block-widget")).toHaveLength(1);
    expect(within(val).getAllByTestId("node-glyph")).toHaveLength(1);
    fireEvent.click(within(val).getByTestId("ring-run-control"));
    expect(startRun).toHaveBeenCalledWith({ targets: ["nd_3"], lane: "manual" });
    // A block with nothing under it stays the plain card.
    expect(within(drawn("nd_2")).queryByTestId("pill-node")).toBeNull();
  });

  it("shows the default 5-fold, and the values a step tries", async () => {
    withValidation();
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === "nd_4"
          ? { ...n, data: { ...n.data, tryParams: { window: [5, 15], order: { from: 1, to: 3 } } } }
          : n,
      ),
    }));
    await showCanvas();
    expect(pillsOf("nd_3")).toEqual(["5-foldRMSECV"]);
    expect(pillsOf("nd_4")).toEqual(["Window5, 15", "order1–3"]);
  });

  it("makes room for open pills without saving it, and gives it back", async () => {
    withValidation();
    await showCanvas();
    const before = JSON.stringify(state().nodes.map((n) => n.position));
    const card = within(drawn("nd_3")).getByRole("button", { name: /, 1 item$/ });
    fireEvent.click(card, { detail: 0 }); // Enter
    await waitFor(() => {
      expect(at("nd_4")).toEqual([400, 112]); // 68 + 28 px of pills and 16 px clear
    });
    expect(at("nd_3")).toEqual([400, 0]);
    expect(at("nd_5")?.[0]).toBe(400 + OPEN_WIDTH + CLEARANCE); // 200 px wide and 16 px clear
    expect(JSON.stringify(state().nodes.map((n) => n.position))).toBe(before);
    expect(undoSteps()).toBe(0);
    fireEvent.click(card, { detail: 0 });
    await waitFor(() => {
      expect(at("nd_4")).toEqual([400, 100]);
    });
    expect(at("nd_5")).toEqual([544, 0]);
  });

  it("adds a test and folds inside one, each as one step of Undo", async () => {
    withValidation();
    await showCanvas();
    const val = within(drawn("nd_3"));
    fireEvent.click(val.getByLabelText("Add inner: 5-fold"));
    expect(find("nd_3")?.data.tests).toEqual([
      {
        id: "t1",
        type: "kfold",
        params: { k: 5 },
        inner: { id: "t2", type: "kfold", params: { k: 5 } },
      },
    ]);
    fireEvent.pointerDown(val.getByRole("button", { name: /^Add to/ }), { button: 0 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Permutation" }));
    expect(find("nd_3")?.data.tests?.map((test) => [test["id"], test["type"]])).toEqual([
      ["t1", "kfold"],
      ["t3", "permutation"],
    ]);
    expect(undoSteps()).toBe(2);
    // The last test cannot be removed.
    act(() => {
      state().setTests("nd_3", [{ id: "t1", type: "loo" }]);
    });
    fireEvent.keyDown(drawn("nd_3").querySelector("[data-pill]") as Element, { key: "Delete" });
    expect(find("nd_3")?.data.tests).toHaveLength(1);
  });
});

describe("limits of the engine", () => {
  const badge = (id: string) => drawn(id).querySelector("[data-badge]")?.getAttribute("aria-label");

  it("decide what waits for Run, and say why with the exact numbers", async () => {
    withValidation();
    checked({
      limits: {
        nd_2: LIMITS, // a "heavy" block that is inside its limits
        nd_3: { ...LIMITS, fits: 1260, fits_limit: 500, wait_reason: "fits" },
      },
    });
    await showCanvas();
    expect(badge("nd_2")).toBeUndefined();
    expect(badge("nd_3")).toBe(
      "Too big for Auto-run: 1,260 model fits, limit 500. Click to run it.",
    );
    act(() => {
      checked({
        limits: {
          nd_2: {
            ...LIMITS,
            wait_reason: "memory",
            memory_bytes: 3 * 1024 ** 3,
            free_memory: 4 * 1024 ** 3,
          },
          nd_3: { ...LIMITS, values: 225_000_000, wait_reason: "values" },
        },
      });
    });
    expect(badge("nd_2")).toContain("Needs 3 GB of memory; 4 GB are free.");
    expect(badge("nd_3")).toContain("225,000,000 values to calculate, limit 100,000,000.");
    act(() => {
      checked(); // not counted yet: the old rule by cost
    });
    expect(badge("nd_2")).toBe("Click to run Partial least squares (PLS).");
  });
});

const best = (members: string[], more = {}): ExecGroup => ({
  group_id: "grp_1",
  kind: "best_of",
  members,
  folded: false,
  ...more,
});
/** Data → Best of (SNV, MSC) → PLS → Validation. */
const withGroup = (more = {}, snv = {}) => {
  draw(
    [
      DATA,
      node("nd_2", "preprocess.snv", 200, 0, snv),
      node("nd_3", "preprocess.msc", 200, 200),
      node("nd_4", "model.pls", 600),
      node("nd_5", "validate.validation", 800),
    ],
    [wire("nd_1", "nd_2"), wire("nd_3", "nd_4"), wire("nd_4", "nd_5", "model")],
    [best(["nd_2", "nd_3"], more)],
  );
};
const WINNER = [{ node_id: "nd_3", block_id: "preprocess.msc", params: { ref: "mean" } }];

describe("executable groups on the canvas", () => {
  it("frames its members side by side, and takes its wires at the frame", async () => {
    withGroup();
    await showCanvas();
    const [x = 0, y = 0] = at("grp_1") ?? [];
    expect(at("nd_2")).toEqual([x + 18, y + 36]);
    expect(at("nd_3")).toEqual([x + 18 + 136 + 16, y + 36]);
    expect(find("nd_3")?.position).toEqual({ x: 200, y: 200 }); // only drawn there
    expect(screen.getByText("5 combinations")).toBeDefined(); // both orders, each alone, none
    // The second step is fed by the group: it does not ask for a wire of its own.
    expect(drawn("nd_3").querySelector('[data-badge="locked"]')).toBeNull();
  });

  it("folds into one node with its members as pills, as one step of Undo, and unfolds", async () => {
    withGroup();
    await showCanvas();
    fireEvent.click(screen.getByRole("button", { name: "Best of" }));
    await waitFor(() => {
      expect(pillsOf("grp_1")).toEqual([
        "Standard normal variate (SNV)",
        "Multiplicative scatter correction (MSC)",
      ]);
    });
    expect(document.querySelector('[data-id="nd_2"]')).toBeNull();
    expect(state().execGroups[0]?.folded).toBe(true);
    expect(undoSteps()).toBe(1);
    fireEvent.doubleClick(within(drawn("grp_1")).getByRole("button", { name: "Best of, 2 items" }));
    await waitFor(() => {
      expect(drawn("nd_2")).toBeDefined();
    });
  });

  it("goes away on Delete and leaves its blocks", async () => {
    withGroup();
    await showCanvas();
    fireEvent.click(drawn("grp_1"));
    fireEvent.keyDown(document.body, { key: "Delete" });
    expect(state().execGroups).toEqual([]);
    expect(state().nodes).toHaveLength(5);
  });

  it("goes away from its Ungroup button, and with Ctrl+Shift+G once it is picked", async () => {
    withGroup();
    await showCanvas();
    fireEvent.click(screen.getByRole("button", { name: "Ungroup Best of" }));
    expect(state().execGroups).toEqual([]);
    expect(state().nodes).toHaveLength(5);
    act(() => {
      usePipeline.temporal.getState().undo();
    });
    await waitFor(() => {
      expect(drawn("grp_1")).toBeDefined();
    });
    fireEvent.click(drawn("grp_1"));
    fireEvent.keyDown(document.body, { key: "g", ctrlKey: true, shiftKey: true });
    expect(state().execGroups).toEqual([]);
  });

  it("keeps two wires out of it apart, and edits the links of the block one comes from", async () => {
    draw(
      [
        DATA,
        node("nd_2", "model.pls", 200, 0),
        node("nd_3", "model.pls", 200, 200),
        node("nd_4", "validate.validation", 600),
      ],
      [wire("nd_2", "nd_4", "model"), wire("nd_3", "nd_4", "model")],
      [{ group_id: "grp_1", kind: "one_of", members: ["nd_2", "nd_3"], folded: false }],
    );
    await showCanvas();
    const lines = await waitFor(() => {
      const found = [...document.querySelectorAll(".react-flow__edge-path")];
      expect(found).toHaveLength(2);
      return found.map((line) => line.getAttribute("d"));
    });
    expect(lines[0]).not.toBe(lines[1]);
    fireEvent.doubleClick(document.querySelectorAll(".react-flow__edge")[1] as Element);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect all" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(state().edges.map((e) => e.source)).toEqual(["nd_2"]);
  });

  it("shows the winner of an up-to-date run; Use this puts it in the group's place", async () => {
    withGroup({}, { tryParams: { ddof: [0, 1] } });
    summary = results([model("nd_4", { upstream_steps: WINNER, n_combinations: 9 })]);
    ran("nd_5");
    await showCanvas();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Use this: Multiplicative scatter correction (MSC)",
      }),
    );
    expect(state().execGroups).toEqual([]);
    expect(state().nodes.map((n) => n.id)).toEqual(["nd_1", "nd_3", "nd_4", "nd_5"]);
    expect(find("nd_3")?.data.params).toEqual({ ref: "mean" });
    expect(
      state()
        .edges.map((e) => [e.source, e.target])
        .sort(),
    ).toEqual([
      ["nd_1", "nd_3"],
      ["nd_3", "nd_4"],
      ["nd_4", "nd_5"],
    ]);
    expect(undoSteps()).toBe(1);
    act(() => {
      usePipeline.temporal.getState().undo();
    });
    expect(state().execGroups).toHaveLength(1);
  });

  it("wires the data straight on when no step at all won, and shows no winner of an old run", async () => {
    withGroup();
    summary = results([model("nd_4", { n_combinations: 5 })]);
    ran("nd_5");
    checked({ staleNodes: ["nd_5"] });
    await showCanvas();
    await waitFor(() => {
      expect(engine.request).toHaveBeenCalled();
    });
    expect(screen.queryByRole("button", { name: /^Use this/ })).toBeNull();
    act(() => {
      checked();
    });
    fireEvent.click(await screen.findByRole("button", { name: "Use this: No preprocessing" }));
    expect(
      state()
        .edges.map((e) => [e.source, e.target])
        .sort(),
    ).toEqual([
      ["nd_1", "nd_4"],
      ["nd_4", "nd_5"],
    ]);
  });
});

describe("a One of with models", () => {
  const withModels = () => {
    draw(
      [
        DATA,
        node("nd_2", "model.pls", 200, 0, { label: "PLS A" }),
        node("nd_3", "model.pls", 200, 200, { label: "PLS B" }),
        node("nd_4", "validate.validation", 600),
      ],
      [wire("nd_1", "nd_2"), wire("nd_3", "nd_4", "model")],
      [{ group_id: "grp_1", kind: "one_of", members: ["nd_2", "nd_3"], folded: false }],
    );
  };

  it("shows the model that won, and puts it in the group's place", async () => {
    withModels();
    summary = results([model("nd_2", { n_combinations: 2 })]);
    ran("nd_4");
    await showCanvas();
    fireEvent.click(await screen.findByRole("button", { name: "Use this: PLS A" }));
    expect(state().execGroups).toEqual([]);
    expect(ways()).toEqual(["nd_1>nd_2", "nd_2>nd_4"]);
    expect(state().edges.find((e) => e.source === "nd_2")).toMatchObject({
      sourceHandle: "model",
      targetHandle: "model",
    });
  });
});

describe("wires of groups", () => {
  /** Drag a wire from a port to an element and let go there. */
  const draw_ = (from: Element, to: Element) => {
    document.elementFromPoint = () => null; // jsdom has none: no port is near
    fireEvent.mouseDown(from, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.mouseMove(document, { clientX: 60, clientY: 60 });
    fireEvent.mouseUp(to, { clientX: 60, clientY: 60 });
    Reflect.deleteProperty(document, "elementFromPoint");
  };
  const handle = (id: string, side: "source" | "target") => {
    const found = drawn(id).querySelector(`.react-flow__handle.${side}`);
    if (found === null) throw new Error(`no ${side} port on ${id}`);
    return found;
  };

  it("tie two members of a Best of, and untie them when drawn again", async () => {
    withGroup();
    await showCanvas();
    // SNV has the wire of the group already: that does not stand in the way of a tie.
    draw_(handle("nd_3", "source"), drawn("nd_2"));
    expect(state().execGroups[0]).toMatchObject({ ties: [["nd_3", "nd_2"]] });
    expect(state().edges).toHaveLength(3);
    expect(undoSteps()).toBe(1);
    await waitFor(() => {
      expect(drawn("grp_1").querySelector('[data-tie="nd_3>nd_2"]')).not.toBeNull();
    });
    expect(screen.getByText("1 combination")).toBeDefined();
    draw_(handle("nd_3", "source"), drawn("nd_2"));
    expect(state().execGroups[0]).toMatchObject({ ties: [] });
    expect(screen.getByText("5 combinations")).toBeDefined();
  });

  it("are not needed inside the other kinds, which say so", async () => {
    withGroup({ kind: "all_of" });
    await showCanvas();
    draw_(handle("nd_2", "source"), drawn("nd_3"));
    expect(state().edges).toHaveLength(3);
    expect(screen.getByText("All of needs no wires between its nodes.")).toBeDefined();
  });

  it("start and end at a folded group, for its first and last block", async () => {
    withGroup({ folded: true });
    usePipeline.setState({ edges: [wire("nd_4", "nd_5", "model")] });
    await showCanvas();
    const isOpen = (side: "source" | "target") =>
      handle("grp_1", side).classList.contains("connectable");
    expect([isOpen("target"), isOpen("source")]).toEqual([true, true]);
    draw_(handle("nd_1", "source"), drawn("grp_1"));
    draw_(handle("grp_1", "source"), drawn("nd_4"));
    expect(ways()).toEqual(["nd_1>nd_2", "nd_3>nd_4", "nd_4>nd_5"]);
  });

  it("stay at the frame of an empty group, one in and any out", async () => {
    draw(
      [DATA, node("nd_2", "model.pls", 500), node("nd_3", "preprocess.snv", 0, 300)],
      [],
      [best([])],
    );
    await showCanvas();
    draw_(handle("nd_1", "source"), drawn("grp_1"));
    draw_(handle("grp_1", "source"), drawn("nd_2"));
    expect(ways()).toEqual(["grp_1>nd_2", "nd_1>grp_1"]);
    draw_(handle("nd_3", "source"), drawn("grp_1")); // it takes one
    expect(state().edges).toHaveLength(2);
    expect(screen.getByRole("alert").textContent).toMatch(/only one connection/);
  });

  it("feed a group once, whichever of its blocks the first wire ends at", async () => {
    withGroup();
    usePipeline.setState((s) => ({
      nodes: [...s.nodes, node("nd_6", "preprocess.savgol", 0, 300)],
      edges: [wire("nd_1", "nd_3")],
    }));
    await showCanvas();
    draw_(handle("nd_6", "source"), drawn("grp_1")); // SNV, the first block, has no wire
    expect(ways()).toEqual(["nd_1>nd_3"]);
  });
});

describe("the menu of a group", () => {
  const choose = async (name: string, role: "menuitem" | "menuitemradio" = "menuitem") => {
    fireEvent.contextMenu(drawn("grp_1"));
    fireEvent.click(await screen.findByRole(role, { name }));
  };

  it("runs the Validation that chooses for it", async () => {
    withGroup();
    await showCanvas();
    await choose("Run group");
    expect(startRun).toHaveBeenCalledWith({ targets: ["nd_5"], lane: "manual" });
  });

  it("changes its kind in one undo step; the corner of the frame stays", async () => {
    withGroup();
    await showCanvas();
    const before = at("grp_1");
    await choose("One of", "menuitemradio");
    expect(state().execGroups[0]?.kind).toBe("one_of");
    expect(undoSteps()).toBe(1);
    expect(at("grp_1")).toEqual(before);
  });

  it("copies it below itself, whole, in one undo step", async () => {
    withGroup();
    await showCanvas();
    const [x = 0, y = 0] = at("grp_1") ?? [];
    await choose("Duplicate group");
    const [, copy] = state().execGroups;
    expect(copy?.members).toHaveLength(2);
    expect(undoSteps()).toBe(1);
    await waitFor(() => {
      expect(at(copy?.group_id ?? "")).toEqual([x, y + 122 + 60]);
    });
  });

  it("shows its options, as the button on the frame does", async () => {
    withGroup();
    await showCanvas();
    const button = screen.getByRole("button", { name: "Settings of Best of" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await choose("Group settings");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("a frame", () => {
  it("can have the focus: Enter picks it and Delete takes it away", async () => {
    withGroup();
    await showCanvas();
    const frame = drawn("grp_1");
    expect(frame.tabIndex).toBe(0);
    expect(frame.getAttribute("aria-label")).toBe("Best of");
    fireEvent.keyDown(frame, { key: "Enter" });
    expect(
      screen.getByRole("button", { name: "Settings of Best of" }).getAttribute("aria-expanded"),
    ).toBe("true");
    fireEvent.keyDown(frame, { key: "Delete" });
    expect(state().execGroups).toEqual([]);
  });

  it("is one box for Tidy up: nothing lies on it, and its blocks stay in it", async () => {
    withGroup();
    await showCanvas();
    fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    await waitFor(() => {
      expect(at("nd_4")?.[0]).toBeGreaterThan((at("grp_1")?.[0] ?? 0) + 324);
    });
    expect((at("nd_1")?.[0] ?? 0) + 136).toBeLessThan(at("grp_1")?.[0] ?? 0);
    const [x = 0, y = 0] = at("grp_1") ?? [];
    expect(at("nd_2")).toEqual([x + 18, y + 36]);
    expect(find("nd_3")?.position).toEqual({ x: x + 170, y: y + 36 }); // saved as drawn
    expect(undoSteps()).toBe(1);
  });

  it("makes room for its pills while the pointer is on the folded group", async () => {
    withGroup({ folded: true });
    usePipeline.setState((s) => ({
      nodes: [...s.nodes, node("nd_6", "preprocess.savgol", 200, 60)],
    }));
    await showCanvas();
    const before = at("nd_6");
    fireEvent.pointerEnter(within(drawn("grp_1")).getByTestId("pill-node"));
    await waitFor(() => {
      expect(at("nd_6")).not.toEqual(before);
    });
    fireEvent.pointerLeave(within(drawn("grp_1")).getByTestId("pill-node"));
    await waitFor(() => {
      expect(at("nd_6")).toEqual(before);
    });
  });
});

describe("dragging with groups and open pills", () => {
  /** Drag a node by canvas px, as a hand does: a press, moves, and letting go. */
  function drag(id: string, dx: number, dy: number, beforeDrop?: () => void) {
    const viewport = document.querySelector<HTMLElement>(".react-flow__viewport");
    const zoom = Number(/scale\(([\d.]+)\)/.exec(viewport?.style.transform ?? "")?.[1] ?? 1);
    const send = (type: "mouseDown" | "mouseMove" | "mouseUp", part: number, lead = 5) => {
      const event = createEvent[type](type === "mouseDown" ? drawn(id) : window, {
        clientX: 600 + lead + dx * zoom * part,
        clientY: 350 + dy * zoom * part,
        button: 0,
      });
      Object.defineProperty(event, "view", { value: window }); // d3 listens and cleans up there
      fireEvent(type === "mouseDown" ? drawn(id) : window, event);
    };
    send("mouseDown", 0, 0);
    // The first few px only tell a drag from a click.
    for (const part of [0, 0.5, 1]) send("mouseMove", part);
    beforeDrop?.();
    send("mouseUp", 1);
  }
  const rounded = (p?: { x: number; y: number }) => p && [Math.round(p.x), Math.round(p.y)];

  it("moves a group with its blocks, as one step of Undo", async () => {
    withGroup();
    await showCanvas();
    const [x = 0, y = 0] = at("grp_1") ?? [];
    drag("grp_1", 50, 30);
    await waitFor(() => {
      expect(at("grp_1")?.map(Math.round)).toEqual([x + 50, y + 30]);
    });
    expect(rounded(find("nd_2")?.position)).toEqual([250, 30]);
    expect(rounded(find("nd_3")?.position)).toEqual([250, 230]);
    expect(undoSteps()).toBe(1);
  });

  it("takes a member out where it is let go, and a step in where it is dropped", async () => {
    withGroup();
    await showCanvas();
    const [x = 0, y = 0] = at("nd_3") ?? [];
    drag("nd_3", 0, 400);
    expect(state().execGroups[0]?.members).toEqual(["nd_2"]);
    await waitFor(() => {
      expect(at("nd_3")?.map(Math.round)).toEqual([x, y + 400]); // it does not jump
    });
    expect(rounded(find("nd_3")?.position)).toEqual([x, y + 400]);
    expect(undoSteps()).toBe(1);
    // Back in, left of the other one: it comes first now.
    act(() => {
      state().connect({
        source: "nd_2",
        sourceHandle: "spectra",
        target: "nd_3",
        targetHandle: "spectra",
      });
    });
    const [gx = 0, gy = 0] = at("grp_1") ?? [];
    drag("nd_3", gx - 40 - x, gy + 36 - y - 400);
    expect(state().execGroups[0]?.members).toEqual(["nd_3", "nd_2"]);
    // No wire inside; the way out of the group stayed with it all the time.
    expect(ways()).toEqual(["nd_1>nd_2", "nd_2>nd_4", "nd_4>nd_5"]);
  });

  it("keeps the wires of a group whose blocks all leave, and gives them to the next one", async () => {
    withGroup();
    await showCanvas();
    drag("nd_3", 0, 400);
    drag("nd_2", 0, 300);
    expect(state().execGroups[0]?.members).toEqual([]);
    expect(ways()).toEqual(["grp_1>nd_4", "nd_1>grp_1", "nd_4>nd_5"]);
    const [x = 0, y = 0] = at("nd_2") ?? [];
    const [gx = 0, gy = 0] = at("grp_1") ?? []; // the frame has not moved
    drag("nd_2", gx + 40 - x, gy + 30 - y);
    expect(state().execGroups[0]?.members).toEqual(["nd_2"]);
    expect(ways()).toEqual(["nd_1>nd_2", "nd_2>nd_4", "nd_4>nd_5"]);
  });

  it("moves an empty group, which keeps its place", async () => {
    draw([DATA], [], [best([])]);
    await showCanvas();
    const [x = 0, y = 0] = at("grp_1") ?? [];
    drag("grp_1", 90, 40);
    await waitFor(() => {
      expect(at("grp_1")?.map(Math.round)).toEqual([x + 90, y + 40]);
    });
  });

  /** Two groups far apart: Best of (SNV, MSC) and One of (SNV, MSC). */
  const twoGroups = (more: ExecGroup[] = []) => {
    draw(
      [
        node("nd_1", "preprocess.snv", 0),
        node("nd_2", "preprocess.msc", 200),
        node("nd_3", "preprocess.snv", 0, 600),
        node("nd_4", "preprocess.msc", 0, 700),
        node("nd_6", "preprocess.savgol", 900, 600),
      ],
      [],
      [
        best(["nd_1", "nd_2"]),
        { group_id: "grp_2", kind: "one_of", members: ["nd_3", "nd_4"] },
        ...more,
      ],
    );
  };
  /** Drag a frame so that its middle comes to the middle of another one. */
  const onto = (id: string, target: string) => {
    const middle = (of: string) => {
      const [x = 0, y = 0] = at(of) ?? [];
      const box = drawn(of).querySelector<HTMLElement>("[data-testid=exec-group]");
      const size = (key: "width" | "height") => Number.parseFloat(box?.style[key] ?? "0");
      return [x + size("width") / 2, y + size("height") / 2] as const;
    };
    const [from, to] = [middle(id), middle(target)];
    return [to[0] - from[0], to[1] - from[1]] as const;
  };

  it("puts a group into another one, and takes it out again", async () => {
    twoGroups();
    await showCanvas();
    drag("grp_2", ...onto("grp_2", "grp_1"));
    expect(state().execGroups[0]?.members).toContain("grp_2");
    expect(state().execGroups[0]?.members).toHaveLength(3);
    expect(undoSteps()).toBe(1);
    await waitFor(() => {
      expect(at("grp_2")?.[1]).toBe((at("grp_1")?.[1] ?? 0) + 36); // in its row
    });
    const [x = 0, y = 0] = at("grp_2") ?? [];
    drag("grp_2", 0, 700);
    expect(state().execGroups[0]?.members).toEqual(["nd_1", "nd_2"]);
    await waitFor(() => {
      expect(at("grp_2")?.map(Math.round)).toEqual([Math.round(x), Math.round(y + 700)]);
    });
    expect(state().execGroups[1]?.members).toEqual(["nd_3", "nd_4"]);
  });

  it("refuses a third level, and says so", async () => {
    twoGroups([{ group_id: "grp_3", kind: "best_of", members: ["grp_2", "nd_6"] }]);
    await showCanvas();
    drag("grp_3", ...onto("grp_3", "grp_1"));
    expect(state().execGroups[0]?.members).toEqual(["nd_1", "nd_2"]);
    expect(screen.getByText(/but not three deep/)).toBeDefined();
  });

  it("marks the group under a block while it is dragged, also one that may not go in", async () => {
    withGroup();
    await showCanvas();
    const mark = () => drawn("grp_1").querySelector("[data-drop]")?.getAttribute("data-drop");
    for (const [id, expected] of [
      ["nd_3", "joins"],
      ["nd_4", "refused"],
    ] as const) {
      const [x = 0, y = 0] = at(id) ?? [];
      const [gx = 0, gy = 0] = at("grp_1") ?? [];
      const seen: (string | null | undefined)[] = [];
      drag(id, gx + 60 - x, gy + 40 - y, () => seen.push(mark()));
      expect(seen.at(-1)).toBe(expected);
      expect(mark()).toBeUndefined(); // let go
    }
  });

  it("refuses a block that cannot stand in the group, and says so", async () => {
    withGroup();
    await showCanvas();
    const [x = 0, y = 0] = at("nd_4") ?? [];
    const [gx = 0, gy = 0] = at("grp_1") ?? [];
    drag("nd_4", gx + 60 - x, gy + 40 - y);
    expect(state().execGroups[0]?.members).toEqual(["nd_2", "nd_3"]);
    expect(
      screen.getByText("Best of takes only preprocessing and variable selection nodes."),
    ).toBeDefined();
  });

  it("saves a drag of a moved neighbour without the room it made", async () => {
    withValidation();
    usePills.setState({ views: { nd_3: "open" } });
    await showCanvas();
    await waitFor(() => {
      expect(at("nd_4")).toEqual([400, 112]);
    });
    drag("nd_4", 10, 200);
    expect(rounded(find("nd_4")?.position)).toEqual([410, 300]);
  });
});

describe("executable groups in the store", () => {
  const chain = () => {
    draw(
      [
        DATA,
        node("nd_3", "preprocess.savgol", 400),
        node("nd_2", "preprocess.snv", 200),
        node("nd_4", "model.pls", 600),
      ],
      [wire("nd_1", "nd_2"), wire("nd_2", "nd_3"), wire("nd_3", "nd_4")],
    );
  };

  it("go round the steps of a selection, in their order, without the wires between them", () => {
    chain();
    state().addExecGroup("best_of", ["nd_1", "nd_2", "nd_3", "nd_4"]);
    expect(state().execGroups).toEqual([
      { group_id: "grp_50", kind: "best_of", members: ["nd_2", "nd_3"], folded: false },
    ]);
    expect(state().edges.map((e) => e.id)).toEqual(["nd_1-nd_2", "nd_3-nd_4"]);
    expect(undoSteps()).toBe(1);
    // The way of the data still goes through every member.
    const way = chainedEdges(state().edges, state().execGroups).map((e) => [e.source, e.target]);
    expect(way.sort()).toEqual([
      ["nd_1", "nd_2"],
      ["nd_2", "nd_3"],
      ["nd_3", "nd_4"],
    ]);
  });

  it("forget a deleted block, so the file never names one that is gone", () => {
    chain();
    state().addExecGroup("best_of", ["nd_2", "nd_3"]);
    usePipeline.setState((s) => ({
      execGroups: s.execGroups.map((g) => ({ ...g, ties: [["nd_2", "nd_3"]] }) as ExecGroup),
    }));
    state().onNodesChange([{ type: "remove", id: "nd_3" }]);
    expect(state().execGroups[0]).toMatchObject({ members: ["nd_2"], ties: [] });
  });

  it("and tests count as a change to compute, folding does not", () => {
    withGroup();
    usePipeline.setState({ meta: { format_version: 3 } as never });
    const versions = Object.fromEntries(BLOCKS.map((b) => [b.block_id, b.version]));
    const mark = () => computeFingerprint(toDocument(state(), versions) as PipelineFile);
    const first = mark();
    state().setExecGroup("grp_1", { folded: true });
    expect(mark()).toBe(first);
    state().setTests("nd_5", [{ id: "t1", type: "loo" }]);
    const second = mark();
    expect(second).not.toBe(first);
    state().setExecGroup("grp_1", { members: ["nd_3", "nd_2"] });
    expect(mark()).not.toBe(second);
  });
});

describe("the block library", () => {
  it("puts Validation first in its section and a group round the selection", async () => {
    withGroup();
    usePipeline.setState((s) => ({
      execGroups: [],
      nodes: s.nodes.map((n) => ({ ...n, selected: n.id === "nd_2" || n.id === "nd_3" })),
    }));
    render(<BlockLibrary onAdd={vi.fn()} />, { wrapper });
    const section = await screen.findByRole("region", { name: "Validate" });
    const [first] = within(section).getAllByRole("listitem");
    expect(first?.querySelector("button[draggable]")?.textContent).toMatch(/validation/i);
    fireEvent.click(screen.getByRole("button", { name: "One of" }));
    expect(state().execGroups[0]).toMatchObject({ kind: "one_of", members: ["nd_2", "nd_3"] });
    // Nothing free is selected any more: the next one is an empty frame.
    fireEvent.click(screen.getByRole("button", { name: "All of" }));
    expect(state().execGroups[1]).toMatchObject({ kind: "all_of", members: [] });
  });
});

describe("the panel of Validation", () => {
  async function showPanel() {
    usePanel.getState().openPanel("nd_5");
    render(<BlockPanel onOpenDocs={vi.fn()} />, { wrapper });
    await screen.findByRole("region", { name: "Settings" });
  }

  it("draws the folds of the last run by row_index", async () => {
    withGroup();
    summary = results([model("nd_4")]);
    ran("nd_5");
    await showPanel();
    expect(
      await screen.findByRole("img", { name: /2 folds down, 4 samples across/ }),
    ).toBeDefined();
    // Rows 10–13; fold 0 judges 10 and 12, fold 1 judges 11 and 13.
    const judged = document.querySelector('path[data-role="validation"]')?.getAttribute("d") ?? "";
    expect([...judged.matchAll(/M(\d) (\d)/g)].map((m) => [m[1], m[2]])).toEqual([
      ["0", "0"],
      ["2", "0"],
      ["1", "1"],
      ["3", "1"],
    ]);
  });

  it("offers inner folds while the same folds choose and judge, and changes the scheme", async () => {
    withGroup();
    await showPanel();
    fireEvent.change(screen.getByRole("combobox", { name: "CV scheme" }), {
      target: { value: "loo" },
    });
    expect(find("nd_5")?.data.tests).toEqual([{ id: "t1", type: "loo", params: {} }]);
    const [addInner] = screen.getAllByRole("button", { name: "Add inner" });
    if (addInner === undefined) throw new Error("expected Add inner button");
    fireEvent.click(addInner);
    expect(find("nd_5")?.data.tests?.[0]?.["inner"]).toEqual({
      id: "t2",
      type: "kfold",
      params: { k: 5 },
    });
    expect(screen.queryByRole("button", { name: "Add inner" })).toBeNull();
  });

  it("adds, moves, nests and removes tests, each as one step of Undo", async () => {
    withGroup();
    await showPanel();
    const types = () =>
      find("nd_5")?.data.tests?.map((test) =>
        [test["type"], (test["inner"] as { type: string } | undefined)?.type]
          .filter((type) => type !== undefined)
          .join(">"),
      );
    const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
    const add = async (name: string) => {
      fireEvent.pointerDown(button("Add outer"), { button: 0 });
      fireEvent.click(await screen.findByRole("menuitem", { name }));
    };
    expect(button("Remove").disabled).toBe(true); // the only test
    expect(screen.queryByRole("button", { name: "Move up" })).toBeNull();
    // The group is open, so the test set gets folds to choose with.
    await add("Test set");
    expect(types()).toEqual(["kfold", "test_set>kfold"]);
    expect(button("Move down").disabled).toBe(true);
    fireEvent.click(button("Move up"));
    expect(types()).toEqual(["test_set>kfold", "kfold"]);
    fireEvent.click(button("Remove inner"));
    expect(types()).toEqual(["test_set", "kfold"]);
    expect(screen.getByText("Test set cannot tune — add inner folds.")).toBeDefined();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Change the tests" })).getByRole("button", {
        name: "Add inner",
      }),
    );
    expect(types()).toEqual(["test_set>kfold", "kfold"]);
    await add("Permutation");
    expect(
      within(screen.getByRole("group", { name: "Change the tests" })).queryByRole("button", {
        name: "Add inner",
      }),
    ).toBeNull();
    fireEvent.click(button("Remove"));
    expect(types()).toEqual(["test_set>kfold", "kfold"]);
    expect(undoSteps()).toBe(6);
  });

  it("sketches the tests until a run has made the folds", async () => {
    withGroup();
    act(() => {
      state().setTests("nd_5", [
        { id: "t1", type: "kfold", params: { k: 4 } },
        { id: "t2", type: "test_set" },
      ]);
    });
    await showPanel();
    expect(screen.getByTestId("fold-plan").textContent).toMatch(/^4 folds will run\. 25% held out/);
  });

  it("shows the test set beside the folds, from the samples the model gets", async () => {
    draw(
      [
        DATA,
        node("nd_4", "model.pls", 200),
        node("nd_5", "validate.validation", 400, 0, {
          tests: [
            { id: "t1", type: "kfold", params: { k: 2 } },
            { id: "t2", type: "test_set" },
          ],
        }),
      ],
      [wire("nd_1", "nd_4"), wire("nd_4", "nd_5", "model")],
    );
    const answer = engine.request.getMockImplementation() as (...args: unknown[]) => unknown;
    engine.request.mockImplementation((...args: unknown[]) =>
      args[2] === "/api/v1/projects/{project_id}/datasets"
        ? Promise.resolve({
            datasets: [
              {
                dataset_id: "ds_1",
                result_key: "res_data",
                n_samples: 6,
                n_variables: 2,
                axis: { unit: "nm", min: 1, max: 2, step: 1 },
                y_columns: [],
                class_columns: [],
                factor_columns: [],
                metadata_columns: [],
                has_groups: false,
              },
            ],
          })
        : answer(...args),
    );
    const folds = engine.requestArrow.getMockImplementation() as (...args: unknown[]) => unknown;
    engine.requestArrow.mockImplementation((...args: unknown[]) =>
      JSON.stringify(args).includes("res_data")
        ? Promise.resolve(
            tableToIPC(tableFromArrays({ row_index: Int32Array.from([10, 11, 12, 13, 14, 15]) })),
          )
        : folds(...args),
    );
    summary = results([model("nd_4")]);
    ran("nd_4", "nd_5");
    await showPanel();
    expect(
      await screen.findByRole("img", { name: /2 folds down, 6 samples across, 2 of them/ }),
    ).toBeDefined();
  });

  it("says when a calculation is too large to start by itself", async () => {
    withGroup();
    usePipeline.setState({ execGroups: [] });
    checked({ limits: { nd_5: LIMITS } }); // 5 folds and the final fit
    await showPanel();
    expect(screen.queryByText(/click Run to start/)).toBeNull();
    act(() => {
      checked({ limits: { nd_5: { ...LIMITS, fits: 5000, wait_reason: "fits" } } });
    });
    expect(screen.getByText(/click Run to start/)).toBeDefined();
  });

  it("lists the winner with the folds that agree, and uses it", async () => {
    withGroup();
    const chain = (id: string, params: object) =>
      JSON.stringify([
        { block_id: id, params },
        { block_id: "model.pls", params: {} },
      ]);
    summary = results([model("nd_4", { upstream_steps: WINNER, n_combinations: 5 })], {
      outer: [
        {
          fold: 0,
          repeat: 0,
          candidate: 1,
          n_lv: 4,
          chain: chain("preprocess.msc", { ref: "mean" }),
        },
        { fold: 1, repeat: 0, candidate: 0, n_lv: 3, chain: chain("preprocess.snv", {}) },
      ],
    });
    ran("nd_5");
    await showPanel();
    expect(await screen.findByText("Chosen in 1 of 2 folds")).toBeDefined();
    fireEvent.click(
      screen.getByRole("button", { name: "Use this: Multiplicative scatter correction (MSC)" }),
    );
    expect(state().execGroups).toEqual([]);
    expect(find("nd_2")).toBeUndefined();
  });
});

describe("finishing the canvas", () => {
  const SNV = (id: string, x: number, y = 0, data = {}) => node(id, "preprocess.snv", x, y, data);
  const nested = (folded = false): ExecGroup[] => [
    best(["nd_2", "grp_2"]),
    { group_id: "grp_2", kind: "one_of", members: ["nd_3", "nd_4"], folded },
  ];
  const three = [SNV("nd_2", 0), SNV("nd_3", 200), SNV("nd_4", 200, 100)];
  const z = (id: string) => Number(drawn(id).style.zIndex);
  const frame = (id: string) =>
    drawn(id).querySelector<HTMLElement>("[data-testid=exec-group]") as HTMLElement;

  /** A library entry over, or let go on, the canvas at `at`, window px. */
  function entry(type: "dragOver" | "drop", id: string, at: { x: number; y: number }) {
    const pane = document.querySelector(".react-flow") as HTMLElement;
    const dataTransfer = { getData: () => id, types: [BLOCK_DRAG_TYPE] };
    const event = createEvent[type](pane, { dataTransfer });
    Object.defineProperties(event, { clientX: { value: at.x }, clientY: { value: at.y } });
    fireEvent(pane, event);
  }
  /** A point of the canvas in window px. */
  const onScreen = (x: number, y: number) => {
    const view = document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
    const [, tx = 0, ty = 0, zoom = 1] = (
      /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(view ?? "") ?? []
    ).map(Number);
    return { x: x * zoom + tx, y: y * zoom + ty };
  };
  const inside = (id: string) => {
    const [x = 0, y = 0] = at(id) ?? [];
    return onScreen(x + 4, y + 4);
  };

  it("draws a group inside another one over it, and both behind the blocks", async () => {
    draw(three, [], nested());
    await showCanvas();
    expect(z("grp_1")).toBeLessThan(z("grp_2"));
    expect(z("grp_2")).toBeLessThan(0);
  });

  it("puts a group kind from the library into the group it is let go on", async () => {
    draw([SNV("nd_2", 0), SNV("nd_3", 200)], [], [best(["nd_2", "nd_3"])]);
    await showCanvas();
    const corner = at("grp_1");
    entry("drop", "group:one_of", inside("grp_1"));
    const [outer, inner] = state().execGroups;
    expect(inner?.kind).toBe("one_of");
    expect(outer?.members).toContain(inner?.group_id);
    expect(undoSteps()).toBe(1);
    await waitFor(() => {
      expect(frame(inner?.group_id ?? "")).toBeDefined();
    });
    expect(at("grp_1")).toEqual(corner); // the frame it went into has not moved
  });

  it("refuses a third level from the library, and says so", async () => {
    draw(three, [], nested());
    await showCanvas();
    entry("drop", "group:best_of", inside("grp_2"));
    expect(state().execGroups).toHaveLength(2);
    expect(screen.getByText(/but not three deep/)).toBeDefined();
  });

  it("says why blocks of nested groups stay out of a new group", async () => {
    draw([...three, SNV("nd_5", 600), SNV("nd_6", 800)], [], nested());
    await showCanvas();
    act(() => {
      usePipeline.setState((s) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: true })) }));
    });
    const bar = await screen.findByRole("toolbar", { name: /selected/i });
    fireEvent.keyDown(within(bar).getByRole("button", { name: "Groups" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Best of" }));
    expect(state().execGroups.at(-1)?.members).toEqual(["nd_5", "nd_6"]);
    expect(screen.getByText(/but not three deep/)).toBeDefined();
  });

  it("makes room for the open pills of a folded group inside a group", async () => {
    draw([...three, SNV("nd_6", 0, 100)], [], nested(true));
    await showCanvas();
    const before = at("nd_6");
    act(() => {
      usePills.setState({ views: { grp_2: "open" } });
    });
    await waitFor(() => {
      expect(at("nd_6")?.[1]).toBeGreaterThan(before?.[1] ?? 0);
    });
  });

  it("moves the members of a folded group by their pills, as one step of Undo", async () => {
    draw(three, [], [best(["nd_2", "nd_3", "nd_4"], { folded: true })]);
    usePills.setState({ views: { grp_1: "open" } });
    await showCanvas();
    const first = drawn("grp_1").querySelector<HTMLElement>('[data-pill="nd_2"]') as HTMLElement;
    fireEvent.keyDown(first, { key: "ArrowDown", altKey: true });
    expect(state().execGroups[0]?.members).toEqual(["nd_3", "nd_2", "nd_4"]);
    expect(undoSteps()).toBe(1);
  });

  it("points out the group of the pill under the pointer, and those in and round it", async () => {
    const other: ExecGroup = { group_id: "grp_9", kind: "best_of", members: ["nd_5", "nd_6"] };
    const tried = { tryParams: { ddof: [0, 1] } };
    draw(
      [SNV("nd_2", 0), SNV("nd_3", 200, 0, tried), SNV("nd_4", 200, 100)].concat(
        SNV("nd_5", 600, 400),
        SNV("nd_6", 800, 400),
      ),
      [],
      [...nested(), other],
    );
    await showCanvas();
    const pill = drawn("nd_3").querySelector('[data-pill="ddof"]')?.closest("li") as HTMLElement;
    fireEvent.pointerEnter(pill);
    expect(frame("grp_2").dataset["highlighted"]).toBe("true");
    expect(frame("grp_1").dataset["dimmed"]).toBe("false");
    expect(frame("grp_9").dataset["dimmed"]).toBe("true");
    fireEvent.pointerLeave(pill);
    expect(frame("grp_9").dataset["dimmed"]).toBe("false");
  });

  it("points out a folded group by its own pills", async () => {
    draw(
      [...three, SNV("nd_5", 600, 400), SNV("nd_6", 800, 400)],
      [],
      [
        best(["nd_2", "nd_3"], { folded: true }),
        { group_id: "grp_9", kind: "best_of", members: ["nd_5", "nd_6"] },
      ],
    );
    usePills.setState({ views: { grp_1: "open" } });
    await showCanvas();
    const pill = drawn("grp_1").querySelector('[data-pill="nd_2"]')?.closest("li") as HTMLElement;
    fireEvent.pointerEnter(pill);
    expect(frame("grp_1").dataset["highlighted"]).toBe("true");
    expect(frame("grp_9").dataset["dimmed"]).toBe("true");
  });
});
