// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/importData.test.ts — where a committed import lands on the canvas: a new
// Dataset block, or the empty Dataset blocks of a template opened before the data (F-04).
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetPredict, usePredict } from "@/predict/predictData";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

import { commitImport, type Pending, type Settings } from "./importData";

vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: () => Promise.resolve({ dataset_id: "ds_new" }),
}));

const PENDING: Pending = {
  projectId: "prj_1",
  pipelineId: null,
  purpose: "canvas",
  preview: { import_id: "window_1" },
  name: "gasoline",
  named: false,
  paths: ["gasoline.csv"],
  readOptions: {} as Pending["readOptions"],
  status: "done",
  startedAt: 0,
  elapsedS: 0,
  error: null,
  sheets: [],
  drafts: {},
  ticked: [""],
  active: "",
};
const SETTINGS: Settings[] = [
  {
    importId: "imp_1",
    name: "gasoline",
    columns: [],
    ranges: [{ name: "900–1700", from: "900", to: "1700", role: "features" }],
    axisUnit: "nm",
  },
];

const node = (
  id: string,
  blockId: string,
  params?: PipelineNode["data"]["params"],
): PipelineNode => ({
  id,
  type: "library",
  position: { x: 0, y: 0 },
  data: { blockId, ...(params === undefined ? {} : { params }) },
});

function draw(...nodes: PipelineNode[]) {
  usePipeline.setState({ nodes, edges: [], next: nodes.length + 1 });
  usePipeline.temporal.getState().clear();
}

/** Dataset id of every Dataset block, by node id. */
const datasets = () =>
  Object.fromEntries(
    usePipeline
      .getState()
      .nodes.filter((n) => n.data.blockId === "data.dataset")
      .map((n) => [n.id, n.data.params?.["dataset_id"]]),
  );

beforeEach(() => {
  resetPredict();
  useProject.setState({ project: { project_id: "prj_1" } as never });
  draw();
});

describe("commitImport", () => {
  it("adds one Dataset block to an empty canvas, as one undo step", async () => {
    await commitImport(PENDING, SETTINGS);
    expect(datasets()).toEqual({ nd_1: "ds_new" });
    expect(usePipeline.temporal.getState().pastStates).toHaveLength(1);
  });

  it.each([
    ["the template placeholder", { dataset_id: "dataset" }],
    ["an empty id", { dataset_id: "" }],
    ["no id", undefined],
  ])("fills a Dataset block that holds %s instead of adding one", async (_what, params) => {
    draw(node("nd_1", "data.dataset", params), node("nd_2", "preprocess.snv"));
    await commitImport(PENDING, SETTINGS);
    expect(datasets()).toEqual({ nd_1: "ds_new" });
    expect(usePipeline.getState().nodes).toHaveLength(2);
  });

  it("fills every empty Dataset block in one undo step and keeps a configured one", async () => {
    draw(
      node("nd_1", "data.dataset", { dataset_id: "dataset" }),
      node("nd_2", "data.dataset", { dataset_id: "ds_123" }),
      node("nd_3", "data.dataset"),
    );
    await commitImport(PENDING, SETTINGS);
    expect(datasets()).toEqual({ nd_1: "ds_new", nd_2: "ds_123", nd_3: "ds_new" });
    usePipeline.temporal.getState().undo();
    expect(datasets()).toEqual({ nd_1: "dataset", nd_2: "ds_123", nd_3: undefined });
  });

  it("adds a second Dataset block when the first already holds a dataset", async () => {
    draw(node("nd_1", "data.dataset", { dataset_id: "ds_123" }));
    await commitImport(PENDING, SETTINGS);
    expect(datasets()).toEqual({ nd_1: "ds_123", nd_2: "ds_new" });
  });

  it("leaves the canvas alone for a prediction dataset", async () => {
    draw(node("nd_1", "data.dataset", { dataset_id: "dataset" }));
    await commitImport({ ...PENDING, purpose: "predict" }, SETTINGS);
    expect(datasets()).toEqual({ nd_1: "dataset" });
    expect(usePredict.getState().datasetId).toBe("ds_new");
  });

  it("gives the data to the block whose source is changed, and to no other", async () => {
    draw(
      node("nd_1", "data.dataset"),
      node("nd_2", "data.dataset", { dataset_id: "ds_123", output_ports: "a,b" }),
    );
    await commitImport({ ...PENDING, targetNodeId: "nd_2" }, SETTINGS);
    expect(datasets()).toEqual({ nd_1: undefined, nd_2: "ds_new" });
    // The new dataset has one output: the ports of the old one go.
    expect(usePipeline.getState().nodes[1]?.data.params).toEqual({ dataset_id: "ds_new" });
  });
});
