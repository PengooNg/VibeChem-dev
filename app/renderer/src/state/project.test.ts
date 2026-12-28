// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/project.test.ts — "New project" in a chosen folder (plan_phase7.md §3.1).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

const toasted = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: toasted } }));

import { openProjectAt } from "./openAt";
import { usePipeline } from "./pipeline";
import {
  markSaved,
  newProject,
  openProject,
  type Project,
  saveProject,
  useProject,
} from "./project";

afterEach(() => {
  delete window.vibechem;
  useProject.setState({ project: null, save: null, error: null, checked: null });
  request.mockReset();
});

describe("newProject", () => {
  it("asks for a new subfolder when the chosen folder has files", async () => {
    Object.assign(window, {
      vibechem: { pickFolder: () => Promise.resolve("C:\\data\\gasoline") },
    });
    const made = { project_id: "prj_1", name: "gasoline", path: "C:\\data\\gasoline\\gasoline" };
    request.mockResolvedValueOnce(made).mockResolvedValueOnce({ pipeline_id: "ppl_1" });

    await newProject("New project");

    expect(request.mock.calls[0]?.slice(1)).toEqual([
      "post",
      "/api/v1/projects",
      { body: { path: "C:\\data\\gasoline", name: "gasoline", create_subfolder: true } },
    ]);
    expect(useProject.getState().project).toEqual(made); // the engine's path, not the chosen one
  });
});

