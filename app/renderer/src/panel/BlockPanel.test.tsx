// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/BlockPanel.test.tsx — the Block panel: one block at a time, settings beside a
// live preview, and the rules of when a preview is asked for (plan_phase7.md §8).
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDataSourceChange } from "@/data/importData";
import { DataTab } from "@/drawer/DataTab";
import type { BlockDetail } from "@/inspector/schema";
import { usePills, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY_HUD, useRun } from "@/state/run";
import type { ResultViewerProps } from "@/viewers/ResultViewer";

import { BlockPanel, type BlockPanelProps } from "./BlockPanel";
import { usePanel } from "./panelState";
import type { UiParam } from "./paramUi";
import { usePillEdit } from "./pillEdit";
import { useTryMemory } from "./tryMemory";
import {
  hasLivePreview,
  type LivePreviewRequest,
  type LivePreviewResponse,
} from "./useLivePreview";

// What a run stored is the viewer's own test; a live preview is drawn here.
vi.mock("@/viewers/ResultViewer", async (original) => {
  const { ResultViewer } = await original<typeof import("@/viewers/ResultViewer")>();
  return {
    ResultViewer: (props: ResultViewerProps) =>
      "nodeId" in props ? <div data-testid="run-output" /> : <ResultViewer {...props} />,
  };
});
const flush = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/state/project", async (original) => ({
  ...(await original<typeof import("@/state/project")>()),
  flush,
}));

const param = (block: string, id: string, rest: object): UiParam =>
  ({
    param_id: id,
    label_key: `test.${block}.${id}`,
    tooltip_key: `test.${block}.${id}.tip`,
    advanced: false,
    ...rest,
  }) as UiParam;
const slider = { type: "int", default: 15, min: 5, max: 101, odd_only: true, control: "slider" };
/** With the block's real label keys, by which the panel knows how a setting is picked. */
const of = (block: string, id: string, rest: object) =>
  param(block, id, { label_key: `blocks.${block}.params.${id}`, essential: true, ...rest });
const transform = (id: string, rest: object) =>
  param("transform", id, {
    label_key: `blocks.data.transform_columns.params.${id}`,
    essential: true,
    preview: true,
    ...rest,
  });
const detail = (blockId: string, params: UiParam[]): BlockDetail =>
  ({
    block_id: blockId,
    title_key: `blocks.${blockId}.title`,
    inputs: [{ port_id: "spectra", port_type: "Spectra", required: true, multiple: false }],
    outputs: [],
    params,
  }) as unknown as BlockDetail;
const DETAILS: Readonly<Record<string, BlockDetail>> = {
  "preprocess.savgol": detail("preprocess.savgol", [
    param("savgol", "window", { ...slider, essential: true, preview: true }),
    param("savgol", "polyorder", { type: "int", default: 2, min: 0, max: 6 }),
    param("savgol", "edge", { ...slider, default: 7 }),
  ]),
  "preprocess.snv": detail("preprocess.snv", [
    param("snv", "robust", { type: "bool", default: false }),
    param("snv", "ddof", { type: "int", default: 1, advanced: true }),
  ]),
  "model.pls": detail("model.pls", [param("pls", "n_components", { type: "int", default: 5 })]),
  "data.interpolate": detail("data.interpolate", [
    of("data.interpolate", "start", { type: "float", default: 0 }),
    of("data.interpolate", "n_points", { type: "int", default: 2, min: 2, control: "slider" }),
  ]),
  "stats.describe": detail("stats.describe", [
    of("stats.describe", "wavelength", { type: "float", default: 0 }),
    of("stats.describe", "group_column", {
      type: "string",
      default: "",
      control: "column_picker",
    }),
  ]),
  "split.by_group": detail("split.by_group", [
    of("split.by_group", "select_by", {
      type: "enum",
      default: "groups",
      choices: ["groups", "fraction", "count"],
    }),
    of("split.by_group", "seed", {
      type: "int",
      default: 0,
      min: 0,
      essential: false,
      visible_if: { param_id: "select_by", values: ["fraction", "count"] },
    }),
  ]),
  "split.by_column": detail("split.by_column", [
    of("split.by_column", "column", { type: "string", default: "", control: "column_picker" }),
  ]),
  "validate.group_kfold": detail("validate.group_kfold", [
    of("validate.group_kfold", "group_column", { type: "string", default: "" }),
  ]),
  "validate.kfold": detail("validate.kfold", [
    of("validate.kfold", "k", { type: "int", default: 5, min: 2, max: 20 }),
    of("validate.kfold", "seed", { type: "int", default: 0, min: 0 }),
  ]),
  "validate.cv": detail("validate.cv", []),
  "data.dataset": {
    ...detail("data.dataset", [
      of("data.dataset", "dataset_id", { type: "string", default: "dataset" }),
      of("data.dataset", "output_ports", { type: "string", default: "", essential: false }),
    ]),
    inputs: [],
  },
  "validate.validation": detail("validate.validation", []),
  "data.transform_columns": detail("data.transform_columns", [
    transform("target", {
      type: "enum",
      default: "y",
      choices: ["y", "metadata"],
      control: "segmented",
    }),
    transform("columns", { type: "string", default: "", control: "column_picker" }),
  ]),
  "preprocess.baseline": detail("preprocess.baseline", [
    of("preprocess.baseline", "method", {
      type: "enum",
      default: "als",
      choices: ["polynomial", "als", "airpls", "rubberband", "linear"],
      control: "segmented",
    }),
    of("preprocess.baseline", "poly_order", {
      type: "int",
      default: 2,
      min: 1,
      max: 6,
      visible_if: { param_id: "method", values: ["polynomial"] },
    }),
    of("preprocess.baseline", "lam", {
      type: "float",
      default: 1e5,
      min: 1,
      visible_if: { param_id: "method", values: ["als", "airpls"] },
      control: "slider",
    }),
    of("preprocess.baseline", "p", {
      type: "float",
      default: 0.01,
      min: 1e-4,
      max: 0.5,
      visible_if: { param_id: "method", values: ["als"] },
      control: "slider",
    }),
  ]),
};

