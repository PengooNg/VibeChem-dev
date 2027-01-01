// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/paramUi.ts — pure helpers of the curated controls: which control the §5.1 UI
// metadata asks for, number snapping, slider tracks, labels, wavelength ranges and columns.
import type { TFunction } from "i18next";

import { fieldErrorText } from "@/api/errorText";
import { formatNumber, type NumberParam, type ParamSpec } from "@/inspector/schema";
import { unitSymbol } from "@/plots/units";

import { type InputFacts, isIntegerStepper, rangeOf, segmentsOf } from "./numberRanges";

export type ControlKind = NonNullable<ParamSpec["control"]> | "stepper";
export type UiParam = ParamSpec;
export type { NumberParam };
export type EnumParam = Extract<UiParam, { type: "enum" }>;
export type RangesParam = Extract<UiParam, { type: "wavelength_ranges" }>;
export type StringParam = Extract<UiParam, { type: "string" }>;
export type Range = readonly [number, number];

/** The control to draw, or `null` when the hint is missing or does not fit the parameter's type. */
export function controlOf(param: UiParam): ControlKind | null {
  if (isIntegerStepper(param)) return "stepper";
  // Two to four choices stand side by side, whether the block asks for it or not.
  if (param.type === "enum") return segmentsOf(param) === null ? null : "segmented";
  switch (param.control) {
    case "slider":
      return param.type === "int" || param.type === "float" ? "slider" : null;
    case "segmented":
      return segmentsOf(param) === null ? null : "segmented";
    case "range_on_spectrum":
      return param.type === "wavelength_ranges" ? "range_on_spectrum" : null;
    case "column_picker":
      return param.type === "string" ? "column_picker" : null;
    default:
      return null;
  }
}

/** The settings shown first, and the ones under "More settings". */
export function splitParams(params: readonly UiParam[]): { main: UiParam[]; more: UiParam[] } {
  const curated = params.some((p) => p.essential === true);
  const isMain = (p: UiParam) => (curated ? p.essential === true : !p.advanced);
  return { main: params.filter(isMain), more: params.filter((p) => !isMain(p)) };
}

export function paramLabel(param: UiParam, t: TFunction): string {
  const spaced = param.param_id.replaceAll("_", " ");
  return t(param.label_key, { defaultValue: spaced.charAt(0).toUpperCase() + spaced.slice(1) });
}

/** An enum value's text: `<label_key>.options.<value>` (DATA_MODEL.md §5.1), else the raw value. */
export function optionText(param: UiParam, choice: unknown, t: TFunction): string {
  const raw = String(choice);
  return t(`${param.label_key}.options.${raw}`, { defaultValue: raw });
}

/** One comma between figures, and no point: `0,5`, `,5`, `1,5e3`. */
const DECIMAL_COMMA = /^([-+]?)(\d*),(\d+)(e[-+]?\d+)?$/i;

/**
 * A typed number, or `null`; takes the typographic minus sign the app prints, and a decimal comma.
 * `1,300` may mean 1300 or 1.3: it is refused, so the field marks it instead of guessing. `0,300` and
 * `1301,500` can only be decimals, as no group of thousands begins with 0 or has four figures.
 */
export function parseNumber(text: string): number | null {
  const trimmed = text.trim().replaceAll("\u2212", "-");
  const [, sign = "", whole = "", part = "", power = ""] = DECIMAL_COMMA.exec(trimmed) ?? [];
  const mayBeThousands = part.length === 3 && /^[1-9]\d{0,2}$/.test(whole);
  // Any other comma is left in, and `Number` refuses it.
  const plain =
    part === "" || mayBeThousands
      ? trimmed
      : `${sign}${whole === "" ? "0" : whole}.${part}${power}`;
  const value = Number(plain);
  return plain === "" || !Number.isFinite(value) ? null : value;
}

