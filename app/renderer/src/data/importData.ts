// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/importData.ts — the two-step import (DATA_MODEL.md §2.5): the engine reads
// the picked files (a background job the user can cancel), the import window keeps one draft of
// column roles and ranges per table, and the commit puts the new dataset(s) on the canvas: in the
// empty Dataset blocks (a template opened before its data), else in new ones, one under the other.
import type { TFunction } from "i18next";
import { create } from "zustand";

import { EngineRequestError, getEngineConnection, request, type Schemas } from "@/api/client";
import { errorText, importRefusalText } from "@/api/errorText";
import { downstreamNodeIds } from "@/inspector/schema";
import { unitSymbol } from "@/plots/units";
import { setPredictDatasetId } from "@/predict/predictData";
import { endBatch, setDataSource, startBatch, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { recordFiles } from "@/state/recents";
import { markStale } from "@/state/run";

import { savePreset, withPreset } from "./importPresets";

export type ColumnStat = Schemas["ColumnStat"];
/** One entry of `roles.ranges`: a named run of numeric columns, first and last column by name. */
export type NamedRange = Schemas["NamedRange"];
type InspectBody = Schemas["Inspect"];
/** How the engine reads the files; `null` leaves the choice to the reader. */
export type ReadOptions = Required<Omit<InspectBody, "paths" | "format_hint">>;
export type Preview = Schemas["ImportPreview"];
type Dataset = Schemas["DatasetInfo"];

export type ImportPurpose = "canvas" | "predict";

/** `factor` is "Factor": one such column is also the class (`classFactor`). */
export const COLUMN_ROLES = [
  "sample_id",
  "group_id",
  "factor",
  "features",
  "y",
  "info",
  "skip",
] as const;
export type ColumnRole = (typeof COLUMN_ROLES)[number];
/** Roles that one column at most can have. */
export const SINGLE_ROLES: readonly ColumnRole[] = ["sample_id", "group_id"];
export type ColumnType = Schemas["ColumnStat"]["inferred_type"];

/** What the user is told a column holds; only this window knows it, it is not part of the import. */
export const DATA_TYPES = ["numerical", "ordinal", "categorical", "text", "datetime"] as const;
export type DataType = (typeof DATA_TYPES)[number];

export interface Column {
  name: string;
  /** `features`: the column may be in a range; one outside every range is left out. */
  role: ColumnRole;
  /** The user's own data type; without it the column has the detected one (`autoDataType`). */
  dataType?: DataType;
}
/** A named spectral range; `from` and `to` are column indices, both included. */
export interface Range {
  id: number;
  name: string;
  /** The user typed the name; else it is automatic (`nameRanges`). */
  named: boolean;
  from: number;
  to: number;
}
/**
 * The units an axis can have, in the order of the list (DATA_MODEL.md §4.2). `cm-1` (infrared) and
 * `ppm` (NMR) are drawn descending; `raman_cm-1` is a unit of its own, drawn ascending.
 */
export const AXIS_UNITS = [
  "index",
  "cm-1",
  "ppm",
  "raman_cm-1",
  "nm",
  "um",
  "min",
  "s",
  "mz",
  "2theta",
  "degC",
  "eV",
] as const;
export type AxisUnit = (typeof AXIS_UNITS)[number];

/** One table the engine has read, with the roles and ranges the user gives it. */
export interface Draft {
  preview: Preview;
  columns: readonly Column[];
  ranges: readonly Range[];
  /** The user's own axis unit; without it the draft has the reader's (`suggestedAxisUnit`). */
  axisUnit?: AxisUnit;
  /** The user changed it: kept when the same columns are read again. */
  touched: boolean;
  /** Read with other files or rules than the window has now: to be read again before the import. */
  stale: boolean;
  /** Set up as in the last import of the same columns, not as the reader suggests. */
  remembered?: boolean;
}

export interface Pending {
  projectId: string;
  /** Pipeline tab active when the import started (S3: prevents mutating a different tab on commit). */
  pipelineId: string | null;
  /** Where the imported dataset goes: canvas fills or adds a Dataset block; predict selects it. */
  purpose: ImportPurpose;
  /** The Dataset block that gets the data ("change data source"); `null`: an empty one, or a new one. */
  targetNodeId?: string | null;
  /** The window's own id, not an engine id: App.tsx mounts one window per `preview.import_id`, and
   *  reading the file again must not close and reopen it. The tables read are in `drafts`. */
  preview: { import_id: string };
  name: string;
  /** The user typed the name; else it follows the files. */
  named: boolean;
  paths: readonly string[];
  readOptions: ReadOptions;
  status: "idle" | "reading" | "done" | "failed" | "cancelled";
  /** `Date.now()` when the current or last read began, and how long the finished one took. */
  startedAt: number;
  elapsedS: number;
  error: Error | null;
  /** Sheets of the workbook; empty when the file has no more than one. */
  sheets: readonly string[];
  /** Optional initial axis unit supplied by the caller (e.g. bundled spectral examples). */
  defaultAxisUnit?: AxisUnit;
  /** The tables read so far by sheet name; `""` for a file without sheets. */
  drafts: Readonly<Record<string, Draft>>;
  /** Tables to import, and the one on show (keys of `drafts`). */
  ticked: readonly string[];
  active: string;
}

export const useImport = create<{ pending: Pending | null; opener: HTMLElement | null }>()(() => ({
  pending: null,
  opener: null,
}));

/** Monotonic version bumped whenever datasets are added/merged so pickers stay fresh. */
export const useDatasetsVersion = create<{ version: number }>()(() => ({ version: 0 }));

export const notifyDatasetsChanged = (): void => {
  useDatasetsVersion.setState((s) => ({ version: s.version + 1 }));
};

/** The element that has the focus, if any. */
const focused = (): HTMLElement | null => {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
};

/** The Dataset block whose "Change data source" window is open, and what opened it. */
export const useDataSourceChange = create<{ nodeId: string | null; opener: HTMLElement | null }>()(
  () => ({ nodeId: null, opener: null }),
);
export const openChangeDataSource = (nodeId: string): void => {
  useDataSourceChange.setState({ nodeId, opener: focused() });
};
export const closeChangeDataSource = (): void => {
  useDataSourceChange.setState({ nodeId: null });
};

const DEFAULT_OPTIONS: ReadOptions = {
  sheet: null,
  delimiter: null,
  encoding: null,
  decimal: null,
  orientation: "auto",
  header_row: null,
  combine: "stack",
  join_column: null,
  normalize_numeric_ids: false,
};

// ---------------------------------------------------------------- Drafts: columns, roles, ranges

const TYPES: Readonly<Record<string, ColumnType>> = {
  number: "number",
  numeric: "number",
  category: "category",
  categorical: "category",
  boolean: "boolean",
  yes_no: "boolean",
  date: "date",
  text: "text",
};
/** The missing-value words of the reader (DATA_MODEL.md §2.5). */
const MISSING = new Set(["", "na", "nan", "-", "n.d."]);
export const isMissing = (cell: string): boolean => MISSING.has(cell.trim().toLowerCase());

/** What a column holds: the engine's answer, else (an engine without statistics) from its first cells. */
export function columnType(preview: Preview, index: number): ColumnType {
  const stat = preview.column_stats?.[index];
  if (stat !== undefined) return TYPES[stat.inferred_type] ?? "text";
  const cells = preview.preview_rows
    .map((row) => row[index] ?? "")
    .filter((cell) => !isMissing(cell));
  const numeric = cells.every((cell) => Number.isFinite(Number(cell.replace(",", "."))));
  return cells.length > 0 && numeric ? "number" : "text";
}

/** An axis value from a column header without the zeros of the file: `2000.000` → `2000`. */
export function axisLabel(name: string): string {
  const value = Number(name);
  return name.trim() === "" || !Number.isFinite(value)
    ? name
    : String(Number(value.toPrecision(6)));
}

const DETECTED: Readonly<Record<ColumnType, DataType>> = {
  number: "numerical",
  category: "categorical",
  boolean: "categorical",
  text: "text",
  date: "datetime",
};
/** Levels a detected scale has: fewer say nothing about an order, more are a measurement. */
const SCALE_LEVELS = { min: 3, max: 10 };

/** Whether a column of numbers is a short scale: 1, 2, 3 … without a gap, each more than once. */
function isScale(preview: Preview, index: number): boolean {
  const stat = preview.column_stats?.[index];
  if (stat === undefined || stat.min === null || stat.max === null) return false;
  const { min, max, n_unique: levels } = stat;
  return (
    levels >= SCALE_LEVELS.min &&
    levels <= SCALE_LEVELS.max &&
    levels * 2 <= preview.n_rows &&
    Number.isInteger(min) &&
    max - min === levels - 1 &&
    preview.preview_rows.every((row) => {
      const cell = row[index] ?? "";
      return isMissing(cell) || Number.isInteger(Number(cell.replace(",", ".")));
    })
  );
}

/** The data type the window finds by itself. */
export function autoDataType(preview: Preview, index: number): DataType {
  const type = DETECTED[columnType(preview, index)];
  return type === "numerical" && isScale(preview, index) ? "ordinal" : type;
}

/** The data type a column has now: the user's own, else the detected one. */
export const dataTypeOf = ({ preview, columns }: Draft, index: number): DataType =>
  columns[index]?.dataType ?? autoDataType(preview, index);

/** The unit of the spectral axis the reader suggests; `index` when it names none. */
export const suggestedAxisUnit = (preview: Preview): AxisUnit =>
  AXIS_UNITS.find((unit) => unit === preview.suggested_roles.spectral_columns?.axis_unit) ??
  "index";

/** The axis unit a draft has now: the user's own, else the reader's. */
export const axisUnitOf = ({ preview, axisUnit }: Draft): AxisUnit =>
  axisUnit ?? suggestedAxisUnit(preview);

/** `draft` with this choice of the user's, or with none. */
function withAxisUnit(draft: Draft, unit: AxisUnit | undefined): Draft {
  const next = { ...draft };
  delete next.axisUnit;
  return unit === undefined ? next : { ...next, axisUnit: unit };
}

/** Say the unit of the axis; picking the reader's again leaves no choice of the user's. */
export function setAxisUnit(draft: Draft, unit: AxisUnit): Draft {
  const own = unit === suggestedAxisUnit(draft.preview) ? undefined : unit;
  return { ...withAxisUnit(draft, own), touched: true };
}

/** Text cannot be made a number; every other type fits every column. */
export const allowsType = (preview: Preview, index: number, type: DataType): boolean =>
  type !== "numerical" || columnType(preview, index) === "number";

/** Whether a column can be a feature or a target: numbers, and not told to be labels or text. */
export function holdsNumbers(draft: Draft, index: number): boolean {
  if (columnType(draft.preview, index) !== "number") return false;
  const type = dataTypeOf(draft, index);
  return type === "numerical" || type === "ordinal";
}

/** What a column that is neither ID, target nor spectrum becomes: levels are factors, the rest information. */
const otherRole = (type: DataType): ColumnRole => (type === "categorical" ? "factor" : "info");

/** Column names that make a Factor the class when the reader did not name one, in priority. */
const CLASS_FACTOR_NAMES = [
  "class",
  "classlabel",
  "label",
  "targetclass",
  "category",
  "variety",
  "origin",
] as const;

const normalisedName = (name: string): string => name.toLowerCase().replace(/[\s_-]+/g, "");

/**
 * The Factor imported as `class_label`: the reader's own class column, else a column named
 * like a class, else the first Factor in file order.
 */
export function classFactor(
  factors: readonly string[],
  preferred?: string | null,
): string | undefined {
  if (preferred != null && factors.includes(preferred)) return preferred;
  for (const wanted of CLASS_FACTOR_NAMES) {
    const match = factors.find((name) => normalisedName(name) === wanted);
    if (match !== undefined) return match;
  }
  return factors[0];
}

/** A typed range value; a comma is a decimal mark only when unambiguous or the file uses one. */
export function parseRangeValue(text: string, decimal: "." | "," | null = null): number | null {
  const value = text.trim();
  if (value === "") return null;
  if (!value.includes(",")) {
    const plain = Number(value);
    return Number.isFinite(plain) ? plain : null;
  }
  if (decimal === ",") {
    // Comma-decimal mode: dots, when present, group thousands ("1.300,5").
    if (/^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$/.test(value)) {
      return Number(value.replaceAll(".", "").replace(",", "."));
    }
    return null;
  }
  // Groups of exactly three digits after a comma are thousands ("1,300", "1,234,567").
  if (/^[+-]?[1-9]\d{0,2}(?:,\d{3})+$/.test(value)) return Number(value.replaceAll(",", ""));
  // Any other comma is an unambiguous decimal comma ("1301,5", "0,987").
  if (/^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(value)) {
    return Number(value.replaceAll(".", "").replace(",", "."));
  }
  return null;
}

/**
 * The column index in `[lo, hi]` nearest a typed value: numeric headers snap to the closest
 * number, non-numeric headers match case-insensitively; `null` when nothing fits.
 */
export function snapRangeIndex(
  columns: readonly (Pick<Column, "name"> | string)[],
  lo: number,
  hi: number,
  inputText: string,
  decimal: "." | "," | null = null,
): number | null {
  if (lo < 0 || hi < lo) return null;
  const text = inputText.trim();
  if (text === "") return null;
  const nameAt = (index: number): string => {
    const column = columns[index];
    return typeof column === "string" ? column : (column?.name ?? "");
  };
  const numeric: { index: number; value: number }[] = [];
  for (let i = lo; i <= hi && i < columns.length; i += 1) {
    const name = nameAt(i);
    const value = Number(name);
    if (name.trim() !== "" && Number.isFinite(value)) numeric.push({ index: i, value });
  }
  const typed = parseRangeValue(text, decimal);
  if (numeric.length > 0 && typed !== null) {
    let best = -1;
    let distance = Infinity;
    for (const { index, value } of numeric) {
      const gap = Math.abs(value - typed);
      if (gap < distance) {
        best = index;
        distance = gap;
      }
    }
    if (best >= 0) return best;
  }
  const wanted = text.toLowerCase();
  for (let i = lo; i <= hi && i < columns.length; i += 1) {
    if (nameAt(i).trim().toLowerCase() === wanted) return i;
  }
  return null;
}

/**
 * Names of ranges the user did not name. Neighbouring columns are a series: `Series 1`, `Series 2` …;
 * a single column is `Feature 1`, `Feature 2` …, and alone it has its own name. A number that the
 * user took is left out. The name is data: the engine stores it and makes the port id from it, so it
 * is the same in every language.
 */
function nameRanges(columns: readonly Column[], ranges: readonly Range[]): Range[] {
  const taken = new Set(ranges.filter((r) => r.named).map((r) => r.name.trim()));
  const place = { Series: 0, Feature: 0 };
  return ranges.map((range) => {
    const kind = range.to > range.from ? "Series" : "Feature";
    place[kind] += 1; // one with the user's name counts: naming it leaves the others as they are
    if (range.named) return range;
    if (kind === "Feature" && ranges.length === 1) {
      return { ...range, name: axisLabel(columns[range.from]?.name ?? "") };
    }
    let n = place[kind];
    while (taken.has(`${kind} ${String(n)}`)) n += 1;
    const name = `${kind} ${String(n)}`;
    taken.add(name);
    return { ...range, name };
  });
}

/** The first and last column index of the spectral run the reader found. */
function suggestedRun({ columns, suggested_roles: roles }: Preview): [number, number] | null {
  const spectral = roles.spectral_columns;
  if (spectral === null) return null;
  const [from, to] = [columns.indexOf(spectral.from), columns.indexOf(spectral.to)];
  return from < 0 || to < 0 ? null : [Math.min(from, to), Math.max(from, to)];
}

/** The reader's suggestion for every column, in file order. */
export function suggestDraft(preview: Preview): Draft {
  const roles = preview.suggested_roles;
  const run = suggestedRun(preview);
  const columns = preview.columns.map((name, i): Column => {
    if (run !== null && i >= run[0] && i <= run[1]) return { name, role: "features" };
    if (name === roles.sample_id) return { name, role: "sample_id" };
    if (name === roles.group_id) return { name, role: "group_id" };
    if (name === roles.class_label) return { name, role: "factor" };
    if (roles.y.includes(name)) return { name, role: "y" };
    return {
      name,
      role: roles.metadata.includes(name) ? otherRole(autoDataType(preview, i)) : "skip",
    };
  });
  const ranges = run === null ? [] : [{ id: 1, name: "", named: false, from: run[0], to: run[1] }];
  return { preview, columns, ranges: nameRanges(columns, ranges), touched: false, stale: false };
}

const edited = (draft: Draft, columns: readonly Column[], ranges: readonly Range[]): Draft => ({
  ...draft,
  columns,
  ranges: nameRanges(columns, ranges),
  touched: true,
});
const nextId = (ranges: readonly Range[]) => Math.max(0, ...ranges.map((r) => r.id)) + 1;

/** Indices in ascending order as runs of neighbours: `[1, 2, 5]` → `[[1, 2], [5, 5]]`. */
function runsOf(indices: readonly number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const i of indices) {
    const last = runs.at(-1);
    if (last?.[1] === i - 1) last[1] = i;
    else runs.push([i, i]);
  }
  return runs;
}

