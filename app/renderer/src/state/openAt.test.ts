// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/openAt.test.ts — opening a project by its path, and a `.vcz` copy (F11).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

import { EngineRequestError } from "@/api/client";

import { openProjectArchive, openProjectAt } from "./openAt";
import { usePipeline } from "./pipeline";
import { markSaved, newProject, openProject, type Project, useProject } from "./project";

const OLD = { project_id: "prj_old", name: "old", path: "/data/old" } as Project;
const NEW = { project_id: "prj_new", name: "Honey", path: "/data/Honey" } as Project;
const DOC = {
  format_version: 3,
  pipeline_id: "ppl_1",
  name: "p",
  revision: 0,
  nodes: [],
  edges: [],
  groups: [],
  frames: [],
  annotations: [],
  created_at: "2026-12-24T00:00:00Z",
  updated_at: "2026-12-24T00:00:00Z",
};
const TEXTS = { file: "Choose a copy", filter: "Project copy", folder: "Choose a folder" };

const pickProjectArchive = vi.fn();
const pickFolder = vi.fn();
/** The engine's answers by route; a function decides itself. */
let answers: Record<string, unknown>;
const calls = () => request.mock.calls.map((call) => `${String(call[1])} ${String(call[2])}`);

beforeEach(() => {
  pickProjectArchive.mockResolvedValue("/in/Honey.vcz");
  pickFolder.mockResolvedValue("/data");
  Object.assign(window, { vibechem: { pickProjectArchive, pickFolder } });
  answers = {
    "post /api/v1/projects/unpack": { path: NEW.path },
    "post /api/v1/projects/open": NEW,
    "get /api/v1/projects/{project_id}/pipelines": { pipelines: [{ pipeline_id: "ppl_1" }] },
    "get /api/v1/projects/{project_id}/pipelines/{pipeline_id}": DOC,
    "post /api/v1/projects/{project_id}/pipelines": DOC,
    "post /api/v1/projects/{project_id}/pipelines/{pipeline_id}/validate": {
      valid: true,
      leakage_safe: true,
      stale_nodes: [],
      issues: [],
    },
  };
  request.mockImplementation(async (_c: unknown, method: string, path: string, given: unknown) => {
    await Promise.resolve();
    const answer = answers[`${method} ${path}`];
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? (answer as (given: unknown) => unknown)(given) : answer;
  });
});

afterEach(() => {
  delete window.vibechem;
  useProject.setState({ project: null, save: null, error: null, checked: null });
  usePipeline.setState(usePipeline.getInitialState());
  vi.resetAllMocks();
});

