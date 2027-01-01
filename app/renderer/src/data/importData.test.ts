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
  addRange,
  autoDataType,
  autoNameRange,
  classFactor,
  closeImport,
  commitImport,
  type Draft,
  importErrorText,
  openImportModal,
  parseRangeValue,
  type Pending,
  type Preview,
  readAgain,
  removePath,
  removeRange,
  renameRange,
  type Settings,
  settingsOf,
  setDataType,
  setReadOptions,
  setRoles,
  snapRangeIndex,
  suggestDraft,
  useImport,
} from "./importData";
import { savePreset } from "./importPresets";

interface Call {
  method: string;
  route: string;
  importId: string | undefined;
  body?: { roles?: object; column_types?: object } | undefined;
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
    options: { path: { import_id?: string }; body?: Call["body"] },
  ) => {
    const call = { method, route, importId: options.path.import_id, body: options.body };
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

describe("data types and the factor role", () => {
  const COLUMNS = ["Id", "Grade", "Class", "Dose", "Farm"];
  const types = ["text", "number", "category", "number", "category"];
  const preview = (change: object = {}) =>
    ({
      import_id: "imp_1",
      n_rows: 12,
      n_columns: 5,
      columns: COLUMNS,
      preview_rows: [["a", "1", "x", "0.5", "N"]],
      suggested_roles: {
        sample_id: "Id",
        group_id: null,
        y: ["Dose"],
        class_label: "Class",
        metadata: ["Grade", "Farm"],
        spectral_columns: null,
      },
      warnings: [],
      column_stats: COLUMNS.map((name, i) => ({
        name,
        inferred_type: types[i],
        n_missing: 0,
        n_unique: 3,
        min: name === "Grade" ? 1 : 0.5,
        max: name === "Grade" ? 3 : 2.5,
        problems: [],
        ...change,
      })),
    }) as unknown as Preview;
  const roles = (draft: Draft) => draft.columns.map((c) => c.role);

  it("tells a short scale of whole numbers from a measurement", () => {
    const found = (p: Preview) => COLUMNS.map((_, i) => autoDataType(p, i));
    expect(found(preview())).toEqual([
      "text",
      "ordinal",
      "categorical",
      "numerical",
      "categorical",
    ]);
    // Every value once is a count or a measurement, not a scale; 1 … 3 in halves is neither.
    expect(found({ ...preview(), n_rows: 3 })[1]).toBe("numerical");
    expect(found({ ...preview(), preview_rows: [["a", "1.5", "x", "0.5", "N"]] })[1]).toBe(
      "numerical",
    );
    expect(found(preview({ n_unique: 2 }))[1]).toBe("numerical");
  });

  it("takes the class the reader suggests for a factor, like the others", () => {
    expect(roles(suggestDraft(preview()))).toEqual(["sample_id", "info", "factor", "y", "factor"]);
  });

  it("sends the first factor as the class and the others as factors, no column twice", async () => {
    const sentBody = async (draft: Draft) => {
      engine.calls.length = 0;
      const pending = { ...PENDING, drafts: { "": draft } };
      await commitImport(pending, settingsOf(pending));
      return engine.calls.find((c) => c.route.endsWith("/commit"))?.body;
    };
    const sent = async (draft: Draft) => (await sentBody(draft))?.roles;
    const draft = suggestDraft(preview());
    expect(await sent(draft)).toMatchObject({
      class_label: "Class",
      factors: ["Farm"],
      metadata: ["Farm", "Grade"],
      info: ["Grade"],
    });
    const one = await sent(setRoles(draft, [2], "skip"));
    expect(one).toMatchObject({ class_label: "Farm", metadata: ["Grade"] });
    expect(one).not.toHaveProperty("factors");
    expect(await sent(setRoles(draft, [2, 4], "skip"))).toMatchObject({ class_label: null });

    const typed = setDataType(draft, [4], "text");
    expect((await sentBody(typed))?.column_types).toEqual({ Farm: "text" });
    expect((await sentBody(draft))?.column_types).toBeUndefined();
  });

  it("prefers the reader's class column, then a class-like name, over the first Factor", async () => {
    const body = {
      ...preview(),
      columns: ["Id", "Farm", "Class", "Dose"],
      n_columns: 4,
      preview_rows: [["a", "N", "x", "0.5"]],
      suggested_roles: {
        sample_id: "Id",
        group_id: null,
        y: ["Dose"],
        class_label: "Class",
        metadata: ["Farm"],
        spectral_columns: null,
      },
      column_stats: ["Id", "Farm", "Class", "Dose"].map((name) => ({
        name,
        inferred_type: name === "Id" ? "text" : name === "Dose" ? "number" : "category",
        n_missing: 0,
        n_unique: 3,
        min: null,
        max: null,
        duplicate_count: 0,
        problems: [],
      })),
    } as unknown as Preview;
    const draft = suggestDraft(body);
    expect(draft.columns.map((c) => c.role)).toEqual(["sample_id", "factor", "factor", "y"]);
    expect(
      await (async () => {
        engine.calls.length = 0;
        const pending = { ...PENDING, drafts: { "": draft } };
        await commitImport(pending, settingsOf(pending));
        return engine.calls.find((c) => c.route.endsWith("/commit"))?.body?.roles;
      })(),
    ).toMatchObject({ class_label: "Class", factors: ["Farm"] });
    expect(classFactor(["Farm", "Origin"], null)).toBe("Origin");
    expect(classFactor(["Farm", "Variety"], "Farm")).toBe("Farm");
    expect(classFactor(["Farm", "Crop"], null)).toBe("Farm");
  });
});

describe("names of ranges", () => {
  const table = {
    import_id: "imp_ranges",
    n_rows: 1,
    n_columns: 4,
    columns: ["900", "902", "904", "906"],
    preview_rows: [["1", "2", "3", "4"]],
    suggested_roles: {
      sample_id: null,
      group_id: null,
      class_label: null,
      y: [],
      metadata: [],
      spectral_columns: { from: "900", to: "906", count: 4, axis_unit: "nm" },
    },
    warnings: [],
  } as unknown as Preview;
  const one = () => suggestDraft(table);
  const names = (d: Draft) => d.ranges.map((r) => r.name);
  /** The ranges the engine is sent, or `undefined` for its default output. */
  const sent = async (draft: Draft) => {
    const pending = { ...PENDING, drafts: { "": draft } };
    await commitImport(pending, settingsOf(pending));
    const body = engine.calls.findLast((c) => c.route.endsWith("/commit"))?.body;
    return (body?.roles as { ranges?: { name: string }[] }).ranges?.map((r) => r.name);
  };

  it("count from Series 1 when there are several, and are sent like that", async () => {
    const three = addRange(addRange(one()));
    expect(names(three)).toEqual(["Series 1", "Series 2", "Series 3"]);
    expect(await sent(three)).toEqual(["Series 1", "Series 2", "Series 3"]);
  });

  it("are of different columns: a further range is no copy of the one before", () => {
    const three = addRange(addRange(one()));
    expect(three.ranges.map((r) => [r.from, r.to])).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
    ]);
  });

  it("call the one range the reader found a series too", async () => {
    expect(names(one())).toEqual(["Series 1"]);
    expect(await sent(one())).toEqual(["Series 1"]);
    expect(names(removeRange(addRange(one()), 2))).toEqual(["Series 1"]);
  });

  it("count a single column as a feature, and alone leave it its own name", async () => {
    const cut = setRoles(one(), [1], "skip"); // 900 | 904, 906
    expect(names(cut)).toEqual(["Feature 1", "Series 1"]);
    expect(await sent(cut)).toEqual(["Feature 1", "Series 1"]);
    const single = removeRange(cut, 2);
    expect(names(single)).toEqual(["900"]);
    expect(await sent(single)).toBeUndefined(); // the engine's default output
    expect(await sent(renameRange(one(), 1, "NIR"))).toEqual(["NIR"]);
  });

  it("keep the user's own, step around them, and come back when they are cleared", () => {
    const three = addRange(addRange(one()));
    expect(names(renameRange(three, 1, "NIR"))).toEqual(["NIR", "Series 2", "Series 3"]);
    const taken = renameRange(three, 3, "Series 1");
    expect(names(taken)).toEqual(["Series 2", "Series 3", "Series 1"]);
    expect(names(autoNameRange(renameRange(taken, 3, ""), 3))).toEqual(names(three));
  });

  it("are the same when the setup of an earlier import is used again", async () => {
    localStorage.clear();
    savePreset(addRange(one()));
    engine.answer = (c) => (c.route.endsWith("/imports/jobs") ? table : {});
    await openImportModal({ projectId: "prj_1", paths: ["a.csv"] });
    const draft = useImport.getState().pending?.drafts[""];
    closeImport();
    localStorage.clear();
    expect(draft?.remembered).toBe(true);
    expect(draft && names(draft)).toEqual(["Series 1", "Series 2"]);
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

  it("accepts decimal commas and keeps a thousands comma safe unless comma mode is on", () => {
    expect(parseRangeValue("1301,5")).toBe(1301.5);
    expect(parseRangeValue("0,987")).toBe(0.987);
    expect(parseRangeValue("1,300")).toBe(1300);
    expect(parseRangeValue("1,300", ",")).toBe(1.3);
    expect(parseRangeValue("1.300,5", ",")).toBe(1300.5);
    expect(snapRangeIndex(columns, 2, 4, "901,9")).toBe(3);
    expect(snapRangeIndex(columns, 2, 4, "903,1")).toBe(4);
    const small = [{ name: "1" }, { name: "2" }, { name: "902" }];
    expect(snapRangeIndex(small, 0, 2, "1,300")).toBe(2);
    expect(snapRangeIndex(small, 0, 2, "1,300", ",")).toBe(0);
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
