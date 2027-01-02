// SPDX-License-Identifier: GPL-3.0-or-later
// The Results tab's Compare models view: live rows of a canvas, its actions and its guards.
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { tableToIPC, tableFromArrays } from "apache-arrow";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePipeline } from "@/state/pipeline";
import { useExecution } from "@/state/execution";
import { useProject } from "@/state/project";
import { EMPTY_HUD, useRun } from "@/state/run";

import { type ModelRow, modelRow } from "./compareModels";
import { CompareModelsView, type CompareModelsViewProps } from "./CompareModelsView";
import { ResultsTab } from "./ResultsTab";

const engine = vi.hoisted(() => ({ request: vi.fn(), requestArrow: vi.fn() }));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: engine.request,
  requestArrow: engine.requestArrow,
}));

const node = (id: string, blockId: string) => ({
  id,
  type: "library" as const,
  position: { x: 0, y: 0 },
  data: { blockId },
});
const edge = (source: string, target: string, targetHandle: string) => ({
  id: `${source}-${target}-${targetHandle}`,
  source,
  sourceHandle: targetHandle,
  target,
  targetHandle,
});

const output = (port_id: string, result_key: string, summary: object) => ({
  port_id,
  port_type: port_id === "table" ? "Table" : "Results",
  result_key,
  summary,
});
const cvSummary = (rmsecv: number) => ({
  kind: "cv",
  leakage_safe: true,
  y_unit: "%",
  metrics: { rmsecv, r2cv: 0.9, n_lv: 3 },
});
const arrow = (columns: Parameters<typeof tableFromArrays>[0]) =>
  tableToIPC(tableFromArrays(columns));

function answer() {
  engine.request.mockImplementation(
    (_c: unknown, _m: unknown, _route: string, options: { path: { node_id: string } }) => {
      const id = options.path.node_id;
      const outputs =
        id === "cmp"
          ? [output("table", "res_cmp", { shape: [1, 3], columns: [] })]
          : [output("results", `res_${id}`, cvSummary(id === "cv1" ? 1.25 : 1.5))];
      return Promise.resolve({ outputs });
    },
  );
  engine.requestArrow.mockImplementation(
    (_c: unknown, _m: unknown, _route: string, options: { path: { result_key: string } }) =>
      Promise.resolve(
        options.path.result_key === "res_cmp"
          ? arrow({
              model_a: ["model_1"],
              model_b: ["model_2"],
              voet_p_adj: Float64Array.from([0.4]),
            })
          : arrow({
              sample_id: ["a", "b"],
              fold: Int32Array.from([0, 1]),
              repeat: Int32Array.from([0, 0]),
              y_true_fat: Float64Array.from([1, 2]),
              y_pred_fat: Float64Array.from([2, 2]),
            }),
      ),
  );
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ResultsTab />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Compare models" }));
}

const done = (...ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, { state: "done", warning: false, stored: true }]));

beforeEach(() => {
  engine.request.mockReset();
  engine.requestArrow.mockReset();
  answer();
  useProject.setState({ project: { project_id: "prj" } as never, checked: null });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete window.vibechem;
  usePipeline.setState({ meta: null, nodes: [], edges: [], groups: [], next: 1 });
  useProject.setState({ project: null, checked: null });
  useRun.setState({ nodes: {}, hud: EMPTY_HUD });
});

const twoCv = () => {
  usePipeline.setState({
    meta: { pipeline_id: "ppl" } as never,
    next: 20,
    nodes: [
      node("pls", "model.pls"),
      node("pcr", "model.pcr"),
      node("folds", "validate.kfold"),
      node("cv1", "validate.cv"),
      node("cv2", "validate.cv"),
      node("cmp", "validate.compare"),
    ],
    edges: [
      edge("pls", "cv1", "model"),
      edge("pcr", "cv2", "model"),
      edge("folds", "cv1", "folds"),
      edge("folds", "cv2", "folds"),
      edge("cv1", "cmp", "results"),
      edge("cv2", "cmp", "results"),
    ],
  });
  useRun.setState({ nodes: done("cv1", "cv2", "cmp") as never });
};

