// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/numberRanges.ts — which values of a number setting are worth sliding over,
// from the data at the block's input where that decides it, and which ones the data cannot give.
// Also defines the 6-Row Control Matrix rules: max 4 segments, compact integer steppers, and
// exact/unbounded number fields.
import type { NumberParam, ParamSpec, ParamValues } from "@/inspector/schema";

/** What is known of the data at a block's input; what is not known is left out. */
export interface InputFacts {
  /** Unit of the spectral axis, as stored (`nm`, `cm-1`). */
  unit?: string;
  /** Low and high end of the axis, and the distance between two points on it. */
  axis?: readonly [number, number];
  step?: number;
  /** Height of the spectrum: highest minus lowest value. */
  signal?: number;
  /** The most points, samples and sample groups there can be. */
  points?: number;
  samples?: number;
  groups?: number;
  /** Groups that a split draws in place of samples; `null` when their number is not known. */
  units?: number | null;
}

/** The facts for a block that keeps groups together (`group_aware`): it draws groups. */
export function withUnits(facts: InputFacts, values: ParamValues): InputFacts {
  if (values["group_aware"] !== true) return facts;
  if (values["group_by"] !== undefined && values["group_by"] !== "group_ids") {
    return { ...facts, units: null };
  }
  return facts.groups === undefined ? facts : { ...facts, units: facts.groups };
}
/** What a test set is drawn from: groups that stay together, else samples. */
const drawn = ({ units, samples }: InputFacts) =>
  (units === undefined ? samples : units) ?? undefined;

export interface UsualRange {
  min: number;
  max: number;
  step?: number;
  /** Equal steps are equal factors. */
  log?: true;
}

const range = (min: number, max: number, step?: number): UsualRange =>
  step === undefined ? { min, max } : { min, max, step };
const decades = (min: number, max: number): UsualRange => ({ min, max, log: true });

/** The smallest 1, 2 or 5 times a power of ten that is not below `value`. */
function niceCeil(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  const factor = [1, 2, 5, 10].find((f) => f * power >= value * (1 - 1e-9)) ?? 10;
  return Number((factor * power).toPrecision(1));
}

const components = () => range(1, 50);
const significance = () => range(0.01, 0.2, 0.01);
const share = () => range(0.05, 0.5, 0.05);
const half = (n: number | undefined, otherwise: number) =>
  range(1, n === undefined ? otherwise : Math.max(2, Math.floor(n / 2)));
/** A window: at most a quarter of the points. */
const points = (min: number, max: number, facts: InputFacts) =>
  range(min, Math.min(max, Math.max(min + 4, Math.floor((facts.points ?? Infinity) / 4))));
/** A place on the axis. */
const position = ({ axis, step }: InputFacts) =>
  axis === undefined || axis[1] <= axis[0] ? null : range(axis[0], axis[1], step);

/**
 * `<block>.<setting>` where a name means different things, else `<setting>`. The numbers are what
 * users of the method take (docs/METHODS.md); a typed value may lie beyond them.
 */
