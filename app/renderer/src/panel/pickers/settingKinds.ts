// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/settingKinds.ts — which settings are picked from the data at the
// block's input, and what each one may take. Pure: the data comes from pickerInput.ts.
import type { TFunction } from "i18next";

import type { ParamSpec, ParamValues } from "@/inspector/schema";
import { takesCombinedGroups } from "@/panel/paramUi";

/** What the user picks. `columns` may name several, `groups` are labels of whole sample groups. */
export type PickerKind =
  | "column"
  | "columns"
  | "samples"
  | "rows"
  | "groups"
  | "values"
  | "value"
  | "position"
  | "regions";

/** `split.by_group` of `blocks.split.by_group.params.test_groups`. */
export const blockOf = (param: ParamSpec): string =>
  /^blocks\.(.+)\.params\.[^.]+$/.exec(param.label_key)?.[1] ?? "";

const BY_SETTING: Readonly<Record<string, PickerKind>> = {
  "data.select.row_sample_ids": "samples",
  "data.select.filter_column": "columns",
  "data.select.filter_values": "values",
  "split.by_group.test_groups": "groups",
  "split.by_column.train_value": "value",
  "split.by_column.test_value": "value",
  "data.interpolate.start": "position",
  "data.interpolate.stop": "position",
  // Several columns, comma-separated (METHODS.md).
  "data.transform_columns.columns": "columns",
  "plot.heatmap.columns": "columns",
  "plot.linear_projection.columns": "columns",
  "plot.line.y": "columns",
};

/** How the setting is picked, or `null` when it is typed, slid or switched. */
export function pickerOf(param: ParamSpec): PickerKind | null {
  const block = blockOf(param);
  if (param.type === "wavelength_ranges") return "regions";
  const own = BY_SETTING[`${block}.${param.param_id}`];
  if (param.type === "float") {
    const onAxis = block.startsWith("stats.") && param.param_id.endsWith("wavelength");
    return own ?? (onAxis ? "position" : null);
  }
  if (param.type !== "string") return null;
  if (own !== undefined) return own;
  if (param.param_id === "selected_rows") return "rows";
  if (takesCombinedGroups(param)) return "columns";
  return param.control === "column_picker" ? "column" : null;
}

// ---- Columns ----

/** The kinds of column, in the order of a list. */
export const COLUMN_KINDS = [
  "y",
  "class",
  "factor",
  "metadata",
  "value",
  "group",
  "sample",
] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];

export interface InputColumn {
  /** As the setting stores it. */
  name: string;
  kind: ColumnKind;
  /** `null` while only the name is known. */
  numeric: boolean | null;
}

/** The replicate groups of the data, in the place of a column name. */
export const REPLICATE = "__replicate__";

export interface ColumnRule {
  kinds: readonly ColumnKind[];
  /** Only columns of numbers. */
  numeric: boolean;
  /**
   * What no column means: `choose` = one is needed, `none` = the setting is off, `auto` = the block
   * takes a fitting one, `first` = the first one listed, `all` = every one listed.
   */
  empty: "choose" | "none" | "auto" | "first" | "all";
}

const EXTRA: readonly ColumnKind[] = ["factor", "metadata"];
/** What rows can be grouped by: the class too, which the import takes from the first factor. */
const LABELS: readonly ColumnKind[] = ["class", ...EXTRA];

export function columnRule(param: ParamSpec, values: ParamValues): ColumnRule {
  const block = blockOf(param);
  const id = param.param_id;
  if (block.startsWith("plot.")) {
    const label = id.endsWith("_by") || id === "category";
    return { kinds: COLUMN_KINDS, numeric: !label, empty: label ? "none" : "auto" };
  }
  if (block === "data.select") {
    return { kinds: [...LABELS, "group"], numeric: false, empty: "none" };
  }
  if (block.startsWith("validate.") && id === "y_column") {
    return { kinds: ["y"], numeric: false, empty: "first" };
  }
  if (takesCombinedGroups(param)) {
    return { kinds: [...LABELS, "group"], numeric: false, empty: "choose" };
  }
  const grouping = id === "group_column" || id === "factor_b_column";
  // The kind is what shows the setting asks for, or the block's `target`.
  const target = values[param.visible_if?.param_id ?? "target"] ?? values["target"];
  if (!grouping && target === "y") {
    const all = block === "data.transform_columns";
    return { kinds: ["y"], numeric: false, empty: all ? "all" : "first" };
  }
  const labels = grouping || block === "split.by_column";
  return { kinds: labels ? LABELS : EXTRA, numeric: !labels, empty: "choose" };
}

/** The columns `rule` allows, in the order of the kinds. A column of unknown type is offered. */
export function allowedColumns(rule: ColumnRule, columns: readonly InputColumn[]): InputColumn[] {
  return COLUMN_KINDS.filter((kind) => rule.kinds.includes(kind)).flatMap((kind) =>
    columns.filter((c) => c.kind === kind && (!rule.numeric || c.numeric !== false)),
  );
}

/** The engine's own column names in words; the user's names stay as they are. */
export function columnLabel(name: string, t: TFunction): string {
  if (name === REPLICATE || name === "group_id") return t("panel.column.replicate");
  if (name === "sample_id") return t("panel.column.sample");
  if (name === "axis") return t("panel.column.position");
  const made = /^(pc|lv|loading|coef|y_true|y_pred)_(.+)$/.exec(name);
  if (made?.[1] !== undefined) return t(`panel.column.made.${made[1]}`, { name: made[2] });
  return { lv: "LV", vip: "VIP", rmsecv: "RMSECV" }[name] ?? name;
}

