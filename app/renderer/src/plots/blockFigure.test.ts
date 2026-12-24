// SPDX-License-Identifier: GPL-3.0-or-later
// The figure composer starts with the plot of the selected block (audit F24).
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import i18next from "@/i18n";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { EMPTY, useRun } from "@/state/run";
import type { FigureData } from "@/viewers/figure";

const requestMock = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: requestMock,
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
const add = () => addSelectedFigure(new QueryClient(), i18next.t);
const panels = () => useFigureComposer.getState().panels;

function select(...ids: string[]) {
  usePipeline.setState({
    meta: { pipeline_id: "ppl_1" } as never,
    nodes: ["nd_1", "nd_2"].map((id) => ({
      id,
      type: "library",
      position: { x: 0, y: 0 },
      data: { blockId: "plot.line" },
      selected: ids.includes(id),
    })),
  });
}

beforeEach(() => {
  answer = figure("line", [line(0, [3, 4])]);
  portType = "Figure";
  requestMock.mockReset();
  requestMock.mockImplementation((_c: unknown, _m: string, route: string) =>
    Promise.resolve(
      route.endsWith("/outputs")
        ? {
            outputs: [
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
});
