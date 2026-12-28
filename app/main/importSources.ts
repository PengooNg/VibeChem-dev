// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/importSources.ts — other ways to bring in data than the file dialog (plan_phase7.md §2.2):
// a folder of spectra, and a table copied from Excel or another program. Both end as paths on disk,
// which the engine reads like any file of the user's own.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";

/** What the file dialog offers as data files; Bruker OPUS files end in a number. */
export const DATA_EXTENSIONS = [
  ...["csv", "tsv", "tab", "txt", "dpt", "xlsx", "xlsm", "jdx", "dx", "jcamp"],
  ...["spc", "spa", "sp", "wdf"],
  ...["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"],
];

/** Files of one kind are read together: every numbered OPUS file is of the same kind. */
const kindOf = (name: string): string | null => {
  const extension = extname(name).slice(1).toLowerCase();
  if (!DATA_EXTENSIONS.includes(extension)) return null;
  return /^\d$/.test(extension) ? "opus" : extension;
};

/** Hidden files of the system, and the lock file Excel keeps beside an open workbook. */
const isHidden = (name: string) => name.startsWith(".") || name.startsWith("~");

/**
 * The data files directly in `folder`, in the order a person counts them (2 before 10). Of several
 * kinds only the most frequent one is taken, so a note beside 60 spectra is not read as a spectrum.
 */
export async function dataFilesIn(folder: string): Promise<string[]> {
  const kinds = new Map<string, string[]>();
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const kind = entry.isFile() && !isHidden(entry.name) ? kindOf(entry.name) : null;
    if (kind !== null) kinds.set(kind, [...(kinds.get(kind) ?? []), entry.name]);
  }
  const most = [...kinds.values()].reduce<string[]>((a, b) => (b.length > a.length ? b : a), []);
  return most
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((name) => join(folder, name));
}

/** Two lines or more, the first with columns: what a copied range of cells looks like. */
export function isTable(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  return lines.length >= 2 && /[\t,;]/.test(lines[0] ?? "");
}

const PASTED = "pasted";

/**
 * Write a copied table below `userData` and return its path; `null` when `text` is no table. Every
 * table has a folder of its own, so the window of an earlier one keeps its file.
 */
export async function writePastedTable(userData: string, text: string): Promise<string | null> {
  if (!isTable(text)) return null;
  const folder = join(userData, PASTED, randomUUID());
  await mkdir(folder, { recursive: true });
  const file = join(folder, text.includes("\t") ? "pasted-table.tsv" : "pasted-table.csv");
  await writeFile(file, text, "utf8");
  return file;
}

/** At the start of the app: what was imported is in its project, the rest is not wanted. */
export async function clearPastedTables(userData: string): Promise<void> {
  await rm(join(userData, PASTED), { recursive: true, force: true });
}