/** Whether a range holds the column. */
export const isCovered = (ranges: readonly Range[], index: number): boolean =>
  ranges.some((r) => index >= r.from && index <= r.to);

/** The role a column is imported with: a feature column outside every range is left out. */
export const effectiveRole = ({ columns, ranges }: Draft, index: number): ColumnRole => {
  const role = columns[index]?.role ?? "skip";
  return role === "features" && !isCovered(ranges, index) ? "skip" : role;
};

/** The unbroken run of feature columns around `index`: how far a range there can reach. */
export function featureRun({ columns }: Pick<Draft, "columns">, index: number): [number, number] {
  let [from, to] = [index, index];
  while (columns[from - 1]?.role === "features") from -= 1;
  while (columns[to + 1]?.role === "features") to += 1;
  return [from, to];
}

/** Add columns to the ranges: they join the range they touch, else become a range of their own. */
function grow(ranges: readonly Range[], indices: readonly number[]): Range[] {
  let out = [...ranges];
  for (const [from, to] of runsOf(indices.filter((i) => !isCovered(ranges, i)))) {
    const left = out.find((r) => r.to === from - 1);
    const right = out.find((r) => r.from === to + 1);
    const base = left ?? right;
    const joined = {
      ...(base ?? { id: nextId(out), name: "", named: false }),
      from: left?.from ?? from,
      to: right?.to ?? to,
    };
    out =
      base === undefined
        ? [...out, joined]
        : out.flatMap((r) => (r === base ? [joined] : r === right ? [] : [r]));
  }
  return out;
}