const USUAL: Readonly<Record<string, (facts: InputFacts) => UsualRange | null>> = {
  // Spike removal
  "preprocess.despike.threshold": () => range(2, 20, 0.5),
  "preprocess.despike.max_width": () => range(1, 15),
  "preprocess.despike.window": () => range(1, 20),
  "preprocess.despike.width": ({ axis, step }) => {
    if (axis === undefined || step === undefined || !(step > 0)) return range(0.5, 50, 0.5);
    const one = niceCeil(step);
    // Up to one step no spike is narrower, so the slider begins above it.
    const min = one > step * (1 + 1e-9) ? one : 2 * one;
    return range(min, one * Math.max(20, Math.ceil((0.02 * (axis[1] - axis[0])) / one)), one);
  },
  "preprocess.despike.prominence": ({ signal }) => {
    // A cosmic ray stands many times higher than the average spectrum.
    const max = signal === undefined || !(signal > 0) ? 10 : niceCeil(10 * signal);
    return range(0, max, Number((max / 1000).toPrecision(1)));
  },
  // Other preprocessing
  "preprocess.savgol.window": (f) => points(3, 99, f),
  "preprocess.smooth.window": (f) => points(3, 51, f),
  "preprocess.smooth.sigma": () => range(0.5, 50, 0.5),
  "preprocess.baseline.window": (f) => points(1, 200, f),
  "preprocess.baseline.p": () => decades(1e-4, 0.5),
  "preprocess.baseline.iterations": () => range(5, 200, 5),
  lam: () => decades(1, 1e9),
  polyorder: () => range(0, 5),
  poly_order: () => range(1, 6),
  degree: () => range(1, 5),
  order: () => range(0, 4),
  "data.transform_columns.exponent": () => range(-3, 3, 0.5),
  "data.interpolate.n_points": (f) => range(2, 2 * (f.points ?? 1000)),
  "data.interpolate.start": position,
  "data.interpolate.stop": position,
  // Models and exploration
  n_components: components,
  "model.simca.n_components": () => range(1, 30),
  "model.simca.alpha": () => decades(1e-4, 0.5),
  "model.ridge.alpha": () => decades(1e-4, 1e6),
  "model.lasso.alpha": () => decades(1e-5, 1e3),
  "model.elastic_net.alpha": () => decades(1e-5, 1e3),
  "model.lasso.max_iter": () => decades(1e3, 1e5),
  "model.elastic_net.max_iter": () => decades(1e3, 1e5),
  "explore.kmeans.max_iter": () => decades(10, 1e4),
  n_init: () => range(1, 50),
  n_neighbors: () => range(1, 25),
  n_clusters: () => range(1, 30),
  "explore.hierarchical.height": () => range(0, 50, 0.1),
  // Variable selection
  n_segments: () => range(2, 20),
  n_intervals: () => range(2, 50),
  max_variables: () => range(1, 200),
  n_runs: () => range(10, 200, 5),
  "select.vip.threshold": () => range(0, 3, 0.05),
  "select.selectivity_ratio.threshold": () => range(0, 5, 0.1),
  t_threshold: () => range(0, 5, 0.1),
  // Splits and validation
  k: () => range(2, 20),
  "validate.group_kfold.k": ({ groups }) => range(2, Math.min(20, groups ?? 20)),
  n_test: (f) => half(drawn(f), 50),
  "split.by_group.n_test": ({ groups }) => half(groups, 20),
  test_fraction: share,
  repeats: () => range(1, 20),
  n_splits: () => range(5, 100, 5),
  n_bins: () => range(2, 10),
  variance: () => range(0.8, 1, 0.01),
  n_permutations: () => decades(10, 1e4),
  n_randomisations: () => decades(100, 1e5),
  n_perm: () => decades(100, 1e5),
  severe_imbalance_ratio: () => range(1, 100, 1),
  y_variance_ratio: () => range(1, 100, 1),
  // Statistics
  alpha: significance,
  randomisation_alpha: significance,
  f_alpha: () => range(0.05, 0.5, 0.05),
  confidence: () => range(0.8, 0.99, 0.01),
  wavelength: position,
  x_wavelength: position,
  y_wavelength: position,
  // Figures
  font_size: () => range(4, 24, 0.5),
  legend_size: () => range(4, 24, 0.5),
  title_distance: () => range(0, 30, 1),
  bins: () => range(5, 100),
  n_vectors: () => range(0, 100),
  bandwidth_factor: () => range(0.05, 2, 0.05),
};

/** `preprocess.savgol.window` from the label key of the setting (DATA_MODEL.md §5.1). */
const keyOf = (param: ParamSpec): string =>
  `${/^blocks\.(.+)\.params\./.exec(param.label_key)?.[1] ?? ""}.${param.param_id}`;

const LIMITS: Readonly<Record<string, (facts: InputFacts) => number | undefined>> = {
  n_components: ({ samples, points: p }) =>
    samples === undefined ? undefined : Math.min(samples - 1, p ?? Infinity),
  k: ({ samples }) => samples,
  n_segments: ({ samples }) => samples,
  n_neighbors: ({ samples }) => samples,
  n_clusters: ({ samples }) => samples,
  n_test: (f) => {
    const n = drawn(f);
    return n === undefined ? undefined : n - 1;
  },
  n_intervals: ({ points: p }) => p,
  "preprocess.savgol.window": ({ points: p }) => p,
  "preprocess.smooth.window": ({ points: p }) => p,
};
/** Counted in sample groups, which can come from any column: no limit is known. */
const BY_GROUP = new Set(["validate.group_kfold.k", "split.by_group.n_test"]);

/** The largest value the data can give, or `null` when that is not known. */
export function limitOf(param: NumberParam, facts: InputFacts): number | null {
  const key = keyOf(param);
  if (BY_GROUP.has(key)) return null;
  const limit = (LIMITS[key] ?? LIMITS[param.param_id])?.(facts);
  return limit === undefined || limit < (param.min ?? 1) ? null : limit;
}

