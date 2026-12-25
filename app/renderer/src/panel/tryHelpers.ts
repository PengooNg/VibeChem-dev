// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/tryHelpers.ts — "Try several": which settings are still free, the values a
// new one starts with, and the way between single values and a range without losing one. Pure.
import { isVisible, type NumberParam, type ParamSpec, type ParamValues } from "@/inspector/schema";
import { tryCount, type TryValues } from "@/state/pipeline";
import { canTry, numbersOf, proposeTry, type TryRange } from "@/validation/tryValues";

import type { InputFacts } from "./numberRanges";

/** Up to how many values of a range become single ones. */
export const MAX_SINGLE = 32;

/** The settings a block shows, can try values of and does not yet. */
export const untried = (
  params: readonly ParamSpec[],
  values: ParamValues,
  tried: Readonly<Record<string, unknown>> | null | undefined,
): ParamSpec[] =>
  params.filter(
    (p) => canTry(p) && tried?.[p.param_id] === undefined && isVisible(p, values, params),
  );

/** The values a setting starts with; `null` when it has nothing to compare. */
export function startTry(
  param: ParamSpec,
  values: ParamValues,
  facts: InputFacts,
): TryValues | null {
  const current = values[param.param_id];
  if (param.type === "int" || param.type === "float") {
    const from = typeof current === "number" ? current : param.default;
    return proposeTry(param, from, values, facts);
  }
  if (param.type === "bool") return [true, false];
  if (param.type !== "enum") return null;
  const choices = param.choices as readonly (string | number)[];
  // The one in use and one to compare it with: every further one multiplies the work.
  const other = choices.find((c) => c !== current);
  return other === undefined ? null : choices.filter((c) => c === current || c === other);
}

const NUMBER = String.raw`[-+−]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?`;
const SPELLED = new RegExp(String.raw`^\s*(${NUMBER})\s+to\s+(${NUMBER})(?=\s|$)`, "i");

/** "5 to 25 step 10" as `parseTry` reads a range; any other text as it is. */
export const spelledRange = (text: string): string => text.replace(SPELLED, "$1..$2");

const plain = (value: number) => Number(value.toPrecision(10));
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const decimals = (value: number) => {
  const [digits = "", power = "0"] = String(value).split("e");
  return Math.max(0, (digits.split(".")[1]?.length ?? 0) - Number(power));
};

/**
 * A range over single values that ends at the largest one. It goes through all of them when that
 * takes few steps, else it has about as many values as the list, in equal steps.
 */
export function rangeOver(list: readonly number[], param: NumberParam): TryRange {
  const sorted = [...new Set(list)].sort((a, b) => a - b);
  const [from = 0, to = from] = [sorted[0], sorted.at(-1)];
  const scale = 10 ** Math.min(12, Math.max(...sorted.map(decimals)));
  const whole = sorted.map((v) => Math.round(v * scale));
  const common = whole.slice(1).reduce((all, v, i) => gcd(all, v - (whole[i] ?? v)), 0);
  const through = { from, to, step: plain(common / scale) };
  if (common > 0 && tryCount(through) <= MAX_SINGLE) return through;
  let steps = Math.max(1, sorted.length - 1);
  if (param.type === "int") {
    const unit = param.odd_only === true ? 2 : 1;
    const span = Math.round((to - from) / unit);
    while (steps < span && span % steps !== 0) steps += 1;
    return { from, to, step: (span / steps) * unit };
  }
  return { from, to, step: plain((to - from) / steps) };
}

/** The values of a range as single ones: all, or of too many some between the first and the last. */
export function singlesOf(range: TryRange): number[] {
  const count = tryCount(range);
  const all = numbersOf(range, count);
  if (count <= MAX_SINGLE) return all;
  return Array.from(
    { length: MAX_SINGLE },
    (_, i) => all[Math.round((i * (count - 1)) / (MAX_SINGLE - 1))] ?? range.from,
  );
}