describe("openProjectArchive", () => {
  it("unpacks the chosen copy into the chosen folder and opens the new folder", async () => {
    await openProjectArchive(TEXTS);

    expect(pickProjectArchive).toHaveBeenCalledWith(TEXTS.file, TEXTS.filter);
    expect(pickFolder).toHaveBeenCalledWith(TEXTS.folder);
    expect(request.mock.calls[0]?.slice(1)).toEqual([
      "post",
      "/api/v1/projects/unpack",
      { body: { archive_path: "/in/Honey.vcz", path: "/data" } },
    ]);
    expect(request.mock.calls[1]?.slice(1)).toEqual([
      "post",
      "/api/v1/projects/open",
      { body: { path: NEW.path } }, // the engine's folder, not the chosen one
    ]);
    expect(useProject.getState().project).toEqual(NEW);
    expect(usePipeline.getState().meta?.pipeline_id).toBe("ppl_1");
  });

  it("does nothing when a dialog is cancelled", async () => {
    pickProjectArchive.mockResolvedValueOnce(null);
    await openProjectArchive(TEXTS);
    expect(pickFolder).not.toHaveBeenCalled();
    pickFolder.mockResolvedValueOnce(null);
    await openProjectArchive(TEXTS);
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps the open project when the archive is refused", async () => {
    useProject.setState({ project: OLD, save: "saved" });
    answers["post /api/v1/projects/unpack"] = new EngineRequestError(422);
    await expect(openProjectArchive(TEXTS)).rejects.toThrow("HTTP 422");
    expect(calls()).toEqual(["post /api/v1/projects/unpack"]);
    expect(useProject.getState().project).toBe(OLD);
  });

  it("closes the project the engine has open, then opens the new one", async () => {
    useProject.setState({ project: OLD, save: "saved" });
    let closed = false;
    answers["post /api/v1/projects/open"] = () => {
      if (closed) return NEW;
      throw new EngineRequestError(409, {
        code: "PROJECT_ALREADY_OPEN",
        params: { project_id: OLD.project_id },
      } as never);
    };
    answers["get /api/v1/projects/{project_id}"] = OLD;
    answers["post /api/v1/projects/{project_id}/close"] = () => {
      closed = true;
    };
    await openProjectArchive(TEXTS);
    expect(closed).toBe(true);
    expect(useProject.getState().project).toEqual(NEW);
  });

  it("gives a project without a pipeline its first one", async () => {
    answers["get /api/v1/projects/{project_id}/pipelines"] = { pipelines: [] };
    await openProjectArchive(TEXTS);
    expect(calls()).toContain("post /api/v1/projects/{project_id}/pipelines");
    expect(usePipeline.getState().meta?.pipeline_id).toBe("ppl_1");
  });

  it("starts no second copy while the first one is opened", async () => {
    await Promise.all([openProjectArchive(TEXTS), openProjectArchive(TEXTS)]);
    expect(pickProjectArchive).toHaveBeenCalledTimes(1);
    expect(calls().filter((call) => call.endsWith("/unpack"))).toHaveLength(1);

    pickProjectArchive.mockResolvedValue(null); // the next one may start, whatever became of it
    await openProjectArchive(TEXTS);
    answers["post /api/v1/projects/unpack"] = new EngineRequestError(422);
    pickProjectArchive.mockResolvedValue("/in/Honey.vcz");
    await expect(openProjectArchive(TEXTS)).rejects.toThrow("HTTP 422");
    await expect(openProjectArchive(TEXTS)).rejects.toThrow("HTTP 422");
    expect(pickProjectArchive).toHaveBeenCalledTimes(4);
  });

  it("leaves a project alone that was opened while the copy was unpacked", async () => {
    // a copy keeps the project's id, so only the folder tells the two apart
    const other = { ...OLD, path: "/data/other" };
    useProject.setState({ project: OLD, save: "saved" });
    answers["post /api/v1/projects/unpack"] = () => {
      useProject.setState({ project: other });
      return { path: NEW.path };
    };
    await openProjectArchive(TEXTS);
    expect(calls()).toEqual(["post /api/v1/projects/unpack"]);
    expect(useProject.getState().project).toBe(other);
  });

  it("fails in a plain browser, which has no file dialogs", async () => {
    delete window.vibechem;
    await expect(openProjectArchive(TEXTS)).rejects.toBeInstanceOf(EngineRequestError);
  });
});