/** A spike has to be narrower than the width: up to one step of the axis nothing is. */
export const narrowerThanStep = (
  param: NumberParam,
  value: number,
  { step }: InputFacts,
): boolean => keyOf(param) === "preprocess.despike.width" && step !== undefined && value <= step;

/** What the slider of a setting spans, or `null` when no usual range is known. */
export function rangeOf(param: NumberParam, facts: InputFacts): UsualRange | null {
  const usual = (USUAL[keyOf(param)] ?? USUAL[param.param_id])?.(facts) ?? null;
  const min = Math.max(usual?.min ?? -Infinity, param.min ?? -Infinity);
  const max = Math.min(
    usual?.max ?? Infinity,
    param.max ?? Infinity,
    usual === null ? Infinity : (limitOf(param, facts) ?? Infinity),
  );
  return Number.isFinite(min) && Number.isFinite(max) && max > min ? { ...usual, min, max } : null;
}

/**
 * Small discrete step-by-1 integers rendered as a compact `IntegerStepper` (`− [ value ] +`),
 * never a 6-tab segmented bar and never a full slider track.
 */
export const INTEGER_STEPPER_PARAMS: ReadonlySet<string> = new Set([
  "poly_order",
  "degree",
  "order",
  "polyorder",
  "k",
  "n_clusters",
  "n_neighbors",
  "repeats",
  "n_segments",
  "n_bins",
  "rows",
  "cols",
  "x_component",
  "y_component",
]);

/** Whether a parameter renders as a compact `IntegerStepper` under the 6-Row Control Matrix. */
export function isIntegerStepper(param: ParamSpec): boolean {
  return param.type === "int" && INTEGER_STEPPER_PARAMS.has(param.param_id);
}

/**
 * Quick selectable integer chips offered when tuning an `IntegerStepper` parameter.
 * Filtered at render time by `param.min`, `param.max`, and data `limitOf`.
 */
const QUICK_CHIPS: Readonly<Record<string, readonly number[]>> = {
  poly_order: [1, 2, 3, 4, 5, 6],
  polyorder: [0, 1, 2, 3, 4, 5],
  degree: [1, 2, 3, 4, 5],
  order: [0, 1, 2, 3, 4],
  k: [2, 3, 5, 7, 10],
  n_clusters: [2, 3, 4, 5, 6, 8, 10],
  n_neighbors: [1, 3, 5, 7, 9, 11],
  repeats: [1, 2, 3, 5, 10],
  n_segments: [3, 5, 7, 10],
};

/** Quick integer chip options for tuning an `IntegerStepper` parameter. */
export function stepperChipsOf(param: NumberParam, facts: InputFacts): readonly number[] {
  const raw = QUICK_CHIPS[param.param_id] ?? [1, 2, 3, 4, 5];
  const lo = param.min ?? -Infinity;
  const hi = Math.min(param.max ?? Infinity, limitOf(param, facts) ?? Infinity);
  return raw.filter((v) => v >= lo && v <= hi);
}

/** Exact / unbounded numeric parameters rendered as a unified `NumberField` (no slider track). */
export const EXACT_NUMBER_PARAMS: ReadonlySet<string> = new Set([
  "seed",
  "iterations",
  "n_points",
  "offset",
  "scale",
]);

/** Whether a number parameter renders as a plain `NumberField` (never a slider). */
export function isExactNumber(param: ParamSpec): boolean {
  return (
    (param.type === "int" || param.type === "float") && EXACT_NUMBER_PARAMS.has(param.param_id)
  );
}

/** Whole numbers picked from a row of buttons, where the setting has no bounds of its own. */
const USUAL_SEGMENTS: Readonly<Record<string, readonly [number, number]>> = {
  deriv: [0, 2],
};
/** 6-Row Control Matrix: 2–4 choices → S3 Segmented Control; 5+ choices → Select dropdown. */
export const MAX_SEGMENTS = 4;

/**
 * The buttons of a `segmented` control: the choices of an enum (2–4), or the whole numbers
 * a setting usually takes (2–4, excluding `IntegerStepper` params), with `value` among them.
 * `null` when there are too many or too few.
 */
export function segmentsOf(param: ParamSpec, value?: unknown): readonly unknown[] | null {
  if (param.type === "enum") {
    return param.choices.length >= 2 && param.choices.length <= MAX_SEGMENTS ? param.choices : null;
  }
  if (param.type !== "int" || isIntegerStepper(param)) return null;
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
