// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/previewRows.ts — reads `summary` and `table` of a live preview, whose inner
// shape DATA_MODEL.md §2.8 leaves open, into named columns and rows.

export interface Rows {
  columns: string[];
  rows: unknown[][];
}
type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function fromRecords(records: readonly Plain[]): Rows {
  const columns = [...new Set(records.flatMap((r) => Object.keys(r)))];
  return { columns, rows: records.map((r) => columns.map((c) => r[c] ?? null)) };
}

/**
 * Takes a list of records, `{ columns, rows }`, one list per column (how the core writes a `Table`),
 * or one record; anything else gives `null`.
 */
export function readRows(value: unknown): Rows | null {
  if (Array.isArray(value)) {
    const records = (value as unknown[]).filter(isPlain);
    return records.length > 0 ? fromRecords(records) : null;
  }
  if (!isPlain(value) || Object.keys(value).length === 0) return null;
  const { columns, rows } = value;
  if (Array.isArray(columns) && Array.isArray(rows)) {
    const names = (columns as unknown[]).map(String);
    return {
      columns: names,
      rows: (rows as unknown[]).map((row) =>
        Array.isArray(row) ? (row as unknown[]) : names.map((c) => (isPlain(row) ? row[c] : row)),
      ),
    };
  }
  const entries = Object.entries(value);
  if (entries.every(([, v]) => Array.isArray(v))) {
    const lists = entries.map(([, v]) => v as unknown[]);
    const length = Math.max(...lists.map((l) => l.length));
    return {
      columns: entries.map(([name]) => name),
      rows: Array.from({ length }, (_, i) => lists.map((l) => l[i] ?? null)),
    };
  }
  return fromRecords([value]);
}

export interface Box {
  name: string;
  min: number;
  q25: number;
  median: number;
  q75: number;
  max: number;
}

/** The box plots a table holds: rows with the five numbers `stats.describe` writes (METHODS.md). */
export function readBoxes({ columns, rows }: Rows): Box[] {
  return rows.flatMap((row) => {
    const at = (name: string) => row[columns.indexOf(name)];
    const five = ["min", "q25", "median", "q75", "max"].map(at);
    if (!five.every((v): v is number => typeof v === "number" && Number.isFinite(v))) return [];
    const [min = 0, q25 = 0, median = 0, q75 = 0, max = 0] = five;
    return [{ name: String(at("group") ?? ""), min, q25, median, q75, max }];
  });
}