/** An engine with one open project, as the real one: opening another needs the first closed. */
describe("a new project that cannot be shown", () => {
  const OLD_DOC = {
    ...DOC,
    pipeline_id: "ppl_old",
    nodes: [
      {
        node_id: "nd_1",
        block_id: "preprocess.snv",
        block_version: "1.0.0",
        params: {},
        label: null,
        position: { x: 0, y: 0 },
      },
    ],
  };
  const LIST = "get /api/v1/projects/{project_id}/pipelines";
  const PUT = "put /api/v1/projects/{project_id}/pipelines/{pipeline_id}";
  const damaged = new EngineRequestError(422, { code: "PIPELINE_FILE_INVALID" } as never);
  let held: Project | null;

  beforeEach(() => {
    held = OLD;
    answers[LIST] = damaged;
    answers["post /api/v1/projects/open"] = ({ body }: { body: { path: string } }) => {
      if (held !== null) {
        throw new EngineRequestError(409, {
          code: "PROJECT_ALREADY_OPEN",
          params: { project_id: held.project_id },
        } as never);
      }
      return (held = body.path === OLD.path ? OLD : NEW);
    };
    answers["post /api/v1/projects"] = () => (held = NEW);
    answers["get /api/v1/projects/{project_id}"] = () => held;
    answers["post /api/v1/projects/{project_id}/close"] = (given: {
      path: { project_id: string };
    }) => {
      expect(given.path.project_id).toBe(held?.project_id);
      held = null;
    };
    answers["get /api/v1/projects/{project_id}/pipelines/{pipeline_id}"] = OLD_DOC;
    answers[PUT] = ({ body }: { body: object }) => ({ ...body, revision: 1 });
    useProject.setState({ project: OLD, save: "saved" });
    usePipeline.getState().load(OLD_DOC as never);
    markSaved();
  });

  const expectOldBack = () => {
    expect(held).toBe(OLD);
    expect(useProject.getState()).toMatchObject({ project: OLD, save: "saved", error: null });
    expect(usePipeline.getState().meta?.pipeline_id).toBe("ppl_old");
    expect(usePipeline.getState().nodes).toHaveLength(1);
  };

  it("opens the old project again after a copy with a damaged pipeline", async () => {
    await expect(openProjectArchive(TEXTS)).rejects.toBe(damaged);
    expectOldBack();
  });

  it("opens the old project again when the chosen folder holds a damaged one", async () => {
    pickFolder.mockResolvedValue(NEW.path);
    await expect(openProject("Open")).rejects.toBe(damaged);
    expectOldBack();
  });

  it("opens the old project again when a new one cannot be created", async () => {
    const full = new EngineRequestError(422, { code: "PROJECT_PATH_NOT_WRITABLE" } as never);
    answers["post /api/v1/projects"] = full;
    await expect(newProject("New")).rejects.toBe(full);
    expectOldBack();
  });

  it("saves the canvas before it closes the old project, and keeps what is drawn meanwhile", async () => {
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, position: { x: 9, y: 9 } })),
    }));
    answers[LIST] = () => {
      usePipeline.setState((s) => ({
        nodes: s.nodes.map((n) => ({ ...n, position: { x: 50, y: 50 } })),
      }));
      throw damaged;
    };
    await expect(openProjectAt(NEW.path)).rejects.toBe(damaged);
    expect(calls().indexOf(PUT)).toBeLessThan(calls().indexOf("post /api/v1/projects/open"));
    const puts = request.mock.calls.filter((call) => call[1] === "put");
    const saved = puts.map((call) => (call[3] as { body: typeof OLD_DOC }).body.nodes[0]?.position);
    expect(saved).toEqual([
      { x: 9, y: 9 },
      { x: 50, y: 50 },
    ]);
    expectOldBack();
  });

  it("changes nothing when the canvas cannot be saved", async () => {
    usePipeline.setState((s) => ({
      nodes: s.nodes.map((n) => ({ ...n, position: { x: 9, y: 9 } })),
    }));
    answers[PUT] = new EngineRequestError(500);
    await expect(openProjectAt(NEW.path)).rejects.toThrow("HTTP 500");
    expect(held).toBe(OLD);
    expect(useProject.getState().project).toBe(OLD);
  });

  it("ends with no project and an empty canvas when the old one is gone too", async () => {
    const open = answers["post /api/v1/projects/open"] as (given: unknown) => Project;
    answers["post /api/v1/projects/open"] = (given: { body: { path: string } }) => {
      if (held === null && given.body.path === OLD.path) throw new EngineRequestError(422);
      return open(given);
    };
    await expect(openProjectAt(NEW.path)).rejects.toBe(damaged);
    expect(held).toBeNull();
    expect(useProject.getState()).toMatchObject({ project: null, save: null, error: null });
    expect(usePipeline.getState()).toMatchObject({ meta: null, nodes: [] });
  });

  it("keeps the old project for the restart when the engine stops meanwhile", async () => {
    const down = new EngineRequestError(0);
    answers[LIST] = () => {
      answers["post /api/v1/projects/open"] = down;
      throw down;
    };
    await expect(openProjectAt(NEW.path)).rejects.toBe(down);
    expect(useProject.getState().project).toBe(OLD); // `reopenAfterRestart` opens it again
    expect(usePipeline.getState().nodes).toHaveLength(1);
  });

  it("leaves no project open when there was none, as after a crash", async () => {
    held = null;
    useProject.setState({ project: null, save: null });
    usePipeline.setState(usePipeline.getInitialState());
    await expect(openProjectAt(NEW.path, { pipelineId: "ppl_1" })).rejects.toBe(damaged);
    expect(held).toBeNull();
    expect(useProject.getState().project).toBeNull();
  });
});
