// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/validation/tryValues.ts — "Try several" as text, `5, 10, 15` or `1..9 step 2`, read
// as the values of `node.try` (DATA_MODEL.md §6.3), and the values it proposes at first. Pure.
import {
  type NumberParam,
  type ParamSpec,
  type ParamValues,
  validateParam,
} from "@/inspector/schema";
import { type InputFacts, rangeOf } from "@/panel/numberRanges";
import { tryCount, type TryValues } from "@/state/pipeline";

/** `MAX_TRY_VALUES` of graph/groups.py. */
export const MAX_TRY_VALUES = 1000;

const NUMBER = String.raw`[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?`;
const RANGE = new RegExp(
  String.raw`^(${NUMBER})\s*\.\.\s*(${NUMBER})(?:\s+(?:step\s+)?(${NUMBER}))?$`,
  "i",
);
const ONE = new RegExp(`^${NUMBER}$`, "i");

export interface TryError {
  /** `order` or `count` of the values, else a reason of `errors.block.param_invalid_reason.*`. */
  reason: string;
  constraint?: string;
}

/** How a model finds its size, and the random numbers, are not alternatives to compare. */
const NOT_TRIED = new Set(["n_components_mode", "seed"]);

/** Only a number or a choice can be typed or ticked as one of several values. */
export const canTry = (param: ParamSpec): boolean =>
  !NOT_TRIED.has(param.param_id) &&
  (param.type === "int" ||
    param.type === "float" ||
    param.type === "bool" ||
    (param.type === "enum" && param.choices.length > 1));

/** The numbers in the text, `null` for none, or what is wrong; nothing is changed or left out. */
export function parseTry(
  text: string,
  param: ParamSpec,
  allValues: ParamValues,
): { values: TryValues | null } | { error: TryError } {
  const trimmed = text.trim().replaceAll("−", "-");
  if (trimmed === "") return { values: null };

  let valueAt: (i: number) => number;
  let values: TryValues;
  const range = RANGE.exec(trimmed);
  if (range === null) {
    const items = trimmed.split(/[,;]/).map((item) => item.trim());
    if (!items.every((item) => ONE.test(item))) return { error: { reason: "type" } };
    const list = [...new Set(items.map(Number))];
    values = list;
    valueAt = (i) => list[i] ?? Number.NaN;
  } else {
    const [from, to, step] = [Number(range[1]), Number(range[2]), Number(range[3] ?? 1)];
    if (!(to > from && step > 0)) return { error: { reason: "order" } };
    values = { from, to, step };
    valueAt = (i) => from + i * step;
  }
  // Counted before it is written out: `0..1 step 1e-12` must not keep the window busy.
  const count = tryCount(values);
  if (!(count >= 2 && count <= MAX_TRY_VALUES)) return { error: { reason: "count" } };
  for (let i = 0; i < count; i++) {
    const value = valueAt(i);
    const wrong = validateParam(param, value, { ...allValues, [param.param_id]: value });
    if (wrong !== null) {
      const { reason, constraint } = wrong;
      return { error: constraint === undefined ? { reason } : { reason, constraint } };
    }
  }
  return { values };
}

/** Stored values as the text that reads back as the same. */
export function formatTry(raw: unknown): string {
  if (Array.isArray(raw)) return raw.map(String).join(", ");
  if (typeof raw !== "object" || raw === null) return "";
  const { from, to, step = 1 } = raw as { from?: number; to?: number; step?: number };
  return `${String(from)}..${String(to)} step ${String(step)}`;
}

export interface TryRange {
  from: number;
  to: number;
  step: number;
}

/** Stored values as a range, `null` when they are a list. */
export function asRange(raw: TryValues | undefined): TryRange | null {
  if (raw === undefined || Array.isArray(raw)) return null;
  const { from, to, step = 1 } = raw as Partial<TryRange>;
  return from === undefined || to === undefined ? null : { from, to, step: step };
}

const plain = (value: number) => Number(value.toPrecision(10));

/** The numbers a range stands for, up to `most` of them. */
export const numbersOf = (range: TryRange, most: number): number[] =>
  Array.from({ length: Math.min(most, tryCount(range)) }, (_, i) =>
    plain(range.from + i * range.step),
  );