/** One preview request the panel sent: its body, whether it was given up, and its answer. */
interface Sent {
  url: string;
  body: LivePreviewRequest;
  signal: AbortSignal;
  answer: (data?: Partial<LivePreviewResponse>) => Promise<void>;
  refuse: (status: number) => Promise<void>;
}
let sent: Sent[] = [];
let datasets: object[] = [];
const dataset = (id: string, yColumns: string[]) => ({
  dataset_id: id,
  result_key: `res_${id}`,
  name: `Data ${id}`,
  n_samples: 60,
  n_variables: 700,
  signal_unit: "absorbance",
  axis: { unit: "nm", min: 1100, max: 2498, step: 2 },
  outputs: [],
  y_columns: yColumns,
  class_columns: ["Variety"],
  factor_columns: ["Farm"],
  metadata_columns: ["Farm", "Moisture"],
  has_groups: false,
});
const RESPONSE: LivePreviewResponse = {
  kind: "spectra_before_after",
  axis: [1000, 1100, 1200],
  axis_unit: "nm",
  before: [[0.1, 0.5, 0.3]],
  after: [[0.2, 0.4, 0.3]],
  after_axis: null,
  n_shown_rows: 1,
  n_total_rows: 1,
  sample_ids: ["s1"],
  split_counts: null,
  stats: null,
  table: null,
  warnings: [],
  elapsed_ms: 12.4,
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function engine(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  if (url.endsWith("/datasets")) return Promise.resolve(json({ datasets }));
  const block = /\/blocks\/(.+)$/.exec(url)?.[1];
  if (block !== undefined) return Promise.resolve(json(DETAILS[block]));
  return new Promise((resolve, reject) => {
    const signal = init?.signal as AbortSignal;
    signal.addEventListener("abort", () => {
      reject(new DOMException("aborted", "AbortError"));
    });
    const settle = (response: Response) =>
      act(async () => {
        resolve(response);
        await vi.advanceTimersByTimeAsync(0);
      });
    sent.push({
      url,
      body: JSON.parse(String(init?.body)) as LivePreviewRequest,
      signal,
      answer: (data = {}) => settle(json({ ...RESPONSE, ...data })),
      refuse: (status) => settle(json({}, status)),
    });
  });
}

const tick = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const last = () => sent.at(-1) as Sent;
const node = (id: string, blockId: string) => ({
  id,
  type: "library" as const,
  position: { x: 0, y: 0 },
  data: { blockId },
});
const wire = (target: string) => ({ id: `e_${target}`, source: "nd_data", target });
const onOpenDocs = vi.fn();

async function show(nodeId: string, props: Partial<BlockPanelProps> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <button type="button">canvas</button>
      <BlockPanel onOpenDocs={onOpenDocs} {...props} />
    </QueryClientProvider>,
  );
  screen.getByText("canvas").focus();
  act(() => {
    usePanel.getState().openPanel(nodeId);
  });
  await tick();
  await tick();
}
const panel = () => screen.queryByRole("dialog");
const range = () => screen.getByRole<HTMLInputElement>("slider");
const drag = async (value: number) => {
  fireEvent.change(range(), { target: { value: String(value) } });
  await tick();
};
const release = async () => {
  fireEvent.pointerUp(range());
  await tick();
};
const stale = () => screen.getByTestId("live-preview").dataset["stale"];
const stored = (id: string) =>
  usePipeline.getState().nodes.find((n) => n.id === id)?.data.params ?? {};

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  datasets = [];
  vi.stubGlobal("fetch", vi.fn(engine));
  window.vibechem = {
    engine: () => Promise.resolve({ port: 1, token: "t" }),
  } as unknown as typeof window.vibechem;
  useProject.setState({ project: { project_id: "prj_1" } as never, checked: null });
  usePipeline.setState({
    meta: { pipeline_id: "ppl_1" } as never,
    nodes: [
      node("nd_data", "data.dataset"),
      node("nd_sg", "preprocess.savgol"),
      node("nd_snv", "preprocess.snv"),
      node("nd_pls", "model.pls"),
      node("nd_cv", "validate.cv"),
      node("nd_tc", "data.transform_columns"),
    ],
    edges: ["nd_sg", "nd_snv", "nd_pls", "nd_cv", "nd_tc"].map(wire),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.vibechem;
  usePanel.setState({
    open: false,
    nodeId: null,
    expanded: false,
    poppedOut: false,
    previewNodeId: null,
    draft: null,
    customSize: null,
    splitRatio: null,
  });
  useTryMemory.getState().resetAll();
  usePills.setState({ views: {}, open: [], focus: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
  useProject.setState({ project: null, checked: null });
  useRun.setState({ nodes: {}, hud: EMPTY_HUD });
  onOpenDocs.mockClear();
  flush.mockClear();
});

describe("panelState", () => {
  it("follows a clicked block only while it is open", () => {
    const { followNode, openPanel, closePanel } = usePanel.getState();
    followNode("nd_1");
    expect(usePanel.getState()).toMatchObject({ open: false, nodeId: null });
    openPanel("nd_1");
    followNode("nd_2");
    expect(usePanel.getState()).toMatchObject({ open: true, nodeId: "nd_2" });
    closePanel();
    expect(usePanel.getState()).toMatchObject({ open: false, nodeId: null });
  });
});

describe("BlockPanel", () => {
  const tryBoxes = () => screen.queryAllByRole("button", { name: /^Tune: / });

  it("offers Tune on steps and models, also before there is a Validation block", async () => {
    await show("nd_sg");
    expect(tryBoxes()).toHaveLength(1);
    act(() => {
      usePanel.getState().followNode("nd_pls");
    });
    await tick();
    expect(tryBoxes()).toHaveLength(1);
    act(() => {
      usePanel.getState().followNode("nd_cv");
    });
    await tick();
    expect(tryBoxes()).toHaveLength(0);
  });

  it("says that nothing chooses the values yet, and adds Validation behind the model", async () => {
    usePipeline.setState((s) => ({
      edges: [
        ...s.edges.filter((e) => e.target !== "nd_pls"),
        { id: "e_m", source: "nd_sg", target: "nd_pls" },
      ],
      next: 90,
    }));
    await show("nd_sg");
    const warning = () => screen.queryByText("Values are not chosen yet. Add Validation.");
    expect(warning()).toBeNull();
    fireEvent.click(tryBoxes()[0] as HTMLElement);
    await tick(20);
    // First click opens empty without committing guessed values; entering From & To activates tuning.
    expect(warning()).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "From" }), { target: { value: "5" } });
    fireEvent.blur(screen.getByRole("textbox", { name: "From" }));
    fireEvent.change(screen.getByRole("textbox", { name: "To" }), { target: { value: "15" } });
    fireEvent.blur(screen.getByRole("textbox", { name: "To" }));
    await tick(20);
    expect(warning()).not.toBeNull();
    expect(document.querySelector('[data-param-id="window"]')?.getAttribute("data-morphed")).toBe(
      "true",
    );
    usePipeline.temporal.getState().clear();
    fireEvent.click(screen.getByRole("button", { name: "Add Validation" }));
    const { nodes, edges } = usePipeline.getState();
    expect(nodes.at(-1)?.data.blockId).toBe("validate.validation");
    expect(edges.at(-1)).toMatchObject({
      source: "nd_pls",
      sourceHandle: "model",
      target: nodes.at(-1)?.id,
      targetHandle: "model",
    });
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    expect(warning()).toBeNull();
    expect(usePanel.getState().nodeId).toBe("nd_sg");
  });

  it("shows the Validation block itself when there is no model to wire into it", async () => {
    usePipeline.getState().setTryParam("nd_snv", "robust", [true, false]);
    usePipeline.setState({ next: 90 });
    await show("nd_snv");
    fireEvent.click(screen.getByRole("button", { name: "Add Validation" }));
    expect(usePanel.getState().nodeId).toBe("nd_90");
    expect(usePipeline.getState().edges.some((e) => e.target === "nd_90")).toBe(false);
  });

  it("goes to the setting of the pill that was picked, also under More settings", async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    usePipeline.getState().setTryParam("nd_sg", "polyorder", { from: 1, to: 3, step: 1 });
    usePills.setState({ focus: { nodeId: "nd_sg", pillId: "polyorder" } });
    await show("nd_sg");
    await tick(20);
    const editor = document.querySelector('[data-try-editor="polyorder"]');
    expect(editor).not.toBeNull();
    expect(scrolled).toHaveBeenCalled();
    expect(editor?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toBe("1");
  });

  it("leaves the keyboard on a pill that was only clicked", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    usePipeline.getState().setTryParam("nd_sg", "polyorder", { from: 1, to: 3, step: 1 });
    await show("nd_sg");
    const pill = screen.getByText("canvas");
    pill.dataset["pill"] = "polyorder";
    pill.focus();
    act(() => {
      usePills.setState({ focus: { nodeId: "nd_sg", pillId: "polyorder" } });
    });
    await tick(20);
    expect(document.querySelector('[data-try-editor="polyorder"]')).not.toBeNull();
    expect(document.activeElement).toBe(pill);
    // Opened for editing: now the panel takes it.
    act(() => {
      usePillEdit.setState({ asked: true });
      usePills.setState({ focus: { nodeId: "nd_sg", pillId: "polyorder" } });
    });
    await tick(20);
    expect(document.activeElement).not.toBe(pill);
  });

  it("puts Tune in the row of its setting, and keeps the focus when it opens", async () => {
    await show("nd_sg");
    const row = document.querySelector('[data-param-id="window"]');
    expect(row?.contains(tryBoxes()[0] as HTMLElement)).toBe(true);
    fireEvent.click(tryBoxes()[0] as HTMLElement);
    await tick(20);
    const editor = row?.querySelector<HTMLElement>('[data-try-editor="window"]');
    expect(editor?.getAttribute("role")).toBe("group");
    expect(editor?.contains(document.activeElement)).toBe(true);
  });

  it("is a flat floating card with a recessed header and a heading in the display face", async () => {
    await show("nd_sg");
    const card = panel() as HTMLElement;
    for (const name of ["rounded-lg", "border", "border-border", "bg-surface", "shadow-float"])
      expect(card.classList).toContain(name);
    for (const name of ["bg-surface-2/75", "border-b"])
      expect(card.querySelector("header")?.classList).toContain(name);
    const title = screen.getByRole("heading", { name: "Savitzky–Golay" });
    expect(title.classList.contains("font-display")).toBe(true);
  });

  it("shows settings beside the live preview, with the full data", async () => {
    await show("nd_sg");
    expect(within(panel() as HTMLElement).getByRole("region", { name: "Settings" })).toBeTruthy();
    expect(last().url).toBe(
      "http://127.0.0.1:1/api/v1/projects/prj_1/pipelines/ppl_1/nodes/nd_sg/preview",
    );
    expect(last().body).toEqual({
      params: { window: 15, polyorder: 2, edge: 7 },
      max_rows: null,
      width: 400,
    });
    expect(flush).toHaveBeenCalledOnce(); // the engine must know the block first
    expect(screen.getByText("Calculating the preview…")).toBeTruthy();
    await last().answer();
    expect(screen.getByRole("region", { name: "Live preview" })).toBeTruthy();
    expect(document.querySelectorAll("path[data-series]")).toHaveLength(2);
    expect(sent).toHaveLength(1);
  });

  it("keeps the other settings under More settings", async () => {
    await show("nd_sg");
    const more = screen.getByRole("button", { name: "More settings" });
    expect(document.querySelector('[data-param-id="window"]')).not.toBeNull();
    expect(document.querySelector('[data-param-id="polyorder"]')).toBeNull();
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector('[data-param-id="polyorder"]')).not.toBeNull();
  });

  it("puts only advanced settings there for a block without curation", async () => {
    await show("nd_snv");
    expect(document.querySelector('[data-param-id="robust"]')).not.toBeNull();
    expect(document.querySelector('[data-param-id="ddof"]')).toBeNull();
  });

  it("opens More settings when one of them has an error, and asks for no preview", async () => {
    usePipeline.getState().setParam("nd_sg", "polyorder", 9);
    await show("nd_sg");
    expect(document.querySelector('[data-param-id="polyorder"]')).not.toBeNull();
    expect(sent).toHaveLength(0);
    expect(screen.getByText("Correct the marked setting to see a preview.")).toBeTruthy();
  });

  it("has docs, size, window and close buttons", async () => {
    const onPopOut = vi.fn();
    await show("nd_sg", { onPopOut });
    fireEvent.click(screen.getByRole("button", { name: "Help for this node" }));
    expect(onOpenDocs).toHaveBeenCalledExactlyOnceWith("preprocess.savgol");
    expect(panel()?.dataset["expanded"]).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Make the panel larger" }));
    expect(panel()?.dataset["expanded"]).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Open in a separate window" }));
    expect(onPopOut).toHaveBeenCalledExactlyOnceWith("nd_sg");
    act(() => {
      usePanel.getState().setPoppedOut(true);
    });
    expect(panel()).toBeNull();
    act(() => {
      usePanel.getState().setPoppedOut(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "Close the panel" }));
    expect(panel()).toBeNull();
  });

  it("has one Reset settings button that resets every changed setting in one undo step", async () => {
    usePipeline.getState().setParam("nd_sg", "window", 21);
    usePipeline.getState().setParam("nd_sg", "edge", 11);
    usePipeline.temporal.getState().clear();
    await show("nd_sg");
    const resets = screen.getAllByRole("button", { name: "Reset settings" });
    expect(resets).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Reset .* default/ })).toBeNull();
    const reset = resets[0] as HTMLButtonElement;
    expect(reset.disabled).toBe(false);
    fireEvent.click(reset);
    expect(stored("nd_sg")).toEqual({});
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    usePipeline.temporal.getState().undo();
    expect(stored("nd_sg")).toEqual({ window: 21, edge: 11 });
  });

  it("disables Reset settings when every setting is at its default", async () => {
    await show("nd_pls");
    const reset = screen.getByRole<HTMLButtonElement>("button", { name: "Reset settings" });
    expect(reset.disabled).toBe(true);
  });

  it("goes between the settings and the result in one step in a small window", async () => {
    const button = (name: string) => screen.queryByRole("button", { name });
    await show("nd_pls");
    expect(panel()?.dataset["view"]).toBe("settings");
    fireEvent.click(button("Last result") as HTMLElement);
    expect(panel()?.dataset["view"]).toBe("result");
    fireEvent.click(button("Settings") as HTMLElement);
    expect(panel()?.dataset["view"]).toBe("settings");
    act(() => {
      usePanel.getState().followNode("nd_sg");
    });
    expect(button("Last result")).toBeNull();
    expect(button("Live preview")).not.toBeNull();
  });

  it("goes on to the numbers of a validation while the fold map above them loads", async () => {
    let grow: () => void = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(report: () => void) {
          grow = report;
        }
        observe() {}
        unobserve() {}
        disconnect() {
          grow = () => undefined;
        }
      },
    );
    let map = 0; // height of what stands above the numbers, px
    const body = () => panel()?.querySelector("header ~ div") as HTMLElement;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const numbers = this.querySelector(":scope > [data-testid=run-output]") !== null;
      return new DOMRect(0, numbers ? map - body().scrollTop : 0, 100, 100);
    });
    usePipeline.setState((s) => ({
      nodes: [...s.nodes, node("nd_val", "validate.validation")],
      edges: [...s.edges, { id: "e_val", source: "nd_pls", target: "nd_val" }],
    }));
    await show("nd_pls");
    fireEvent.click(screen.getByRole("button", { name: "Last result" }));
    act(() => {
      usePanel.getState().followNode("nd_val");
    });
    await tick();
    map = 300;
    grow();
    expect(body().scrollTop).toBe(300 - 12);
    // Once the user scrolls or presses something, the panel stays where they are.
    fireEvent.wheel(body());
    map = 500;
    grow();
    expect(body().scrollTop).toBe(300 - 12);
    vi.restoreAllMocks();
  });

  it("takes the focus on opening and gives it back on Esc", async () => {
    await show("nd_sg");
    expect(document.activeElement).toBe(panel());
    fireEvent.keyDown(panel() as HTMLElement, { key: "Escape" });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(screen.getByText("canvas"));
    expect(last().signal.aborted).toBe(true);
  });

  it("leaves Esc to an open menu, to the IME and to a field being typed in", async () => {
    await show("nd_sg");
    const taken = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    taken.preventDefault();
    fireEvent(document.body, taken);
    fireEvent.keyDown(document.body, { key: "Escape", isComposing: true });
    fireEvent.click(screen.getByTitle("Click to type a value"));
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "2" } });
    fireEvent.keyDown(field, { key: "Escape" });
    expect(panel()).not.toBeNull();
    fireEvent.keyDown(panel() as HTMLElement, { key: "Escape" });
    expect(panel()).toBeNull();
  });

  it("follows the clicked block without taking the focus or showing the old preview", async () => {
    await show("nd_sg");
    await last().answer();
    screen.getByText("canvas").focus();
    act(() => {
      usePanel.getState().followNode("nd_snv");
    });
    await tick();
    await tick();
    expect(last().url).toContain("/nodes/nd_snv/preview");
    expect(screen.queryByTestId("live-preview")).toBeNull();
    expect(document.activeElement).toBe(screen.getByText("canvas"));
  });

  it("asks for data first when nothing is connected", async () => {
    usePipeline.setState({ edges: [] });
    await show("nd_sg");
    expect(screen.getByText("Connect data first. The preview then appears here.")).toBeTruthy();
    expect(sent).toHaveLength(0);
  });

  it("does not ask for data in a block that gets them inside a group", async () => {
    usePipeline.setState({
      edges: [{ id: "e_snv", source: "nd_data", target: "nd_snv" }],
      execGroups: [{ group_id: "g1", kind: "all_of", members: ["nd_snv", "nd_sg"] }] as never,
    });
    await show("nd_sg");
    expect(screen.queryByText(/Connect data first/)).toBeNull();
    expect(screen.getByTestId("run-output")).toBeTruthy();
    expect(sent).toHaveLength(0);
    usePipeline.setState({ execGroups: [] });
  });

  it("names the setting to choose first, without calling it an error", async () => {
    datasets = [dataset("ds_1", ["c0"])];
    usePipeline.getState().setParam("nd_data", "dataset_id", "ds_1");
    usePipeline.getState().setParam("nd_tc", "target", "metadata");
    await show("nd_tc");
    expect(screen.getByText(/^Choose “.+” to see a preview\.$/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sent.filter((s) => s.url.endsWith("/nodes/nd_tc/preview"))).toHaveLength(0);
  });

  it("draws the preview with the viewer it is given", async () => {
    await show("nd_sg", { renderPreview: (p) => <output>{p.kind}</output> });
    await last().answer();
    expect(screen.getByText("spectra_before_after")).toBeTruthy();
  });

  it.each(["nd_pls", "nd_cv"])("has no live preview for %s, but the last result", async (id) => {
    await show(id);
    expect(screen.getByTestId("run-output")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Live preview" })).toBeNull();
    await tick(2000);
    expect(sent).toHaveLength(0);
  });
});

