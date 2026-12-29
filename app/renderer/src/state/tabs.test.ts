// SPDX-License-Identifier: GPL-3.0-or-later
// Canvas tabs (TASKS.md T4.06g, plan_phase7.md §2.3): switching keeps each pipeline's blocks and
// selection, closing removes the pipeline (file to the system bin first), tabs can be reordered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "@/api/client";

import type { PipelineFile } from "./pipeline";
import { usePills, usePipeline } from "./pipeline";
import { markSaved, useProject } from "./project";
import { type JobRun, type JobStatus, useRun } from "./run";
import {
  activate,
  close,
  duplicate,
  isStartCanvas,
  isTabEmpty,
  newFromTemplate,
  newTab,
  remove,
  rename,
  reorderTabs,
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
  format_version: 3,
  nodes: [],
  edges: [],
  created_at: "2026-12-07T00:00:00Z",
  updated_at: "2026-12-07T00:00:00Z",
});

const store = vi.hoisted(() => ({
  docs: new Map<string, PipelineFile>(),
  deleted: [] as string[],
  /** What DELETE and the bin did, in order. */
  log: [] as string[],
  deleteError: null as Error | null,
  datasets: [] as { dataset_id: string }[],
  created: null as {
    name?: string;
    template_id?: string | null;
    dataset_id?: string | null;
  } | null,
  savedTemplate: null as { id: string; body: { name?: string } | undefined } | null,
  /** What `POST …/validate` answers. */
  validate: () => Promise.resolve<{ valid?: boolean }>({}),
}));
const toasted = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: toasted } }));
const runAuto = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("./execution", () => ({ runAuto }));
vi.mock("@/api/client", () => ({
  EngineRequestError: class extends Error {
    constructor(readonly status: number) {
      super(String(status));
    }
  },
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
      return store
        .validate()
        .then((v) => ({ issues: [], leakage_safe: true, stale_nodes: [], ...v }));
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
    if (route.endsWith("{run_id}")) {
      store.log.push(`stop ${(o.path as { run_id?: string }).run_id ?? ""}`);
      return Promise.resolve(undefined);
    }
    store.log.push(`delete ${id}`);
    if (store.deleteError !== null) return Promise.reject(store.deleteError);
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
  store.log = [];
  store.deleteError = null;
  store.datasets = [];
  store.created = null;
  store.savedTemplate = null;
  store.validate = () => Promise.resolve({});
  runAuto.mockClear();
  useProject.setState({
    project: { project_id: "prj_1", name: "p", path: "demo-project" } as never,
  });
  usePipeline.getState().load(store.docs.get("ppl_1") as PipelineFile);
  await syncTabs();
});

afterEach(() => {
  delete window.vibechem;
  vi.restoreAllMocks();
});

/** Install a main process that offers `trashPipelineFile`. */
function withBin(answer: () => Promise<boolean>) {
  const trash = vi.fn((_path: string, id: string) => {
    store.log.push(`trash ${id}`);
    return answer();
  });
  window.vibechem = { trashPipelineFile: trash } as never;
  return trash;
}

const block = (id: string): PipelineFile["nodes"][number] => ({
  node_id: id,
  block_id: "preprocess.snv",
  block_version: "1.0.0",
  params: {},
  position: { x: 1, y: 2 },
  label: null,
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

  it("never drops or leaks executable groups when switching tabs (Grp-tabs, data loss)", async () => {
    usePipeline.getState().load({ ...doc("ppl_1", "One"), nodes: [block("nd_1"), block("nd_2")] });
    markSaved();
    const group = usePipeline.getState().addExecGroup("best_of", ["nd_1", "nd_2"]);
    usePills.setState({ views: { nd_1: "open" } });
    const groups = usePipeline.getState().execGroups;

    await activate("ppl_2");
    usePipeline.getState().addExecGroup("all_of", []);
    expect(usePills.getState().views).toEqual({}); // block ids start again in every pipeline
    await activate("ppl_1");

    expect(usePipeline.getState().execGroups).toEqual(groups);
    expect(usePipeline.getState().execGroups.map((g) => g.group_id)).toEqual([group]);
    expect(usePills.getState().views).toEqual({ nd_1: "open" });
    // What the engine holds still has each tab's own groups, also after leaving again.
    await activate("ppl_2");
    expect(store.docs.get("ppl_1")?.groups).toEqual(groups);
    expect(usePipeline.getState().execGroups.map((g) => g.kind)).toEqual(["all_of"]);
  });

  it("does not treat a tab that holds only an executable group as blank or empty", async () => {
    store.datasets = [{ dataset_id: "ds_1" }];
    usePipeline.getState().addExecGroup("best_of", []);
    expect(isTabEmpty("ppl_1")).toBe(false);
    await newFromTemplate("tpl_nir_pls", "NIR calibration");
    expect(store.deleted).toEqual([]);
  });

  it("closing removes the pipeline and keeps the last tab", async () => {
    await close("ppl_1");
    expect(useTabs.getState().open).toEqual(["ppl_2"]);
    expect(useTabs.getState().active).toBe("ppl_2");
    expect(useTabs.getState().all).toHaveLength(1);
    expect(store.deleted).toEqual(["ppl_1"]);
    await close("ppl_2");
    expect(useTabs.getState().open).toEqual(["ppl_2"]);
    expect(store.deleted).toEqual(["ppl_1"]);
  });

  it("moves a backup copy to the bin before the engine removes the pipeline", async () => {
    const trash = withBin(() => Promise.resolve(true));
    await close("ppl_2");
    expect(trash).toHaveBeenCalledWith("demo-project", "ppl_2", "Two");
    expect(store.log).toEqual(["trash ppl_2", "delete ppl_2"]);
    expect(useTabs.getState().open).toEqual(["ppl_1"]);
    expect(toasted).toHaveBeenLastCalledWith("Moved Two to trash");
  });

  it("says nothing about the bin where there is none", async () => {
    toasted.mockClear();
    await close("ppl_2");
    expect(store.deleted).toEqual(["ppl_2"]);
    expect(toasted).not.toHaveBeenCalled();
  });

  it("stops the run of a closed pipeline, not those of others", async () => {
    const job = (runId: string, pipelineId: string, status: string) => ({
      [runId]: { runId, pipelineId, status },
    });
    useRun.setState({
      jobs: {
        ...job("run_1", "ppl_2", "succeeded"),
        ...job("run_2", "ppl_2", "running"),
        ...job("run_3", "ppl_1", "running"),
      } as never,
    });
    await close("ppl_2");
    expect(store.log).toEqual(["stop run_2", "delete ppl_2"]);
    useRun.setState({ jobs: {} });
  });

  it("keeps the tab and shows the error when the engine cannot remove it (including 404)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    withBin(() => Promise.resolve(true));
    store.deleteError = new EngineRequestError(404);
    await close("ppl_2");
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_2"]);
    expect(useTabs.getState().error).toBe(store.deleteError);
    store.deleteError = new EngineRequestError(500);
    await close("ppl_2");
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_2"]);
    expect(useTabs.getState().error).toBe(store.deleteError);
  });

  it("keeps the tab and refuses permanent deletion when the bin rejects the copy", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    withBin(() => Promise.reject(new Error("no bin")));
    await close("ppl_2");
    expect(useTabs.getState().open).toEqual(["ppl_1", "ppl_2"]);
    expect(useTabs.getState().error?.message).toBe("no bin");
    expect(store.deleted).toEqual([]);
  });

  it("knows an empty tab, and never calls an unseen one empty", async () => {
    expect(isTabEmpty("ppl_1")).toBe(true);
    expect(isTabEmpty("ppl_2")).toBe(false); // not loaded yet: unknown
    usePipeline.getState().load({ ...doc("ppl_1", "One"), nodes: [block("nd_1")] });
    markSaved();
    expect(isTabEmpty("ppl_1")).toBe(false);
    await activate("ppl_2");
    expect(isTabEmpty("ppl_2")).toBe(true);
    expect(isTabEmpty("ppl_1")).toBe(false); // kept in memory with its block
    await activate("ppl_1");
    expect(isTabEmpty("ppl_2")).toBe(true);
  });

  it("reorders tabs, ignoring unknown ids and keeping tabs that are not named", async () => {
    await newTab();
    reorderTabs(["ppl_3", "ppl_1", "ppl_2"]);
    expect(useTabs.getState().open).toEqual(["ppl_3", "ppl_1", "ppl_2"]);
    reorderTabs(["ppl_2", "gone"]);
    expect(useTabs.getState().open).toEqual(["ppl_2", "ppl_3", "ppl_1"]);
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

  it("auto-runs a template bound to a dataset once it is validated (F-05)", async () => {
    store.datasets = [{ dataset_id: "ds_1" }];
    let answer: (v: { valid: boolean }) => void = () => undefined;
    const answered = new Promise<{ valid: boolean }>((resolve) => {
      answer = resolve;
    });
    const asked = vi.fn(() => answered);
    markSaved(); // else leaving the tab saves it, and that waits for the answer too
    store.validate = asked;
    const opened = newFromTemplate("tpl_nir_pls", "NIR calibration");
    await vi.waitFor(() => {
      expect(asked).toHaveBeenCalled();
      expect(store.deleted).toEqual(["ppl_1"]);
    });
    expect(runAuto).not.toHaveBeenCalled();
    answer({ valid: true });
    await opened;
    expect(runAuto).toHaveBeenCalledOnce();
  });

  it("auto-runs a template also when the previous tab is kept (F-05)", async () => {
    store.datasets = [{ dataset_id: "ds_1" }];
    store.validate = () => Promise.resolve({ valid: true });
    usePipeline.getState().load({ ...doc("ppl_1", "One"), nodes: [block("nd_1")] });
    markSaved();
    await newFromTemplate("tpl_nir_pls", "NIR calibration");
    expect(store.deleted).toEqual([]);
    expect(runAuto).toHaveBeenCalledOnce();
  });

  it("does not auto-run a template without a dataset, an invalid one, or a tab switch", async () => {
    store.validate = () => Promise.resolve({ valid: true });
    await newFromTemplate("tpl_nir_pls", "No data");
    await activate("ppl_2");
    store.datasets = [{ dataset_id: "ds_1" }];
    store.validate = () => Promise.resolve({ valid: false });
    await newFromTemplate("tpl_nir_pls", "Invalid");
    expect(store.created?.dataset_id).toBe("ds_1");
    expect(runAuto).not.toHaveBeenCalled();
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

  it("is false once a block is connected, another block exists, or a free note exists (B4)", () => {
    expect(isStartCanvas([nodeOf("data.dataset")], [{ id: "eg_1" }])).toBe(false);
    expect(isStartCanvas([nodeOf("preprocess.snv")], [])).toBe(false);
    expect(isStartCanvas([nodeOf("data.dataset"), nodeOf("preprocess.snv")], [])).toBe(false);
    expect(isStartCanvas([], [], [{ id: "nt_1", kind: "text", x: 0, y: 0, text: "hi" }])).toBe(
      false,
    );
  });

  it("isTabEmpty returns false when a tab has only free canvas notes (B4)", () => {
    usePipeline.setState({
      nodes: [],
      edges: [],
      annotations: [{ id: "nt_1", kind: "text", x: 10, y: 10, text: "Keep me" }],
    });
    useTabs.setState({ active: "ppl_1" });
    expect(isTabEmpty("ppl_1")).toBe(false);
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
