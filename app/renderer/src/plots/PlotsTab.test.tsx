// SPDX-License-Identifier: GPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Schemas } from "@/api/client";
import "@/i18n";
import { useProject } from "@/state/project";

import { useFigureComposer } from "./figureComposer";
import { availablePlotKinds } from "./plotAvailability";
import { PlotsTab } from "./PlotsTab";

const outputs = vi.hoisted(() => vi.fn());
vi.mock("@/inspector/useNodeOutputs", () => ({ useNodeOutputs: outputs }));

// The charts draw on canvas in the e2e tests; here the specs are captured instead.
const mockChart = vi.hoisted(() => vi.fn());
vi.mock("./ExplorationChart", () => ({
  ExplorationChart: ({ spec }: { spec: Record<string, unknown> }) => {
    mockChart(spec);
    return <figure data-testid="chart" />;
  },
}));
const mockHeatmap = vi.hoisted(() => vi.fn());
vi.mock("./HeatmapCanvas", () => ({
  HeatmapCanvas: ({ model }: { model: Record<string, unknown> }) => {
    mockHeatmap(model);
    return <figure data-testid="heatmap" />;
  },
}));
const mockRequestArrow = vi.hoisted(() => vi.fn());
const mockDecodePredictions = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  requestArrow: mockRequestArrow,
  decodePredictions: mockDecodePredictions,
}));

type Output = Schemas["NodeOutput"];
const output = (portId: string, portType = "Table"): Output =>
  ({
    port_id: portId,
    port_type: portType,
    result_key: `result-${portId}`,
    summary: { columns: [], shape: [0, 0] },
  }) as Output;

const results = (summary: Schemas["ResultsSummary"]): Output => ({
  port_id: "results",
  port_type: "Results",
  result_key: "res_1",
  summary,
});

const node = (id: string, selected: boolean, blockId = "data.dataset") => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId },
  selected,
});

const renderTab = (blockId = "validate.validation") => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PlotsTab node={node("a", true, blockId) as never} />
    </QueryClientProvider>,
  );
};

afterEach(() => {
  cleanup();
  outputs.mockReset();
  mockChart.mockReset();
  mockHeatmap.mockReset();
  mockRequestArrow.mockReset();
  mockDecodePredictions.mockReset();
});

describe("availablePlotKinds", () => {
  it("leaves the charts of any table to the plot blocks", () => {
    expect(availablePlotKinds("data.dataset", undefined, [output("spectra", "Spectra")])).toEqual(
      [],
    );
  });

  it("finds none in the figure of a plot block, whose summary has a `kind` as results do", () => {
    const summary = { kind: "scatter", title: "Scatter plot", n_series: 1 } as unknown;
    const figure = { ...output("figure", "Figure"), summary } as Output;
    expect(availablePlotKinds("plot.scatter", undefined, [figure])).toEqual([]);
  });

  it("draws the scores of a PCA first, then its loadings and both", () => {
    const kinds = availablePlotKinds("explore.pca", undefined, [
      output("scores"),
      output("model", "Model"),
    ]);
    expect(kinds).toEqual(["pca_scores", "pca_loadings", "pca_biplot"]);
  });

  it("uses correlation mode and hierarchical output ports for detection", () => {
    expect(availablePlotKinds("explore.correlation", "spectrum", [output("correlation")])).toEqual([
      "correlation_spectrum",
    ]);
    expect(availablePlotKinds("explore.correlation", "samples", [output("correlation")])).toEqual([
      "correlation_matrix",
    ]);
    expect(
      availablePlotKinds("explore.hierarchical", undefined, [
        output("dendrogram"),
        output("clusters"),
      ]),
    ).toEqual(["dendrogram"]);
  });
});

describe("PlotsTab", () => {
  it("is not there for a block without charts", () => {
    outputs.mockReturnValue({ list: [] });
    expect(renderTab().container.textContent).toBe("");
  });

  it("leaves its charts closed under predicted against measured; one click opens or closes one", () => {
    outputs.mockReturnValue({
      list: [
        results({
          kind: "kfold",
          leakage_safe: true,
          y_unit: "%",
          metrics: { rmsecv: 1.5 },
          cv_curve: { lv: [1, 2, 3], rmsecv: [2, 1.5, 1.8], n_lv: 2 },
        }),
      ],
    });
    renderTab();
    expect(screen.queryByTestId("chart")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "CV curve" }));
    expect(screen.getByTestId("chart")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "CV curve" }));
    expect(screen.queryByTestId("chart")).toBeNull();
  });
});

