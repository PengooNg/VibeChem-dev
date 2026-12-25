// SPDX-License-Identifier: GPL-3.0-or-later
// The figure composer starts with the plot of the selected block (audit F24).
import { QueryClient } from "@tanstack/react-query";
import { tableFromArrays, tableToIPC } from "apache-arrow";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";
import type { FigureData } from "@/viewers/figure";

const requestMock = vi.hoisted(() => vi.fn());
const arrowMock = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: requestMock,
  requestArrow: arrowMock,
}));

import { addSelectedFigure } from "./blockFigure";
import { useFigureComposer } from "./figureComposer";

const line = (panel: number, y: number[]) => ({
  type: "line",
  panel,
  name: "",
  column: `y${String(panel)}`,
  x: [1, 2],
  y,
});
const figure = (kind: string, series: object[]): FigureData =>
  ({
    kind,
    title: `My ${kind}`,
    series,
    encodings: {},
    axis_labels: { x: { text: "n" }, y: { text: "v" } },
  }) as FigureData;

let answer: FigureData;
let portType: string;
let blockId = "plot.line";
let outputs: unknown[] | null = null;
const add = () => addSelectedFigure(new QueryClient(), i18next.t);
const panels = () => useFigureComposer.getState().panels;

function select(...ids: string[]) {
  usePipeline.setState({
    meta: { pipeline_id: "ppl_1" } as never,
    nodes: ["nd_1", "nd_2"].map((id) => ({
      id,
      type: "library",
      position: { x: 0, y: 0 },
      data: { blockId },
      selected: ids.includes(id),
    })),
  });
}

beforeEach(() => {
  answer = figure("line", [line(0, [3, 4])]);
  portType = "Figure";
  blockId = "plot.line";
  outputs = null;
  requestMock.mockReset();
  arrowMock.mockReset();
  requestMock.mockImplementation((_c: unknown, _m: string, route: string) =>
    Promise.resolve(
      route.endsWith("/outputs")
        ? {
            outputs: outputs ?? [
              {
                port_id: "figure",
                port_type: portType,
                result_key: "rk_1",
                summary: { kind: "line", title: "", n_series: 1 },
              },
            ],
          }
        : answer,
    ),
  );
  useFigureComposer.getState().reset();
  useProject.setState({ project: { project_id: "prj_1" } as never, checked: null });
  useRun.setState({
    ...EMPTY,
    nodes: { nd_1: { state: "done", warning: false, stored: true } },
  });
  select("nd_1");
});

