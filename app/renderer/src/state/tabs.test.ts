// SPDX-License-Identifier: GPL-3.0-or-later
// Canvas tabs (TASKS.md T4.06g): switching keeps each pipeline's blocks and selection, closing
// keeps the pipeline, delete asks the engine.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PipelineFile } from "./pipeline";
import { usePipeline } from "./pipeline";
import { markSaved, useProject } from "./project";
import type { JobRun, JobStatus } from "./run";
import {
  activate,
  close,
  duplicate,
  isStartCanvas,
  newFromTemplate,
  newTab,
  remove,
  rename,
  saveAsTemplate,
  step,
  tabMark,
  syncTabs,
  useTabs,
} from "./tabs";

const doc = (id: string, name: string): PipelineFile => ({
  pipeline_id: id,
  name,
  revision: 1,
  format_version: 2,
  nodes: [],
  edges: [],
  created_at: "2026-12-07T00:00:00Z",
  updated_at: "2026-12-07T00:00:00Z",
});

const store = vi.hoisted(() => ({
  docs: new Map<string, PipelineFile>(),
  deleted: [] as string[],
  datasets: [] as { dataset_id: string }[],
  created: null as {
    name?: string;
    template_id?: string | null;
    dataset_id?: string | null;
  } | null,
  savedTemplate: null as { id: string; body: { name?: string } | undefined } | null,
}));
vi.mock("@/api/client", () => ({
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: (
    _c: unknown,
    method: string,
    route: string,
    o: {
      path?: { pipeline_id?: string };
      body?: {
        name?: string;
        template_id?: string | null;
        dataset_id?: string | null;
      } & PipelineFile;
    },
  ) => {
    const id = o.path?.pipeline_id ?? "";
    if (method === "get" && route.endsWith("/datasets"))
      return Promise.resolve({ datasets: store.datasets });
    if (method === "get" && !route.endsWith("{pipeline_id}"))
      return Promise.resolve({ pipelines: [...store.docs.values()] });
    if (method === "get") return Promise.resolve(store.docs.get(id));
    if (route.endsWith("/validate"))
      return Promise.resolve({ issues: [], leakage_safe: true, stale_nodes: [] });
    if (route.endsWith("/save-as-template")) {
      store.savedTemplate = { id, body: o.body };
      return Promise.resolve({
        template_id: "tpl_user",
        kind: "user",
        title_key: null,
        name: o.body?.name ?? "",
        description_key: null,
        task: null,
        n_nodes: 0,
      });
    }
    if (method === "post") {
      store.created = {
        name: o.body?.name,
        template_id: o.body?.template_id,
        dataset_id: o.body?.dataset_id,
      };
      const made = doc(`ppl_${String(store.docs.size + 1)}`, o.body?.name ?? "");
      store.docs.set(made.pipeline_id, made);
      return Promise.resolve(made);
    }
    if (method === "put") {
      store.docs.set(id, o.body as PipelineFile);
      return Promise.resolve(o.body);
    }
    store.deleted.push(id);
    store.docs.delete(id);
    return Promise.resolve(undefined);
  },
}));

beforeEach(async () => {
  store.docs = new Map([
    ["ppl_1", doc("ppl_1", "One")],
    ["ppl_2", doc("ppl_2", "Two")],
  ]);
  store.deleted = [];
  store.datasets = [];
  store.created = null;
  store.savedTemplate = null;
  useProject.setState({ project: { project_id: "prj_1", name: "p" } as never });
  usePipeline.getState().load(store.docs.get("ppl_1") as PipelineFile);
  await syncTabs();
});