describe("PlotsTab diagnostic views (T6.10b)", () => {
  it("draws the CV curve from a Results summary, with its name and text summary", () => {
    outputs.mockReturnValue({
      list: [
        results({
          kind: "nested_cv",
          leakage_safe: true,
          y_unit: "%",
          metrics: { rmsecv: 1.5 },
          cv_curve: { lv: [1, 2, 3], rmsecv: [2, 1.5, 1.8], n_lv: 2 },
        }),
      ],
    });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "CV curve" }));
    expect(mockChart).toHaveBeenCalledTimes(1);
    const spec = mockChart.mock.calls[0]?.[0] as Record<string, string>;
    expect(spec["kind"]).toBe("cv_curve");
    expect(spec["title"]).toBe("CV curve");
    expect(spec["summary"]).toContain("chosen 2 latent variables");
    expect(mockRequestArrow).not.toHaveBeenCalled();
  });

  it("draws the confusion matrix heat map from a Results summary", () => {
    outputs.mockReturnValue({
      list: [
        results({
          kind: "lda",
          leakage_safe: true,
          y_unit: null,
          metrics: { accuracy_cv: 0.9 },
          confusion: {
            classes: ["a", "b"],
            matrix: [
              [5, 1],
              [2, 6],
            ],
          },
        }),
      ],
    });
    renderTab();
    expect(mockChart).not.toHaveBeenCalled();
    const model = mockHeatmap.mock.calls[0]?.[0] as Record<string, string>;
    expect(model["kind"]).toBe("confusion_matrix");
    expect(model["summary"]).toContain("2 classes, 14 samples");
    expect(model["summary"]).toContain("Overall accuracy");
    expect(mockRequestArrow).not.toHaveBeenCalled();
  });

  it("draws permutation and selection stability from summaries, with no table request", () => {
    outputs.mockReturnValue({
      list: [
        results({
          kind: "nested_cv",
          leakage_safe: true,
          y_unit: null,
          metrics: { q2: 0.8 },
          permutation: {
            n_lv: 2,
            n_permutations: 10,
            score_name: "R²",
            correlations: [0.1, 0.5],
            scores_train: [0.9, 0.2],
            scores_cv: [0.8, 0.1],
            intercept_cv: 0.75,
            p_value: 0.09,
          },
          selections: [
            { block_id: "select.vip", node_id: "n1", fold: 1, repeat: 0, selected: [1, 2] },
            { block_id: "select.vip", node_id: "n1", fold: 2, repeat: 0, selected: [2, 3] },
          ],
        }),
      ],
    });
    renderTab();
    const spec = (call: number) => mockChart.mock.calls[call]?.[0] as Record<string, string>;
    expect(spec(0)["kind"]).toBe("permutation");
    expect(spec(0)["summary"]).toContain("p = 0.09");
    fireEvent.click(screen.getByRole("button", { name: "Selected variables" }));
    expect(spec(1)["kind"]).toBe("selection_stability");
    expect(spec(1)["xLabel"]).toBe("Point number");
    expect(mockRequestArrow).not.toHaveBeenCalled();
  });

  it("shows the empty hint instead of a broken influence chart when leverage is absent", async () => {
    mockRequestArrow.mockResolvedValue(new Uint8Array([1]));
    mockDecodePredictions.mockReturnValue({
      sampleIds: ["s1"],
      repeats: [0],
      columns: [
        {
          name: "y",
          measured: Float64Array.from([1]),
          predicted: Float64Array.from([1.1]),
          residual: Float64Array.from([0.1]),
        },
      ],
    });
    outputs.mockReturnValue({
      list: [
        results({
          kind: "nested_cv",
          leakage_safe: true,
          y_unit: null,
          metrics: { rmsecv: 1.5 },
        }),
      ],
    });
    useProject.setState({ project: { project_id: "prj_1" } as never });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Unusual samples" }));
    expect(await screen.findByText(/no numbers to draw/)).toBeDefined();
    expect(mockChart).not.toHaveBeenCalled();
  });
});

describe("PlotsTab figure composer wiring (T6.12b)", () => {
  it("adds the rendered exploration spec as a figure panel from the toolbar", () => {
    outputs.mockReturnValue({
      list: [
        results({
          kind: "nested_cv",
          leakage_safe: true,
          y_unit: "%",
          metrics: { rmsecv: 1.5 },
          cv_curve: { lv: [1, 2, 3], rmsecv: [2, 1.5, 1.8], n_lv: 2 },
        }),
      ],
    });
    useFigureComposer.getState().reset();
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "CV curve" }));

    expect(screen.getByRole("button", { name: "Add to figure" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Add to figure" }));

    const panels = useFigureComposer.getState().panels;
    expect(panels).toHaveLength(1);
    expect(panels[0]?.kind).toBe("line");
    expect(panels[0]?.title).toBe("CV curve");
    expect(panels[0]?.series).toHaveLength(1);
    // The badge is aria-hidden so the button name stays exactly "Add to figure".
    expect(screen.getByRole("button", { name: "Add to figure" })).toBeDefined();
    useFigureComposer.getState().reset();
  });
});
