// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/validation/tryValues.ts — the text of "Try several": `5, 10, 15` or `1..9 step 2`,
// read as the values of `node.try` (DATA_MODEL.md §6.3). Pure.
import { type ParamSpec, type ParamValues, validateParam } from "@/inspector/schema";
import { tryCount, type TryValues } from "@/state/pipeline";

/** `MAX_TRY_VALUES` of graph/groups.py. */
export const MAX_TRY_VALUES = 1000;
export const TRY_EXAMPLE = "5, 10, 15 / 1..9 step 2";

const NUMBER = String.raw`[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?`;
const RANGE = new RegExp(
  String.raw`^(${NUMBER})\s*\.\.\s*(${NUMBER})(?:\s+(?:step\s+)?(${NUMBER}))?$`,
  "i",
);
const ONE = new RegExp(`^${NUMBER}$`, "i");

export interface TryError {
  /** Reason of `errors.block.param_invalid_reason.*`. */
  reason: string;
  constraint?: string;
}

/** Only a number or a choice can be typed or ticked as one of several values. */
export const canTry = (param: ParamSpec): boolean =>
  param.type === "int" ||
  param.type === "float" ||
  param.type === "bool" ||
  (param.type === "enum" && param.choices.length > 1);

/** The numbers in the text, `null` for none, or what is wrong; nothing is changed or left out. */
export function parseTry(
  text: string,
  param: ParamSpec,
  allValues: ParamValues,
): { values: TryValues | null } | { error: TryError } {
  const trimmed = text.trim().replaceAll("−", "-");
  if (trimmed === "") return { values: null };
  const unmet = (constraint: string) => ({ error: { reason: "constraint", constraint } });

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
    if (!(to > from && step > 0)) return unmet("from < to, step > 0");
    values = { from, to, step };
    valueAt = (i) => from + i * step;
  }
  // Counted before it is written out: `0..1 step 1e-12` must not keep the window busy.
  const count = tryCount(values);
  if (!(count >= 2 && count <= MAX_TRY_VALUES)) return unmet(`2 ≤ n ≤ ${String(MAX_TRY_VALUES)}`);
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