/** Take columns out of the ranges: a range cut in the middle becomes two. */
function carve(ranges: readonly Range[], gone: ReadonlySet<number>): Range[] {
  let id = nextId(ranges);
  return ranges.flatMap((range) => {
    const left: number[] = [];
    for (let i = range.from; i <= range.to; i += 1) if (!gone.has(i)) left.push(i);
    return runsOf(left).map(([from, to], part) =>
      part === 0 ? { ...range, from, to } : { id: id++, name: "", named: false, from, to },
    );
  });
}

/** Roles that only numbers can have. */
export const NUMERIC_ROLES: readonly ColumnRole[] = ["features", "y"];

/**
 * Give columns a role. A column without numbers (`holdsNumbers`) cannot become a feature or a target
 * and keeps its role; a role that only one column can have leaves its old holder.
 */
export function setRoles(draft: Draft, indices: readonly number[], role: ColumnRole): Draft {
  const chosen = new Set(
    NUMERIC_ROLES.includes(role) ? indices.filter((i) => holdsNumbers(draft, i)) : indices,
  );
  const columns = draft.columns.map((column, i): Column =>
    chosen.has(i) ? { ...column, role } : column,
  );
  for (const single of SINGLE_ROLES) {
    const holders = columns.flatMap((c, i) => (c.role === single ? [i] : []));
    const keep = holders.findLast((i) => chosen.has(i)) ?? holders[0];
    for (const i of holders) {
      const column = columns[i];
      if (i !== keep && column !== undefined) {
        columns[i] = { ...column, role: otherRole(dataTypeOf(draft, i)) };
      }
    }
  }
  const ranges =
    role === "features"
      ? grow(
          draft.ranges,
          [...chosen].sort((a, b) => a - b),
        )
      : carve(draft.ranges, chosen);
  return edited(draft, columns, ranges);
}

