// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/trashPipeline.ts — move a backup copy of a closed pipeline file to the OS trash/bin
// before the engine deletes the live file (Stage 3.4, REVIEW-S3 B1/B2/S2).
//
// Copying first avoids corrupting `project.json` if the engine DELETE fails, while still giving
// the user a recoverable file in the system bin named after the tab.
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;

/** Safe file stem from an optional tab display name; falls back to `pipelineId`. */
function safeStem(displayName: unknown, fallback: string): string {
  if (typeof displayName !== "string") return fallback;
  const cleaned = displayName
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^\.+/, "")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Validates that `<projectPath>/pipelines/<pipelineId>.vcp.json` is a regular file inside a real
 * VibeChem project (blocking symlinks and directory junctions), copies it to a temp directory, and
 * moves that copy to the OS trash/bin via `trashItem`. Returns `false` if the file does not exist.
 */
export async function trashPipelineCopy(
  projectPath: unknown,
  pipelineId: unknown,
  trashItem: (path: string) => Promise<void>,
  displayName?: unknown,
): Promise<boolean> {
  if (
    typeof projectPath !== "string" ||
    !isAbsolute(projectPath) ||
    typeof pipelineId !== "string" ||
    !VALID_ID.test(pipelineId)
  ) {
    throw new Error("pipeline:trash-file: invalid project path or pipeline id");
  }
  if (!existsSync(join(projectPath, "project.json"))) {
    throw new Error("pipeline:trash-file: not a VibeChem project folder");
  }
  const file = join(projectPath, "pipelines", `${pipelineId}.vcp.json`);
  if (!existsSync(file)) return false;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new Error("pipeline:trash-file: target is not a regular pipeline file");
  }
  const expected = join(realpathSync(projectPath), "pipelines", `${pipelineId}.vcp.json`);
  const realFile = realpathSync(file);
  if (realFile !== expected) {
    throw new Error("pipeline:trash-file: path escaped project pipelines folder");
  }
  const staging = await mkdtemp(join(tmpdir(), "vibechem-bin-"));
  const copyPath = join(staging, `${safeStem(displayName, pipelineId)}.vcp.json`);
  try {
    await copyFile(realFile, copyPath);
    await trashItem(copyPath);
    return true;
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}
