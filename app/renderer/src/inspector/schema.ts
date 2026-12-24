// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/schema.ts — pure helpers for DATA_MODEL.md §5 parameter schemas:
// visibility (`visible_if`), defaults, client-side validation mirroring `parse_params`,
// engine issue matching (`BLOCK_PARAM_INVALID`), and downstream node discovery.
import type { Edge } from "@xyflow/react";

import type { Schemas } from "@/api/client";

export type BlockDetail = Schemas["BlockDetail"];
export type ParamSpec = BlockDetail["params"][number];
export type Issue = Schemas["Issue"];
export type ParamValues = Readonly<Record<string, unknown>>;

export type NumberParam = Extract<ParamSpec, { type: "int" | "float" }>;

interface UsualRange {
  min: number;
  max: number;
  /** Equal steps are equal factors. */
  log?: true;
}

/** The values worth sliding over, for parameters whose schema has no upper bound (§5.1 `max`). */
const USUAL_RANGES: Readonly<Record<string, UsualRange>> = {
  n_components: { min: 1, max: 30 },
  window: { min: 3, max: 99 },
  lam: { min: 1e2, max: 1e9, log: true },
  poly_order: { min: 1, max: 6 },
  n_test: { min: 1, max: 50 },
};
/** The same for whole numbers picked from a row of buttons. */
const USUAL_SEGMENTS: Readonly<Record<string, readonly [number, number]>> = {
  polyorder: [0, 5],
  deriv: [0, 2],
};
const MAX_SEGMENTS = 6;

/** What a slider spans in place of a missing upper bound; `null` when the schema has one, or no usual range is known. */
export function usualRange(param: NumberParam): UsualRange | null {
  const usual = param.max == null ? USUAL_RANGES[param.param_id] : undefined;
  return usual === undefined
    ? null
    : { ...usual, min: Math.max(usual.min, param.min ?? -Infinity) };
}

/**
 * The buttons of a `segmented` control: the choices of an enum (at most five), or the whole numbers
 * a parameter usually takes, with `value` among them. `null` when there are too many or too few.
 */
export function segmentsOf(param: ParamSpec, value?: unknown): readonly unknown[] | null {
  if (param.type === "enum") {
    return param.choices.length >= 2 && param.choices.length <= 5 ? param.choices : null;
  }
  if (param.type !== "int") return null;
  const usual = USUAL_SEGMENTS[param.param_id];
  const min = param.min ?? usual?.[0];
  const max = param.max ?? usual?.[1];
  if (min === undefined || max === undefined || max <= min || max - min >= MAX_SEGMENTS)
    return null;
  const numbers = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  // A stored value off the row still shows as the chosen one.
  return typeof value === "number" && !numbers.includes(value)
    ? [...numbers, value].sort((a, b) => a - b)
    : numbers;
}

/**
 * Whether `param` is currently visible given resolved `values` (DATA_MODEL.md §5.1).
 * When `allParams` is provided, visibility is evaluated transitively so a field depending on a
 * hidden parent (e.g. `data.impute.fill_value` → `strategy` → `action`) also hides.
 */
export function isVisible(
  param: ParamSpec,
  values: ParamValues,
  allParams?: readonly ParamSpec[],
  visited: ReadonlySet<string> = new Set(),
): boolean {
  const rule = param.visible_if;
  if (rule == null) return true;
  if (visited.has(param.param_id)) return true;
  const current = values[rule.param_id];
  if (!rule.values.some((candidate) => Object.is(candidate, current))) return false;
  if (allParams === undefined) return true;
  const parent = allParams.find((p) => p.param_id === rule.param_id);
  if (parent === undefined) return true;
  const nextVisited = new Set(visited);
  nextVisited.add(param.param_id);
  return isVisible(parent, values, allParams, nextVisited);
}

/** Merge block defaults with stored node params; missing keys take their schema default. */
export function resolvedValues(
  params: readonly ParamSpec[],
  stored: ParamValues | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of params) {
    out[p.param_id] = stored !== undefined && p.param_id in stored ? stored[p.param_id] : p.default;
  }
  return out;
}

/** Deep value equality for JSON-serialisable parameter values (used for "Reset to default"). */
export function sameValue(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);
}

/** Deep-clone a JSON-serialisable parameter default so edits never mutate the schema object. */
export function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Format a number with typographic minus sign and optional thin-space unit (UI_GUIDE §0 C3). */
export function formatNumber(value: number, unit?: string | null): string {
  const text = value < 0 ? `\u2212${String(Math.abs(value))}` : String(value);
  return unit ? `${text}\u2009${unit}` : text;
}

/** Format a `min..max` range string with optional unit for parameter help metadata. */
export function formatRange(param: ParamSpec): string | null {
  if (param.type !== "int" && param.type !== "float") return null;
  const { min, max, unit } = param;
  if (min != null && max != null) {
    return `${formatNumber(min)}\u2013${formatNumber(max, unit)}`;
  }
  if (min != null) return `\u2265\u2009${formatNumber(min, unit)}`;
  if (max != null) return `\u2264\u2009${formatNumber(max, unit)}`;
  return null;
}

