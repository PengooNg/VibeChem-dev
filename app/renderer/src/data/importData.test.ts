// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/importData.test.ts — where a committed import lands on the canvas: a new
// Dataset block, or the empty Dataset blocks of a template opened before the data (F-04); the tables
// the engine is told to forget; why a file is refused.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "@/api/client";
import i18n from "@/i18n";
import { resetPredict, usePredict } from "@/predict/predictData";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

import {
  closeImport,
  commitImport,
  importErrorText,
  openImportModal,
  type Pending,
  readAgain,
  removePath,
  type Settings,
  settingsOf,
  setReadOptions,
  snapRangeIndex,
  useImport,
} from "./importData";

interface Call {
  method: string;
  route: string;
  importId: string | undefined;
}
/** The engine: answers a call, or throws. Tests replace it. */
const engine = vi.hoisted(() => ({
  answer: (() => ({ dataset_id: "ds_new" })) as (call: Call) => unknown,
  calls: [] as Call[],
}));
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: async (
    _c: unknown,
    method: string,
    route: string,
    options: { path: { import_id?: string } },
  ) => {
    const call = { method, route, importId: options.path.import_id };
    engine.calls.push(call);
    await Promise.resolve();
    return engine.answer(call);
  },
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
  engine.answer = () => ({ dataset_id: "ds_new" });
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

describe("snapRangeIndex", () => {
  const columns = [
    { name: "Sample" },
    { name: "Octane" },
    { name: "900" },
    { name: "902" },
    { name: "904" },
    { name: "Peak_A" },
    { name: "Peak_B" },
  ];

  it("snaps a typed number to the nearest numeric header inside the range", () => {
    expect(snapRangeIndex(columns, 2, 4, "901.9")).toBe(3);
    expect(snapRangeIndex(columns, 2, 4, "903.1")).toBe(4);
    expect(snapRangeIndex(columns, 2, 4, "1000")).toBe(4);
    expect(snapRangeIndex(columns, 2, 4, "10")).toBe(2);
    expect(snapRangeIndex(columns, 2, 4, "904.0")).toBe(4);
  });

  it("matches non-numeric headers case-insensitively", () => {
    expect(snapRangeIndex(columns, 5, 6, "peak_a")).toBe(5);
    expect(snapRangeIndex(columns, 5, 6, " PEAK_B ")).toBe(6);
    expect(snapRangeIndex(columns, 5, 6, "Peak_C")).toBeNull();
  });

  it("ignores columns outside the range and rejects empty input", () => {
    expect(snapRangeIndex(columns, 2, 3, "904")).toBe(3);
    expect(snapRangeIndex(columns, 2, 4, "  ")).toBeNull();
    expect(snapRangeIndex(columns, 4, 2, "902")).toBeNull();
    expect(snapRangeIndex(columns, 5, 6, "902")).toBeNull();
  });
});