const isOdd = (n: number) => Math.abs(n) % 2 === 1;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** The bounds of the values a parameter takes (`null` = none), and the step between them. */
export function numberScale(param: NumberParam): {
  min: number | null;
  max: number | null;
  step: number;
} {
  let min = param.min ?? null;
  let max = param.max ?? null;
  if (param.type === "float") {
    const span = min === null || max === null ? 0 : max - min;
    return { min, max, step: span > 0 ? 10 ** Math.floor(Math.log10(span / 50)) : 0.01 };
  }
  const odd = param.odd_only === true;
  if (min !== null) {
    min = Math.ceil(min);
    if (odd && !isOdd(min)) min += 1;
  }
  if (max !== null) {
    max = Math.floor(max);
    if (odd && !isOdd(max)) max -= 1;
  }
  return { min, max, step: odd ? 2 : 1 };
}

/** The nearest value the parameter takes: whole or odd where it must be, and inside its bounds. */
export function snapNumber(param: NumberParam, value: number): number {
  const { min, max } = numberScale(param);
  const near =
    param.type === "float"
      ? value
      : param.odd_only === true
        ? 2 * Math.floor(value / 2) + 1
        : Math.round(value);
  return clamp(near, min ?? -Infinity, max ?? Infinity);
}

/** The unit shown after a number, in words where it has no symbol; "" for none. */
export function unitText(param: UiParam, facts: InputFacts, t: TFunction): string {
  const unit = "unit" in param ? (param.unit ?? "") : "";
  if (unit === "axis units") return unitSymbol(facts.unit ?? "");
  if (param.param_id === "n_test" && facts.units !== undefined) return t("inspector.unit_groups");
  if (unit === "points") return t("inspector.unit_points");
  return unitSymbol(unit) || unit;
}

/** The number as it is typed: `1e6` rather than six zeros. */
export function plainNumber(value: number): string {
  const text = String(value);
  const short = value.toExponential().replace("e+", "e");
  return text.length > 6 && short.length < text.length ? short : text;
}

const SUPERSCRIPT = "⁰¹²³⁴⁵⁶⁷⁸⁹";

/** The end of a slider: at most four figures, a large or small power of ten as `10⁹`. */
export function endText(value: number): string {
  const exponent = Math.log10(value);
  if (Number.isInteger(exponent) && Math.abs(exponent) > 3) {
    const digits = String(Math.abs(exponent)).replace(/\d/g, (d) => SUPERSCRIPT[Number(d)] ?? d);
    return `10${exponent < 0 ? "⁻" : ""}${digits}`;
  }
  return formatNumber(Number(value.toPrecision(4)));
}

/** A value as the user reads it: a choice by its name, on or off, a number with its unit. */
export function valueText(param: UiParam, value: unknown, facts: InputFacts, t: TFunction): string {
  if (typeof value === "boolean") return t(value ? "inspector.on" : "inspector.off");
  if (param.type === "enum") return optionText(param, value, t);
  if (typeof value !== "number") return typeof value === "string" ? value : "";
  return formatNumber(Number(plainNumber(value)), unitText(param, facts, t));
}

