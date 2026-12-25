// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/scratchProject.test.ts — the folder of an "Untitled" project.
// @vitest-environment node
import { existsSync } from "node:fs";
import type * as FsPromises from "node:fs/promises";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  adoptScratchProject,
  cleanupScratchProject,
  cleanupStaleScratches,
  createScratchProject,
} from "./scratchProject";

/** The error code a call fails with, as on another disk (EXDEV) or a full one (ENOSPC). */
const fail = vi.hoisted(() => ({ rename: null as string | null, copyFile: null as string | null }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>();
  const orFail =
    <A extends unknown[]>(name: keyof typeof fail, real: (...args: A) => Promise<void>) =>
    (...args: A): Promise<void> => {
      const code = fail[name];
      return code === null
        ? real(...args)
        : Promise.reject(Object.assign(new Error(code), { code }));
    };
  return { ...fs, rename: orFail("rename", fs.rename), copyFile: orFail("copyFile", fs.copyFile) };
});

let base = "";
let userData = "";
beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "vibechem-scratch-")));
  userData = join(base, "profile");
  await mkdir(userData);
});
afterEach(async () => {
  fail.rename = null;
  fail.copyFile = null;
  await rm(base, { recursive: true, force: true });
});

/** A scratch folder with a project in it, as the engine leaves it. */
async function scratchWithProject(): Promise<string> {
  const folder = await createScratchProject(userData);
  await mkdir(join(folder, "data", "ds_1"), { recursive: true });
  await writeFile(join(folder, "data", "ds_1", "x.bin"), "spectra");
  await mkdir(join(folder, "pipelines"));
  await writeFile(join(folder, "project.json"), "{}");
  return folder;
}

async function expectProject(folder: string): Promise<void> {
  expect((await readdir(folder)).sort()).toEqual(["data", "pipelines", "project.json"]);
  expect(await readFile(join(folder, "project.json"), "utf8")).toBe("{}");
  expect(await readFile(join(folder, "data", "ds_1", "x.bin"), "utf8")).toBe("spectra");
}

/** Paths that are not scratch folders; the first six are folders that must survive. */
async function outsiders(): Promise<string[]> {
  const scratch = await createScratchProject(userData);
  const name = basename(scratch);
  const folders = [
    base,
    userData,
    join(userData, "scratch"),
    join(userData, "scratch", "other"),
    join(base, name),
    join(scratch, name), // the right name, but too deep
  ];
  for (const folder of folders) await mkdir(folder, { recursive: true });
  return [
    ...folders,
    `${scratch}/../..`,
    `${scratch}/../../../${name}`,
    `profile/scratch/${name}`,
    name,
    "",
  ];
}

describe("createScratchProject", () => {
  it("makes a new empty folder in userData/scratch each time", async () => {
    const [one, two] = [await createScratchProject(userData), await createScratchProject(userData)];
    expect(one).not.toBe(two);
    for (const folder of [one, two]) {
      expect(dirname(folder)).toBe(join(userData, "scratch"));
      expect(basename(folder)).toMatch(/^untitled-[0-9a-f-]{36}$/);
      expect(await readdir(folder)).toEqual([]);
    }
  });
});

describe.each([
  ["on the same disk", null],
  ["to another disk", "EXDEV"],
])("adoptScratchProject %s", (_name, code) => {
  beforeEach(() => {
    fail.rename = code;
  });

  it("makes a missing or an empty folder the project", async () => {
    const empty = join(base, "Empty");
    await mkdir(empty);
    for (const target of [join(base, "New"), empty]) {
      const scratch = await scratchWithProject();
      expect(await adoptScratchProject(scratch, target, userData)).toBe(target);
      await expectProject(target);
      expect(existsSync(scratch)).toBe(false);
    }
  });

  it("puts the project in a new subfolder of a folder with other files", async () => {
    const target = join(base, "Work");
    await mkdir(target);
    await writeFile(join(target, "notes.txt"), "mine");
    for (const name of ["Work", "Work 2"]) {
      const adopted = await adoptScratchProject(await scratchWithProject(), target, userData);
      expect(adopted).toBe(join(target, name));
      await expectProject(adopted);
    }
    expect(await readFile(join(target, "notes.txt"), "utf8")).toBe("mine");
  });

  it("refuses a folder that is a project, and leaves both as they are", async () => {
    const target = join(base, "Other project");
    await mkdir(target);
    await writeFile(join(target, "project.json"), "theirs");
    const scratch = await scratchWithProject();
    await expect(adoptScratchProject(scratch, target, userData)).rejects.toThrow("already");
    expect(await readdir(target)).toEqual(["project.json"]);
    expect(await readFile(join(target, "project.json"), "utf8")).toBe("theirs");
    await expectProject(scratch);
  });
});