describe("the project's datasets", () => {
  it("are read the same way by the Data tab after the panel has cached them", async () => {
    datasets = [dataset("ds_1", ["c0"])];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = (tab: boolean) => (
      <QueryClientProvider client={client}>
        <BlockPanel onOpenDocs={onOpenDocs} />
        {tab && <DataTab />}
      </QueryClientProvider>
    );
    const { rerender } = render(page(false));
    act(() => {
      usePanel.getState().openPanel("nd_sg");
    });
    await tick();
    expect(client.getQueryCache().findAll({ queryKey: ["datasets"] })).toHaveLength(1);
    rerender(page(true));
    expect(screen.getByText("Data ds_1")).toBeTruthy(); // from the cache, at once
    expect(panel()).not.toBeNull();
  });

  const chips = () =>
    within(screen.getByRole("group", { name: "Columns" }))
      .getAllByRole("button")
      .map((b) => b.textContent);

  it("offers only the Y columns of the block's own dataset, and says when all are taken", async () => {
    datasets = [dataset("ds_1", ["c0", "c1"]), dataset("ds_2", ["other"])];
    usePipeline.getState().setParam("nd_data", "dataset_id", "ds_1");
    await show("nd_tc");
    await tick(10); // the datasets are read once the block is known
    expect(chips()).toEqual(["c0", "c1"]);
    expect(screen.getByText("All Y columns")).toBeTruthy();
    for (const name of ["c0", "c1"]) fireEvent.click(screen.getByRole("button", { name }));
    expect(stored("nd_tc")).toEqual({ columns: "c0, c1" });
    expect(screen.queryByText("All Y columns")).toBeNull();
  });

  it("offers only metadata columns for the metadata target", async () => {
    datasets = [dataset("ds_1", ["c0", "c1"])];
    usePipeline.getState().setParam("nd_data", "dataset_id", "ds_1");
    usePipeline.getState().setParam("nd_tc", "target", "metadata");
    await show("nd_tc");
    await tick(10); // the datasets are read once the block is known
    expect(chips()).toEqual(["Farm", "Moisture"]);
    expect(screen.queryByText("All Y columns")).toBeNull();
  });
});

