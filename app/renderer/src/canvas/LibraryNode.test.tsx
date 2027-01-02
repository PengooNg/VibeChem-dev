// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/LibraryNode.test.tsx — the block node against the stores: its handles on
// the arcs (U01), which block is locked and which only waits (§6.4), and the texts that say so (U06).
import i18n from "@/i18n";

import type { Edge } from "@xyflow/react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Schemas } from "@/api/client";
import type { BlockSummary } from "@/library/useBlocks";
import { usePanel } from "@/panel/panelState";
import { useExecution } from "@/state/execution";
import { type PipelineNode, usePills, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { type NodeRun, useRun } from "@/state/run";

const xyflow = vi.hoisted(() => ({
  scale: 1,
  measure: vi.fn(),
  drawn: vi.fn(),
}));
const startRun = vi.hoisted(() => vi.fn());
const chained = vi.hoisted(() => vi.fn());

vi.mock("@/state/pipeline", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/state/pipeline")>();
  chained.mockImplementation(real.chainedEdges);
  return { ...real, chainedEdges: chained };
});
vi.mock("@/state/execution", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startRun,
}));
vi.mock("@xyflow/react", async (importOriginal) => {
  const { createElement } = await import("react");
  return {
    ...(await importOriginal<object>()),
    useUpdateNodeInternals: () => xyflow.measure,
    useStore: (selector: (state: { transform: [number, number, number] }) => unknown) =>
      selector({ transform: [0, 0, xyflow.scale] }),
    Handle: (props: { id: string; type: string; title: string; style: Record<string, string> }) => {
      xyflow.drawn();
      return createElement("div", {
        "data-handleid": props.id,
        "data-handletype": props.type,
        title: props.title,
        style: props.style,
      });
    },
  };
});

const BLOCKS = vi.hoisted(() => {
  const input = (port_id: string, port_type: string, required = true, requires?: string[]) => ({
    port_id,
    port_type,
    required,
    multiple: false,
    requires,
  });
  const block = (
    block_id: string,
    cost: string,
    inputs: unknown[],
    outputs: [string, string][],
  ) => ({
    block_id,
    block_class: block_id.split(".")[0],
    title_key: `blocks.${block_id}.title`,
    fitted: false,
    cost,
    inputs,
    outputs: outputs.map(([port_id, port_type]) => ({ port_id, port_type })),
  });
  return [
    block("data.dataset", "light", [], [["spectra", "Spectra"]]),
    block("preprocess.snv", "light", [input("spectra", "Spectra")], [["spectra", "Spectra"]]),
    block("preprocess.baseline", "light", [input("spectra", "Spectra")], [["spectra", "Spectra"]]),
    block("preprocess.despike", "light", [input("spectra", "Spectra")], [["spectra", "Spectra"]]),
    block("explore.hierarchical", "light", [input("spectra", "Spectra")], [["clusters", "Table"]]),
    block(
      "model.pls",
      "heavy",
      [input("spectra", "Spectra", true, ["y"]), input("y_transform", "Transform", false)],
      [
        ["predictions", "Table"],
        ["model", "Model"],
      ],
    ),
    block(
      "model.plsda",
      "heavy",
      [input("spectra", "Spectra", true, ["classes"])],
      [
        ["predictions", "Table"],
        ["model", "Model"],
      ],
    ),
    block(
      "validate.cv",
      "heavy",
      [input("model", "Model"), input("folds", "Folds")],
      [["results", "Results"]],
    ),
    block(
      "validate.validation",
      "heavy",
      [input("model", "Model")],
      [
        ["results", "Results"],
        ["model", "Model"],
      ],
    ),
  ];
}) as unknown as BlockSummary[];

vi.mock("@/library/useBlocks", () => ({ useBlocks: () => ({ data: BLOCKS }) }));
const DATASETS = vi.hoisted(() => [
  {
    dataset_id: "ds_1",
    name: "Gasoline NIR",
    n_samples: 60,
    n_variables: 401,
    y_columns: ["octane", "protein"],
    class_columns: ["Variety"],
  },
  {
    dataset_id: "ds_ranges",
    name: "Two ranges",
    outputs: [
      { port_id: "nir", name: "NIR", n_variables: 5, axis: { min: 900, max: 1700 } },
      { port_id: "ch", name: "C–H", n_variables: 5, axis: { min: 1300, max: 1700 } },
    ],
  },
]);
vi.mock("@/drawer/useDatasets", () => ({ useDatasets: () => ({ data: DATASETS }) }));
vi.mock("./usePortTypes", () => ({ usePortTypes: () => ({ data: { compatibility: [] } }) }));
const details = vi.hoisted(() => vi.fn<(blockId: string | null) => object | undefined>());
vi.mock("@/inspector/useBlockDetail", () => ({
  useBlockDetail: (blockId: string | null) => ({ data: details(blockId) }),
}));
vi.mock("@/panel/useInputFacts", () => ({ useInputFacts: () => ({}) }));

import { LibraryNode } from "./LibraryNode";
import { usePillHover } from "./stage7/pillHover";
import { announceWire, useWireStart } from "./wireStart";

const node = (
  id: string,
  blockId: string,
  data: Partial<PipelineNode["data"]> = {},
  y = 0,
): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y },
  data: { blockId, ...data },
});
const wire = (
  source: string,
  sourceHandle: string,
  target: string,
  targetHandle: string,
): Edge => ({
  id: `${source}-${target}-${targetHandle}`,
  source,
  sourceHandle,
  target,
  targetHandle,
});
const run = (state: NodeRun["state"], over: Partial<NodeRun> = {}): NodeRun => ({
  state,
  warning: false,
  stored: state === "done",
  ...over,
});
const issue = (node_id: string, code: string, over: Partial<Schemas["Issue"]> = {}) => ({
  severity: "error" as const,
  code,
  node_id,
  port_id: null,
  message_key: `errors.${code.toLowerCase().replace("_", ".")}`,
  params: {},
  ...over,
});