/** A step that gives about ten values, for a range whose step nobody typed. */
export function autoStep(from: number, to: number, unit: number): number {
  const units = (to - from) / unit;
  if (!(units > 10)) return unit;
  const power = 10 ** Math.floor(Math.log10(units / 10));
  const nice = [1, 2, 5, 10].find((n) => n * power >= units / 10 - 1e-9) ?? 10;
  return plain(unit * Math.round(nice * power));
}

/** The powers of ten from `low` to `high`, and these two ends themselves. */
export function powersOfTen(low: number, high: number): number[] {
  const first = Math.floor(Math.log10(low) + 1e-9) + 1;
  const last = Math.ceil(Math.log10(high) - 1e-9) - 1;
  const inner = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) =>
    Number((10 ** (first + i)).toPrecision(2)),
  );
  return [low, ...inner, high];
}

/** The same for a range that grows by a factor: powers of ten, or smaller factors in a short range. */
export function autoFactor(from: number, to: number): number {
  const ratio = to / from;
  return ratio >= 10 ? 10 : ratio >= 4 ? 2 : Number(Math.sqrt(ratio).toPrecision(2));
}

/**
 * Geometric (log-decade) values from `from` to `to` stepping by multiplicative `factor` (> 1),
 * e.g. `(1e4, 1e7, 10)` -> `[1e4, 1e5, 1e6, 1e7]`. Capped at `MAX_TRY_VALUES`.
 */
export function logSpacedValues(from: number, to: number, factor = 10): number[] {
  if (!(from > 0 && to > from && factor > 1)) return [];
  const logFrom = Math.log10(from);
  const logTo = Math.log10(to);
  const logStep = Math.log10(factor);
  const steps = Math.min(MAX_TRY_VALUES - 1, Math.floor((logTo - logFrom) / logStep + 1e-9));
  const out: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const val = Number((10 ** (logFrom + i * logStep)).toPrecision(2));
    if (out.at(-1) !== val) out.push(val);
  }
  return out;
}

/** Infer `{ from, to, factor }` if `list` is a clean geometric progression (> 1 factor), else `null`. */
export function asLogProgression(
  raw: TryValues | undefined,
): { from: number; to: number; factor: number } | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const nums = raw.filter((v): v is number => typeof v === "number" && v > 0);
  if (nums.length !== raw.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const first = sorted[0] ?? 0;
  const second = sorted[1] ?? 0;
  const last = sorted.at(-1) ?? 0;
  if (!(first > 0 && second > first)) return null;
  const factor = Number((second / first).toPrecision(2));
  if (!(factor > 1)) return null;
  const expected = logSpacedValues(first, last, factor);
  if (expected.length !== sorted.length) return null;
  return expected.every((v, i) => Math.abs(v - (sorted[i] ?? 0)) <= Math.max(1e-12, v * 0.05))
    ? { from: first, to: last, factor }
    : null;
}

/**
 * About five values around the one in use: equal steps over a tenth of what the slider spans, or
 * powers of ten where it slides by factors. They only have to be a good start.
 */
export function proposeTry(
  param: NumberParam,
  current: number,
  allValues: ParamValues,
  facts: InputFacts,
): TryValues {
  const usual = rangeOf(param, facts);
  const takes = (values: TryValues) => !("error" in parseTry(formatTry(values), param, allValues));
  if (usual?.log === true) {
    const list = [0.01, 0.1, 1, 10, 100]
      .map((factor) => plain(current * factor))
      .filter((v) => v >= usual.min && v <= usual.max);
    if (list.length > 1 && takes(list)) return list;
  }
  const unit = param.type === "float" ? (usual?.step ?? 1) : param.odd_only === true ? 2 : 1;
  const span = usual === null ? 0 : usual.max - usual.min;
  const step = plain(unit * Math.max(1, Math.round(span / 12 / unit)));
  const { min, max } = usual ?? { min: current, max: Infinity };
  // Whole steps from the value in use, so that it is one of them.
  const before = Math.min(2, Math.max(0, Math.floor((current - min) / step + 1e-9)));
  const from = plain(current - before * step);
  for (let more = 4; more > 0; more--) {
    const range = { from, to: plain(from + more * step), step };
    if ((range.to <= max || more === 1) && takes(range)) return range;
  }
  return { from, to: plain(from + step), step };
}