describe("a Dataset block", () => {
  const axis = (min: number, max: number) => ({ unit: "nm", min, max, step: 2 });
  const corn = {
    ...dataset("ds_1", ["Octane"]),
    name: "Corn",
    outputs: [
      { port_id: "nir", name: "NIR", n_variables: 400, axis: axis(1100, 1898) },
      { port_id: "mir", name: "MIR", n_variables: 300, axis: axis(1900, 2498) },
    ],
  };

  it("has everything about its data in the settings, nothing folded away", async () => {
    datasets = [corn];
    usePipeline.getState().setParam("nd_data", "dataset_id", "ds_1");
    usePipeline.getState().setParam("nd_data", "output_ports", "nir,mir");
    await show("nd_data");
    await tick(10); // the list of datasets
    const settings = screen.getByRole("region", { name: "Settings" });
    const source = within(screen.getByTestId("dataset-source"));
    expect(source.getByText("Corn")).toBeTruthy();
    expect(source.getByText("60 samples with 700 variables")).toBeTruthy();
    expect(source.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "NIR [1100, 1898]",
      "MIR [1900, 2498]",
    ]);
    for (const id of ["dataset_id", "output_ports"]) {
      expect(settings.querySelector(`[data-param-id="${id}"]`), id).not.toBeNull();
    }
    expect(within(settings).getByRole("textbox", { name: "Note" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "More settings" })).toBeNull();
  });

  it("always has one button that changes the data source", async () => {
    datasets = [corn];
    await show("nd_data"); // with no dataset yet
    const button = () => screen.getByRole("button", { name: "Change data source…" });
    fireEvent.click(button());
    expect(useDataSourceChange.getState().nodeId).toBe("nd_data");
    // The picker has the button itself while its block is the selected one.
    act(() => {
      usePipeline.setState((s) => ({
        nodes: s.nodes.map((n) => ({ ...n, selected: n.id === "nd_data" })),
      }));
    });
    await tick();
    expect(button()).toBeTruthy();
    useDataSourceChange.setState({ nodeId: null });
  });
});