/** data → snv → pls, all wired, the dataset chosen. */
const CHAIN = [
  node("data", "data.dataset", { params: { dataset_id: "ds_1" } }),
  node("snv", "preprocess.snv"),
  node("pls", "model.pls"),
];
const WIRES = [wire("data", "spectra", "snv", "spectra"), wire("snv", "spectra", "pls", "spectra")];

function checked(issues: Schemas["Issue"][] = [], staleNodes: string[] = []) {
  useProject.setState({ checked: { leakageSafe: false, staleNodes, issues } });
}

function show(id: string) {
  const data = usePipeline.getState().nodes.find((n) => n.id === id)?.data;
  const props = { id, data, selected: false } as unknown as Parameters<typeof LibraryNode>[0];
  render(<LibraryNode {...props} />);
}
/** Badge kind and text, and the glyph's strength, of a block. */
function look(id: string) {
  show(id);
  const badge = document.querySelector<HTMLElement>("[data-badge]");
  const result = [
    badge?.dataset.badge ?? null,
    badge?.getAttribute("aria-label") ?? null,
    screen.getByTestId("node-glyph").style.opacity,
  ];
  cleanup();
  return result;
}

/** The blocks that changed are measured together in the next frame. */
const nextFrame = () => new Promise(requestAnimationFrame);

beforeEach(() => {
  xyflow.scale = 1;
  useWireStart.setState({ from: null });
  startRun.mockClear();
  usePipeline.setState({ nodes: CHAIN, edges: WIRES });
  useProject.setState({ project: { project_id: "prj_1" } as never });
  checked();
  useRun.setState({ nodes: {} });
  useExecution.setState({ autoRun: true, manualRunId: null });
});
afterEach(cleanup);

const handle = (type: "source" | "target", id: string) =>
  document.querySelector<HTMLElement>(`[data-handletype="${type}"][data-handleid="${id}"]`);

describe("LibraryNode handles", () => {
  it("keeps one handle per port, on the arc, saying what it carries", () => {
    show("pls");
    const input = handle("target", "spectra");
    expect([input?.style.left, input?.style.top]).toEqual(["-6px", "34px"]); // wired: the centre
    expect(input?.title).toBe("Features & target\nNumeric features (X) with a numeric target (Y)");
    expect(handle("target", "y_transform")?.title).toBe("Y preprocessing");
    expect(handle("source", "predictions")?.title).toBe("Predictions");
    expect(handle("source", "model")?.title).toBe("Model");
  });

  it.each([1, 0.75])("can be grabbed over 24 screen px at zoom %s (U01)", (scale) => {
    xyflow.scale = scale;
    show("snv");
    for (const type of ["target", "source"] as const) {
      const width = handle(type, "spectra")?.style.getPropertyValue("--hit-width") ?? "";
      expect(parseFloat(width) * scale).toBeGreaterThanOrEqual(24);
    }
  });

  it("orders wired dots by the height of the other blocks, and measures them again", async () => {
    const place = (highFirst: boolean) => {
      usePipeline.setState({
        nodes: [
          node("folds", "validate.cv", {}, highFirst ? 0 : 300),
          node("pls", "model.pls", {}, highFirst ? 300 : 0),
          node("cv", "validate.cv"),
        ],
        edges: [wire("pls", "model", "cv", "model"), wire("folds", "results", "cv", "folds")],
      });
    };
    const top = (id: string) => parseFloat(handle("target", id)?.style.top ?? "");
    place(true);
    show("cv");
    expect(top("folds")).toBeLessThan(top("model"));
    act(() => {
      place(false);
    });
    expect(top("folds")).toBeGreaterThan(top("model"));
    await nextFrame();
    expect(xyflow.measure.mock.lastCall?.[0]).toContain("cv");
  });

  it("gives a drawn wire the whole card of a block with one matching port", () => {
    usePipeline.setState({ edges: [] });
    useWireStart.setState({ from: { nodeId: "data", id: "spectra", type: "source" } });
    show("snv");
    expect(handle("target", "spectra")?.style.getPropertyValue("--hit-width")).toBe("154px");
    expect(document.querySelector("[data-arc='left']")?.getAttribute("stroke")).toBe(
      "var(--focus)",
    );
  });
});