describe("tables that are given up", () => {
  const isJobStart = (c: Call) => c.method === "post" && c.route.endsWith("/imports/jobs");
  const isCommit = (c: Call) => c.route.endsWith("/commit");
  /** Import ids the engine was told to drop, in order. */
  const dropped = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const deletes = engine.calls.filter((c) => c.method === "delete");
    expect(
      deletes.every((c) => c.route === "/api/v1/projects/{project_id}/imports/jobs/{import_id}"),
    ).toBe(true);
    return deletes.map((c) => c.importId);
  };
  /** Ids of the tables read so far; every read makes a new one, also across tests. */
  const read: string[] = [];
  let serial = 0;
  const job = () => {
    serial += 1;
    const import_id = `imp_read_${String(serial)}`;
    read.push(import_id);
    const preview = {
      import_id,
      n_rows: 1,
      n_columns: 2,
      columns: ["900", "902"],
      preview_rows: [],
      suggested_roles: {
        sample_id: null,
        group_id: null,
        class_label: null,
        y: [],
        metadata: [],
        spectral_columns: { from: "900", to: "902", count: 2, axis_unit: "nm" },
      },
      warnings: [],
    };
    return { import_id, status: "done", done: 1, total: 1, elapsed_s: 0, preview };
  };
  const settled = () =>
    vi.waitFor(() => {
      expect(useImport.getState().pending?.status).toBe("done");
    });

  beforeEach(async () => {
    closeImport();
    await dropped();
    read.length = 0;
    engine.calls.length = 0;
    engine.answer = (c) => (isJobStart(c) ? job() : { dataset_id: "ds_new" });
    await openImportModal({ projectId: "prj_1", paths: ["C:\\a.csv", "C:\\b.csv"] });
  });

  it("drops the table a new read replaces: other rules, a retry, a removed file", async () => {
    expect(await dropped()).toEqual([]);
    setReadOptions({ decimal: "," });
    await settled();
    expect(await dropped()).toEqual([read[0]]);
    readAgain();
    await settled();
    removePath("C:\\b.csv");
    await settled();
    expect(read).toHaveLength(4);
    expect(await dropped()).toEqual(read.slice(0, 3));
  });

  it("drops the table when the window closes without an import, and minds no failure", async () => {
    engine.answer = () => {
      throw new EngineRequestError(404);
    };
    closeImport();
    expect(await dropped()).toEqual(read);
  });

  it("drops a job whose read is still on its way when the window closes", async () => {
    let start: () => void = () => undefined;
    engine.answer = (c) =>
      isJobStart(c)
        ? new Promise((resolve) => {
            start = () => {
              resolve(job());
            };
          })
        : null;
    setReadOptions({ decimal: "," });
    expect(await dropped()).toEqual([read[0]]);
    closeImport();
    start(); // the engine names the job only now
    expect(await dropped()).toEqual(read);
    expect(read).toHaveLength(2);
  });

  it("does not drop what was imported", async () => {
    const pending = useImport.getState().pending;
    if (pending === null) throw new Error("no window");
    await commitImport(pending, settingsOf(pending));
    expect(useImport.getState().pending).toBeNull();
    expect(await dropped()).toEqual([]);
  });

  it("drops a refused import only once its window is closed", async () => {
    engine.answer = (c) => {
      if (isCommit(c)) throw new EngineRequestError(422);
      return null;
    };
    const pending = useImport.getState().pending;
    if (pending === null) throw new Error("no window");
    await expect(commitImport(pending, settingsOf(pending))).rejects.toThrow();
    expect(await dropped()).toEqual([]); // it can be imported again with other roles
    closeImport();
    expect(await dropped()).toEqual(read);
  });

  it("never drops a table while it is being imported", async () => {
    const pending = useImport.getState().pending;
    if (pending === null) throw new Error("no window");
    let refuse: (error: Error) => void = () => undefined;
    engine.answer = (c) =>
      isCommit(c)
        ? new Promise((_, reject) => {
            refuse = reject;
          })
        : null;
    const commit = commitImport(pending, settingsOf(pending));
    closeImport(); // as when another project is opened
    expect(await dropped()).toEqual([]);
    refuse(new EngineRequestError(422));
    await expect(commit).rejects.toThrow();
    expect(await dropped()).toEqual(read);
  });
});

describe("importErrorText", () => {
  const refused = (location: string, detail: string) =>
    importErrorText(
      new EngineRequestError(422, {
        type: "https://vibechem.org/errors/request-invalid",
        title: "Invalid request",
        status: 422,
        code: "REQUEST_INVALID",
        message_key: "errors.request.invalid",
        params: { errors: [{ location, detail }] },
      }),
      i18n.t.bind(i18n),
    );
  const DUPLICATES = "Duplicate sample IDs in lab.csv: S1, S2";
  const RUN = "from and to must bound a run of numeric columns in file order";

  it.each(["en", "ja", "vi"])("says why a join or a range is refused (%s)", async (lang) => {
    await i18n.changeLanguage(lang);
    try {
      const join = refused("body", DUPLICATES);
      expect(join).toMatch(/lab\.csv.*S1, S2/);
      expect(refused("body.paths", "Cannot read C:\\lab.csv: denied")).toContain("lab.csv");
      const ranges = refused("body.roles.ranges", RUN);
      for (const text of [join, ranges]) expect(text).not.toMatch(/422|errors\.|\{\{/);
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