/**
 * Say what columns hold. The detected type is no choice of the user's, so picking it again leaves
 * none; a feature or a target that is no longer a number gives up its role.
 */
export function setDataType(draft: Draft, indices: readonly number[], type: DataType): Draft {
  const { preview } = draft;
  const chosen = new Set(indices.filter((i) => allowsType(preview, i, type)));
  const typed = draft.columns.map(({ name, role, dataType }, i): Column => {
    const own = chosen.has(i) ? type : dataType;
    return own === undefined || own === autoDataType(preview, i)
      ? { name, role }
      : { name, role, dataType: own };
  });
  const next = { ...draft, columns: typed };
  const left = new Set(
    [...chosen].filter(
      (i) => NUMERIC_ROLES.includes(typed[i]?.role ?? "skip") && !holdsNumbers(next, i),
    ),
  );
  const columns = typed.map((c, i) => (left.has(i) ? { ...c, role: otherRole(type) } : c));
  return edited(draft, columns, carve(draft.ranges, left));
}

/** Move one end of a range; the ends cannot pass each other. */
export function moveRange(draft: Draft, id: number, end: "from" | "to", index: number): Draft {
  const ranges = draft.ranges.map((r) => {
    if (r.id !== id) return r;
    return end === "from"
      ? { ...r, from: Math.min(index, r.to) }
      : { ...r, to: Math.max(index, r.from) };
  });
  return edited(draft, draft.columns, ranges);
}

/** Name a range; an empty name goes back to the automatic one when the field is left. */
export const renameRange = (draft: Draft, id: number, name: string): Draft =>
  edited(
    draft,
    draft.columns,
    draft.ranges.map((r) => (r.id === id ? { ...r, name, named: true } : r)),
  );
export const autoNameRange = (draft: Draft, id: number): Draft =>
  edited(
    draft,
    draft.columns,
    draft.ranges.map((r) => (r.id === id ? { ...r, named: false } : r)),
  );

/** Add a range over the second half of the last range's columns (ranges may overlap). */
export function addRange(draft: Draft): Draft {
  const start = draft.ranges.at(-1)?.from ?? draft.columns.findIndex((c) => c.role === "features");
  if (start < 0) return draft;
  const [lo, to] = featureRun(draft, start);
  let from = draft.ranges.length === 0 ? lo : Math.floor((lo + to) / 2);
  // Not the same columns twice: a further one takes half of those.
  while (from < to && draft.ranges.some((r) => r.from === from && r.to === to)) {
    from = Math.ceil((from + to) / 2);
  }
  const range = { id: nextId(draft.ranges), name: "", named: false, from, to };
  return edited(draft, draft.columns, [...draft.ranges, range]);
}

export const removeRange = (draft: Draft, id: number): Draft =>
  edited(
    draft,
    draft.columns,
    draft.ranges.filter((r) => r.id !== id),
  );

/**
 * Change the role of a feature range's columns; leaving `features` removes that range. Skipping it
 * leaves the columns it shares with another range to that one, which would else be cut.
 */
export function setRangeRole(draft: Draft, rangeId: number, role: ColumnRole): Draft {
  const range = draft.ranges.find((r) => r.id === rangeId);
  if (range === undefined || role === "features") return draft;
  const rest = removeRange(draft, rangeId);
  const indices = Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from + i);
  return setRoles(
    rest,
    role === "skip" ? indices.filter((i) => !isCovered(rest.ranges, i)) : indices,
    role,
  );
}

/** Columns from `from` to `to`; the reader's own count for the run it found. */
export function countColumns(preview: Preview, from: number, to: number): number {
  const run = suggestedRun(preview);
  const count = preview.suggested_roles.spectral_columns?.count;
  return run?.[0] === from && run[1] === to && count !== undefined ? count : to - from + 1;
}

export interface Summary {
  samples: number;
  variables: number;
  /** First and last position of the spectra and the symbol of their unit, if they are one range. */
  span: { from: string; to: string; unit: string } | null;
  ranges: number;
  /** Names of the target columns, and of the factor that is the class. */
  y: readonly string[];
  classes: readonly string[];
  /** Missing cells across all columns of the table. */
  missing: number;
}

/** What the import would bring in with the roles as they are now. */
export function summarize(draft: Draft): Summary {
  const { preview, columns, ranges } = draft;
  const [only] = ranges;
  const one = ranges.length === 1 ? only : undefined;
  const named = (role: ColumnRole) => columns.filter((c) => c.role === role).map((c) => c.name);
  const classColumn = classFactor(named("factor"), preview.suggested_roles.class_label);
  return {
    samples: preview.n_rows,
    variables:
      one === undefined
        ? columns.filter((_, i) => effectiveRole(draft, i) === "features").length
        : countColumns(preview, one.from, one.to),
    span:
      one === undefined
        ? null
        : {
            from: axisLabel(columns[one.from]?.name ?? ""),
            to: axisLabel(columns[one.to]?.name ?? ""),
            unit: unitSymbol(axisUnitOf(draft)),
          },
    ranges: ranges.length,
    y: named("y"),
    classes: classColumn === undefined ? [] : [classColumn],
    missing: (preview.column_stats ?? []).reduce((sum, stat) => sum + stat.n_missing, 0),
  };
}