describe("LibraryNode outputs of a dataset with several named ranges", () => {
  const sources = () =>
    [...document.querySelectorAll<HTMLElement>('[data-handletype="source"]')].map((h) => [
      h.dataset.handleid,
      h.title,
    ]);
  const dataset = (params: PipelineNode["data"]["params"]) => {
    usePipeline.setState({
      nodes: [node("data", "data.dataset", { params }), ...CHAIN.slice(1)],
      edges: [],
    });
  };

  it("shows one Spectra port per name", () => {
    dataset({ dataset_id: "ds_1", output_ports: "nir, ch,nir," });
    show("data");
    expect(sources()).toEqual([
      ["nir", "nir"],
      ["ch", "ch"],
    ]);
  });

  it("titles each port with the name and the ends of its range", () => {
    dataset({ dataset_id: "ds_ranges", output_ports: "nir,ch" });
    show("data");
    expect(sources()).toEqual([
      ["nir", "NIR [900, 1700]"],
      ["ch", "C–H [1300, 1700]"],
    ]);
  });

  it.each([undefined, "", " , ", 3])("keeps the declared port for output_ports = %j", (value) => {
    dataset({ dataset_id: "ds_1", output_ports: value });
    show("data");
    expect(sources()).toEqual([["spectra", "Features and target"]]);
  });

  it("ignores output_ports on any other block", () => {
    usePipeline.setState({
      nodes: [node("snv", "preprocess.snv", { params: { output_ports: "nir,ch" } })],
      edges: [],
    });
    show("snv");
    expect(sources()).toEqual([
      [
        "spectra",
        "Spectra\nNumeric variables in order along one axis, such as wavelength, wavenumber or time",
      ],
    ]);
  });

  it("measures the handles again when the ports change, and only then", async () => {
    const props = (output_ports: string, label?: string) =>
      ({
        id: "data",
        data: { blockId: "data.dataset", label, params: { dataset_id: "ds_1", output_ports } },
        selected: false,
      }) as unknown as Parameters<typeof LibraryNode>[0];
    dataset({ dataset_id: "ds_1" });
    const { rerender } = render(<LibraryNode {...props("nir,ch")} />);
    await nextFrame();
    xyflow.measure.mockClear();
    rerender(<LibraryNode {...props("nir,ch", "Honey")} />);
    await nextFrame();
    expect(xyflow.measure).not.toHaveBeenCalled();
    rerender(<LibraryNode {...props("nir,raman")} />);
    await nextFrame();
    expect(xyflow.measure).toHaveBeenCalledExactlyOnceWith(["data"]);
  });

  it("lets a wire from a named port end on a block that takes spectra", () => {
    dataset({ dataset_id: "ds_1", output_ports: "nir,ch" });
    useWireStart.setState({ from: { nodeId: "data", id: "ch", type: "source" } });
    const zone = () => {
      show("snv");
      const width = handle("target", "spectra")?.style.getPropertyValue("--hit-width");
      cleanup();
      return width;
    };
    expect(zone()).toBe("154px"); // the whole card: this port takes the wire
    useWireStart.setState({ from: { nodeId: "data", id: "spectra", type: "source" } }); // no longer a port of "data"
    expect(zone()).not.toBe("154px");
  });
});

describe("LibraryNode handles of ports a wire does not fit", () => {
  it("let the wire through to the one it fits", () => {
    usePipeline.setState({ nodes: [...CHAIN, node("cv", "validate.cv")] });
    useWireStart.setState({ from: { nodeId: "pls", id: "model", type: "source" } });
    show("cv");
    expect(handle("target", "folds")?.style.pointerEvents).toBe("none");
    expect(handle("target", "model")?.style.pointerEvents).toBe("");
  });
});

describe("LibraryNode pill states (§6.4)", () => {
  const badge = () => document.querySelector<HTMLElement>("[data-badge]");

  it("shows the worst of the pills on the folded card, naming the tried value", () => {
    usePipeline.setState({
      nodes: [node("snv", "preprocess.snv", { tryParams: { ddof: [0, 1] } })],
      edges: [],
    });
    useRun.setState({ nodes: { snv: run("done") } });
    checked([
      issue("snv", "BLOCK_PARAM_INVALID", {
        severity: "warning",
        params: { param_id: "ddof", reason: "constraint", constraint: "x" },
      }),
      issue("other", "BLOCK_PARAM_INVALID", { params: { param_id: "ddof" } }),
    ]);
    show("snv");
    expect(badge()?.dataset.badge).toBe("warning");
  });

  it("puts a locked badge on the pill the engine refuses", () => {
    usePipeline.setState({
      nodes: [node("snv", "preprocess.snv", { tryParams: { ddof: [0, 1] } })],
      edges: WIRES.slice(0, 1),
    });
    checked([
      issue("snv", "BLOCK_PARAM_INVALID", {
        params: { param_id: "ddof", reason: "constraint", constraint: "x" },
      }),
    ]);
    show("snv");
    expect(document.querySelector("li [data-badge]")?.getAttribute("data-badge")).toBe("locked");
  });
});

