// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/scratchProject.ts — the folder of a project the user has not named yet ("Untitled").
//
// It is `userData/scratch/untitled-<uuid>`, so work can start before a folder is picked. Saving
// moves it to the user's folder. Every path from the page is checked: only such a folder, directly
// in `userData/scratch` and not a link, is ever moved or removed.
import { randomUUID } from "node:crypto";
import {
  constants,
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const SCRATCH_NAME = /^untitled-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PROJECT_FILE = "project.json";
const STALE_MS = 24 * 60 * 60 * 1000;
/** Windows: a virus scanner or indexer may hold a file for a moment. */
const REMOVE = { recursive: true, force: true, maxRetries: 3 } as const;

const scratchRoot = (userData: string): string => join(resolve(userData), "scratch");

/** The answer, or `null` when the file or folder is not there. */
async function ifThere<T>(answer: Promise<T>): Promise<T | null> {
  try {
    return await answer;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Whether `path` is `folder` or in it. */
function isWithin(folder: string, path: string): boolean {
  const rel = relative(folder, path);
  return !isAbsolute(rel) && rel.split(sep)[0] !== "..";
}

/** `path` as one of our scratch folders, `null` when it is gone; throws for any other path. */
async function scratchFolder(path: unknown, userData: string): Promise<string | null> {
  const refused = new Error("scratch project: not a scratch folder");
  if (typeof path !== "string" || !isAbsolute(path)) throw refused;
  const name = basename(path);
  const root = scratchRoot(userData);
  if (!SCRATCH_NAME.test(name) || relative(root, resolve(path)) !== name) throw refused;
  const folder = join(root, name);
  const found = await ifThere(lstat(folder));
  if (found === null) return null;
  if (!found.isDirectory()) throw refused; // also a link or a junction
  return folder;
}

/** Make a new, empty scratch folder and return its absolute path. */
export async function createScratchProject(userData: string): Promise<string> {
  const folder = join(scratchRoot(userData), `untitled-${randomUUID()}`);
  await mkdir(folder, { recursive: true });
  return folder;
}

/** A new folder in `parent`, named like it: `<name>`, else `<name> 2`, … (as the engine does). */
async function makeSubfolder(parent: string): Promise<string> {
  const base = basename(parent) || "project"; // a drive has no name
  for (let number = 1; ; number += 1) {
    const folder = join(parent, number === 1 ? base : `${base} ${String(number)}`);
    try {
      await mkdir(folder);
      return folder;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** Rename the project to `target` (missing or empty); false when it has to be copied instead. */
async function renameProject(source: string, target: string): Promise<boolean> {
  try {
    const found = await ifThere(lstat(target));
    if (found?.isSymbolicLink() === true) return false; // the user's link stays
    // Windows renames onto no existing folder; rmdir only ever takes an empty one.
    if (found !== null) await rmdir(target);
    await rename(source, target);
    return true;
  } catch {
    return false; // another disk (EXDEV), or a folder that is in use
  }
}

/**
 * Copy the project into `target` (missing or empty) without replacing anything. `project.json` goes
 * last, so a copy that was cut off is not taken for a project; a failed one is taken away again.
 */
async function copyProject(source: string, target: string): Promise<void> {
  const existing = await ifThere(readdir(target));
  if (existing === null) await mkdir(target);
  else if (existing.length > 0) throw new Error("scratch project: the target is not empty");
  const copied: string[] = [];
  try {
    for (const name of await readdir(source)) {
      if (name === PROJECT_FILE) continue;
      copied.push(join(target, name));
      await cp(join(source, name), join(target, name), {
        recursive: true,
        force: false,
        errorOnExist: true,
      });
    }
    await copyFile(join(source, PROJECT_FILE), join(target, PROJECT_FILE), constants.COPYFILE_EXCL);
  } catch (error) {
    for (const path of copied) await rm(path, REMOVE);
    if (existing === null) await rmdir(target).catch(() => undefined);
    throw error;
  }
}

/**
 * Move a scratch project to the folder the user picked, and return where it is now. A missing or
 * empty folder becomes the project; a folder with other files gets it in a new subfolder; a folder
 * that is a project already is refused. The engine must have closed the project before.
 */
export async function adoptScratchProject(
  scratchPath: string,
  targetFolder: string,
  userData: string,
): Promise<string> {
  const source = await scratchFolder(scratchPath, userData);
  if (source === null || (await ifThere(lstat(join(source, PROJECT_FILE)))) === null) {
    throw new Error("scratch project: no project in the scratch folder");
  }
  if (typeof targetFolder !== "string" || !isAbsolute(targetFolder)) {
    throw new Error("scratch project: bad target folder");
  }
  const picked = resolve(targetFolder);
  const entries = await ifThere(readdir(picked));
  // By its real path: a link must not lead back into the scratch folder.
  const real =
    entries === null
      ? join(await realpath(dirname(picked)), basename(picked))
      : await realpath(picked);
  if (isWithin(await realpath(scratchRoot(userData)), real)) {
    throw new Error("scratch project: the target is in the scratch folder");
  }
  if (entries?.includes(PROJECT_FILE) === true) {
    throw new Error("scratch project: the target is a project already");
  }
  const target = entries !== null && entries.length > 0 ? await makeSubfolder(picked) : picked;

  if (await renameProject(source, target)) return target;
  await copyProject(source, target);
  // The project is safe in its new place: a scratch folder still in use goes at a later start.
  await rm(source, REMOVE).catch((error: unknown) => {
    console.warn("[scratch] the folder of the moved project is still there", error);
  });
  return target;
}

/** Remove a scratch project; nothing happens when it is gone already. */
export async function cleanupScratchProject(scratchPath: string, userData: string): Promise<void> {
  const folder = await scratchFolder(scratchPath, userData);
  if (folder !== null) await rm(folder, REMOVE);
}

/** When the folder or anything in it last changed, ms. */
async function lastChange(folder: string): Promise<number> {
  let latest = (await lstat(folder)).mtimeMs;
  for (const name of await readdir(folder, { recursive: true })) {
    latest = Math.max(latest, (await lstat(join(folder, name))).mtimeMs);
  }
  return latest;
}

/**
 * At start: remove the scratch projects nothing has touched for a day. Those in `keep` stay, such
 * as the one a restore after a crash is about to open. A folder that cannot go never stops the app.
 */
export async function cleanupStaleScratches(
  userData: string,
  keep: readonly (string | null)[] = [],
): Promise<void> {
  const root = scratchRoot(userData);
  const kept = new Set(keep.map((path) => (path === null ? "" : basename(path))));
  for (const name of (await ifThere(readdir(root))) ?? []) {
    if (!SCRATCH_NAME.test(name) || kept.has(name)) continue;
    try {
      const folder = await scratchFolder(join(root, name), userData);
      if (folder !== null && Date.now() - (await lastChange(folder)) > STALE_MS) {
        await rm(folder, REMOVE);
      }
    } catch (error) {
      console.warn(`[scratch] ${name} was not removed`, error);
    }
  }
}