describe("opening the panel", () => {
  it.each(["data.interpolate", "stats.describe", "split.by_column"])(
    "of an untouched %s changes nothing: no undo step, nothing to save, nothing out of date",
    async (blockId) => {
      // One column to group by, so that there is one to offer: a class would be a second.
      datasets = [{ ...dataset("ds_1", ["c0"]), class_columns: [], metadata_columns: ["Farm"] }];
      usePipeline.getState().setParam("nd_data", "dataset_id", "ds_1");
      usePipeline.setState((s) => ({
        nodes: [...s.nodes, node("nd_x", blockId)],
        edges: [...s.edges, wire("nd_x")],
      }));
      usePipeline.temporal.getState().clear();
      useRun.setState({ nodes: { nd_x: { state: "done", warning: false, stored: true } } });
      const before = usePipeline.getState().nodes;
      await show("nd_x");
      await tick(10);
      const [offer] = screen.getAllByRole("button", { name: /^Use this: / });
      expect(usePipeline.getState().nodes).toBe(before);
      expect(usePipeline.temporal.getState().pastStates).toHaveLength(0);
      expect(useRun.getState().nodes["nd_x"]?.state).toBe("done");
      // Taking the offer is an edit like any other.
      fireEvent.click(offer as HTMLElement);
      expect(Object.keys(stored("nd_x"))).toHaveLength(1);
      expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    },
  );

  it("offers as many points as the data have, not as many as the preview draws", async () => {
    datasets = [dataset("ds_1", ["c0"])];
    usePipeline.getState().setParam("nd_data", "dataset_id", "ds_1");
    usePipeline.setState((s) => ({
      nodes: [...s.nodes, node("nd_x", "data.interpolate")],
      edges: [...s.edges, wire("nd_x")],
    }));
    await show("nd_x");
    await tick(10);
    const thin = Array.from({ length: 400 }, (_, i) => 1100 + 3.5 * i);
    await last().answer({ axis: thin, before: [thin], after: [thin] });
    expect(screen.getByRole("button", { name: "Use this: 700" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use this: 400" })).toBeNull();
  });
});

describe("a Validation block", () => {
  const validation = () => {
    datasets = [{ ...dataset("ds_1", ["c0"]), has_groups: true, n_groups: 12 }];
    usePipeline.getState().setParam("nd_data", "dataset_id", "ds_1");
    usePipeline.setState((s) => ({
      nodes: [...s.nodes, node("nd_val", "validate.validation")],
      edges: [
        ...s.edges,
        {
          id: "e_v",
          source: "nd_pls",
          sourceHandle: "model",
          target: "nd_val",
          targetHandle: "model",
        },
      ],
    }));
  };

  it("offers the group columns of the data before the model has run", async () => {
    validation();
    usePipeline.getState().setTests("nd_val", [{ id: "t1", type: "group_kfold" }]);
    await show("nd_val");
    await tick(10);
    await tick();
    const columns = within(
      document.querySelector<HTMLElement>('[data-param-id="group_column"]') as HTMLElement,
    );
    fireEvent.click(columns.getByRole("button", { name: "Farm" }));
    fireEvent.click(columns.getByRole("button", { name: "Replicate" }));
    const [test] = (usePipeline.getState().nodes.find((n) => n.id === "nd_val")?.data.tests ??
      []) as { params?: object }[];
    expect(test?.params).toEqual({ group_column: "Farm, __replicate__" });
    // The names are here, so nothing has to run first.
    expect(screen.queryByText(/Run the blocks before this one/)).toBeNull();
  });

  it("draws a test set by the groups of a column, with a random seed of its own", async () => {
    validation();
    usePipeline.getState().setTests("nd_val", [{ id: "t1", type: "test_set" }]);
    await show("nd_val");
    await tick(10);
    const split = () => {
      const [test] = usePipeline.getState().nodes.find((n) => n.id === "nd_val")?.data.tests ?? [];
      return (test?.["params"] as { split: { block_id: string; params: object } }).split;
    };
    const choose = async (label: string, value: string) => {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      await tick();
      await tick();
    };
    await choose("Test set", "by_group");
    expect(split()).toEqual({
      block_id: "split.by_group",
      params: { test_fraction: 0.25, select_by: "fraction" },
    });
    await choose("Group column", "Farm");
    fireEvent.click(screen.getByRole("button", { name: "More settings" }));
    const seed = () => document.querySelector('[data-param-id="seed"] input') as HTMLInputElement;
    fireEvent.change(seed(), { target: { value: "7" } });
    fireEvent.blur(seed());
    expect(split().params).toEqual({
      test_fraction: 0.25,
      select_by: "fraction",
      group_by: "metadata",
      group_column: "Farm",
      seed: 7,
    });
    await choose("Group column", ""); // the replicates again; the seed stays
    expect(split().params).toEqual({ test_fraction: 0.25, select_by: "fraction", seed: 7 });
    await choose("Test set", "kennard_stone");
    expect(seed()).toBeNull();
  });

  it("keeps the classes as the groups of a test set when only its share changes", async () => {
    validation();
    const split = (params: object) => ({ split: { block_id: "split.by_group", params } });
    const own = { group_by: "classes", select_by: "fraction", test_fraction: 0.25 };
    usePipeline.getState().setTests("nd_val", [{ id: "t1", type: "test_set", params: split(own) }]);
    await show("nd_val");
    fireEvent.click(screen.getByRole("button", { name: "25%" }));
    const share = screen.getByRole<HTMLInputElement>("textbox");
    fireEvent.change(share, { target: { value: "30" } });
    fireEvent.blur(share);
    const [test] = usePipeline.getState().nodes.find((n) => n.id === "nd_val")?.data.tests ?? [];
    expect(test?.["params"]).toEqual(split({ ...own, test_fraction: 0.3 }));
  });

  it("resets the edited test's changed settings in the same undo step", async () => {
    validation();
    usePipeline
      .getState()
      .setTests("nd_val", [{ id: "t1", type: "kfold", params: { k: 8, seed: 12 } }]);
    usePipeline.temporal.getState().clear();
    await show("nd_val");
    await tick(10);
    const reset = screen.getByRole<HTMLButtonElement>("button", { name: "Reset settings" });
    expect(reset.disabled).toBe(false);
    fireEvent.click(reset);
    const tests = () =>
      (usePipeline.getState().nodes.find((n) => n.id === "nd_val")?.data.tests ?? []) as {
        params?: object;
      }[];
    expect(tests()[0]?.params).toEqual({});
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
    usePipeline.temporal.getState().undo();
    expect(tests()[0]?.params).toEqual({ k: 8, seed: 12 });
  });

  it("says how much there is to calculate, as a model does", async () => {
    const limits = {
      ...{ fits_limit: 1000, values_limit: 100_000_000, memory_bytes: 1, free_memory: 1 },
      wait_reason: null,
    };
    validation();
    useProject.setState({
      checked: {
        leakageSafe: true,
        staleNodes: [],
        issues: [],
        limits: {
          nd_val: { ...limits, fits: 6, values: 252_000 },
          nd_pls: { ...limits, fits: 1, values: 42_000 },
        },
      },
    });
    await show("nd_val");
    expect(screen.getByTestId("job-size").textContent).toMatch(/^6 fits .* up to 999 rounds/);
    act(() => {
      usePanel.getState().followNode("nd_pls");
    });
    await tick();
    expect(screen.getByTestId("job-size").textContent).toMatch(/^1 fit in total42,000 values/);
  });
});

describe("what the Inspector dock had", () => {
  it("keeps a note on the block, and says why its run failed", async () => {
    useRun.setState({ nodes: { nd_pls: { state: "error", warning: false, stored: false } } });
    await show("nd_pls");
    expect(screen.getByRole("alert").textContent).toContain("unexpected error");
    fireEvent.click(screen.getByRole("button", { name: "More settings" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "ok" } });
    expect(usePipeline.getState().nodes.find((n) => n.id === "nd_pls")?.data.notes).toBe("ok");
  });

  it("saves the model of a model block once it has one, but not from a window of its own", async () => {
    await show("nd_pls");
    expect(screen.queryByRole("button", { name: "Save model" })).toBeNull();
    cleanup();
    useRun.setState({ nodes: { nd_pls: { state: "done", warning: false, stored: true } } });
    await show("nd_pls");
    expect(screen.getByRole("button", { name: "Save model" })).toBeTruthy();
    cleanup();
    await show("nd_pls", { windowed: true });
    expect(screen.queryByRole("button", { name: "Save model" })).toBeNull();
  });

  it("pins a setting of a grouped block to its group", async () => {
    usePipeline.setState({
      groups: [{ group_id: "grp_1", label: "G", node_ids: ["nd_snv", "nd_sg"] }] as never,
    });
    await show("nd_snv");
    fireEvent.click(screen.getByRole("button", { name: /^Show .* on the group$/ }));
    expect(usePipeline.getState().groups[0]?.promoted_params).toEqual([
      expect.objectContaining({ node_id: "nd_snv", param: "robust" }),
    ]);
  });
});

describe("in a window of its own", () => {
  it("fills it, leaves closing to the window, and saves through the main one", async () => {
    const prepare = vi.fn(() => Promise.resolve());
    await show("nd_sg", { windowed: true, prepare });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("region", { name: "Savitzky–Golay" }).className).toContain("h-full");
    expect(document.querySelector(".shadow-float")).toBeNull(); // the window has a frame
    for (const name of ["Make the panel larger", "Close the panel"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(usePanel.getState().open).toBe(true);
    expect(prepare).toHaveBeenCalledOnce();
    expect(flush).not.toHaveBeenCalled();
  });
});

describe("live preview rules", () => {
  it("uses 20 spectra while dragging, all on release, and saves only then", async () => {
    await show("nd_sg");
    await last().answer();
    await drag(21);
    expect(last().body).toMatchObject({ params: { window: 21 }, max_rows: 20 });
    expect(stored("nd_sg")).toEqual({});
    await last().answer();
    const sampled = () => screen.getByRole("region", { name: "Live preview" }).dataset["sampled"];
    expect(sampled()).toBe("true");
    await release();
    expect(last().body).toMatchObject({ params: { window: 21 }, max_rows: null });
    expect(stored("nd_sg")).toEqual({ window: 21 });
    await last().answer();
    expect(sampled()).toBe("false");
    expect(sent).toHaveLength(3);
    expect(flush).toHaveBeenCalledOnce();
  });

  it("asks for nothing while a setting that has no preview moves", async () => {
    await show("nd_sg");
    await last().answer();
    fireEvent.click(screen.getByRole("button", { name: "More settings" }));
    const edge = document.querySelector('[data-param-id="edge"] input[type="range"]');
    fireEvent.change(edge as Element, { target: { value: "21" } });
    await tick();
    expect(sent).toHaveLength(1);
    fireEvent.pointerUp(edge as Element);
    expect(stored("nd_sg")).toEqual({ edge: 21 });
  });

  it("has one request on its way at most, and then sends only the newest values", async () => {
    await show("nd_sg");
    await last().answer();
    const after = () => document.querySelector('path[data-series="after"]')?.getAttribute("d");
    for (const value of [21, 23, 25, 27]) await drag(value);
    await release();
    expect(sent).toHaveLength(2);
    expect(last().body).toMatchObject({ params: { window: 21 }, max_rows: 20 });
    expect(last().signal.aborted).toBe(false);
    await last().answer({ after: [[0, 1, null]] }); // shown meanwhile: newer than what was there
    expect(after()?.match(/L/g)).toHaveLength(1);
    expect(sent).toHaveLength(3);
    expect(last().body).toMatchObject({ params: { window: 27 }, max_rows: null });
    await last().answer();
    expect(after()?.match(/L/g)).toHaveLength(2);
    expect(sent).toHaveLength(3);
    expect(flush).toHaveBeenCalledOnce();
  });

  it("sends the newest values also after a request that failed, without its error", async () => {
    await show("nd_sg");
    await last().answer();
    await drag(21);
    await drag(23);
    await last().refuse(500);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(last().body).toMatchObject({ params: { window: 23 } });
    expect(sent).toHaveLength(3);
    await drag(21); // and it may be asked for again
    await last().answer();
    expect(last().body).toMatchObject({ params: { window: 21 } });
    expect(sent).toHaveLength(4);
  });

  it("does not wait for the answer of the block before", async () => {
    await show("nd_sg");
    act(() => {
      usePanel.getState().followNode("nd_snv");
    });
    await tick();
    await tick();
    expect(sent.map((s) => s.signal.aborted)).toEqual([true, false]);
    expect(last().url).toContain("/nodes/nd_snv/preview");
  });

  it("holds the last preview for 1,000 ms, then pales it until the new one is here", async () => {
    await show("nd_sg");
    await last().answer();
    await drag(21);
    await tick(600);
    await drag(23); // the count goes on: the picture is still the old one
    await tick(399);
    expect(stale()).toBe("false");
    await tick(1);
    expect(stale()).toBe("true");
    await last().answer(); // for 21: newer than what was there
    expect(stale()).toBe("false");
    await last().answer(); // for 23
    await drag(25); // and starts again
    await tick(999);
    expect(stale()).toBe("false");
  });

  it("calculates nothing when the slider comes back to where it was", async () => {
    await show("nd_sg");
    await last().answer();
    await drag(21);
    await drag(15);
    await release();
    expect(sent).toHaveLength(2);
    expect(stale()).toBe("false");
    expect(stored("nd_sg")).toEqual({}); // nothing changed, so nothing to undo or run
  });

  const run = (state: "running" | "done", runId: string) => {
    act(() => {
      useRun.setState({
        nodes: { nd_sg: { state, warning: false, stored: true } },
        hud: { ...EMPTY_HUD, kind: state, runId },
      });
    });
  };

  it("shows the run's output when a run finished with these settings first", async () => {
    await show("nd_sg");
    await last().answer();
    await drag(21);
    await release();
    const before = sent.length;
    run("running", "run_1");
    run("done", "run_1");
    await tick();
    expect(last().signal.aborted).toBe(true);
    expect(sent).toHaveLength(before);
    expect(screen.getByTestId("run-output")).toBeTruthy();
  });

  it("does not take the output of a run that began before the change", async () => {
    await show("nd_sg");
    await last().answer();
    run("running", "run_1");
    await drag(21);
    await release();
    run("done", "run_1");
    await tick();
    expect(screen.queryByTestId("run-output")).toBeNull();
    expect(last().signal.aborted).toBe(false);
  });

  it("asks again when the input changes", async () => {
    await show("nd_sg");
    await last().answer();
    act(() => {
      usePipeline.getState().setParam("nd_data", "dataset_id", "ds_2");
    });
    await tick();
    expect(sent).toHaveLength(2);
    expect(flush).toHaveBeenCalledTimes(2);
  });

  it("says why there is no preview and keeps the last one", async () => {
    await show("nd_sg");
    await last().answer();
    await drag(21);
    await last().refuse(500);
    expect(screen.getByRole("alert").textContent).toContain("Try again");
    expect(screen.getByTestId("live-preview")).toBeTruthy();
    await tick(1000);
    expect(stale()).toBe("true");
    expect(sent).toHaveLength(2); // no retry until something changes
  });

  const TUNING = "Preview unavailable — multiple settings are being tuned.";
  it.each([
    ["the block itself", "nd_sg"],
    ["a block before it", "nd_snv"],
  ])("says that %s is tuned, and comes back by itself when it is over", async (_, tunedId) => {
    usePipeline.setState((s) => ({
      edges: s.edges.map((e) => (e.target === "nd_sg" ? { ...e, source: "nd_snv" } : e)),
    }));
    const tune = (values: readonly (number | boolean)[] | null) => {
      act(() => {
        const [param, choices] =
          tunedId === "nd_sg" ? ["window", [5, 7]] : ["robust", [true, false]];
        usePipeline.getState().setTryParam(tunedId, param as string, values && (choices as never));
      });
    };
    await show("nd_sg");
    await last().refuse(422);
    expect(screen.getByRole("alert")).toBeTruthy();
    tune([]);
    await tick();
    expect(screen.getByText(TUNING).getAttribute("role")).toBe("status");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sent).toHaveLength(1);
    tune(null);
    await tick();
    expect(screen.queryByText(TUNING)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sent).toHaveLength(2);
    expect(flush).toHaveBeenCalledTimes(2); // the engine knew the pipeline as it was tuned
    await last().answer();
    expect(screen.getByTestId("live-preview")).toBeTruthy();
  });

  it("opens the live preview alone in its own window, and takes it back", async () => {
    const openPopout = vi.fn(() => Promise.resolve());
    const closePopout = vi.fn(() => Promise.resolve());
    Object.assign(window.vibechem ?? {}, { openPopout, closePopout });
    await show("nd_sg");
    await last().answer();
    fireEvent.click(
      within(screen.getByTestId("live-preview")).getByRole("button", { name: "Pop out" }),
    );
    await tick();
    expect(openPopout).toHaveBeenCalledWith("preview", { projectId: "prj_1", nodeId: "nd_sg" });
    expect(screen.queryByTestId("live-preview")).toBeNull();
    expect(range()).toBeTruthy(); // the settings stay here
    const before = sent.length;
    await drag(21);
    expect(sent).toHaveLength(before); // the other window asks
    expect(usePanel.getState().draft).toEqual({ nodeId: "nd_sg", paramId: "window", value: 21 });
    await release();
    expect(usePanel.getState().draft).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dock back" }));
    await tick();
    expect(closePopout).toHaveBeenCalledWith("preview");
    expect(screen.getByTestId("live-preview")).toBeTruthy();
  });

  it("covers exactly the blocks of DATA_MODEL.md §2.8", () => {
    const yes = ["preprocess.snv", "split.random", "stats.describe", "data.average", "data.select"];
    const no = ["model.pls", "validate.cv", "data.dataset", "explore.pca", "select.vip"];
    expect([...yes, "data.transform_columns"].every(hasLivePreview)).toBe(true);
    expect(no.some(hasLivePreview)).toBe(false);
  });
});

describe("macro-level grouped method tuning and panel resizing", () => {
  it("groups ticked methods in controller order with independent try.when sweeps and hides unticked ones", async () => {
    usePipeline.setState((s) => ({
      nodes: [...s.nodes, node("nd_bl", "preprocess.baseline")],
      edges: [...s.edges, wire("nd_bl")],
    }));
    await show("nd_bl");
    // Click + Tune on the baseline method controller (starts empty: 0 ticked).
    const methodRow = () => document.querySelector('[data-param-id="method"]') as HTMLElement;
    fireEvent.click(within(methodRow()).getByRole("button", { name: /^Tune: / }));
    await tick(20);
    expect(document.querySelector('[data-macro-groups="method"]')).toBeNull();

    // Tick airPLS, Rubber band, and AsLS out of order -> cards render in controller choice order!
    fireEvent.click(screen.getByRole("checkbox", { name: "airPLS" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Rubber band" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "AsLS" }));
    await tick(20);

    const groups = document.querySelector('[data-macro-groups="method"]');
    expect(groups).not.toBeNull();
    const branches = [...(groups?.querySelectorAll<HTMLElement>("[data-when-branch]") ?? [])].map(
      (el) => el.dataset["whenBranch"],
    );
    // Exact controller order: als -> airpls -> rubberband (polynomial & linear hidden!)
    expect(branches).toEqual(["method:als", "method:airpls", "method:rubberband"]);
    expect(document.querySelector('[data-param-id="poly_order"]')).toBeNull();

    // No-param method shows a compact 1-line card.
    const rubberCard = document.querySelector('[data-when-branch="method:rubberband"]');
    expect(rubberCard?.textContent).toContain("Rubber band");
    expect(rubberCard?.textContent).toContain("1 candidate");

    // Tune AsLS lam independently from airPLS lam.
    const alsCard = document.querySelector('[data-when-branch="method:als"]') as HTMLElement;
    const airCard = document.querySelector('[data-when-branch="method:airpls"]') as HTMLElement;
    const alsLamTune = within(alsCard).getAllByRole("button", {
      name: /^Tune: /,
    })[0] as HTMLElement;
    fireEvent.click(alsLamTune);
    await tick(20);
    const alsFrom = within(alsCard).getByRole("textbox", { name: "From" });
    const alsTo = within(alsCard).getByRole("textbox", { name: "To" });
    fireEvent.change(alsFrom, { target: { value: "1e4" } });
    fireEvent.blur(alsFrom);
    fireEvent.change(alsTo, { target: { value: "1e5" } });
    fireEvent.blur(alsTo);
    await tick(20);

    const airLamTune = within(airCard).getAllByRole("button", {
      name: /^Tune: /,
    })[0] as HTMLElement;
    fireEvent.click(airLamTune);
    await tick(20);
    const airFrom = within(airCard).getByRole("textbox", { name: "From" });
    const airTo = within(airCard).getByRole("textbox", { name: "To" });
    fireEvent.change(airFrom, { target: { value: "1e6" } });
    fireEvent.blur(airFrom);
    fireEvent.change(airTo, { target: { value: "1e8" } });
    fireEvent.blur(airTo);
    await tick(20);

    const tp = usePipeline.getState().nodes.find((n) => n.id === "nd_bl")?.data.tryParams;
    expect(tp).toEqual({
      method: ["als", "airpls", "rubberband"],
      when: {
        method: {
          als: { lam: [1e4, 1e5] },
          airpls: { lam: [1e6, 1e7, 1e8] },
        },
      },
    });
    expect(alsCard.textContent).toContain("2 candidates");
    expect(airCard.textContent).toContain("3 candidates");

    // Stopping the method keeps what the one in use tries; opening it again brings back the rest.
    const methodEditor = document.querySelector('[data-try-editor="method"]') as HTMLElement;
    fireEvent.click(within(methodEditor).getByRole("button", { name: "Use one value" }));
    await tick(20);
    expect(usePipeline.getState().nodes.find((n) => n.id === "nd_bl")?.data.tryParams).toEqual({
      lam: [1e4, 1e5],
    });
    fireEvent.click(within(methodRow()).getByRole("button", { name: /^Tune: / }));
    await tick(20);
    expect(usePipeline.getState().nodes.find((n) => n.id === "nd_bl")?.data.tryParams).toEqual({
      method: ["als", "airpls", "rubberband"],
      when: {
        method: {
          als: { lam: [1e4, 1e5] },
          airpls: { lam: [1e6, 1e7, 1e8] },
        },
      },
    });
  });

  describe("tuning a method", () => {
    const tried = () =>
      usePipeline.getState().nodes.find((n) => n.id === "nd_bl")?.data.tryParams as unknown;
    const box = (name: string) => screen.getByRole("checkbox", { name });
    const row = () => document.querySelector('[data-param-id="method"]') as HTMLElement;
    const open = async (data: object = {}) => {
      const block = node("nd_bl", "preprocess.baseline");
      usePipeline.setState((s) => ({
        nodes: [...s.nodes, { ...block, data: { ...block.data, ...data } }],
        edges: [...s.edges, wire("nd_bl")],
      }));
      await show("nd_bl");
    };
    const LAM = { lam: [1e4, 1e5] };

    it("keeps the values of a method that is unticked by mistake", async () => {
      await open({ tryParams: { method: ["als", "airpls"], when: { method: { als: LAM } } } });
      fireEvent.click(box("airPLS"));
      await tick(20);
      // One method left: its own values are still tried, and for that method.
      expect(tried()).toEqual({ method: ["als"], when: { method: { als: LAM } } });
      fireEvent.click(box("AsLS"));
      await tick(20);
      expect(tried()).toBeUndefined();
      fireEvent.click(box("AsLS"));
      fireEvent.click(box("airPLS"));
      await tick(20);
      expect(tried()).toEqual({ method: ["als", "airpls"], when: { method: { als: LAM } } });
    });

    it("takes along what the method in use already tried, and gives it back", async () => {
      await open({ params: { method: "als" }, tryParams: LAM });
      fireEvent.click(within(row()).getByRole("button", { name: /^Tune: / }));
      await tick(20);
      expect(tried()).toBeUndefined(); // nothing is ticked, so nothing is tried out of sight
      fireEvent.click(box("AsLS"));
      fireEvent.click(box("airPLS"));
      await tick(20);
      expect(tried()).toEqual({ method: ["als", "airpls"], when: { method: { als: LAM } } });
      const editor = document.querySelector('[data-try-editor="method"]') as HTMLElement;
      fireEvent.click(within(editor).getByRole("button", { name: "Use one value" }));
      await tick(20);
      expect(tried()).toEqual(LAM);
    });

    it("shows values shared by all methods in each of them, and splits them on a change", async () => {
      await open({ tryParams: { method: ["als", "airpls"], ...LAM } });
      const card = (name: string) =>
        document.querySelector(`[data-when-branch="method:${name}"]`) as HTMLElement;
      expect(card("als").textContent).toContain("2 candidates");
      expect(card("airpls").textContent).toContain("2 candidates");
      fireEvent.click(within(card("als")).getByRole("button", { name: "Use one value" }));
      await tick(20);
      expect(tried()).toEqual({ method: ["als", "airpls"], when: { method: { airpls: LAM } } });
    });
  });

  it("resizes the floating panel via edge/corner handles and adjusts the vertical split bar", async () => {
    await show("nd_sg");
    const card = panel() as HTMLElement;
    for (const edge of ["top", "left", "right", "top-left", "top-right"]) {
      expect(card.querySelector(`[data-resize-handle="${edge}"]`)).not.toBeNull();
    }
    const topHandle = card.querySelector('[data-resize-handle="top"]') as HTMLElement;
    topHandle.setPointerCapture = vi.fn();
    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({
      width: 800,
      height: 400,
      left: 100,
      top: 200,
      right: 900,
      bottom: 600,
      x: 100,
      y: 200,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(topHandle, { button: 0, pointerId: 1, clientX: 500, clientY: 200 });
    fireEvent.pointerMove(topHandle, { pointerId: 1, clientX: 500, clientY: 120 });
    // Direct DOM update during drag, no store commit until release.
    expect(card.style.height).toBe("480px");
    expect(usePanel.getState().customSize).toBeNull();
    fireEvent.pointerUp(topHandle, { pointerId: 1 });
    expect(usePanel.getState().customSize).toEqual({ widthPx: 800, heightPx: 480 });

    // Expand temporarily fills the canvas without forgetting the dragged size; Shrink restores it.
    fireEvent.click(screen.getByRole("button", { name: "Make the panel larger" }));
    expect(usePanel.getState().expanded).toBe(true);
    expect(usePanel.getState().customSize).toEqual({ widthPx: 800, heightPx: 480 });
    expect(card.style.width).toBe("");
    expect(card.style.height).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Make the panel smaller" }));
    expect(usePanel.getState().expanded).toBe(false);
    expect(usePanel.getState().customSize).toEqual({ widthPx: 800, heightPx: 480 });
    expect(card.style.width).toBe("800px");
    expect(card.style.height).toBe("480px");

    // Double-clicking a resize handle resets customSize cleanly.
    fireEvent.doubleClick(topHandle);
    expect(usePanel.getState().customSize).toBeNull();

    // A click alone sets no size, and a side leaves the height to the content of each node.
    const side = card.querySelector('[data-resize-handle="right"]') as HTMLElement;
    fireEvent.pointerDown(side, { button: 0, pointerId: 1, clientX: 900, clientY: 300 });
    fireEvent.pointerUp(side, { pointerId: 1 });
    expect(usePanel.getState().customSize).toBeNull();
    fireEvent.pointerDown(side, { button: 0, pointerId: 1, clientX: 900, clientY: 300 });
    fireEvent.pointerMove(side, { pointerId: 1, clientX: 880, clientY: 300 });
    fireEvent.pointerUp(side, { pointerId: 1 });
    expect(usePanel.getState().customSize).toEqual({ widthPx: 760, heightPx: null });

    // Vertical split handle supports keyboard resize & double-click reset.
    const split = screen.getByTestId("panel-split-handle");
    fireEvent.keyDown(split, { key: "ArrowRight" });
    expect(usePanel.getState().splitRatio).toBeCloseTo(5 / 12 + 0.05, 5);
    fireEvent.doubleClick(split);
    expect(usePanel.getState().splitRatio).toBeNull();
  });
});
