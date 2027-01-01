// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/windowHelpers.ts — default window sizing and safe IPC helpers for project path checks
// and PNG clipboard writes (used by app/main/index.ts).
import { stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

export const PNG_DATA_URL_PREFIX = "data:image/png;base64,";
/** Maximum accepted data URL size for clipboard image writes (20 MiB). */
export const MAX_CLIPBOARD_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_CHECKED_PATHS = 100;

/**
 * Default main window size derived from the primary display's work area: fills ~88% up to
 * 1480 × 940 (at least 1024 × 720 where space allows) and never exceeds the work area.
 */
export function defaultWindowSize(workArea: { width: number; height: number }): {
  width: number;
  height: number;
} {
  const width = Math.min(
    workArea.width,
    Math.max(1024, Math.min(1480, Math.round(workArea.width * 0.88))),
  );
  const height = Math.min(
    workArea.height,
    Math.max(720, Math.min(940, Math.round(workArea.height * 0.88))),
  );
  return { width, height };
}

/** Return only the absolute existing directories from `paths` that contain a `project.json` file. */
export async function filterExistingProjectPaths(paths: unknown): Promise<string[]> {
  if (!Array.isArray(paths)) return [];
  const candidates = paths
    .slice(0, MAX_CHECKED_PATHS)
    .filter((entry): entry is string => typeof entry === "string" && !entry.includes("\0"));
  const checks = await Promise.all(
    candidates.map(async (candidate) => {
      if (!isAbsolute(candidate)) return null;
      try {
        const dir = await stat(candidate);
        if (!dir.isDirectory()) return null;
        const manifest = await stat(join(candidate, "project.json"));
        return manifest.isFile() ? candidate : null;
      } catch {
        return null;
      }
    }),
  );
  return checks.filter((entry): entry is string => entry !== null);
}

/** Validate a `data:image/png;base64,…` payload within the 20 MiB size cap. */
export function validatePngDataUrl(dataUrl: unknown): string {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new Error("clipboard:write-image: expected a data:image/png;base64, URL");
  }
  if (dataUrl.length === PNG_DATA_URL_PREFIX.length) {
    throw new Error("clipboard:write-image: empty PNG payload");
  }
  if (Buffer.byteLength(dataUrl, "utf8") > MAX_CLIPBOARD_IMAGE_BYTES) {
    throw new Error("clipboard:write-image: image exceeds 20 MB limit");
  }
  return dataUrl;
}