describe("LibraryNode states", () => {
  it("locks only the root cause; blocks after it dim and name it", () => {
    usePipeline.setState({ nodes: [node("data", "data.dataset"), ...CHAIN.slice(1)] });
    expect(look("data")).toEqual(["locked", "Import or choose a dataset", "0.68"]);
    expect(look("snv")).toEqual([null, null, "0.72"]);
    show("pls");
    expect(screen.getByRole("img", { name: "Waiting for Dataset" })).toBeDefined();
    expect(screen.getByTestId("block-widget").title).toContain("Waiting for Dataset");
    expect(screen.queryByTestId("ring-run-control")).toBeNull();
  });

  it("says which input to connect, before the engine has checked", () => {
    usePipeline.setState({ edges: [] });
    useProject.setState({ checked: null });
    expect(look("snv").slice(0, 2)).toEqual(["locked", "Connect data"]);
    usePipeline.setState({ nodes: [node("cv", "validate.cv")] });
    expect(look("cv").slice(0, 2)).toEqual(["locked", "Connect: Model Connect: Folds"]);
  });

  it("shows the engine's reasons with their ports filled in (U06)", () => {
    checked([
      issue("snv", "PIPELINE_INPUT_MULTIPLE_EDGES", { port_id: "spectra" }),
      issue("pls", "BLOCK_INPUT_REQUIREMENT_MISSING", {
        port_id: "spectra",
        params: { port_id: "spectra", requirement: "y" },
      }),
    ]);
    const [kind, text] = look("snv");
    expect(kind).toBe("locked");
    expect(text).toContain("features");
    expect(text).not.toMatch(/[{}]/);
    expect(look("pls")[1]).toContain("reference values (Y)");
  });

  it("forgets a missing-input issue as soon as the wire is drawn", () => {
    checked([issue("snv", "PIPELINE_REQUIRED_INPUT_MISSING", { port_id: "spectra" })]);
    expect(look("snv")[0]).toBeNull();
  });

  it("locks a block that failed, with its reason, and lets it run again", () => {
    const error = {
      code: "BLOCK_CONSTANT_SPECTRA",
      messageKey: "errors.block.constant_spectra",
      params: {},
    };
    useRun.setState({ nodes: { snv: run("error", { error }) } });
    expect(look("snv")[1]).toMatch(/^Some samples, or the reference/);
    show("snv");
    expect(screen.getByTestId("ring-run-control")).toBeDefined();
    cleanup();
    expect(look("pls")).toEqual([null, null, "0.72"]);
  });

  it("asks for Run on a block auto-run leaves alone, and its badge runs it", () => {
    const text = "Click to run Partial least squares (PLS).";
    expect(look("snv")[0]).toBeNull(); // light: auto-run takes it
    expect(look("pls").slice(0, 2)).toEqual(["wait", text]); // heavy
    useRun.setState({ nodes: { pls: run("done"), snv: run("done") } });
    expect(look("pls")).toEqual([null, null, "1"]);
    checked([], ["pls", "snv"]);
    expect(look("pls")).toEqual(["wait", text, "1"]); // out of date, but it has a result
    useExecution.setState({ autoRun: false });
    expect(look("snv")[0]).toBe("wait");
    useExecution.setState({ autoRun: true });
    usePipeline.setState({
      nodes: CHAIN.map((n) => (n.id === "snv" ? { ...n, data: { ...n.data, autoRun: false } } : n)),
    });
    expect(look("snv")[0]).toBe("wait"); // pinned
    show("pls");
    fireEvent.click(screen.getByRole("button", { name: text }));
    expect(startRun).toHaveBeenCalledWith({ targets: ["pls"], lane: "manual" });
  });

  it("warns after the run or the check sent a warning", () => {
    useRun.setState({ nodes: { snv: run("done", { warning: true }) } });
    expect(look("snv").slice(0, 2)).toEqual(["warning", "Check this result"]);
    checked([issue("snv", "VALIDATION_GROUPS_IGNORED", { severity: "warning" })]);
    expect(look("snv")[1]).toMatch(/^Check this result .+/);
  });

  it("draws the outline for a manual run and only dims in an auto-run", () => {
    useRun.setState({ nodes: { snv: run("running", { progress: 0.5 }) } });
    show("snv");
    expect(document.querySelector("[data-run-outline]")).toBeNull();
    expect(screen.getByTestId("node-glyph").style.opacity).toBe("0.72");
    cleanup();
    useExecution.setState({ manualRunId: "run_1" });
    show("snv");
    expect(document.querySelector("[data-run-progress]")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Stop Standard normal variate (SNV)" }),
    ).toBeDefined();
  });

  it("shows a dataset block with data at full strength before any run (F-08)", () => {
    expect(look("data")).toEqual([null, null, "1"]);
    expect(look("snv")[2]).toBe("0.68");
  });

  it("shows the dataset name and size on a dataset block, unless the block was renamed", () => {
    xyflow.scale = 0.4;
    show("data");
    expect(screen.getByText("Gasoline NIR")).toBeDefined();
    expect(screen.getByTestId("block-widget").title).toContain("Dataset");
    expect(screen.queryByTestId("node-summary")).toBeNull();
    cleanup();

    xyflow.scale = 1;
    show("data");
    expect(screen.getByText("Gasoline NIR")).toBeDefined();
    expect(screen.getByTestId("node-summary").textContent).toBe("60 × 401");
    expect(screen.getByTestId("node-summary").dataset["summaryPosition"]).toBe("below");
    cleanup();

    usePipeline.setState({
      nodes: CHAIN.map((n) =>
        n.id === "data" ? { ...n, data: { ...n.data, label: "Honey" } } : n,
      ),
    });
    show("data");
    expect(screen.getByText("Honey")).toBeDefined();
    expect(screen.queryByText("Gasoline NIR")).toBeNull();
  });

  it("shows the full name and settings below the card, and hides summary when tuning is active", () => {
    details.mockReturnValue({
      params: [
        { param_id: "method", type: "enum", default: "polynomial" },
        { param_id: "poly_order", type: "int", default: 5 },
      ],
    });
    const renderBase = (tryParams?: object) => {
      usePipeline.setState({
        nodes: [node("base", "preprocess.baseline", { tryParams: tryParams as never })],
        edges: [],
      });
      cleanup();
      show("base");
      expect(screen.getByText("Baseline correction")).toBeDefined();
      return screen.queryByTestId("node-summary");
    };
    const plain = renderBase();
    expect(plain?.textContent).toBe("Polynomial · p=5");
    expect(plain?.dataset["summaryPosition"]).toBe("below");
    expect(renderBase({ poly_order: [1, 2, 3] })).toBeNull();
    expect(renderBase({ when: { method: { als: { lam: [1e4, 1e6] } } } })).toBeNull();
    details.mockReset();
  });

  it("says in the pill of a method what is tuned inside it, and forgets it with that pill", () => {
    details.mockReturnValue({
      params: [
        { param_id: "method", type: "enum", default: "polynomial" },
        { param_id: "lam", type: "float", default: 1e6 },
        { param_id: "window", type: "int", default: 40 },
      ],
    });
    const when = { method: { als: { lam: [1e4, 1e6] } } };
    usePipeline.setState({
      nodes: [
        node("base", "preprocess.baseline", {
          tryParams: { method: ["als", "airpls"], window: [20, 40], when } as never,
        }),
      ],
      edges: [],
    });
    show("base");
    const pills = [...document.querySelectorAll("[data-pill]")].map((el) => el.textContent);
    expect(pills).toEqual(["Method2 choices (λ, w)", expect.stringContaining("20, 40")]);
    fireEvent.click(document.querySelector('[data-remove="method"]') as HTMLElement);
    const [base] = usePipeline.getState().nodes;
    expect(base?.data.tryParams).toEqual({ window: [20, 40] });
    details.mockReset();
  });

  it("treats the template placeholder 'dataset' as locked data (S1)", () => {
    usePipeline.setState({
      nodes: CHAIN.map((n) =>
        n.id === "data" ? { ...n, data: { ...n.data, params: { dataset_id: "dataset" } } } : n,
      ),
    });
    expect(look("data").slice(0, 2)).toEqual(["locked", "Import or choose a dataset"]);
  });

  it("shows Leakage-safe on an unlocked validation block and hides it when locked (B3)", () => {
    usePipeline.setState({
      nodes: [
        ...CHAIN,
        { id: "cv", type: "library", position: { x: 600, y: 0 }, data: { blockId: "validate.cv" } },
      ],
      edges: [
        ...WIRES,
        { id: "e3", source: "pls", sourceHandle: "model", target: "cv", targetHandle: "model" },
        { id: "e4", source: "data", sourceHandle: "spectra", target: "cv", targetHandle: "folds" },
      ],
    });
    useProject.setState((s) => ({
      ...s,
      checked: { valid: true, leakageSafe: true, staleNodes: [], issues: [] },
    }));
    show("cv");
    expect(screen.getByText("Leakage-safe")).toBeDefined();
    cleanup();
    // Disconnect folds so cv is locked -> Leakage-safe hides.
    usePipeline.setState((s) => ({ edges: s.edges.filter((e) => e.id !== "e4") }));
    show("cv");
    expect(screen.queryByText("Leakage-safe")).toBeNull();
  });
});

