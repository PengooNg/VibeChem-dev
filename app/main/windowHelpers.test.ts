// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/windowHelpers.test.ts — unit tests for default window sizing and IPC validators.
// @vitest-environment node
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  defaultWindowSize,
  filterExistingProjectPaths,
  MAX_CLIPBOARD_IMAGE_BYTES,
  PNG_DATA_URL_PREFIX,
  validatePngDataUrl,
} from "./windowHelpers";

let tempDir: string | null = null;

afterEach(async () => {
  if (tempDir !== null) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe("defaultWindowSize", () => {
  it("expands on 1080p and 1440p displays and clamps to workArea on small screens", () => {
    expect(defaultWindowSize({ width: 2560, height: 1400 })).toEqual({ width: 1920, height: 1200 });
    expect(defaultWindowSize({ width: 1920, height: 1040 })).toEqual({ width: 1728, height: 936 });
    expect(defaultWindowSize({ width: 1366, height: 728 })).toEqual({ width: 1280, height: 728 });
    // 1920 × 1080 at 125 % and at 150 %.
    expect(defaultWindowSize({ width: 1536, height: 824 })).toEqual({ width: 1382, height: 800 });
    expect(defaultWindowSize({ width: 1280, height: 680 })).toEqual({ width: 1280, height: 680 });
    expect(defaultWindowSize({ width: 1024, height: 768 })).toEqual({ width: 1024, height: 768 });
    expect(defaultWindowSize({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });
});

describe("filterExistingProjectPaths", () => {
  it("keeps only existing absolute directories with project.json", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "vc-window-helpers-"));
    const valid = join(tempDir, "valid-project");
    const noManifest = join(tempDir, "empty-dir");
    const missing = join(tempDir, "deleted-project");
    const plainFile = join(tempDir, "not-a-dir.txt");

    await mkdir(valid);
    await writeFile(join(valid, "project.json"), "{}");
    await mkdir(noManifest);
    await writeFile(plainFile, "hello");

    const found = await filterExistingProjectPaths([
      valid,
      noManifest,
      missing,
      plainFile,
      "relative/path",
      `${valid}\0bad`,
      42,
    ]);
    expect(found).toEqual([valid]);
    expect(await filterExistingProjectPaths("not-an-array")).toEqual([]);
  });

  it.runIf(process.platform === "win32")(
    "keeps a project on a drive that is unplugged",
    async () => {
      const free = [..."ZYXWVUTSRQ"].find((letter) => !existsSync(`${letter}:\\`)) ?? "";
      expect(await filterExistingProjectPaths([`${free}:\\lab\\Honey`])).toHaveLength(1);
    },
  );
});

describe("validatePngDataUrl", () => {
  it("accepts valid PNG data URLs and rejects wrong types, prefixes, empty data, and oversized payloads", () => {
    const tinyPng = `${PNG_DATA_URL_PREFIX}iVBORw0KGgo=`;
    expect(validatePngDataUrl(tinyPng)).toBe(tinyPng);

    expect(() => validatePngDataUrl(123)).toThrow(/data:image\/png;base64,/);
    expect(() => validatePngDataUrl("data:image/jpeg;base64,AAAA")).toThrow(
      /data:image\/png;base64,/,
    );
    expect(() => validatePngDataUrl(PNG_DATA_URL_PREFIX)).toThrow(/empty/i);
    const oversized = PNG_DATA_URL_PREFIX + "A".repeat(MAX_CLIPBOARD_IMAGE_BYTES);
    expect(() => validatePngDataUrl(oversized)).toThrow(/20 MB/i);
  });
});