/** The reference (Y) columns with empty cells, and how many of the rows each leaves without a value. */
export function targetGaps({ preview, columns }: Draft): { name: string; missing: number }[] {
  const stats = preview.column_stats ?? [];
  if (stats.length !== columns.length) return [];
  return columns.flatMap(({ name, role }, i) => {
    const missing = stats[i]?.n_missing ?? 0;
    return role === "y" && missing > 0 ? [{ name, missing }] : [];
  });
}

/** Two tables with the same columns in the same order. */
export const sameColumns = (a: Preview, b: Preview): boolean =>
  a.columns.length === b.columns.length && a.columns.every((name, i) => name === b.columns[i]);

/** Why the ranges cannot be imported as they are, or `null`. */
export function rangeProblem({ ranges }: Draft): "none" | "unnamed" | "duplicate" | null {
  if (ranges.length === 0) return "none";
  const names = ranges.map((r) => r.name.trim());
  if (names.includes("")) return "unnamed";
  return new Set(names).size < names.length ? "duplicate" : null;
}

// ---------------------------------------------------------------- Reading

const IMPORTS = "/api/v1/projects/{project_id}/imports";
const JOBS = "/api/v1/projects/{project_id}/imports/jobs";
const JOB = "/api/v1/projects/{project_id}/imports/jobs/{import_id}";
const COMMIT = "/api/v1/projects/{project_id}/imports/{import_id}/commit";
/** How often a running read is asked for its result, ms. */
const POLL_MS = 150;

/** The request body: only what differs from the defaults, so the reader's own choices show through. */
function readBody(paths: readonly string[], options: ReadOptions): InspectBody {
  const changed = Object.entries(options).filter(
    ([key, value]) => value !== DEFAULT_OPTIONS[key as keyof ReadOptions],
  );
  return {
    paths: [...paths],
    format_hint: "auto",
    ...(Object.fromEntries(changed) as Partial<ReadOptions>),
  };
}

const isPreview = (answer: unknown): answer is Preview =>
  typeof answer === "object" && answer !== null && "suggested_roles" in answer;
const isJob = (answer: unknown): answer is Schemas["ImportJobStatus"] =>
  typeof answer === "object" && answer !== null && "status" in answer && "import_id" in answer;

/** Read a table as a background job, or in one request when the engine has no such route. */
async function readTable(
  projectId: string,
  body: InspectBody,
  signal: AbortSignal,
): Promise<Preview> {
  const c = await getEngineConnection();
  signal.throwIfAborted();
  const path = { project_id: projectId };
  let answer: unknown = await request(c, "post", JOBS, { path, body }).catch((error: unknown) => {
    const missing =
      error instanceof EngineRequestError && (error.status === 404 || error.status === 405);
    if (missing) return null;
    throw error;
  });
  if (isPreview(answer)) return answer;
  if (!isJob(answer)) return request(c, "post", IMPORTS, { path, body });
  const job = { path: { ...path, import_id: answer.import_id } };
  for (;;) {
    if (signal.aborted) {
      // The user no longer waits for it: a job that ended by itself has nothing left to cancel.
      await request(c, "delete", JOB, job).catch(() => undefined);
      signal.throwIfAborted();
    }
    if (!isJob(answer)) throw new EngineRequestError(500);
    if (answer.preview != null) return answer.preview;
    if (answer.error != null) {
      // The schema types it as a plain object; it is the §1 problem body.
      const problem = answer.error as unknown as Schemas["Problem"];
      throw new EngineRequestError(problem.status, problem);
    }
    if (answer.status !== "reading") throw new EngineRequestError(500);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    if (!signal.aborted) answer = await request(c, "get", JOB, job);
  }
}

/** Imports a commit has taken: they are datasets, or about to be. */
const claimed = new Set<string>();

/** Let the engine forget a table it holds in memory; it may have done so already. */
function discard(projectId: string, importId: string): void {
  if (claimed.has(importId)) return;
  const path = { project_id: projectId, import_id: importId };
  void getEngineConnection()
    .then((c) => request(c, "delete", JOB, { path }))
    .catch(() => undefined);
}

/** The tables of a window that can still be imported: a stale one is read again first. */
const heldImports = (pending: Pending | null): Set<string> =>
  new Set(
    Object.values(pending?.drafts ?? {}).flatMap((d) => (d.stale ? [] : [d.preview.import_id])),
  );

// Every way a table is given up (other rules or files, a retry, a closed window) ends here.
useImport.subscribe(({ pending }, { pending: before }) => {
  if (before === null || before.drafts === pending?.drafts) return;
  const held = heldImports(pending);
  for (const id of heldImports(before)) if (!held.has(id)) discard(before.projectId, id);
});

let activeRead: AbortController | null = null;
let windows = 0;

/** Change the open import window's state; nothing once it is closed. */
function patch(change: Partial<Pending> | ((p: Pending) => Partial<Pending>)): void {
  useImport.setState(({ pending }) =>
    pending === null
      ? {}
      : { pending: { ...pending, ...(typeof change === "function" ? change(pending) : change) } },
  );
}

/** Put a table that was read into the window; the user's roles stay when the columns are the same. */
function accept(p: Pending, asked: string | null, preview: Preview): Partial<Pending> {
  const names = preview.sheets ?? [];
  const sheets = names.length > 1 ? names : [];
  const key = sheets.length > 0 ? (preview.sheet ?? asked ?? sheets[0] ?? "") : "";
  const old = p.drafts[key];
  const suggested = suggestDraft(preview);
  const setup = withPreset(suggested);
  const base =
    setup === null ? suggested : { ...setup, ranges: nameRanges(setup.columns, setup.ranges) };
  const next =
    setup === null && p.defaultAxisUnit !== undefined
      ? withAxisUnit(base, p.defaultAxisUnit)
      : base;
  const draft =
    old?.touched === true && sameColumns(old.preview, preview)
      ? {
          ...next,
          touched: true,
          columns: old.columns,
          ranges: old.ranges.length > 0 ? old.ranges : next.ranges,
          ...(old.axisUnit === undefined ? {} : { axisUnit: old.axisUnit }),
        }
      : next;
  const known = (sheet: string) => sheet === key || sheets.includes(sheet);
  const ticked = p.ticked.filter(known);
  return {
    sheets,
    drafts: {
      ...Object.fromEntries(Object.entries(p.drafts).filter(([sheet]) => known(sheet))),
      [key]: draft,
    },
    ticked: ticked.length > 0 ? ticked : [key],
    active: known(p.active) && p.drafts[p.active] !== undefined ? p.active : key,
  };
}