describe("LibraryNode tags", () => {
  const tag = () => screen.queryByTestId("target-tag");
  const testPart = () => screen.queryByTestId("test-part-tag");

  it("says at every zoom which Y column a model predicts, with all of them in the tooltip", () => {
    xyflow.scale = 0.4;
    show("pls");
    expect(tag()?.textContent).toBe("Y · octane");
    expect(tag()?.title).toBe("Y · octane, protein");
    expect(tag()?.className).toContain("truncate");
  });

  it("shows the class column a classifier predicts", () => {
    usePipeline.setState({
      nodes: [
        node("data", "data.dataset", { params: { dataset_id: "ds_1" } }),
        node("plsda", "model.plsda"),
      ],
      edges: [wire("data", "spectra", "plsda", "spectra")],
    });
    show("plsda");
    expect(tag()?.textContent).toBe("Class · Variety");
  });

  it("has no tag on an unconnected model or a preprocessing block", () => {
    usePipeline.setState({ nodes: [node("pls", "model.pls")], edges: [] });
    show("pls");
    expect(tag()).toBeNull();
    cleanup();
    usePipeline.setState({ nodes: CHAIN, edges: WIRES });
    show("snv");
    expect(tag()).toBeNull();
    expect(testPart()).toBeNull();
  });

  it("marks a block that reads the test part of a split", () => {
    usePipeline.setState({
      nodes: [node("split", "split.kennard_stone"), node("snv", "preprocess.snv")],
      edges: [wire("split", "test", "snv", "spectra")],
    });
    show("snv");
    expect(testPart()?.textContent).toBe("Test part");
    cleanup();
    usePipeline.setState({ edges: [wire("split", "train", "snv", "spectra")] });
    show("snv");
    expect(testPart()).toBeNull();
  });
});

describe("many blocks (audit F21)", () => {
  const COUNT = 40;
  const ids = Array.from({ length: COUNT }, (_, i) => `n${String(i)}`);
  const row = ids.map((id) => node(id, "preprocess.snv"));
  const showAll = () => {
    usePipeline.setState({
      nodes: row,
      edges: ids.slice(1).map((id, i) => wire(ids[i] ?? "", "spectra", id, "spectra")),
    });
    render(
      row.map(({ id, data }) => (
        <LibraryNode
          key={id}
          {...({ id, data, selected: false } as unknown as Parameters<typeof LibraryNode>[0])}
        />
      )),
    );
  };

  it("are measured by React Flow when they appear, and together when their dots move", async () => {
    await nextFrame();
    xyflow.measure.mockClear();
    showAll();
    await nextFrame();
    expect(xyflow.measure).not.toHaveBeenCalled();
    act(() => {
      usePipeline.setState({ edges: [] });
    });
    await nextFrame();
    expect(xyflow.measure).toHaveBeenCalledExactlyOnceWith(ids);
  });

  it("follow the wires once per change, whatever their number", () => {
    chained.mockClear();
    showAll();
    expect(chained).toHaveBeenCalledOnce();
    chained.mockClear();
    act(() => {
      usePipeline.getState().place({ n3: { x: 10, y: 10 } });
    });
    expect(chained).toHaveBeenCalledOnce();
    // Every block after the first waits for the one that lacks a wire.
    expect(
      screen.getAllByRole("img", { name: "Waiting for Standard normal variate (SNV)" }),
    ).toHaveLength(COUNT - 1);
  });

  const { data } = node("snv", "preprocess.snv");
  const at = (positionAbsoluteX: number) => (
    <LibraryNode
      {...({ id: "snv", data, selected: false, positionAbsoluteX } as unknown as Parameters<
        typeof LibraryNode
      >[0])}
    />
  );

  it("are not drawn again when they only move, or the zoom passes 100 %", () => {
    const { rerender } = render(at(0));
    xyflow.drawn.mockClear();
    rerender(at(10));
    xyflow.scale = 1.1;
    rerender(at(20));
    expect(xyflow.drawn).not.toHaveBeenCalled();
  });

  it("show more or less as the zoom passes 55 %", () => {
    details.mockReturnValue({ params: [{ param_id: "poly_order", type: "int", default: 5 }] });
    const own = node("snv", "preprocess.baseline");
    const drawnAt = (scale: number) => {
      cleanup();
      xyflow.scale = scale;
      usePipeline.setState({ nodes: [own], edges: [] });
      show("snv");
      // The name is there at every zoom.
      expect(screen.getByText("Baseline correction").className).not.toContain("sr-only");
      return screen.queryByTestId("node-summary")?.textContent;
    };
    expect(drawnAt(0.5)).toBeUndefined();
    expect(drawnAt(1)).toBe("p=5");
    expect(drawnAt(1.2)).toBe("p=5");
    details.mockReset();
  });

  it("follow the zoom after its frame, not in it", async () => {
    const { rerender } = render(at(0));
    const width = () => handle("source", "spectra")?.style.getPropertyValue("--hit-width");
    const before = width();
    xyflow.drawn.mockClear();
    xyflow.scale = 0.5;
    await act(async () => {
      flushSync(() => {
        rerender(at(1));
      });
      expect(xyflow.drawn).not.toHaveBeenCalled();
      await Promise.resolve();
    });
    expect(xyflow.drawn).toHaveBeenCalled();
    expect(width()).not.toBe(before);
  });

  it("show where a wire may end after the frame that shows the wire, not in it", async () => {
    render(at(0));
    const arc = () => document.querySelector<HTMLElement>("[data-arc='left']")?.dataset.arcState;
    announceWire({ nodeId: "pls", id: "model", type: "source" });
    await act(nextFrame);
    expect(arc()).toBe("connected");
    await act(() => new Promise((done) => setTimeout(done, 5)));
    expect(arc()).toBe("refused");
    announceWire(null);
    await act(() => new Promise((done) => setTimeout(done, 40)));
    expect(arc()).toBe("connected");
  });

  it("are not drawn again when another block's check result or a manual run changes", () => {
    usePipeline.setState({
      nodes: [node("snv", "preprocess.snv"), node("other", "model.pls")],
      edges: [],
    });
    useRun.setState({ nodes: { snv: run("done") } });
    useProject.setState((s) => ({
      ...s,
      checked: { valid: true, leakageSafe: true, staleNodes: [], issues: [] },
    }));
    render(at(0));
    xyflow.drawn.mockClear();
    act(() => {
      // Unrelated block becomes stale in checked: snv should not re-render.
      useProject.setState((s) => ({
        ...s,
        checked: { valid: true, leakageSafe: true, staleNodes: ["other"], issues: [] },
      }));
    });
    expect(xyflow.drawn).not.toHaveBeenCalled();
    act(() => {
      // Manual run starts and finishes while snv is idle/done auto-run: snv should not re-render.
      useExecution.setState({ manualRunId: "run_99" });
      useExecution.setState({ manualRunId: null });
    });
    expect(xyflow.drawn).not.toHaveBeenCalled();
    act(() => {
      // Parameter edited on unrelated block: snv should not re-render.
      usePipeline.getState().setParam("other", "n_components", 6);
    });
    expect(xyflow.drawn).not.toHaveBeenCalled();
  });
});