describe("tabs", () => {
  it("lists the pipelines and shows the loaded one", () => {
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_2"]);
    expect(useTabs.getState().active).toBe("ppl_1");
  });

  it("keeps blocks and selection of a tab while another is shown", async () => {
    usePipeline.getState().load({
      ...doc("ppl_1", "One"),
      nodes: [
        {
          node_id: "nd_1",
          block_id: "preprocess.snv",
          block_version: "1.0.0",
          params: {},
          position: { x: 1, y: 2 },
          label: null,
        },
      ],
    });
    markSaved();
    usePipeline.getState().onNodesChange([{ type: "select", id: "nd_1", selected: true }]);
    await activate("ppl_2");
    expect(usePipeline.getState().nodes).toEqual([]);
    await activate("ppl_1");
    const [node] = usePipeline.getState().nodes;
    expect(node?.id).toBe("nd_1");
    expect(node?.selected).toBe(true);
  });

  it("closes without deleting and keeps the last tab", async () => {
    await close("ppl_1");
    expect(useTabs.getState().open).toEqual(["ppl_2"]);
    expect(useTabs.getState().active).toBe("ppl_2");
    expect(useTabs.getState().all).toHaveLength(2);
    await close("ppl_2");
    expect(useTabs.getState().open).toEqual(["ppl_2"]);
  });

  it("makes a blank tab, renames and duplicates", async () => {
    await newTab();
    expect(useTabs.getState().active).toBe("ppl_3");
    await rename("ppl_3", "  Mine ");
    expect(useTabs.getState().all.find((t) => t.pipeline_id === "ppl_3")?.name).toBe("Mine");
    expect(usePipeline.getState().meta?.name).toBe("Mine");
    await duplicate("ppl_3");
    expect(useTabs.getState().active).toBe("ppl_4");
    expect(useTabs.getState().open).toHaveLength(4);
  });

  it("deletes through the engine and moves to a neighbour", async () => {
    await remove("ppl_1");
    expect(store.deleted).toEqual(["ppl_1"]);
    expect(useTabs.getState().active).toBe("ppl_2");
    expect(useTabs.getState().all.map((t) => t.pipeline_id)).toEqual(["ppl_2"]);
    await remove("ppl_2"); // the last pipeline stays
    expect(store.deleted).toEqual(["ppl_1"]);
  });

  it("steps through open tabs and wraps", async () => {
    await step(1);
    expect(useTabs.getState().active).toBe("ppl_2");
    await step(1);
    expect(useTabs.getState().active).toBe("ppl_1");
    await step(-1);
    expect(useTabs.getState().active).toBe("ppl_2");
  });

  it("creates a pipeline from a template, falls back to the last dataset and replaces a blank tab", async () => {
    store.datasets = [{ dataset_id: "ds_1" }, { dataset_id: "ds_2" }];
    await newFromTemplate("tpl_nir_pls", "NIR calibration");
    expect(store.created).toEqual({
      name: "NIR calibration",
      template_id: "tpl_nir_pls",
      dataset_id: "ds_2",
    });
    expect(useTabs.getState().active).toBe("ppl_3");
    expect(store.deleted).toEqual(["ppl_1"]);
    expect(useTabs.getState().all.map((t) => t.pipeline_id)).toEqual(["ppl_2", "ppl_3"]);
    expect(useTabs.getState().open).toEqual(["ppl_2", "ppl_3"]);
  });

  it("uses the canvas dataset id and keeps a non-blank previous tab", async () => {
    store.datasets = [{ dataset_id: "ds_canvas" }, { dataset_id: "ds_other" }];
    usePipeline.getState().load({
      ...doc("ppl_1", "One"),
      nodes: [
        {
          node_id: "nd_1",
          block_id: "data.dataset",
          block_version: "1.0.0",
          params: { dataset_id: "ds_canvas" },
          position: { x: 1, y: 2 },
          label: null,
        },
        {
          node_id: "nd_2",
          block_id: "preprocess.snv",
          block_version: "1.0.0",
          params: {},
          position: { x: 3, y: 2 },
          label: null,
        },
      ],
    });
    markSaved();
    await newFromTemplate("tpl_explore_pca", "Explore: PCA");
    expect(store.created?.dataset_id).toBe("ds_canvas");
    expect(store.deleted).toEqual([]);
    expect(useTabs.getState().all.map((t) => t.pipeline_id)).toEqual(["ppl_1", "ppl_2", "ppl_3"]);
  });

  it("ignores a canvas dataset id the project does not have", async () => {
    store.datasets = [{ dataset_id: "ds_real" }];
    usePipeline.getState().load({
      ...doc("ppl_1", "One"),
      nodes: [
        {
          node_id: "nd_1",
          block_id: "data.dataset",
          block_version: "1.0.0",
          params: { dataset_id: "dataset" },
          position: { x: 1, y: 2 },
          label: null,
        },
      ],
    });
    markSaved();
    await newFromTemplate("tpl_explore_pca", "Explore: PCA");
    expect(store.created?.dataset_id).toBe("ds_real");
  });

  it("passes null when neither the canvas nor the project names a dataset", async () => {
    await newFromTemplate("tpl_classification_plsda", "Classification: PLS-DA");
    expect(store.created?.dataset_id ?? null).toBeNull();
    expect(useTabs.getState().active).toBe("ppl_3");
  });

  it("does nothing without an open project", async () => {
    useProject.setState({ project: null });
    await newFromTemplate("tpl_nir_pls", "NIR calibration");
    expect(store.created).toBeNull();
  });

  it("saves the shown tab as a template by its tab name", async () => {
    await saveAsTemplate("ppl_2");
    expect(useTabs.getState().active).toBe("ppl_2");
    expect(store.savedTemplate).toEqual({ id: "ppl_2", body: { name: "Two" } });
  });
});

describe("isStartCanvas", () => {
  const nodeOf = (blockId: string) => ({ data: { blockId } });

  it("is true for an empty canvas and only unconnected Dataset blocks", () => {
    expect(isStartCanvas([], [])).toBe(true);
    expect(isStartCanvas([nodeOf("data.dataset")], [])).toBe(true);
    expect(isStartCanvas([nodeOf("data.dataset"), nodeOf("data.dataset")], [])).toBe(true);
  });

  it("is false once a block is connected or another block exists", () => {
    expect(isStartCanvas([nodeOf("data.dataset")], [{ id: "eg_1" }])).toBe(false);
    expect(isStartCanvas([nodeOf("preprocess.snv")], [])).toBe(false);
    expect(isStartCanvas([nodeOf("data.dataset"), nodeOf("preprocess.snv")], [])).toBe(false);
  });
});

const job = (pipelineId: string, status: JobStatus): JobRun => ({
  runId: "",
  pipelineId,
  status,
  doneTasks: 0,
  totalTasks: 1,
  etaS: null,
  coresUsed: null,
  startedAt: null,
  finishedAt: null,
  durationS: null,
  cachedTasks: null,
  failedNodes: [],
  failure: null,
});

describe("tabMark", () => {
  it("marks a running or failed latest run of that pipeline only", () => {
    const jobs = {
      r1: job("ppl_1", "failed"),
      r2: job("ppl_2", "running"),
      r3: job("ppl_1", "succeeded"),
      r4: job("ppl_3", "failed"),
    };
    expect(tabMark(jobs, "ppl_1")).toBeUndefined(); // the later success clears the old failure
    expect(tabMark(jobs, "ppl_2")).toBe("running");
    expect(tabMark(jobs, "ppl_3")).toBe("error");
    expect(tabMark(jobs, "ppl_4")).toBeUndefined();
    expect(tabMark({ r5: job("ppl_1", "cancelling") }, "ppl_1")).toBe("running");
  });
});
