// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/recents.test.ts — the projects and files used lately.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EngineRequestError } from "@/api/client";

import { type Project, useProject } from "./project";
import {
  bindRecentProjects,
  isTransientProjectPath,
  MAX_RECENT_PATHS,
  openRecent,
  pruneRecentProjects,
  RECENT_PROJECTS_KEY,
  recordFiles,
  splitPath,
  useRecents,
} from "./recents";

const openProjectAt = vi.hoisted(() => vi.fn());
vi.mock("./openAt", () => ({ openProjectAt }));

const project = (path: string) => ({ project_id: path, name: "P", path }) as unknown as Project;
const kept = () => JSON.parse(localStorage.getItem(RECENT_PROJECTS_KEY) ?? "[]") as string[];

beforeEach(() => {
  localStorage.clear();
  useProject.setState({ project: null, isScratch: false });
  bindRecentProjects(null);
  useRecents.setState({ files: [] });
});

afterEach(() => {
  delete window.vibechem;
});

describe("recent projects", () => {
  it("lists the last opened first, each once, and no more than the limit", () => {
    for (const path of ["/1", "/2", "/3", "/4", "/5", "/6", "/3"]) {
      useProject.setState({ project: project(path) });
    }
    expect(useRecents.getState().projects).toEqual(["/3", "/6", "/5", "/4", "/2"]);
    expect(kept()).toHaveLength(MAX_RECENT_PATHS);
  });

  it("takes an untitled project only once it is saved", () => {
    useProject.setState({ project: project("/tmp/untitled"), isScratch: true });
    expect(useRecents.getState().projects).toEqual([]);
    useProject.setState({ project: project("/data/Honey"), isScratch: false });
    expect(useRecents.getState().projects).toEqual(["/data/Honey"]);
  });

  it("forgets a project whose folder is gone, and keeps it after any other error", async () => {
    useProject.setState({ project: project("/a") });
    const refused = (code: string) =>
      new EngineRequestError(422, { code, params: {} } as EngineRequestError["problem"]);
    openProjectAt.mockRejectedValueOnce(refused("PROJECT_ALREADY_OPEN"));
    await expect(openRecent("/a")).rejects.toThrow();
    expect(kept()).toEqual(["/a"]);
    openProjectAt.mockRejectedValueOnce(refused("PROJECT_PATH_NOT_FOUND"));
    await expect(openRecent("/a")).rejects.toThrow();
    expect(kept()).toEqual([]);
  });

  it("keeps those of a profile in the profile", () => {
    const keep = vi.fn();
    useProject.setState({ project: project("/mine") });
    bindRecentProjects(["/lab"], keep);
    expect(useRecents.getState().projects).toEqual(["/lab"]);
    useProject.setState({ project: project("/lab2") });
    expect(keep).toHaveBeenCalledWith(["/lab2", "/lab"]);
    bindRecentProjects(null);
    expect(useRecents.getState().projects).toEqual(["/mine"]);
  });

  it("identifies and excludes scratch, test, and OS temp folders from recording and loading", () => {
    const transient = [
      "C:\\Users\\u\\AppData\\Roaming\\VibeChem\\scratch\\untitled-550e8400-e29b-41d4-a716-446655440000",
      "/home/u/.config/VibeChem/scratch/untitled-550e8400-e29b-41d4-a716-446655440000",
      "C:\\Users\\u\\AppData\\Local\\Temp\\my-proj",
      "/tmp/demo-project",
      "/private/tmp/demo-project",
      "/var/folders/ab/T/vc-verify-123/proj",
      "/var/folders/ab/T/vibechem-e2e-xyz/proj",
    ];
    for (const path of transient) {
      expect(isTransientProjectPath(path), path).toBe(true);
      useProject.setState({ project: project(path), isScratch: false });
    }
    expect(useRecents.getState().projects).toEqual([]);

    const real = [
      "C:\\lab\\Honey NIR",
      "/data/templates/NIR",
      "/home/u/attempts/oil",
      "D:\\Temp\\run1",
    ];
    for (const path of real) {
      expect(isTransientProjectPath(path), path).toBe(false);
    }

    localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify([...transient, ...real]));
    bindRecentProjects(null);
    expect(useRecents.getState().projects).toEqual(real);
  });

  it("prunes folders deleted from disk via window.vibechem.pathsExist", async () => {
    useProject.setState({ project: project("/lab/gone") });
    useProject.setState({ project: project("/lab/kept") });
    const pathsExist = vi.fn().mockResolvedValue(["/lab/kept"]);
    window.vibechem = { pathsExist } as unknown as NonNullable<Window["vibechem"]>;

    await pruneRecentProjects();
    expect(pathsExist).toHaveBeenCalledWith(["/lab/kept", "/lab/gone"]);
    expect(useRecents.getState().projects).toEqual(["/lab/kept"]);
    expect(kept()).toEqual(["/lab/kept"]);
  });

  it("prunes the list of a profile, which comes after the start screen", async () => {
    const pathsExist = vi.fn().mockResolvedValue(["/lab/kept"]);
    window.vibechem = { pathsExist } as unknown as NonNullable<Window["vibechem"]>;
    const keep = vi.fn();
    bindRecentProjects(["/lab/gone", "/lab/kept"], keep);
    await vi.waitFor(() => {
      expect(keep).toHaveBeenCalledWith(["/lab/kept"]);
    });
  });
});

describe("recent files", () => {
  it("leaves out sets of files and the files the app wrote itself", () => {
    recordFiles(["C:\\data\\honey.csv"]);
    recordFiles(["/a.spc", "/b.spc"]);
    recordFiles(["/home/u/VibeChem/examples/example-wheat-nir.csv"]);
    recordFiles(["C:\\u\\pasted\\1f-2\\pasted-table.tsv"]);
    expect(useRecents.getState().files).toEqual(["C:\\data\\honey.csv"]);
  });

  it("names a file and its folder on every system", () => {
    expect(splitPath("C:\\data\\honey.csv")).toEqual({ name: "honey.csv", folder: "C:\\data" });
    expect(splitPath("/data/honey.csv")).toEqual({ name: "honey.csv", folder: "/data" });
  });
});