describe("adoptScratchProject", () => {
  it("keeps the scratch project and takes a half copy away when the copy fails", async () => {
    fail.rename = "EXDEV";
    fail.copyFile = "ENOSPC";
    const scratch = await scratchWithProject();
    const empty = join(base, "Empty");
    await mkdir(empty);
    for (const target of [empty, join(base, "New")]) {
      await expect(adoptScratchProject(scratch, target, userData)).rejects.toThrow("ENOSPC");
      expect(existsSync(target) ? await readdir(target) : []).toEqual([]);
    }
    await expectProject(scratch);
  });

  it("refuses a source that is not a scratch folder, or has no project", async () => {
    const target = join(base, "Target");
    for (const path of await outsiders()) {
      await expect(adoptScratchProject(path, target, userData), path).rejects.toThrow(
        "not a scratch folder",
      );
    }
    const empty = await createScratchProject(userData);
    await expect(adoptScratchProject(empty, target, userData)).rejects.toThrow("no project");
    expect(existsSync(target)).toBe(false);
  });

  it("refuses a target that is relative, in no folder, or in the scratch folder", async () => {
    const scratch = await scratchWithProject();
    const link = join(base, "link");
    await symlink(join(userData, "scratch"), link, "junction");
    for (const target of [
      "Target",
      "",
      join(base, "missing", "Target"),
      scratch,
      join(scratch, "data"),
      join(userData, "scratch", "Target"),
      link,
      join(link, "Target"),
    ]) {
      await expect(adoptScratchProject(scratch, target, userData), target).rejects.toThrow();
    }
    await expectProject(scratch);
  });
});

describe("cleanupScratchProject", () => {
  it("removes a scratch project, and does nothing when it is gone", async () => {
    const [scratch, other] = [await scratchWithProject(), await scratchWithProject()];
    await cleanupScratchProject(scratch, userData);
    await cleanupScratchProject(scratch, userData);
    expect(existsSync(scratch)).toBe(false);
    await expectProject(other);
  });

  it("refuses every path that is not a scratch folder", async () => {
    const paths = await outsiders();
    for (const path of paths) {
      await expect(cleanupScratchProject(path, userData), path).rejects.toThrow(
        "not a scratch folder",
      );
    }
    expect(paths.slice(0, 6).every((path) => existsSync(path))).toBe(true);
  });

  it("refuses a link that has the name of a scratch folder", async () => {
    const outside = join(base, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "keep.txt"), "keep");
    const link = await createScratchProject(userData);
    await rm(link, { recursive: true });
    await symlink(outside, link, "junction");
    await expect(cleanupScratchProject(link, userData)).rejects.toThrow("not a scratch folder");
    expect(await readdir(outside)).toEqual(["keep.txt"]);
  });
});

describe("cleanupStaleScratches", () => {
  /** Sets the time of a folder and of everything in it. */
  async function age(folder: string, hours: number): Promise<void> {
    const at = new Date(Date.now() - hours * 3_600_000);
    const inside = await readdir(folder, { recursive: true });
    for (const name of [...inside, "."]) await utimes(join(folder, name), at, at);
  }

  it("does nothing without a scratch folder", async () => {
    await cleanupStaleScratches(userData);
    expect(await readdir(userData)).toEqual([]);
  });

  it("removes only the scratch projects nothing has touched for a day", async () => {
    const empty = await createScratchProject(userData);
    const old = await scratchWithProject();
    const young = await scratchWithProject();
    const edited = await scratchWithProject();
    const kept = await scratchWithProject();
    const foreign = join(userData, "scratch", "my files");
    await mkdir(foreign);
    for (const folder of [empty, old, edited, kept, foreign]) await age(folder, 25);
    await age(young, 23);
    await writeFile(join(edited, "data", "ds_1", "x.bin"), "spectra"); // deep inside, just now
    await cleanupStaleScratches(userData, [kept, null]);
    expect([empty, old].filter((folder) => existsSync(folder))).toEqual([]);
    expect([young, edited, kept, foreign].every((folder) => existsSync(folder))).toBe(true);
  });
});