/** The default of a setting in words, `""` for none. */
function defaultText(param: UiParam, t: TFunction): string {
  if (param.type === "wavelength_ranges") {
    const ranges = toRanges(param.default);
    return ranges.length > 0 && ranges.every((range) => range.every(isOpenBound))
      ? t("panel.range.whole")
      : ranges.map(([low, high]) => `${formatNumber(low)}–${formatNumber(high)}`).join(", ");
  }
  const text = valueText(param, param.default, {}, t);
  return /^[[{]/.test(text) ? "" : text; // JSON, such as the tests of a Validation block
}

export interface SchemaFact {
  id: "default" | "range" | "unit" | "rule";
  name: string;
  text: string;
}

/** What the engine's schema says of a setting: its default, bounds, unit and rules. */
export function schemaFacts(param: UiParam, t: TFunction): SchemaFact[] {
  const facts: SchemaFact[] = [];
  const add = (id: SchemaFact["id"], name: string, text: string) => {
    if (text !== "") facts.push({ id, name, text });
  };
  add("default", t("inspector.help_default", { defaultValue: "Default" }), defaultText(param, t));
  if (param.type !== "int" && param.type !== "float") return facts;
  const bound = (value: number) => plainNumber(value).replace(/^-/, "\u2212");
  const { min, max } = param;
  const low = min == null ? "" : bound(min);
  const high = max == null ? "" : bound(max);
  add(
    "range",
    t("inspector.help_range", { defaultValue: "Allowed" }),
    low !== "" && high !== ""
      ? `${low} – ${high}`
      : low !== ""
        ? `≥ ${low}`
        : high !== ""
          ? `≤ ${high}`
          : "",
  );
  add(
    "unit",
    t("inspector.help_unit", { defaultValue: "Unit" }),
    param.unit === "axis units"
      ? t("inspector.help_axis_unit", { defaultValue: "as the feature axis" })
      : unitText(param, {}, t),
  );
  const rules = [
    ...(param.type === "int" && param.odd_only === true
      ? [t("inspector.help_odd", { defaultValue: "Odd numbers only." })]
      : []),
    ...(param.constraint
      ? [fieldErrorText({ reason: "constraint", constraint: param.constraint }, param, t)]
      : []),
  ];
  add("rule", t("inspector.help_rule", { defaultValue: "Rule" }), rules.join(" "));
  return facts;
}

/** Decades per step of a logarithmic slider. */
const LOG_STEP = 0.1;

export interface Track {
  min: number;
  max: number;
  step: number;
  /** Equal steps are equal factors: the track is logarithmic. */
  log?: true;
  /** Where a value sits on the track. */
  toTrack: (value: number) => number;
  /** The value at a place on the track. */
  fromTrack: (at: number) => number;
  /** The lowest and highest value it gives. */
  ends: readonly [number, number];
}

/**
 * What a slider moves along: the usual values of the setting for the data at hand (a typed number
 * may lie beyond them). `null` when none are known.
 */
export function sliderTrack(param: NumberParam, facts: InputFacts = {}): Track | null {
  const usual = rangeOf(param, facts);
  if (usual === null) return null;
  const { min, max, step } = numberScale({ ...param, min: usual.min, max: usual.max });
  if (min === null || max === null || max <= min) return null;
  if (usual.log !== true) {
    return {
      min,
      max,
      step: usual.step ?? step,
      toTrack: (value) => clamp(value, min, max),
      // The browser adds steps up; the sum may read 0.30000000000000004.
      fromTrack: (at) => snapNumber(param, Number(at.toPrecision(10))),
      ends: [min, max],
    };
  }
  const [low, high] = [Math.log10(min), Math.log10(max)];
  return {
    min: low,
    max: high,
    log: true,
    // Whole steps from end to end, else the slider stops short of its upper end.
    step: (high - low) / Math.max(1, Math.round((high - low) / LOG_STEP)),
    toTrack: (value) => Math.log10(clamp(value, min, max)),
    // Two figures: 1.3e6 rather than 1258925.4.
    fromTrack: (at) => snapNumber(param, Number((10 ** at).toPrecision(2))),
    ends: [min, max],
  };
}

/** Blocks write ±1e9 for a range that is open on that side (`preprocess.cut`, `explore.integrate`). */
const OPEN_BOUND = 1e9;
export const isOpenBound = (value: number): boolean => Math.abs(value) >= OPEN_BOUND;
export const openBound = (side: 0 | 1): number => (side === 0 ? -OPEN_BOUND : OPEN_BOUND);

/** The ranges of a stored value, each as `[low, high]`; a malformed pair is left out. */
export function toRanges(value: unknown): Range[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).flatMap((pair): Range[] => {
    if (!Array.isArray(pair)) return [];
    const [a, b] = pair as unknown[];
    return typeof a === "number" && typeof b === "number" ? [[Math.min(a, b), Math.max(a, b)]] : [];
  });
}

/** Rounds an axis value to about a thousandth of the axis, so a dragged edge reads as a plain number. */
export function roundOnAxis(value: number, span: number): number {
  const decimals = clamp(2 - Math.floor(Math.log10(span > 0 ? span : 1)), 0, 10);
  return Number(value.toFixed(decimals));
}

/** Blocks whose `group_column` takes several columns (DATA_MODEL.md §4.2); the others take one. */
const COMBINED_GROUP_BLOCKS = [
  "data.average",
  "split.by_group",
  "validate.group_kfold",
  "validate.monte_carlo",
  "explore.snr",
];
export const takesCombinedGroups = (param: UiParam): boolean =>
  COMBINED_GROUP_BLOCKS.some((id) => param.label_key === `blocks.${id}.params.group_column`);