describe("addSelectedFigure", () => {
  it("puts the plot of the selected block in as the first panel", async () => {
    await add();
    expect(panels()).toMatchObject([
      { kind: "line", title: "My line", x_label: "n", series: [{ x: [1, 2], y: [3, 4] }] },
    ]);
  });

  it("does not add the same panel twice, also after its series got a name", async () => {
    await add();
    useFigureComposer.getState().setSeriesLabel(panels()[0]?.id ?? "", 0, "Batch A");
    await add();
    expect(panels()).toHaveLength(1);
    expect(panels()[0]?.series[0]?.label).toBe("Batch A");
  });

  it("puts the plot of another block after the panels that are there", async () => {
    await add();
    answer = figure("line", [line(0, [8, 9])]);
    await add();
    expect(panels().map((p) => p.series[0]?.y)).toEqual([
      [3, 4],
      [8, 9],
    ]);
    expect(new Set(panels().map((p) => p.id)).size).toBe(2);
  });

  it("takes every panel of the plot, also of a combined one", async () => {
    answer = figure("combined", [
      { type: "figure", panel: 0, letter: "A", figure: figure("line", [line(0, [1, 2])]) },
      { type: "figure", panel: 1, letter: "B", figure: figure("line", [line(0, [5, 6])]) },
    ]);
    await add();
    expect(panels().map((p) => p.series[0]?.y)).toEqual([
      [1, 2],
      [5, 6],
    ]);
  });

  it("leaves the composer empty for a plot it cannot draw", async () => {
    answer = figure("heatmap", [{ type: "heatmap", panel: 0, x: ["a"], y: ["s"], z: [[1]] }]);
    await add();
    expect(panels()).toEqual([]);
  });

  it("asks for nothing without one selected block that is up to date", async () => {
    select();
    await add();
    select("nd_1", "nd_2");
    await add();
    select("nd_2"); // never ran
    await add();
    select("nd_1");
    useProject.setState({ checked: { leakageSafe: true, staleNodes: ["nd_1"], issues: [] } });
    await add();
    expect(requestMock).not.toHaveBeenCalled();
    expect(panels()).toEqual([]);
  });

  it("ignores a block whose output is no figure", async () => {
    portType = "Table";
    await add();
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(panels()).toEqual([]);
  });

  it("adds nothing when another project was opened meanwhile", async () => {
    const adding = add();
    useProject.setState({ project: { project_id: "prj_2" } as never });
    await adding;
    expect(panels()).toEqual([]);
  });

  it("preloads a PCA explained-variance plot from its Model output", async () => {
    blockId = "explore.pca";
    select("nd_1");
    outputs = [
      {
        port_id: "model",
        port_type: "Model",
        result_key: "rk_pca",
        summary: {
          producer: { block_id: "explore.pca", version: "1" },
          projection: {
            n_components: 2,
            explained_variance_ratio: [0.7, 0.2],
            eigenvalues: [2.1, 0.6],
            axis_unit: "nm",
          },
        },
      },
    ];
    await add();
    expect(panels()).toHaveLength(1);
    expect(panels()[0]?.kind).toBe("line");
    expect(panels()[0]?.title).toBe("PCA explained variance");
    expect(panels()[0]?.series[0]?.y.slice(0, 2)).toEqual([70, 20]);
  });

  it("preloads a validation chart from its Results summary", async () => {
    blockId = "validate.validation";
    select("nd_1");
    outputs = [
      {
        port_id: "results",
        port_type: "Results",
        result_key: "rk_val",
        summary: {
          kind: "kfold",
          leakage_safe: true,
          y_unit: "%",
          metrics: { rmsecv: 1.5 },
          cv_curve: { lv: [1, 2], rmsecv: [2, 1.5], n_lv: 2 },
        },
      },
    ];
    await add();
    expect(panels()).toHaveLength(1);
    expect(panels()[0]?.kind).toBe("line");
    expect(panels()[0]?.title).toBe("CV curve");
  });

  it("preloads PLS model coefficients from the model_spectra table", async () => {
    blockId = "model.pls";
    select("nd_1");
    outputs = [
      {
        port_id: "model",
        port_type: "Model",
        result_key: "rk_pls",
        summary: {
          producer: { block_id: "model.pls", version: "1" },
          model_spectra: {
            axis_unit: "nm",
            has_coefficients: true,
            has_vip: true,
            has_loadings: true,
            n_components: 2,
            y_columns: ["fat"],
          },
        },
      },
    ];
    arrowMock.mockResolvedValue(
      tableToIPC(
        tableFromArrays({
          axis: Float64Array.from([1000, 1001]),
          coef_fat: Float64Array.from([0.1, 0.2]),
        }),
      ),
    );
    await add();
    expect(panels()).toHaveLength(1);
    expect(panels()[0]?.kind).toBe("line");
    expect(panels()[0]?.series[0]?.y).toEqual([0.1, 0.2]);
  });

  it("preloads a mean spectrum from a dataset's Spectra preview", async () => {
    blockId = "data.dataset";
    select("nd_1");
    outputs = [
      {
        port_id: "spectra",
        port_type: "Spectra",
        result_key: "rk_ds",
        summary: {
          axis: { min: 1000, max: 1001, unit: "nm" },
          signal_unit: "absorbance",
          shape: [2, 2],
        },
      },
    ];
    arrowMock.mockResolvedValue(
      tableToIPC(
        tableFromArrays({
          x: Float32Array.from([1000, 1001]),
          y_0: Float32Array.from([0.1, 0.2]),
          y_1: Float32Array.from([0.3, 0.4]),
        }),
      ),
    );
    await add();
    expect(panels()).toHaveLength(1);
    expect(panels()[0]?.kind).toBe("line");
    expect(panels()[0]?.x_label).toBe("Wavelength (nm)");
    expect(panels()[0]?.y_label).toBe("Absorbance");
    expect(panels()[0]?.series[0]?.y.map((value) => Number(value.toFixed(3)))).toEqual([0.2, 0.3]);
  });
});