/** The tables the window needs and does not have as the files and rules are now. */
function missing({ sheets, active, ticked, drafts }: Pending): string[] {
  const wanted =
    sheets.length > 0
      ? [...new Set([active, ...ticked])].filter((key) => sheets.includes(key))
      : [""];
  return wanted.filter((key) => drafts[key]?.stale !== false);
}

/** Read what is missing, one table after the other; rejects when one cannot be read. */
async function readMissing(): Promise<void> {
  activeRead?.abort();
  const { pending } = useImport.getState();
  if (pending === null) return;
  const keys = missing(pending);
  if (keys.length === 0) {
    patch({ status: "done", error: null });
    return;
  }
  const controller = new AbortController();
  activeRead = controller;
  const { signal } = controller;
  const startedAt = Date.now();
  patch({ status: "reading", startedAt, error: null });
  const aborted = new Promise<"aborted">((resolve) => {
    signal.addEventListener("abort", () => {
      resolve("aborted");
    });
  });
  try {
    for (const key of keys) {
      const sheet = key === "" ? null : key; // null: the file's only table, or its first sheet
      const body = readBody(pending.paths, { ...pending.readOptions, sheet });
      const reading = readTable(pending.projectId, body, signal);
      const result = await Promise.race([reading, aborted]);
      if (result === "aborted" || signal.aborted) {
        // `readTable` cancels a job that still runs; one that just ended is given up here.
        void reading.then(
          (late) => {
            discard(pending.projectId, late.import_id);
          },
          () => undefined,
        );
        return;
      }
      patch((p) => accept(p, sheet, result));
    }
    patch({ status: "done", elapsedS: (Date.now() - startedAt) / 1000 });
  } catch (cause) {
    if (signal.aborted) return;
    const error = cause instanceof Error ? cause : new Error(String(cause));
    patch({ status: "failed", error });
    throw error;
  }
}

/** For the window's own controls: the failure shows in the window, from `pending.error`. */
const readInWindow = (): void => {
  void readMissing().catch(() => undefined);
};

const nameOf = (paths: readonly string[]): string => {
  const file = fileName(paths[0] ?? "");
  const base = file.replace(/\.[^.]+$/, "") || file;
  return paths.length <= 1 ? base : `${base} +${String(paths.length - 1)}`;
};
export const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** Read the window's tables again: after a failure, or with other reading rules. */
export function readAgain(): void {
  patch((p) => ({
    drafts: Object.fromEntries(
      Object.entries(p.drafts).map(([key, draft]) => [key, { ...draft, stale: true }]),
    ),
  }));
  readInWindow();
}

function setPaths(paths: readonly string[]): void {
  patch((p): Partial<Pending> => {
    const shown = p.drafts[p.active];
    return {
      paths,
      name: p.named ? p.name : nameOf(paths),
      // Other files may have other sheets: start from their first one.
      sheets: [],
      ticked: [],
      active: "",
      drafts: shown === undefined || paths.length === 0 ? {} : { "": shown },
    };
  });
  if (paths.length > 0) {
    readAgain();
    return;
  }
  activeRead?.abort();
  patch({ status: "idle", error: null });
}

export const addPaths = (paths: readonly string[]): void => {
  setPaths([...new Set([...(useImport.getState().pending?.paths ?? []), ...paths])]);
};
export const removePath = (path: string): void => {
  const left = (useImport.getState().pending?.paths ?? []).filter((p) => p !== path);
  if (left.length === 0) keepSetups();
  setPaths(left);
};
/** A wrong click must not cost the roles and ranges: the same columns get them again. */
function keepSetups(): void {
  for (const draft of Object.values(useImport.getState().pending?.drafts ?? {})) {
    if (draft.touched) savePreset(draft);
  }
}
export const cancelRead = (): void => {
  activeRead?.abort();
  patch({ status: "cancelled" });
};
export const setReadOptions = (options: Partial<ReadOptions>): void => {
  patch((p) => ({ readOptions: { ...p.readOptions, ...options } }));
  readAgain();
};
export const renameImport = (name: string): void => {
  patch({ name, named: true });
};

/** Show a sheet, reading it when it has not been read. */
export function showSheet(sheet: string): void {
  patch({ active: sheet });
  readInWindow();
}
/** Import a sheet or leave it out; the sheet on show stays the one being configured. */
export function tickSheet(sheet: string, on: boolean): void {
  patch((p) => ({
    ticked: p.sheets.filter((s) => (s === sheet ? on : p.ticked.includes(s))),
  }));
  readInWindow();
}
/** Go back from the remembered setup to what the reader suggests for the table on show. */
export const dropRemembered = (): void => {
  editDraft((d) => ({ ...suggestDraft(d.preview), touched: true }));
};
/** Sheets to import, beside the one on show, that have its columns. */
export const twinSheets = ({ active, ticked, drafts }: Pending): string[] => {
  const from = drafts[active];
  return ticked.filter((key) => {
    const other = drafts[key];
    return (
      key !== active &&
      from !== undefined &&
      other !== undefined &&
      sameColumns(other.preview, from.preview)
    );
  });
};
/** Change the roles or ranges of the table on show. */
export function editDraft(change: (draft: Draft) => Draft): void {
  patch((p) => {
    const draft = p.drafts[p.active];
    return draft === undefined ? {} : { drafts: { ...p.drafts, [p.active]: change(draft) } };
  });
}
/** Give every sheet with the same columns the roles and ranges on show; returns how many changed. */
export function applyToSheets(): number {
  const p = useImport.getState().pending;
  const from = p?.drafts[p.active];
  if (p === null || from === undefined) return 0;
  const same = Object.entries(p.drafts).filter(
    ([key, draft]) => key !== p.active && sameColumns(draft.preview, from.preview),
  );
  const { columns, ranges, axisUnit } = from;
  patch({
    drafts: {
      ...p.drafts,
      ...Object.fromEntries(
        same.map(([key, draft]) => [
          key,
          { ...withAxisUnit(draft, axisUnit), columns, ranges, touched: true, remembered: false },
        ]),
      ),
    },
  });
  return same.length;
}

// ---------------------------------------------------------------- The window

export const closeImport = (): void => {
  activeRead?.abort();
  activeRead = null;
  useImport.setState({ pending: null });
};

/** The user closes the window without an import. */
export const cancelImport = (): void => {
  keepSetups();
  closeImport();
};

