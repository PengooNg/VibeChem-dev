// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/paramUi.ts — pure helpers of the curated controls: which control the §5.1 UI
// metadata asks for, number snapping, slider tracks, labels, wavelength ranges and columns.
import type { TFunction } from "i18next";

import {
  type NumberParam,
  type ParamSpec,
  type ParamValues,
  segmentsOf,
  usualRange,
} from "@/inspector/schema";

export type ControlKind = NonNullable<ParamSpec["control"]>;
export type UiParam = ParamSpec;
export type { NumberParam };
export type EnumParam = Extract<UiParam, { type: "enum" }>;
export type RangesParam = Extract<UiParam, { type: "wavelength_ranges" }>;
export type StringParam = Extract<UiParam, { type: "string" }>;
export type Range = readonly [number, number];

/** The control to draw, or `null` when the hint is missing or does not fit the parameter's type. */
export function controlOf(param: UiParam): ControlKind | null {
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

/** A typed number, or `null`; takes the typographic minus sign the app prints. */
export function parseNumber(text: string): number | null {
  const trimmed = text.trim().replaceAll("\u2212", "-");
  const value = Number(trimmed);
  return trimmed === "" || !Number.isFinite(value) ? null : value;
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

/** Decades per step of a logarithmic slider. */
const LOG_STEP = 0.1;

export interface Track {
  min: number;
  max: number;
  step: number;
  /** Where a value sits on the track. */
  toTrack: (value: number) => number;
  /** The value at a place on the track. */
  fromTrack: (at: number) => number;
}

/**
 * What a slider moves along: the parameter's bounds, or without an upper one its usual values (a
 * typed number may lie beyond those). `null` when there is nothing to slide between.
 */
export function sliderTrack(param: NumberParam): Track | null {
  const usual = usualRange(param);
  const { min, max, step } = numberScale(
    usual === null ? param : { ...param, min: usual.min, max: usual.max },
  );
  if (min === null || max === null || max <= min) return null;
  if (usual?.log !== true) {
    return {
      min,
      max,
      step,
      toTrack: (value) => clamp(value, min, max),
      fromTrack: (at) => snapNumber(param, at),
    };
  }
  return {
    min: Math.log10(min),
    max: Math.log10(max),
    step: LOG_STEP,
    toTrack: (value) => Math.log10(clamp(value, min, max)),
    // Two figures: 1.3e6 rather than 1258925.4.
    fromTrack: (at) => snapNumber(param, Number((10 ** at).toPrecision(2))),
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

/** `columns` of `data.transform_columns`: several of one kind, comma-separated (METHODS.md). */
export const takesSeveralColumns = (param: UiParam): boolean =>
  param.label_key === "blocks.data.transform_columns.params.columns";

export interface ColumnSource {
  y_columns: readonly string[];
  class_columns: readonly string[];
  factor_columns: readonly string[];
  metadata_columns: readonly string[];
}

/** The columns a parameter can name: the kind its sibling (`visible_if`) asks for, else all. */
export function columnsFor(
  param: UiParam,
  values: ParamValues,
  datasets: readonly ColumnSource[],
): string[] {
  const kind = param.visible_if == null ? undefined : values[param.visible_if.param_id];
  return [
    ...new Set(
      datasets.flatMap((d) => {
        const metadata = [...d.factor_columns, ...d.metadata_columns];
        if (kind === "y") return d.y_columns;
        if (kind === "metadata" || param.param_id === "group_column") return metadata;
        return [...d.y_columns, ...d.class_columns, ...metadata];
      }),
    ),
  ];
}