/** Whether the control needs the values of the input, not only the names of its columns. */
export function readsValues(param: ParamSpec, values: ParamValues): boolean {
  const kind = pickerOf(param);
  if (kind !== "column" && kind !== "columns") return kind !== null;
  const { kinds, numeric } = columnRule(param, values);
  return numeric || kinds.includes("value");
}

/** The block cannot work before the user has chosen: no column, no test group. */
export function mustChoose(param: ParamSpec, values: ParamValues): boolean {
  if (values[param.param_id] !== "") return false;
  const kind = pickerOf(param);
  if (kind === "groups") return true;
  return (kind === "column" || kind === "columns") && columnRule(param, values).empty === "choose";
}

// ---- Values ----

export type Cells = ArrayLike<string | number | boolean>;
export type InputTable = Readonly<Record<string, Cells>>;

/** A cell as the engine writes it as a label (`metadata_label` of blocks/split): what is stored. */
export function cellLabel(value: string | number | boolean): string {
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "string") return value.trim();
  if (!Number.isFinite(value)) return "";
  const size = Math.abs(value);
  // JavaScript and Python both write the fewest digits, but turn to exponents at other sizes.
  if ((Number.isInteger(value) && size < 2 ** 53) || (size >= 1e-4 && size < 1e16)) {
    return String(value);
  }
  return value.toExponential().replace(/e([+-])(\d)$/, "e$10$2");
}

/** The names in a comma-separated setting; one column whose own name holds a comma stays whole. */
export function namesIn(text: string, known: (name: string) => boolean = () => false): string[] {
  if (text !== "" && known(text)) return [text];
  return [...new Set(text.split(",").map((name) => name.trim()))].filter((name) => name !== "");
}

/** The words for true and false in the language of the app. */
export const yesNo = (t: TFunction): readonly [string, string] => [
  t("viewers.value.yes", { defaultValue: "Yes" }),
  t("viewers.value.no", { defaultValue: "No" }),
];

/**
 * The label of each row from the named columns, joined as the engine joins them; `null` without them.
 * With `words` for true and false it is a label to show, not one to store.
 */
export function rowLabels(
  table: InputTable,
  names: readonly string[],
  classColumn?: string,
  words?: readonly [string, string],
): string[] | null {
  const parts = names.flatMap((name) => {
    const cells =
      table[name] ??
      (name === REPLICATE
        ? table["group_id"]
        : name === "class" && classColumn !== undefined
          ? table[classColumn]
          : undefined);
    return cells === undefined ? [] : [cells];
  });
  const [first] = parts;
  if (first === undefined || parts.length < names.length) return null;
  const label = (cell: Cells[number]) =>
    words !== undefined && typeof cell === "boolean" ? words[cell ? 0 : 1] : cellLabel(cell);
  return Array.from(first, (_, row) =>
    parts.map((cells) => label(cells[row] ?? "")).join(" \u00d7 "),
  );
}

export interface Choice {
  /** As the setting stores it. */
  value: string;
  label: string;
}

const { compare } = new Intl.Collator(undefined, { numeric: true });

/**
 * The different labels, sorted as a person would (2 before 10); an empty one is no choice.
 * `shown` has the words for each of `labels`, where they differ.
 */
export function choicesFrom(
  labels: readonly string[],
  shown: readonly string[] = labels,
): Choice[] {
  const words = new Map(labels.map((label, i) => [label, shown[i] ?? label]));
  return [...words]
    .filter(([value]) => value !== "")
    .sort(([a], [b]) => compare(a, b))
    .map(([value, label]) => ({ value, label }));
}

/** The rows of a table by number, named by their sample; the number tells equal names apart. */
export function rowChoices(table: InputTable): Choice[] {
  const { row_index: numbers, sample_id: samples } = table;
  const count = Object.values(table)[0]?.length ?? 0;
  const names = Array.from({ length: count }, (_, i) => String(samples?.[i] ?? ""));
  const seen = new Map<string, number>();
  for (const name of names) seen.set(name, (seen.get(name) ?? 0) + 1);
  return names.map((name, i) => {
    const row = Number(numbers?.[i] ?? i);
    const place = `#${String(row + 1)}`; // rows on screen count from 1
    const label = name === "" ? place : seen.get(name) === 1 ? name : `${name} (${place})`;
    return { value: String(row), label };
  });
}

/** Pasted text cut into items: a column from Excel, or a list with commas, semicolons or tabs. */
export const pastedItems = (text: string): string[] => [
  ...new Set(
    text
      .split(/[\r\n\t,;]+/)
      .map((item) => item.trim())
      .filter((item) => item !== ""),
  ),
];

/** Which of the two values of a column names the test set; `null` when it has not two. */
export function trainAndTest(labels: readonly string[]): { train: string; test: string } | null {
  const [a, b, third] = choicesFrom(labels).map((c) => c.value);
  if (a === undefined || b === undefined || third !== undefined) return null;
  const count = (v: string) => labels.filter((label) => label === v).length;
  /** How much a value looks like the name of the test set; of two alike the rarer one. */
  const score = (v: string) =>
    /^(test|val|pred|ext|hold)/i.test(v) ? 2 : /^(train|cal)/i.test(v) ? 0 : 1;
  const aIsTest = score(a) === score(b) ? count(a) < count(b) : score(a) > score(b);
  return aIsTest ? { train: b, test: a } : { train: a, test: b };
}