/** The element that opens the import: Esc and Cancel give it focus back. */
const rememberOpener = (): void => {
  useImport.setState({ opener: focused() });
};

/** Import windows on screen: each says itself why its read failed. */
let shown = 0;
/** For the window's mount effect. */
export const windowShown = (): (() => void) => {
  shown += 1;
  return () => {
    shown -= 1;
  };
};

/**
 * Open an empty import window, or one that reads `paths`; settles when the read ends. Rejects for a
 * failed read only when no window is on screen to say why, so that the reason never shows twice.
 */
export async function openImportModal({
  projectId,
  purpose = "canvas",
  paths = [],
  targetNodeId = null,
  axisUnit,
  opener,
}: {
  projectId: string;
  purpose?: ImportPurpose;
  paths?: readonly string[];
  targetNodeId?: string | null;
  axisUnit?: AxisUnit;
  /** Default: the element that has the focus now. */
  opener?: HTMLElement | null;
}): Promise<void> {
  if (opener === undefined) rememberOpener();
  else useImport.setState({ opener });
  closeImport();
  windows += 1;
  useImport.setState({
    pending: {
      projectId,
      pipelineId: usePipeline.getState().meta?.pipeline_id ?? null,
      purpose,
      targetNodeId,
      ...(axisUnit === undefined ? {} : { defaultAxisUnit: axisUnit }),
      preview: { import_id: `window_${String(windows)}` },
      name: nameOf(paths),
      named: false,
      paths,
      readOptions: DEFAULT_OPTIONS,
      status: "idle",
      startedAt: 0,
      elapsedS: 0,
      error: null,
      sheets: [],
      drafts: {},
      ticked: [],
      active: "",
    },
  });
  if (paths.length === 0) return;
  await readMissing().catch((error: unknown) => {
    if (shown === 0) throw error;
  });
}

/** Ask for data files; empty when the dialog is cancelled. */
export async function pickPaths(
  title: string,
  filter: string,
  allFilesFilterName?: string,
): Promise<string[]> {
  if (window.vibechem === undefined) throw new EngineRequestError(0);
  const picked = await window.vibechem.pickDataFile(title, filter, allFilesFilterName);
  return picked === null ? [] : Array.isArray(picked) ? picked : [picked];
}

/** Ask for file(s) and open the import window on them; nothing happens when the dialog is cancelled. */
export async function importFile(
  projectId: string,
  title: string,
  filter: string,
  purpose: ImportPurpose = "canvas",
  allFilesFilterName?: string,
): Promise<void> {
  rememberOpener(); // now: the file dialog takes the focus
  const paths = await pickPaths(title, filter, allFilesFilterName);
  if (paths.length === 0) return;
  await openImportModal({ projectId, purpose, paths, opener: useImport.getState().opener });
}

/** A way to bring in data that found none; `key` is the text for the user. */
export class NothingToImport extends Error {
  constructor(readonly key: "import.folder_empty" | "import.paste_empty") {
    super(key);
  }
}

/** Ask for a folder and open the import window on the spectra in it. */
export async function importFolder(projectId: string, title: string): Promise<void> {
  rememberOpener();
  const paths = await window.vibechem?.pickDataFolder?.(title);
  if (paths == null) return;
  if (paths.length === 0) throw new NothingToImport("import.folder_empty");
  await openImportModal({ projectId, paths, opener: useImport.getState().opener });
}

/** Open the import window on the table that was copied in Excel or another program. */
export async function importPasted(projectId: string): Promise<void> {
  rememberOpener();
  const path = await window.vibechem?.pasteTable?.();
  if (path == null) throw new NothingToImport("import.paste_empty");
  await openImportModal({ projectId, paths: [path], opener: useImport.getState().opener });
}

// ---------------------------------------------------------------- Commit

/** One dataset to create: the commit body of DATA_MODEL.md §2.5 before its wire names. */
export interface Settings {
  importId: string;
  name: string;
  columns: readonly Column[];
  /** At least one; `columns` with the role `features` count only through them. */
  ranges: readonly NamedRange[];
  /** The one range is a single column the user did not name: the engine need not be told. */
  plainRange?: boolean;
  axisUnit: AxisUnit;
  /** The reader's own class suggestion; preferred when several columns are Factor. */
  preferredClassLabel?: string | null;
}

/** The datasets the window would create now; a ticked sheet that is not read yet is missing. */
export function settingsOf({ name, sheets, ticked, drafts }: Pending): Settings[] {
  return ticked.flatMap((key) => {
    const draft = drafts[key];
    if (draft === undefined) return [];
    const { preview, columns, ranges } = draft;
    const [first] = ranges;
    return [
      {
        importId: preview.import_id,
        name: sheets.length > 0 && ticked.length > 1 ? `${name.trim()} – ${key}` : name.trim(),
        columns,
        ranges: ranges.map((r) => ({
          name: r.name.trim(),
          from: columns[r.from]?.name ?? "",
          to: columns[r.to]?.name ?? "",
          role: "features" as const,
        })),
        plainRange: ranges.length === 1 && first?.named === false && first.from === first.to,
        axisUnit: axisUnitOf(draft),
        preferredClassLabel: preview.suggested_roles.class_label ?? null,
      },
    ];
  });
}

type CommitBody = Schemas["Commit"] & { column_types?: Record<string, DataType> };

function commitBody(s: Settings): CommitBody {
  const of = (role: ColumnRole) => s.columns.filter((c) => c.role === role).map((c) => c.name);
  // One class for the blocks that classify; the engine takes no column twice.
  const factorColumns = of("factor");
  const classLabel = classFactor(factorColumns, s.preferredClassLabel);
  const factors = factorColumns.filter((name) => name !== classLabel);
  const info = of("info");
  const columnTypes: Record<string, DataType> = Object.fromEntries(
    s.columns.flatMap(({ name, dataType }) => (dataType === undefined ? [] : [[name, dataType]])),
  );
  const [first] = s.ranges;
  return {
    name: s.name,
    roles: {
      sample_id: of("sample_id")[0] ?? null,
      group_id: of("group_id")[0] ?? null,
      y: of("y"),
      class_label: classLabel ?? null,
      metadata: [...factors, ...info],
      ...(factors.length > 0 ? { factors } : {}),
      ...(info.length > 0 ? { info } : {}),
      spectral_columns: { from: first?.from ?? "", to: first?.to ?? "" },
      ...(s.plainRange === true ? {} : { ranges: [...s.ranges] }),
      // The cast goes once `api/schema.d.ts` is generated again from an engine with all units.
      axis_unit: s.axisUnit as Schemas["Roles"]["axis_unit"],
      signal_unit: "arbitrary",
    },
    ...(Object.keys(columnTypes).length > 0 ? { column_types: columnTypes } : {}),
    interpolate_to: null,
  };
}

