// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/recents.ts — projects and data files used lately (plan_phase7.md §2.2, §3.3).
// Projects belong to the active profile, else to this machine; storage failures never throw.
import { create } from "zustand";

import { EngineRequestError } from "@/api/client";

import { openProjectAt } from "./openAt";
import { useProject } from "./project";

export const RECENT_PROJECTS_KEY = "vibechem.recentProjects";
export const RECENT_FILES_KEY = "vibechem.recentFiles";
export const MAX_RECENT_PATHS = 5;

interface Recents {
  /** Full paths, the last one used first. */
  projects: readonly string[];
  files: readonly string[];
}

/**
 * Scratch, test, and OS temp folders that should never be recorded or shown in Recent projects. A
 * folder of the user's own that is called "Temp" is not one.
 */
const TRANSIENT_PROJECT =
  /[\\/]scratch[\\/]untitled-[0-9a-f-]{36}(?:[\\/]|$)|(?:^|[\\/])(?:vc-verify-|vibechem-e2e-)|[\\/]AppData[\\/]Local[\\/]Temp[\\/]|^(?:\/private)?\/(?:tmp|var\/folders)\//i;

/** Whether `path` points to a transient scratch, test, or OS temp project folder. */
export function isTransientProjectPath(path: string): boolean {
  return TRANSIENT_PROJECT.test(path);
}

function read(key: string): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (!Array.isArray(list)) return [];
    const strings = list.filter((item): item is string => typeof item === "string");
    const filtered =
      key === RECENT_PROJECTS_KEY
        ? strings.filter((path) => !isTransientProjectPath(path))
        : strings;
    return filtered.slice(0, MAX_RECENT_PATHS);
  } catch {
    return [];
  }
}

const writer = (key: string) => (list: readonly string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // Private or broken storage: the list lasts until the window closes.
  }
};

const keepHere = writer(RECENT_PROJECTS_KEY);
const keepFiles = writer(RECENT_FILES_KEY);
let keepProjects: (list: string[]) => void = keepHere;

export const useRecents = create<Recents>()(() => ({
  projects: read(RECENT_PROJECTS_KEY),
  files: read(RECENT_FILES_KEY),
}));

const withFirst = (path: string, list: readonly string[]) =>
  [path, ...list.filter((other) => other !== path)].slice(0, MAX_RECENT_PATHS);

function setProjects(projects: string[]): void {
  useRecents.setState({ projects });
  keepProjects(projects);
}

/** Its folder is gone. */
export const forgetProject = (path: string): void => {
  setProjects(useRecents.getState().projects.filter((other) => other !== path));
};

/** Drop transient entries and any recent project folders that no longer exist on disk. */
export async function pruneRecentProjects(): Promise<void> {
  const current = useRecents.getState().projects;
  const nonTransient = current.filter((path) => !isTransientProjectPath(path));
  if (nonTransient.length !== current.length) {
    setProjects(nonTransient);
  }
  if (nonTransient.length === 0) return;
  const check = window.vibechem?.pathsExist;
  if (check === undefined) return;
  let existing: string[];
  try {
    existing = await check(nonTransient);
  } catch {
    return;
  }
  if (!Array.isArray(existing)) return;
  const keepSet = new Set(existing);
  const checkedSet = new Set(nonTransient);
  const latest = useRecents.getState().projects;
  // Preserve any project opened while the IPC check was in flight.
  const pruned = latest.filter((path) => !checkedSet.has(path) || keepSet.has(path));
  if (pruned.length !== latest.length) {
    setProjects(pruned);
  }
}

/** Open a project of the list; one whose folder is gone leaves the list, and the error is thrown. */
export async function openRecent(path: string): Promise<void> {
  try {
    await openProjectAt(path, { addPipeline: true });
  } catch (error) {
    if (error instanceof EngineRequestError && error.problem?.code === "PROJECT_PATH_NOT_FOUND") {
      forgetProject(path);
    }
    throw error;
  }
}

/** The app's own files: an example, a pasted table (main/exampleData.ts, main/importSources.ts). */
const OWN = /[\\/](examples[\\/]example-[a-z-]+\.csv|pasted[\\/][^\\/]+[\\/]pasted-table\.[ct]sv)$/;

/** After an import. A set of many files is left out: one entry could not name it. */
export function recordFiles(paths: readonly string[]): void {
  const [path] = paths;
  if (paths.length !== 1 || path === undefined || OWN.test(path)) return;
  const files = withFirst(path, useRecents.getState().files);
  useRecents.setState({ files });
  keepFiles(files);
}

/** Takes the projects of a profile and how to keep them; `null` is "no profile": this machine's. */
export function bindRecentProjects(
  projects: readonly string[] | null,
  keep: (projects: string[]) => void = keepHere,
): void {
  keepProjects = projects === null ? keepHere : keep;
  useRecents.setState({
    projects:
      projects?.filter((path) => !isTransientProjectPath(path)).slice(0, MAX_RECENT_PATHS) ??
      read(RECENT_PROJECTS_KEY),
  });
  // The start screen has looked already when the list of a profile comes.
  void pruneRecentProjects();
}

/** The last part of a path, and the folder it is in. */
export function splitPath(path: string): { name: string; folder: string } {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return { name: path.slice(at + 1), folder: path.slice(0, Math.max(at, 0)) };
}

// Every way to open or save a project ends here; an untitled or transient one is never listed.
useProject.subscribe(({ project, isScratch }, before) => {
  if (!project?.path || isScratch || isTransientProjectPath(project.path)) return;
  if (project.path === before.project?.path && !before.isScratch) return;
  setProjects(withFirst(project.path, useRecents.getState().projects));
});
