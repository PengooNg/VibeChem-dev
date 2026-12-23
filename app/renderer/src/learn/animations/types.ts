// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/types.ts — shared constants, types, and pure easing helpers
// for the calm 3Blue1Brown-style SVG Learn animations (plan_phase7.md §11.1, §14.3).
import type { ComponentType } from "react";

export const CV_METHODS = [
  "kfold",
  "venetian",
  "contiguous",
  "group_kfold",
  "loo",
  "nested_cv",
] as const;

export type CvMethod = (typeof CV_METHODS)[number];

export const PREPROCESS_MODES = ["snv", "savgol", "baseline"] as const;

export type PreprocessMode = (typeof PREPROCESS_MODES)[number];

export const SELECTION_MODES = ["ipls", "cars"] as const;

export type SelectionMode = (typeof SELECTION_MODES)[number];

export interface LearnAnimationComponentProps {
  className?: string;
}

export interface LearnAnimationEntry {
  readonly family: "cv" | "preprocess" | "selection";
  readonly initialMode: CvMethod | PreprocessMode | SelectionMode;
  readonly Component: ComponentType<LearnAnimationComponentProps>;
}

export interface ModeOption<T extends string> {
  readonly id: T;
  readonly labelKey: string;
  readonly defaultLabel: string;
}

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