describe("what a pill says", () => {
  const VALIDATION = node("val", "validate.validation");
  const TO_VAL = wire("pls", "model", "val", "model");
  /** The right text of the only test, for what is open before Validation. */
  const right = (over: Partial<ReturnType<typeof usePipeline.getState>>) => {
    usePipeline.setState({ nodes: [...CHAIN, VALIDATION], edges: [...WIRES, TO_VAL], ...over });
    show("val");
    const text = document.querySelector("[data-pill] span + span")?.textContent;
    cleanup();
    usePipeline.setState({ execGroups: [] });
    return text;
  };
  const chain = (snv: object, model = node("pls", "model.pls")) => [
    ...CHAIN.slice(0, 1),
    node("snv", "preprocess.savgol", { tryParams: snv as never }),
    model,
    VALIDATION,
  ];

  it("names what the test chooses while the names fit, else counts it", () => {
    expect(right({})).toBe("RMSECV");
    expect(right({ nodes: chain({ window: [5, 7] }) })).toBe("LV, Window");
    expect(right({ nodes: chain({ window: [5, 7], deriv: [0, 1], mode: ["a", "b"] }) })).toBe(
      "4 choices",
    );
    const ridge = node("pls", "model.ridge", { tryParams: { alpha: [1, 10] } });
    expect(right({ nodes: [...CHAIN.slice(0, 2), ridge, VALIDATION] })).toBe("Penalty");
    // Values to try of the LVs are the same choice as the LVs.
    const pls = node("pls", "model.pls", { tryParams: { n_components: [1, 2] } });
    expect(right({ nodes: [...CHAIN.slice(0, 2), pls, VALIDATION] })).toBe("LV");
    const oneOf = { group_id: "g", kind: "one_of" as const, members: ["snv"], folded: false };
    expect(right({ execGroups: [oneOf] })).toBe("LV, One of");
  });

  it("names choices and switches as the panel does", () => {
    usePipeline.setState({
      nodes: [
        node("snv", "preprocess.despike", {
          tryParams: { method: ["whitaker_hayes", "coca_lopez"], robust: [true, false] },
        }),
      ],
      edges: [],
    });
    show("snv");
    const texts = [...document.querySelectorAll("[data-pill] span + span")].map(
      (el) => el.textContent,
    );
    expect(texts).toEqual(["Sudden jumps (Whitaker–Hayes), Narrow peaks (Coca-López)", "On, Off"]);
  });
});

