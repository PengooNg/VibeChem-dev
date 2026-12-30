// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/types.ts — shared constants, types, and pure easing helpers
// for the calm 3Blue1Brown-style SVG Learn animations (plan_phase7.md §11.1, §14.3).
import type { ComponentType, ReactNode } from "react";

export const CV_METHODS = [
  "validation",
  "cv",
  "kfold",
  "repeated_kfold",
  "group_kfold",
  "venetian_blinds",
  "contiguous_blocks",
  "loo",
  "monte_carlo",
  "nested_cv",
  "test_set",
  "permutation",
  "grid_search",
  "compare",
  "iso12099",
] as const;

export type CvMethod = (typeof CV_METHODS)[number];

export const PREPROCESS_MODES = [
  "snv",
  "msc",
  "emsc",
  "savgol",
  "smooth",
  "baseline",
  "detrend",
  "despike",
  "cut",
  "convert",
  "normalise",
  "normalise_reference",
  "scale",
  "mean_centre",
  "autoscale",
  "pareto",
  "range_scale",
  "shift_scale",
  "pca_denoise",
] as const;

export type PreprocessMode = (typeof PREPROCESS_MODES)[number];

export const SELECTION_MODES = [
  "ipls",
  "cars",
  "vip",
  "selectivity_ratio",
  "spa",
  "jackknife",
] as const;

export type SelectionMode = (typeof SELECTION_MODES)[number];

export const MODEL_METHODS = [
  "pls",
  "pcr",
  "mlr",
  "ridge",
  "lasso",
  "elastic_net",
  "plsda",
  "lda",
  "pca_lda",
  "qda",
  "knn",
  "simca",
] as const;

export type ModelMethod = (typeof MODEL_METHODS)[number];

export const SPLIT_METHODS = [
  "random",
  "kennard_stone",
  "spxy",
  "duplex",
  "by_group",
  "by_column",
] as const;

export type SplitMethod = (typeof SPLIT_METHODS)[number];

export const DATA_METHODS = [
  "dataset",
  "average",
  "impute",
  "interpolate",
  "select",
  "transform_columns",
] as const;

export type DataMethod = (typeof DATA_METHODS)[number];

export const EXPLORE_METHODS = [
  "pca",
  "kmeans",
  "hierarchical",
  "correlation",
  "integrate",
  "snr",
] as const;

export type ExploreMethod = (typeof EXPLORE_METHODS)[number];

export const STATS_METHODS = [
  "describe",
  "normality",
  "group_tests",
  "rank_tests",
  "correlation",
] as const;

export type StatsMethod = (typeof STATS_METHODS)[number];

export const PLOT_METHODS = [
  "spectra",
  "scatter",
  "line",
  "bar",
  "box",
  "violin",
  "distribution",
  "heatmap",
  "linear_projection",
  "spectral_map",
  "combine",
] as const;

export type PlotMethod = (typeof PLOT_METHODS)[number];

export type AnimationFamily =
  "cv" | "preprocess" | "selection" | "model" | "split" | "data" | "explore" | "stats" | "plot";

export interface LearnAnimationComponentProps {
  className?: string;
}

export interface LearnAnimationEntry {
  readonly family: AnimationFamily;
  readonly initialMode?: string;
  readonly Component: ComponentType<LearnAnimationComponentProps>;
}

/** Context handed to every dedicated method scene: active step, step progress, and label helper. */
export interface SceneContext {
  readonly step: number;
  readonly p: number;
  readonly label: (key: string, defaultValue: string) => string;
}

export type AnimationScene = (ctx: SceneContext) => ReactNode;

/** Smooth cubic ease-in-out for calm 3Blue1Brown-style object morphs. */
export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Strong ease-out matching design token `--ease-out` spirit for settling curves. */
export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Eased interpolation factor for a property that starts changing at `threshold`. */
export function stepT(step: number, p: number, threshold: number): number {
  if (step < threshold) return 0;
  if (step === threshold) return easeInOutCubic(p);
  return 1;
}

/** Map a value linearly from one range into another. */
export function mapRange(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
): number {
  const span = inMax - inMin || 1;
  return outMin + ((value - inMin) / span) * (outMax - outMin);
}

/** Pure Gaussian bump used to sculpt deterministic illustrative curves. */
export function gaussian(x: number, mu: number, sigma: number, amp: number): number {
  const z = (x - mu) / sigma;
  return amp * Math.exp(-0.5 * z * z);
}

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export function pointsPath(points: readonly Vec2[]): string {
  if (points.length === 0) return "";
  return points
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(" ");
}

/** Polyline path for a list of y values mapped into a plot rectangle. */
export function curvePath(
  values: readonly number[],
  x0: number,
  x1: number,
  yTop: number,
  yBottom: number,
  yMin: number,
  yMax: number,
): string {
  if (values.length === 0) return "";
  const count = values.length;
  const span = yMax - yMin || 1;
  return values
    .map((v, idx) => {
      const x = count <= 1 ? x0 : lerp(x0, x1, idx / (count - 1));
      const y = yBottom - ((v - yMin) / span) * (yBottom - yTop);
      return `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}