describe("Compare models, live", () => {
  it("ranks the models of one set of folds with the comparison block's p-value", async () => {
    twoCv();
    show();
    expect(
      await screen.findByText(
        "Partial least squares (PLS) has the lowest error, but the others may be just as good.",
      ),
    ).toBeTruthy();
    const [, best, other] = screen.getAllByRole("row");
    expect(within(best as HTMLElement).getByText("1.250")).toBeTruthy();
    expect(within(other as HTMLElement).getByText("1.500")).toBeTruthy();
    expect(within(other as HTMLElement).getByText("0.400")).toBeTruthy();
    expect(screen.queryByText(/different folds/)).toBeNull();
    // Both folds of each model, and its total.
    expect(screen.getAllByRole("img", { name: /^2 fold errors/ })).toHaveLength(2);
  });

  it("shows the plot, more columns, hiding a row and the repeat guard", async () => {
    twoCv();
    show();
    await screen.findByText(
      "Partial least squares (PLS) has the lowest error, but the others may be just as good.",
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "Plot Partial least squares (PLS)" }));
    expect(screen.getByText("Predicted against measured")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "LVs or components" }));
    expect(screen.getByRole("button", { name: "LVs or components" })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Hide Principal component regression (PCR)" }),
    );
    expect(screen.getAllByRole("row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Show hidden (1)" }));
    expect(screen.getAllByRole("row")).toHaveLength(3);
    // k-fold blocks are converted to Repeated k-fold so the folds can be repeated from here.
    const repeatBtn = screen.getByRole<HTMLButtonElement>("button", {
      name: "Repeat the folds 10 times",
    });
    expect(repeatBtn.disabled).toBe(false);
    expect(repeatBtn.title).toContain("more reliable");
  });

  it("converts a k-fold block behind CV to Repeated k-fold when repeating", async () => {
    twoCv();
    useExecution.setState({ autoRun: false });
    show();
    await screen.findByText(
      "Partial least squares (PLS) has the lowest error, but the others may be just as good.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Repeat the folds 10 times" }));
    const folds = usePipeline.getState().nodes.find((n) => n.id === "folds");
    expect(folds?.data.blockId).toBe("validate.repeated_kfold");
    expect(folds?.data.params).toMatchObject({ repeats: 10 });
    expect(folds?.data.blockVersion).toBeUndefined();
    useExecution.setState({ autoRun: true });
  });

  it("copies and exports the rows on screen with the same trailing zeros", async () => {
    twoCv();
    show();
    await screen.findByText(
      "Partial least squares (PLS) has the lowest error, but the others may be just as good.",
    );
    let copied = "";
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: () => {
        const event = new Event("copy");
        Object.defineProperty(event, "clipboardData", {
          value: { setData: (_type: string, text: string) => (copied = text) },
        });
        document.dispatchEvent(event);
        return true;
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy table" }));
    expect(copied.split("\n")).toHaveLength(3);
    expect(copied).toContain("\t1.250\t");
    expect(copied).toContain("\t1.500\t0.400");
    const url = vi.fn(() => "blob:x");
    Object.assign(URL, { createObjectURL: url, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Save as CSV" }));
    expect(click).toHaveBeenCalled();
    expect(url).toHaveBeenCalled();
  });

  // The save dialog of the app only names a file: this page cannot write to it.
  it("writes the CSV in the app too, not only without it", async () => {
    twoCv();
    show();
    await screen.findByText(
      "Partial least squares (PLS) has the lowest error, but the others may be just as good.",
    );
    const saveFile = vi.fn().mockResolvedValue("C:/out/model_comparison.csv");
    window.vibechem = { saveFile } as never;
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Save as CSV" }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("does not rank across Validation blocks, and wires the models into one", async () => {
    usePipeline.setState({
      meta: { pipeline_id: "ppl" } as never,
      next: 20,
      nodes: [
        node("pls", "model.pls"),
        node("pcr", "model.pcr"),
        node("val1", "validate.validation"),
        node("val2", "validate.validation"),
      ],
      edges: [edge("pls", "val1", "model"), edge("pcr", "val2", "model")],
    });
    useRun.setState({ nodes: done("val1", "val2") as never });
    show();
    expect(screen.getByText(/different folds/)).toBeTruthy();
    const first = await screen.findByRole("button", { name: "Validation 1" });
    expect(screen.getByRole("button", { name: "Validation 2" })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getAllByRole("table")).toHaveLength(1);
    });
    expect(screen.getByRole("button", { name: "Partial least squares (PLS)" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Validation 2" }));
    await waitFor(() => {
      expect(first.getAttribute("aria-pressed")).toBe("false");
      expect(
        screen.getByRole("button", { name: "Principal component regression (PCR)" }),
      ).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect all to one Validation node" }));
    const into = usePipeline.getState().edges.filter((e) => e.target === "val1");
    expect(into.map((e) => e.source)).toEqual(["pls", "pcr"]);
  });

  it("does not put a model's name on the numbers of a several-model Validation block", async () => {
    usePipeline.setState({
      meta: { pipeline_id: "ppl" } as never,
      nodes: [
        node("pls", "model.pls"),
        node("pcr", "model.pcr"),
        node("val", "validate.validation"),
      ],
      edges: [edge("pls", "val", "model"), edge("pcr", "val", "model")],
    });
    useRun.setState({ nodes: done("val") as never });
    show();
    const shown = await screen.findByRole("button", { name: "First model that ran" });
    expect(screen.getByText(/one model only/)).toBeTruthy();
    expect(within(shown.closest("tr") as HTMLElement).getByText("1.500")).toBeTruthy();
    const pls = screen
      .getByRole("button", { name: "Partial least squares (PLS)" })
      .closest("tr") as HTMLElement;
    expect(within(pls).queryByText("1.500")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Repeat the folds 10 times" }));
    const tests = usePipeline.getState().nodes.find((n) => n.id === "val")?.data.params?.["tests"];
    expect(tests).toContain("repeated_kfold");
  });

  it("shows every model of one Validation block with its own numbers", async () => {
    usePipeline.setState({
      meta: { pipeline_id: "ppl" } as never,
      nodes: [
        node("pls", "model.pls"),
        node("pcr", "model.pcr"),
        node("val", "validate.validation"),
      ],
      edges: [edge("pls", "val", "model"), edge("pcr", "val", "model")],
    });
    const row = (node_id: string, rmsecv: number, p_value: number | null) => ({
      node_id,
      status: "succeeded",
      task_type: "regression",
      y_columns: ["fat"],
      upstream_steps: [],
      n_combinations: 1,
      fold_errors: [{ fold: 0, repeat: 0, n: 2, rmse: { fat: rmsecv } }],
      rmsecv,
      p_value,
      rmsep: null,
    });
    const models = [row("pls", 1.25, null), row("pcr", 1.5, 0.03)];
    engine.request.mockResolvedValue({
      outputs: [output("results", "res_val", { ...cvSummary(1.25), models })],
    });
    useRun.setState({ nodes: done("val") as never });
    show();
    expect(
      await screen.findByText("Partial least squares (PLS) is clearly the best."),
    ).toBeTruthy();
    const pcr = screen.getByRole("button", { name: "Principal component regression (PCR)" });
    expect(within(pcr.closest("tr") as HTMLElement).getByText("1.500")).toBeTruthy();
    expect(within(pcr.closest("tr") as HTMLElement).getByText("0.030")).toBeTruthy();
    expect(screen.queryByText(/one model only/)).toBeNull();
  });

  it("duplicates a lone model onto the same inputs", () => {
    usePipeline.setState({
      meta: { pipeline_id: "ppl" } as never,
      next: 20,
      nodes: [
        node("data", "data.dataset"),
        node("pls", "model.pls"),
        node("val", "validate.validation"),
      ],
      edges: [edge("data", "pls", "spectra"), edge("pls", "val", "model")],
    });
    show();
    expect(screen.getByText("Run the pipeline to compare these models.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Duplicate model" }));
    const { edges, nodes } = usePipeline.getState();
    const copy = nodes.at(-1)?.id;
    expect(nodes.at(-1)?.data.blockId).toBe("model.pls");
    expect(edges.filter((e) => e.source === "data").map((e) => e.target)).toEqual(["pls", copy]);
    expect(edges.filter((e) => e.target === "val").map((e) => e.source)).toEqual(["pls", copy]);
  });

  it("says what to do on a canvas with nothing to compare", () => {
    show();
    expect(
      screen.getByText("Connect two or more models to one Validation node to compare them."),
    ).toBeTruthy();
  });
});

describe("CompareModelsView", () => {
  const rows = (count: number, patch: Partial<ModelRow> = {}) =>
    Array.from({ length: count }, (_, i) => ({
      ...modelRow(
        {
          node_id: `m${String(i)}`,
          status: "succeeded",
          tests: [{ type: "kfold", metrics: { rmsecv: i + 1 } }],
        },
        {
          key: `k${String(i)}`,
          nodeId: `m${String(i)}`,
          validationNodeId: "val",
          name: `Model ${String(i)}`,
          upstreamSteps: [],
        },
      ),
      ...patch,
    }));
  const view = (props: Partial<CompareModelsViewProps>) => {
    const onSelectNode = vi.fn();
    render(
      <CompareModelsView
        groups={[]}
        onSelectNode={onSelectNode}
        onDuplicateModel={vi.fn()}
        onWireIntoOne={vi.fn()}
        repeatFor={() => null}
        {...props}
      />,
    );
    return onSelectNode;
  };
  const confirm = /Check it on a test set/;

  it("asks for a test set above five models without one", () => {
    view({ groups: [{ id: "g", rows: rows(6) }] });
    expect(screen.getByText(confirm)).toBeTruthy();
    cleanup();
    view({ groups: [{ id: "g", rows: rows(6, { hasTestSet: true }) }] });
    expect(screen.queryByText(confirm)).toBeNull();
  });

  it("shows a model's block on a click of its row, and keeps tasks in their own tables", () => {
    const classes = rows(1, { key: "c", taskType: "classification", mainError: 0.9 });
    const onSelectNode = view({ groups: [{ id: "g", rows: [...rows(2), ...classes] }] });
    expect(screen.getAllByRole("table")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^Accuracy \(CV\)/ })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("row")[2] as HTMLElement);
    expect(onSelectNode).toHaveBeenCalledWith("m1");
  });

  it("lists the ten best models first, and the others on request", () => {
    view({ groups: [{ id: "g", rows: rows(13) }] });
    expect(screen.getAllByRole("row")).toHaveLength(11);
    fireEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
    expect(screen.getAllByRole("row")).toHaveLength(14);
  });

  it("sorts by a column header", () => {
    view({ groups: [{ id: "g", rows: rows(2) }] });
    const first = () => screen.getAllByRole("row")[1]?.textContent;
    expect(first()).toContain("Model 0");
    fireEvent.click(screen.getByRole("button", { name: "RMSECV" }));
    expect(first()).toContain("Model 1");
  });

  it("pins the best model's row wherever sorting puts it, and keeps numbers flush right", () => {
    view({ groups: [{ id: "g", rows: rows(2) }] });
    const row = (name: string) => screen.getByRole("button", { name }).closest("tr");
    fireEvent.click(screen.getByRole("button", { name: "RMSECV" }));
    expect(row("Model 0")?.className).toContain("[&>*]:sticky");
    expect(row("Model 1")?.className).not.toContain("sticky");
    const number = screen.getByRole("columnheader", { name: "RMSECV" });
    expect(number.getAttribute("aria-sort")).toBe("descending");
    expect(number.className).toContain("text-right");
    expect(screen.getByRole("columnheader", { name: "Model" }).className).toContain("text-left");
  });
});