/** Add a Dataset block that holds `dataset`, with a port for each of its outputs, as one undo step. */
export function addDatasetBlock(dataset: Dataset): void {
  startBatch();
  setDataSource(usePipeline.getState().add("data.dataset"), dataset);
  endBatch();
}

/** Whether a `data.dataset` block's `dataset_id` parameter is unset or still the template placeholder. */
export function isEmptyDatasetId(value: unknown): boolean {
  return typeof value !== "string" || value.trim() === "" || value === "dataset";
}

/** Ids of the Dataset blocks with no dataset yet; "dataset" is the block's placeholder (§2.6). */
function emptyDatasetBlocks(): string[] {
  return usePipeline
    .getState()
    .nodes.flatMap(({ id, data }) =>
      data.blockId === "data.dataset" && isEmptyDatasetId(data.params?.["dataset_id"]) ? [id] : [],
    );
}

/** Distance between the Dataset blocks of one import, and the room a block needs, canvas px. */
const COLUMN_STEP = 170;
const BLOCK_ROOM = { x: 212, y: 132 };

/** The next free place under a block, in its column. */
function placeUnder(nodeId: string): { x: number; y: number } | undefined {
  const { nodes } = usePipeline.getState();
  const above = nodes.find((n) => n.id === nodeId)?.position;
  if (above === undefined) return undefined;
  const at = { x: above.x, y: above.y + COLUMN_STEP };
  while (
    nodes.some(
      ({ position: p }) =>
        Math.abs(p.x - at.x) < BLOCK_ROOM.x && Math.abs(p.y - at.y) < BLOCK_ROOM.y,
    )
  ) {
    at.y += COLUMN_STEP;
  }
  return at;
}

/** Put new datasets on the canvas as one undo step: the block asked for, the empty ones, new ones. */
function place(datasets: readonly Dataset[], targetNodeId: string | null): void {
  const { nodes } = usePipeline.getState();
  const target = nodes.some((n) => n.id === targetNodeId) ? targetNodeId : null;
  const free = target === null ? emptyDatasetBlocks() : [target];
  const [only] = datasets;
  startBatch();
  if (datasets.length === 1 && only !== undefined && free.length > 0) {
    for (const id of free) setDataSource(id, only); // a template's empty blocks all get the one dataset
  } else {
    let last: string | null = null;
    for (const [i, dataset] of datasets.entries()) {
      const id: string =
        free[i] ??
        usePipeline.getState().add("data.dataset", last === null ? undefined : placeUnder(last));
      setDataSource(id, dataset);
      last = id;
    }
  }
  endBatch();
  if (target !== null) markStale(downstreamNodeIds(target, usePipeline.getState().edges));
}

/** Step 2: create the dataset(s), then put them on the canvas. */
export async function commitImport(pending: Pending, tables: readonly Settings[]): Promise<void> {
  const isOpen = () =>
    useImport.getState().pending?.preview.import_id === pending.preview.import_id;
  const created: Dataset[] = [];
  for (const { importId } of tables) claimed.add(importId);
  try {
    const c = await getEngineConnection();
    for (const table of tables) {
      const path = { project_id: pending.projectId, import_id: table.importId };
      const body = commitBody(table);
      created.push(await request(c, "post", COMMIT, { path, body }));
    }
    recordFiles(pending.paths);
    if (isOpen()) closeImport(); // not a window opened meanwhile
  } catch (error) {
    // The refused table and those after it were not taken: a window that is gone gives them up.
    for (const { importId } of tables.slice(created.length)) {
      claimed.delete(importId);
      if (!isOpen()) discard(pending.projectId, importId);
    }
    // The tables before the refused one are in the project: Import again must not add them twice.
    const done = new Set(tables.slice(0, created.length).map((s) => s.importId));
    if (isOpen() && done.size > 0) {
      patch((p) => {
        const ticked = p.ticked.filter((key) => !done.has(p.drafts[key]?.preview.import_id ?? ""));
        const drafts = Object.entries(p.drafts).map(([key, draft]) => [
          key,
          done.has(draft.preview.import_id) ? { ...draft, stale: true } : draft,
        ]);
        return {
          ticked,
          active: ticked[0] ?? p.active,
          targetNodeId: null,
          drafts: Object.fromEntries(drafts) as Pending["drafts"],
        };
      });
    }
    throw error;
  } finally {
    if (created.length > 0) deliver(pending, created);
  }
}

/** Hand new datasets to where the import was started, if that is still open. */
function deliver(pending: Pending, datasets: readonly Dataset[]): void {
  notifyDatasetsChanged();
  // Another project was opened meanwhile: its canvas must not get this project's dataset.
  if (useProject.getState().project?.project_id !== pending.projectId) return;
  if (pending.purpose === "predict") {
    const [first] = datasets;
    if (first !== undefined) setPredictDatasetId(first.dataset_id);
    return;
  }
  // If the user switched tabs while the import ran, do not alter the other tab (S3).
  const activePipelineId = usePipeline.getState().meta?.pipeline_id ?? null;
  const otherTab =
    pending.pipelineId !== null &&
    activePipelineId !== null &&
    activePipelineId !== pending.pipelineId;
  if (!otherTab) place(datasets, pending.targetNodeId ?? null);
}

/** Why reading or importing a file failed, in the user's language (codes: DATA_MODEL.md §7). */
export function importErrorText(error: Error, t: TFunction): string {
  if (error instanceof NothingToImport) return t(error.key);
  const problem = error instanceof EngineRequestError ? error.problem : undefined;
  if (problem?.code === "IMPORT_FILE_INVALID") {
    return t(`errors.import.file_invalid_reason.${String(problem.params["reason"])}`, {
      ...problem.params,
      defaultValue: t("errors.import.file_invalid"),
    });
  }
  if (problem?.code === "REQUEST_INVALID") {
    // `location` names the refused field (§2.5 commit rules).
    const [first] =
      (problem.params["errors"] as { location?: string; detail?: string }[] | undefined) ?? [];
    const field = first?.location?.split(".").findLast((part) => !/^\d+$/.test(part));
    return importRefusalText(String(field), first?.detail ?? "", t) ?? errorText(error, t);
  }
  return errorText(error, t);
}
