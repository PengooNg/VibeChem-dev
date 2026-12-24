// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/trashPipeline.test.ts — path validation, junction/symlink rejection, and copy-then-trash
// behaviour for `pipeline:trash-file` (REVIEW-S3 B1/B2/S2).
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trashPipelineCopy } from "./trashPipeline";

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "vibechem-trash-test-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeProject(name = "demo"): { projectDir: string; pipelinesDir: string } {
  const projectDir = join(root, name);
  const pipelinesDir = join(projectDir, "pipelines");
  mkdirSync(pipelinesDir, { recursive: true });
  writeFileSync(join(projectDir, "project.json"), "{}");
  return { projectDir, pipelinesDir };
}

describe("trashPipelineCopy", () => {
  it("trashes a named copy and leaves the live project file intact for the engine to delete", async () => {
    const { projectDir, pipelinesDir } = makeProject();
    const live = join(pipelinesDir, "ppl_1.vcp.json");
    writeFileSync(live, '{"nodes":[]}');
    let trashedCopy = "";
    let trashedContent = "";
    const trash = vi.fn(async (target: string) => {
      trashedCopy = target;
      trashedContent = readFileSync(target, "utf8");
      rmSync(target);
    });

    const result = await trashPipelineCopy(projectDir, "ppl_1", trash, "NIR PLS!");
    expect(result).toBe(true);
    expect(trash).toHaveBeenCalledTimes(1);
    expect(basename(trashedCopy)).toBe("NIR_PLS.vcp.json");
    expect(trashedContent).toBe('{"nodes":[]}');
    expect(existsSync(live)).toBe(true);
  });

  it("returns false without calling trashItem when the pipeline file does not exist", async () => {
    const { projectDir } = makeProject();
    const trash = vi.fn(async () => undefined);
    expect(await trashPipelineCopy(projectDir, "ppl_missing", trash)).toBe(false);
    expect(trash).not.toHaveBeenCalled();
  });

  it("rejects relative paths, bad pipeline ids and non-project directories", async () => {
    const trash = vi.fn(async () => undefined);
    await expect(trashPipelineCopy("relative/path", "ppl_1", trash)).rejects.toThrow(
      /invalid project path/,
    );
    await expect(trashPipelineCopy(root, "../escape", trash)).rejects.toThrow(
      /invalid project path/,
    );
    await expect(trashPipelineCopy(root, "ppl_1", trash)).rejects.toThrow(/not a VibeChem project/);
    expect(trash).not.toHaveBeenCalled();
  });

  it("rejects a pipelines directory junction pointing outside the project", async () => {
    const outside = join(root, "outside");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "ppl_1.vcp.json"), "secret");
    const projectDir = join(root, "linked-project");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(projectDir, "project.json"), "{}");
    symlinkSync(outside, join(projectDir, "pipelines"), "junction");

    const trash = vi.fn(async () => undefined);
    await expect(trashPipelineCopy(projectDir, "ppl_1", trash)).rejects.toThrow(
      /escaped project pipelines folder/,
    );
    expect(trash).not.toHaveBeenCalled();
  });

  it("propagates trashItem failures and cleans up the staging folder", async () => {
    const { projectDir, pipelinesDir } = makeProject();
    writeFileSync(join(pipelinesDir, "ppl_1.vcp.json"), "{}");
    let seenCopy = "";
    const trash = vi.fn(async (target: string) => {
      seenCopy = target;
      throw new Error("bin unavailable");
    });

    await expect(trashPipelineCopy(projectDir, "ppl_1", trash)).rejects.toThrow("bin unavailable");
    expect(seenCopy).not.toBe("");
    expect(existsSync(seenCopy)).toBe(false);
  });
});
