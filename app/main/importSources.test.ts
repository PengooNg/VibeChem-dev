// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/importSources.test.ts — a folder of spectra and a pasted table as files to import.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clearPastedTables, dataFilesIn, isTable, writePastedTable } from "./importSources";

let folder = "";
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "vibechem-sources-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

const filesOf = async (...names: string[]) => {
  for (const name of names) await writeFile(join(folder, name), "x");
  return (await dataFilesIn(folder)).map((path) => basename(path));
};

describe("a folder of spectra", () => {
  it("counts like a person and leaves out other kinds, hidden files and folders", async () => {
    await mkdir(join(folder, "old.spc"));
    expect(await filesOf("s10.spc", "s2.SPC", "notes.txt", "photo.png", ".s1.spc")).toEqual([
      "s2.SPC",
      "s10.spc",
    ]);
  });

  it("takes numbered OPUS files as one kind", async () => {
    expect(await filesOf("a.0", "a.1", "b.0", "x.csv", "y.csv")).toEqual(["a.0", "a.1", "b.0"]);
  });

  it("is empty without data files", async () => {
    expect(await filesOf("photo.png")).toEqual([]);
  });
});

describe("a pasted table", () => {
  it("is two lines or more with columns", () => {
    expect(isTable("id\t1100\t1102\r\nA\t0.1\t0.2")).toBe(true);
    expect(isTable("id\t1100\t1102\n\n")).toBe(false);
    expect(isTable("one\ntwo")).toBe(false);
  });

  it("is written as it is, each in a place of its own, until the next start", async () => {
    const text = "id\t1100\nå\t0,1";
    const first = await writePastedTable(folder, text);
    const second = await writePastedTable(folder, "id,1100\nA,0.1");
    expect(basename(first ?? "")).toBe("pasted-table.tsv");
    expect(basename(second ?? "")).toBe("pasted-table.csv");
    expect(await readFile(first ?? "", "utf8")).toBe(text);
    await clearPastedTables(folder);
    await expect(readFile(first ?? "", "utf8")).rejects.toThrow();
  });

  it("is refused when nothing useful was copied", async () => {
    expect(await writePastedTable(folder, "")).toBeNull();
  });
});
