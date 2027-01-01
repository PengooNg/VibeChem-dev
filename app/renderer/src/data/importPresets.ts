// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/importPresets.ts — the column setup of past imports, kept on this machine
// (localStorage): a file with the same columns starts with the same roles and ranges.
import {
  allowsType,
  AXIS_UNITS,
  type AxisUnit,
  type Column,
  COLUMN_ROLES,
  type ColumnRole,
  columnType,
  DATA_TYPES,
  type DataType,
  type Draft,
  setAxisUnit,
} from "./importData";

const KEY = "vibechem-import-presets";
/** Setups kept; the oldest goes first. */
const LIMIT = 20;

/** What the user chose, by column name. Columns with the role `features` are not listed. */
export interface ColumnPreset {
  /** `class_label` is from a version that told the class from the factors. */
  roles: Record<string, ColumnRole | "class_label">;
  /** Data types that are not the detected ones; absent when there are none. */
  types?: Record<string, DataType>;
  /** The axis unit, when it is not the reader's; absent when it is. */
  axisUnit?: AxisUnit;
  /** `name` is `null` for a range that kept its automatic name. */
  ranges: { name: string | null; from: string; to: string }[];
}

/** Same columns in the same order give the same signature (FNV-1a, 32 bits, and the column count). */
export function columnSignature(names: readonly string[]): string {
  let hash = 0x811c9dc5;
  for (const char of names.join("\n")) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193);
  }
  return `${String(names.length)}-${(hash >>> 0).toString(16)}`;
}

type Presets = Record<string, ColumnPreset>;

/** A profile's setups go before this machine's (main/profiles.ts `importSetups.columnPresets`). */
let profile: { presets: Presets; keep: (presets: Presets) => void } | null = null;

/** Takes the setups of a profile and how to keep them; `null` is "no profile": this machine's only. */
export function bindPresets(presets: Presets | null, keep?: (presets: Presets) => void): void {
  profile = presets === null || keep === undefined ? null : { presets, keep };
}

/** `all` with `preset` as its newest, at most `LIMIT`. */
function added(all: Presets, signature: string, preset: ColumnPreset): Presets {
  const others = Object.entries(all).filter(([key]) => key !== signature);
  return Object.fromEntries([...others, [signature, preset] as const].slice(-LIMIT));
}

/** This machine's setups by signature, oldest first; empty when nothing readable is stored. */
function local(): Record<string, ColumnPreset> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return typeof value === "object" && value !== null
      ? (value as Record<string, ColumnPreset>)
      : {};
  } catch (error) {
    console.warn("[import] saved column setups not read", error);
    return {};
  }
}

export function presetOf({ columns, ranges, axisUnit }: Draft): ColumnPreset {
  const types = columns.flatMap(({ name, dataType }) =>
    dataType === undefined ? [] : [[name, dataType] as const],
  );
  return {
    roles: Object.fromEntries(
      columns.filter((c) => c.role !== "features").map((c) => [c.name, c.role]),
    ),
    ...(types.length > 0 ? { types: Object.fromEntries(types) } : {}),
    ...(axisUnit === undefined ? {} : { axisUnit }),
    ranges: ranges.map((r) => ({
      name: r.named ? r.name : null,
      from: columns[r.from]?.name ?? "",
      to: columns[r.to]?.name ?? "",
    })),
  };
}

/** Every setup on offer. */
const stored = (): Presets => ({ ...local(), ...profile?.presets });

/** Remember the setup of a table that was imported. */
export function savePreset(draft: Draft): void {
  const signature = columnSignature(draft.columns.map((c) => c.name));
  const preset = presetOf(draft);
  if (profile !== null) {
    profile.presets = added(profile.presets, signature, preset);
    profile.keep(profile.presets);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(added(local(), signature, preset)));
  } catch (error) {
    console.warn("[import] column setup not saved", error); // the import itself is done
  }
}

/** The draft with the setup saved for its columns; `null` when there is none, or nothing would change. */
export function withPreset(draft: Draft): Draft | null {
  const names = draft.columns.map((c) => c.name);
  const preset = stored()[columnSignature(names)];
  if (!Array.isArray(preset?.ranges) || typeof preset.roles !== "object") return null;
  const columns = names.map((name, i): Column => {
    const saved = preset.roles[name] ?? "features";
    const role = saved === "class_label" ? "factor" : saved;
    const type = preset.types?.[name];
    const own =
      type !== undefined && DATA_TYPES.includes(type) && allowsType(draft.preview, i, type);
    return {
      name,
      role: COLUMN_ROLES.includes(role) ? role : "skip",
      ...(own ? { dataType: type } : {}),
    };
  });
  const ranges = preset.ranges.map(({ name, from, to }, i) => ({
    id: i + 1,
    name: name ?? "", // the automatic one: `nameRanges`
    named: name !== null,
    from: names.indexOf(from),
    to: names.indexOf(to),
  }));
  if (ranges.some((r) => r.from < 0 || r.to < r.from)) return null; // not a setup of this app
  // The same headers over text: a reference value needs numbers.
  if (columns.some((c, i) => c.role === "y" && columnType(draft.preview, i) !== "number")) {
    return null;
  }
  const own = { ...draft, columns, ranges, touched: true, remembered: true };
  const unit = AXIS_UNITS.find((u) => u === preset.axisUnit);
  const next: Draft = unit === undefined ? own : setAxisUnit(own, unit);
  return JSON.stringify(presetOf(next)) === JSON.stringify(presetOf(draft)) ? null : next;
}