const CONSTRAINT_RE =
  /^([a-zA-Z_][a-zA-Z0-9_]*) (<=|>=|<|>|!=) ([a-zA-Z_][a-zA-Z0-9_]*|-?\d+(?:\.\d+)?)$/;

/** Evaluate a §5.1 constraint string `"<param> <op> <param|number>"`; returns false when violated. */
function checkConstraint(constraint: string, values: ParamValues): boolean {
  const match = CONSTRAINT_RE.exec(constraint.trim());
  if (match === null) return true;
  const [, leftKey, op, rightToken] = match;
  if (leftKey === undefined || op === undefined || rightToken === undefined) return true;
  const left = values[leftKey];
  if (typeof left !== "number" || !Number.isFinite(left)) return true;
  const numericRight = Number(rightToken);
  const right = Number.isNaN(numericRight) ? values[rightToken] : numericRight;
  if (typeof right !== "number" || !Number.isFinite(right)) return true;
  switch (op) {
    case "<":
      return left < right;
    case "<=":
      return left <= right;
    case ">":
      return left > right;
    case ">=":
      return left >= right;
    case "!=":
      return left !== right;
    default:
      return true;
  }
}

export interface ParamValidationError {
  code: "BLOCK_PARAM_INVALID";
  paramId: string;
  reason: string;
  constraint?: string;
}

/** Validate one parameter value against its §5 schema (mirrors `vibechem_core.block.parse_params`). */
export function validateParam(
  param: ParamSpec,
  value: unknown,
  allValues: ParamValues,
): ParamValidationError | null {
  const fail = (reason: string, constraint?: string): ParamValidationError => ({
    code: "BLOCK_PARAM_INVALID",
    paramId: param.param_id,
    reason,
    ...(constraint === undefined ? {} : { constraint }),
  });

  switch (param.type) {
    case "int": {
      if (typeof value !== "number" || !Number.isInteger(value)) return fail("type");
      if (param.min != null && value < param.min) return fail("below_min");
      if (param.max != null && value > param.max) return fail("above_max");
      if (param.odd_only === true && Math.abs(value) % 2 !== 1) return fail("not_odd");
      if (param.constraint && !checkConstraint(param.constraint, allValues)) {
        return fail("constraint", param.constraint);
      }
      return null;
    }
    case "float": {
      if (typeof value !== "number" || !Number.isFinite(value)) return fail("type");
      if (param.min != null && value < param.min) return fail("below_min");
      if (param.max != null && value > param.max) return fail("above_max");
      if (param.constraint && !checkConstraint(param.constraint, allValues)) {
        return fail("constraint", param.constraint);
      }
      return null;
    }
    case "bool":
      return typeof value === "boolean" ? null : fail("type");
    case "enum":
      return param.choices.some((c) => typeof c === typeof value && Object.is(c, value))
        ? null
        : fail("not_a_choice");
    case "string":
      return typeof value === "string" ? null : fail("type");
    case "wavelength_ranges": {
      if (!Array.isArray(value) || value.length === 0) return fail("type");
      for (const pair of value) {
        if (
          !Array.isArray(pair) ||
          pair.length !== 2 ||
          typeof pair[0] !== "number" ||
          typeof pair[1] !== "number" ||
          !Number.isFinite(pair[0]) ||
          !Number.isFinite(pair[1])
        ) {
          return fail("type");
        }
      }
      return null;
    }
    case "search_space": {
      if (!Array.isArray(value) || value.length === 0) return fail("type");
      for (const slot of value) {
        if (!Array.isArray(slot) || slot.length === 0) return fail("type");
        for (const opt of slot) {
          if (opt === null) continue;
          if (
            typeof opt !== "object" ||
            typeof (opt as Record<string, unknown>)["block_id"] !== "string"
          ) {
            return fail("type");
          }
        }
      }
      return null;
    }
    case "block_ref": {
      if (
        value === null ||
        typeof value !== "object" ||
        typeof (value as Record<string, unknown>)["block_id"] !== "string" ||
        (value as Record<string, unknown>)["block_id"] === ""
      ) {
        return fail("type");
      }
      return null;
    }
  }
}

/** Extract engine `validate` issues targeting a specific `(nodeId, paramId)` split by severity. */
export function issuesForField(
  issues: readonly Issue[],
  nodeId: string,
  paramId: string,
): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  for (const issue of issues) {
    if (issue.node_id !== nodeId) continue;
    const target = issue.params["param_id"];
    if (target !== paramId) continue;
    if (issue.severity === "warning") warnings.push(issue);
    else errors.push(issue);
  }
  return { errors, warnings };
}

/** All node ids reachable downstream from `startId` (including `startId`), BFS over `edges`. */
export function downstreamNodeIds(startId: string, edges: readonly Edge[]): string[] {
  const visited = new Set<string>([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    for (const edge of edges) {
      if (edge.source === current && !visited.has(edge.target)) {
        visited.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  return [...visited];
}