describe("the + of a block", () => {
  function Shown({ id }: { id: string }) {
    const data = usePipeline((s) => s.nodes.find((n) => n.id === id)?.data);
    const props = { id, data, selected: false } as unknown as Parameters<typeof LibraryNode>[0];
    return <LibraryNode {...props} />;
  }
  const dataOf = (id: string) => usePipeline.getState().nodes.find((n) => n.id === id)?.data;
  const openMenu = (name: string) => {
    fireEvent.pointerDown(screen.getByRole("button", { name }), { button: 0 });
    return screen.getAllByRole("menuitem").map((el) => el.textContent);
  };
  const pick = (name: string) => {
    fireEvent.click(screen.getByRole("menuitem", { name }));
  };
  beforeEach(() => {
    usePills.setState({ views: {}, open: [], focus: null });
    details.mockReset();
  });

  it("lists every kind of test, and a test set only once", () => {
    usePipeline.setState({ nodes: [node("val", "validate.validation")], edges: [] });
    render(<Shown id="val" />);
    const kinds = [
      "k-fold CV",
      "Repeated k-fold",
      "Group k-fold",
      "Venetian blinds",
      "Contiguous blocks",
      "Leave-one-out",
      "Monte Carlo",
      "From a column",
      "Test set",
      "Permutation",
    ];
    expect(openMenu("Add to Validation")).toEqual(kinds);
    pick("Test set");
    expect(dataOf("val")?.tests).toEqual([
      { id: "t1", type: "kfold", params: { k: 5 } },
      { id: "t2", type: "test_set", params: {} }, // nothing is open: it needs no folds inside
    ]);
    expect(usePills.getState().focus).toEqual({ nodeId: "val", pillId: "t2" });
    expect(openMenu("Add to Validation")[8]).toBe("Test setAlready added");
    expect(screen.getByRole("menuitem", { name: /^Test set/ }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    pick("Monte Carlo");
    expect(dataOf("val")?.tests?.map((test) => test["type"])).toEqual([
      "kfold",
      "test_set",
      "monte_carlo",
    ]);
  });

  it("puts folds inside a new test set while the LVs are to be chosen", () => {
    usePipeline.setState({
      nodes: [...CHAIN, node("val", "validate.validation")],
      edges: [...WIRES, wire("pls", "model", "val", "model")],
    });
    render(<Shown id="val" />);
    openMenu("Add to Validation");
    pick("Test set");
    expect(dataOf("val")?.tests?.[1]).toMatchObject({
      type: "test_set",
      inner: { type: "kfold", params: { k: 5 } },
    });
  });

  it("offers the settings a step does not try yet, once the pointer is there", () => {
    const param = (param_id: string, rest: object) => ({
      param_id,
      label_key: `x.${param_id}`,
      advanced: false,
      ...rest,
    });
    details.mockReturnValue({
      params: [
        param("robust", { type: "bool", default: false }),
        param("mode", { type: "enum", default: "a", choices: ["a", "b", "c"] }),
        param("name", { type: "string", default: "" }),
      ],
    });
    usePipeline.setState({ nodes: [node("snv", "preprocess.snv")], edges: [] });
    render(<Shown id="snv" />);
    const name = "Tune values in Standard normal variate (SNV)";
    expect(screen.queryByRole("button", { name })).toBeNull();
    expect(details).not.toHaveBeenCalledWith(expect.any(String));
    fireEvent.pointerEnter(screen.getByTestId("block-widget").parentElement as HTMLElement);
    expect(openMenu(name)).toEqual(["Robust", "Mode"]);
    pick("Mode");
    expect(dataOf("snv")?.tryParams).toEqual({ mode: ["a", "b"] });
    expect(screen.getByTestId("pill-node").dataset["open"]).toBe("true");
    expect(openMenu(name)).toEqual(["Robust"]);
    pick("Robust");
    expect(dataOf("snv")?.tryParams).toEqual({ mode: ["a", "b"], robust: [true, false] });
    expect(screen.queryByRole("button", { name })).toBeNull(); // nothing is left to try
  });

  it("is not on a block that cannot try values", () => {
    details.mockReturnValue({ params: [] });
    show("data");
    fireEvent.pointerEnter(screen.getByTestId("block-widget").parentElement as HTMLElement);
    expect(details).not.toHaveBeenCalledWith(expect.any(String));
  });

  it("copies a test under a new id, and says which pill is pointed at until it is gone", () => {
    const tests = [{ id: "t1", type: "kfold", params: { k: 4 }, seed_node: "nd_folds" }];
    usePipeline.setState({
      nodes: [node("val", "validate.validation", { tests } as never)],
      edges: [],
    });
    usePills.setState({ views: { val: "open" } });
    render(<Shown id="val" />);
    const pill = (id: string) => document.querySelector(`[data-pill="${id}"]`) as HTMLElement;
    fireEvent.keyDown(pill("t1"), { key: "d", ctrlKey: true });
    expect(dataOf("val")?.tests).toEqual([tests[0], { ...tests[0], id: "t2" }]);
    fireEvent.pointerEnter(pill("t2").closest("li") as HTMLElement);
    expect(usePillHover.getState().hovered).toEqual({ nodeId: "val", pillId: "t2", level: 0 });
    fireEvent.click(document.querySelector('[data-remove="t2"]') as HTMLElement);
    expect(dataOf("val")?.tests).toEqual(tests);
    expect(usePillHover.getState().hovered).toBeNull();
  });

  it("picks a pill with a click: an open panel follows, a closed one stays closed", () => {
    const tests = [
      { id: "t1", type: "kfold" },
      { id: "t2", type: "loo" },
    ];
    usePipeline.setState({
      nodes: [node("val", "validate.validation", { tests } as never)],
      edges: [],
    });
    usePills.setState({ views: { val: "open" } });
    render(<Shown id="val" />);
    const second = document.querySelector('[data-pill="t2"]') as HTMLElement;
    fireEvent.click(second, { detail: 1 });
    expect(usePills.getState().focus).toEqual({ nodeId: "val", pillId: "t2" });
    expect(usePanel.getState().open).toBe(false);
    act(() => {
      usePanel.getState().openPanel("other");
    });
    fireEvent.click(second, { detail: 1 });
    expect(usePanel.getState().nodeId).toBe("val");
    expect(second.getAttribute("aria-current")).toBe("true");
    act(() => {
      usePanel.getState().closePanel();
    });
    fireEvent.doubleClick(second);
    expect(usePanel.getState()).toMatchObject({ open: true, nodeId: "val" });
    act(() => {
      usePanel.getState().closePanel();
    });
  });
});

it("keeps the seed node of an upgraded test when its pills move (audit F09)", () => {
  const tests = [
    { id: "t1", type: "kfold", params: { k: 4 }, seed_node: "nd_folds" },
    { id: "t2", type: "permutation", params: {} },
  ];
  usePipeline.setState({
    nodes: [node("val", "validate.validation", { tests } as never)],
    edges: [],
  });
  usePills.setState({ views: { val: "open" } });
  show("val");
  const pill = document.querySelector<HTMLElement>('[data-pill="t1"]');
  fireEvent.keyDown(pill as HTMLElement, { key: "ArrowDown", altKey: true });
  expect(usePipeline.getState().nodes[0]?.data.tests).toEqual([tests[1], tests[0]]);
});

describe("a block that stays on the canvas", () => {
  /** The block as React Flow draws it: with the data the pipeline has now. */
  function Shown({ id }: { id: string }) {
    const data = usePipeline((s) => s.nodes.find((n) => n.id === id)?.data);
    const props = { id, data, selected: false } as unknown as Parameters<typeof LibraryNode>[0];
    return <LibraryNode {...props} />;
  }
  const setData = (id: string, data: Partial<PipelineNode["data"]>) => {
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...data } } : n)),
    }));
  };
  const check = (over: object) => {
    useProject.setState({ checked: { leakageSafe: false, staleNodes: [], issues: [], ...over } });
  };
  const memory = (free_memory: number) => ({
    limits: {
      pls: {
        fits: null,
        fits_limit: null,
        values: null,
        values_limit: null,
        memory_bytes: 8e9,
        free_memory,
        wait_reason: "memory",
      },
    },
  });
  const failure = { code: "BLOCK_CONSTANT_SPECTRA", messageKey: null, params: {} };
  // Each step changes what the block has to show, and nothing else tells it to draw itself again.
  const STEPS: [string, () => unknown][] = [
    [
      "the block before it lacks data",
      () => {
        setData("data", { params: {} });
      },
    ],
    [
      "that block gets another name",
      () => {
        setData("data", { label: "Wheat" });
      },
    ],
    [
      "it has data again",
      () => {
        setData("data", { params: { dataset_id: "ds_1" } });
      },
    ],
    [
      "the engine refuses that block",
      () => {
        check({ issues: [issue("snv", "BLOCK_PARAM_INVALID")] });
      },
    ],
    [
      "the engine is content",
      () => {
        check({});
      },
    ],
    [
      "that block failed",
      () => {
        useRun.setState({ nodes: { snv: run("error", { error: failure }) } });
      },
    ],
    [
      "that failure is out of date",
      () => {
        check({ staleNodes: ["snv"] });
      },
    ],
    [
      "too much memory",
      () => {
        useRun.setState({ nodes: {} });
        check(memory(4e9));
      },
    ],
    [
      "other free memory",
      () => {
        check(memory(2e9));
      },
    ],
    [
      "a long run",
      () => {
        check({ estS: { pls: 90 } });
      },
    ],
    [
      "an issue of its own",
      () => {
        check({ issues: [issue("pls", "BLOCK_PARAM_INVALID", { severity: "warning" })] });
      },
    ],
    [
      "its name",
      () => {
        setData("pls", { label: "Protein" });
      },
    ],
    [
      "a manual run",
      () => {
        useExecution.setState({ manualRunId: "run_1" });
      },
    ],
    [
      "it runs",
      () => {
        useRun.setState({ nodes: { pls: run("running", { progress: 0.5 }) } });
      },
    ],
    [
      "it is done",
      () => {
        useRun.setState({ nodes: { pls: run("done") } });
        useExecution.setState({ manualRunId: null });
      },
    ],
    [
      "out of date",
      () => {
        check({ staleNodes: ["pls"] });
      },
    ],
    ["the language", () => i18n.changeLanguage("ja")],
    [
      "a wire goes",
      () => {
        usePipeline.setState({ edges: WIRES.slice(0, 1) });
      },
    ],
    [
      "the project closes",
      () => {
        useProject.setState({ project: null, checked: null });
      },
    ],
  ];

  it("looks like a newly drawn one after every change around it", async () => {
    const { container } = render(<Shown id="pls" />);
    let before = container.innerHTML;
    try {
      for (const [name, change] of STEPS) {
        await act(async () => {
          await change();
        });
        const fresh = render(<Shown id="pls" />);
        expect(container.isEqualNode(fresh.container), name).toBe(true);
        expect(container.innerHTML, `${name}: nothing to see`).not.toBe(before);
        before = container.innerHTML;
        fresh.unmount();
      }
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});

describe("folded pills of a block", () => {
  afterEach(() => {
    localStorage.clear();
    usePipeline.setState({ meta: null });
    usePills.setState({ views: {}, open: [], focus: null });
  });

  it("are as they were left when the pipeline is opened again", () => {
    const tried = node("snv", "preprocess.snv", { tryParams: { ddof: [0, 1] } });
    usePipeline.setState({ meta: { pipeline_id: "ppl_1" } as never, nodes: [tried] });
    show("snv");
    const card = () => screen.getByTestId("pill-node").querySelector("button") as HTMLElement;
    fireEvent.click(card(), { detail: 0 }); // Enter on the card
    expect(screen.getByTestId("pill-node").dataset["open"]).toBe("true");
    cleanup();
    // As after a restart: nothing is held but what this computer has stored.
    usePills.setState({ views: {}, open: [] });
    usePipeline.getState().load({
      pipeline_id: "ppl_1",
      name: "NIR",
      revision: 1,
      format_version: 3,
      created_at: "2026-12-05T10:00:00Z",
      updated_at: "2026-12-05T10:00:00Z",
      groups: [],
      frames: [],
      edges: [],
      nodes: [
        {
          node_id: "snv",
          block_id: "preprocess.snv",
          block_version: "1.0.0",
          params: {},
          label: null,
          position: { x: 0, y: 0 },
          try: { ddof: [0, 1] },
        },
      ],
    });
    show("snv");
    expect(screen.getByTestId("pill-node").dataset["open"]).toBe("true");
  });
});