describe("leaving an untitled project", () => {
  const SCRATCH = {
    project_id: "prj_s",
    name: "Untitled project",
    path: "/user/scratch/untitled-0f8fad5b-d9cb-469f-a165-70867728950e",
  } as Project;
  const NEXT = { project_id: "prj_2", name: "next", path: "/data/next" } as Project;
  const DOC = {
    pipeline_id: "ppl_1",
    name: "p",
    revision: 0,
    format_version: 3,
    nodes: [],
    edges: [],
    created_at: "2026-12-25T00:00:00Z",
    updated_at: "2026-12-25T00:00:00Z",
  };
  const confirmUnsaved = vi.fn();
  const cleanupScratch = vi.fn(() => Promise.resolve());
  const adoptScratch = vi.fn();
  const pickFolder = vi.fn();
  let datasets: object[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    datasets = [];
    pickFolder.mockResolvedValue(NEXT.path);
    window.vibechem = {
      pickFolder,
      project: { confirmUnsaved, cleanupScratch, adoptScratch },
    } as never;
    request.mockImplementation(
      (
        _c: unknown,
        method: string,
        route: string,
        given?: { body?: { path?: string; name?: string } },
      ) => {
        if (route.endsWith("/datasets")) return Promise.resolve({ datasets });
        if (route.endsWith("/validate")) {
          return Promise.resolve({ valid: true, leakage_safe: true, stale_nodes: [], issues: [] });
        }
        if (route.endsWith("/pipelines")) {
          return Promise.resolve(method === "get" ? { pipelines: [DOC] } : DOC);
        }
        if (route.endsWith("{pipeline_id}")) return Promise.resolve(DOC);
        if (route.endsWith("/close")) return Promise.resolve(undefined);
        const { project } = useProject.getState();
        if (method === "patch") return Promise.resolve({ ...project, ...given?.body });
        const path = given?.body?.path;
        return Promise.resolve(path === SCRATCH.path ? SCRATCH : { ...NEXT, path });
      },
    );
    usePipeline.getState().load(DOC as never);
    markSaved();
    useProject.setState({ project: SCRATCH, isScratch: true });
  });
  afterEach(() => {
    useProject.setState({ isScratch: false });
    usePipeline.setState(usePipeline.getInitialState());
  });

  const ways = [
    ["newProject", () => newProject("New")],
    ["openProject", () => openProject("Open")],
    ["openProjectAt", () => openProjectAt(NEXT.path)],
  ] as const;

  it.each(ways)("%s keeps it when the user cancels", async (_name, leave) => {
    datasets = [{ dataset_id: "ds_1" }];
    confirmUnsaved.mockResolvedValue("cancel");
    await leave();
    expect(useProject.getState()).toMatchObject({ project: SCRATCH, isScratch: true });
    expect(pickFolder).not.toHaveBeenCalled();
    expect(cleanupScratch).not.toHaveBeenCalled();
  });

  it.each(ways)("%s removes it only once it is discarded and replaced", async (_name, leave) => {
    datasets = [{ dataset_id: "ds_1" }];
    confirmUnsaved.mockResolvedValue("discard");
    await leave();
    expect(useProject.getState()).toMatchObject({ project: NEXT, isScratch: false });
    expect(cleanupScratch).toHaveBeenCalledExactlyOnceWith(SCRATCH.path);
  });

  it.each(ways)("%s does not ask about an empty one", async (_name, leave) => {
    await leave();
    expect(confirmUnsaved).not.toHaveBeenCalled();
    expect(useProject.getState().project).toEqual(NEXT);
  });

  it("saves it first when asked to, and removes nothing", async () => {
    datasets = [{ dataset_id: "ds_1" }];
    confirmUnsaved.mockResolvedValue("save");
    pickFolder.mockResolvedValueOnce("/data/mine");
    adoptScratch.mockResolvedValue("/data/mine");
    await openProject("Open");
    expect(adoptScratch).toHaveBeenCalledWith(SCRATCH.path, "/data/mine");
    expect(useProject.getState()).toMatchObject({ project: NEXT, isScratch: false });
    expect(cleanupScratch).not.toHaveBeenCalled();
    expect(toasted).toHaveBeenCalledWith("Project saved to /data/mine");
  });

  it("takes the name of the folder it is saved in", async () => {
    pickFolder.mockResolvedValueOnce("/data/Honey NIR");
    adoptScratch.mockResolvedValue("/data/Honey NIR");
    await saveProject("Save");
    expect(useProject.getState()).toMatchObject({
      project: { name: "Honey NIR", path: "/data/Honey NIR" },
      isScratch: false,
    });
  });

  it("stays when the folder dialog of that save is cancelled", async () => {
    datasets = [{ dataset_id: "ds_1" }];
    confirmUnsaved.mockResolvedValue("save");
    pickFolder.mockResolvedValue(null);
    await openProject("Open");
    expect(useProject.getState()).toMatchObject({ project: SCRATCH, isScratch: true });
  });

  it("starts a new project with an empty canvas after Discard", async () => {
    usePipeline.getState().add("preprocess.snv");
    confirmUnsaved.mockResolvedValue("discard");
    await newProject("New");
    expect(usePipeline.getState().nodes).toEqual([]);
    expect(usePipeline.getState().meta?.pipeline_id).toBe("ppl_1");
  });

  it("is still untitled when it cannot be moved to the chosen folder", async () => {
    const refused = new Error("the target is a project already");
    adoptScratch.mockRejectedValue(refused);
    await expect(saveProject("Save")).rejects.toBe(refused);
    expect(useProject.getState()).toMatchObject({ project: SCRATCH, isScratch: true });
  });

  it("is still untitled when the next project cannot be opened", async () => {
    confirmUnsaved.mockResolvedValue("discard");
    datasets = [{ dataset_id: "ds_1" }];
    const answer = request.getMockImplementation();
    const damaged = new Error("damaged");
    request.mockImplementation((...call: unknown[]) => {
      const body = (call[3] as { body?: { path?: string } } | undefined)?.body;
      return body?.path === NEXT.path ? Promise.reject(damaged) : answer?.(...call);
    });
    await expect(openProject("Open")).rejects.toBe(damaged);
    expect(useProject.getState()).toMatchObject({ project: SCRATCH, isScratch: true });
    expect(cleanupScratch).not.toHaveBeenCalled();
  });

  it("is untitled again when it is restored after a crash, and is never removed then", async () => {
    useProject.setState({ project: null, isScratch: false });
    await openProjectAt(SCRATCH.path);
    expect(useProject.getState()).toMatchObject({ project: SCRATCH, isScratch: true });
    await openProjectAt(SCRATCH.path);
    expect(confirmUnsaved).not.toHaveBeenCalled();
    expect(cleanupScratch).not.toHaveBeenCalled();
  });
});
