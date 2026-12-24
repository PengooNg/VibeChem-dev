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

import { openProjectArchive } from "./openAt";
import { usePipeline } from "./pipeline";
import { type Project, useProject } from "./project";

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
  request.mockImplementation(async (_c: unknown, method: string, path: string) => {
    await Promise.resolve();
    const answer = answers[`${method} ${path}`];
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? (answer as () => unknown)() : answer;
  });
});

afterEach(() => {
  delete window.vibechem;
  useProject.setState({ project: null, save: null, error: null, checked: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [] });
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

  it("fails in a plain browser, which has no file dialogs", async () => {
    delete window.vibechem;
    await expect(openProjectArchive(TEXTS)).rejects.toBeInstanceOf(EngineRequestError);
  });
});
