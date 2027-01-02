// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/index.ts — public API and block-to-animation registry for
// Stage 9.2 Learn SVG animations so LearnPanel.tsx can mount them in two lines.
import { type ComponentType, createElement } from "react";

import { ExploreStatsPlotAnimation, type ExploreStatsPlotMode } from "./ExploreStatsPlotAnimation";
import { KFoldAnimation } from "./KFoldAnimation";
import { ModelAnimation } from "./ModelAnimation";
import { PreprocessAnimation } from "./PreprocessAnimation";
import { SelectionAnimation } from "./SelectionAnimation";
import { SplitDataAnimation, type SplitDataMode } from "./SplitDataAnimation";
import {
  CV_METHODS,
  DATA_METHODS,
  EXPLORE_METHODS,
  MODEL_METHODS,
  PLOT_METHODS,
  PREPROCESS_MODES,
  SELECTION_MODES,
  SPLIT_METHODS,
  STATS_METHODS,
  type AnimationFamily,
  type CvMethod,
  type LearnAnimationComponentProps,
  type LearnAnimationEntry,
  type ModelMethod,
  type PreprocessMode,
  type SelectionMode,
} from "./types";

type ModeComponent<M extends string> = ComponentType<{
  initialMode?: M;
  className?: string;
}>;

function bind<M extends string>(
  family: AnimationFamily,
  Component: ModeComponent<M>,
  initialMode: M,
): LearnAnimationEntry {
  function Bound(props: LearnAnimationComponentProps) {
    return createElement(Component, { initialMode, className: props.className });
  }
  return { family, initialMode, Component: Bound };
}

const entries: Record<string, LearnAnimationEntry> = {};

for (const method of CV_METHODS) {
  entries[`validate.${method}`] = bind("cv", KFoldAnimation as ModeComponent<CvMethod>, method);
}
for (const mode of PREPROCESS_MODES) {
  entries[`preprocess.${mode}`] = bind(
    "preprocess",
    PreprocessAnimation as ModeComponent<PreprocessMode>,
    mode,
  );
}
for (const mode of SELECTION_MODES) {
  entries[`select.${mode}`] = bind(
    "selection",
    SelectionAnimation as ModeComponent<SelectionMode>,
    mode,
  );
}
for (const mode of MODEL_METHODS) {
  entries[`model.${mode}`] = bind("model", ModelAnimation as ModeComponent<ModelMethod>, mode);
}
for (const mode of SPLIT_METHODS) {
  entries[`split.${mode}`] = bind(
    "split",
    SplitDataAnimation as ModeComponent<SplitDataMode>,
    mode,
  );
}
for (const mode of DATA_METHODS) {
  entries[`data.${mode}`] = bind("data", SplitDataAnimation as ModeComponent<SplitDataMode>, mode);
}
for (const mode of EXPLORE_METHODS) {
  entries[`explore.${mode}`] = bind(
    "explore",
    ExploreStatsPlotAnimation as ModeComponent<ExploreStatsPlotMode>,
    mode,
  );
}
for (const mode of STATS_METHODS) {
  const animationMode = (
    mode === "correlation" ? "stats.correlation" : mode
  ) as ExploreStatsPlotMode;
  entries[`stats.${mode}`] = bind(
    "stats",
    ExploreStatsPlotAnimation as ModeComponent<ExploreStatsPlotMode>,
    animationMode,
  );
}
entries["stats.ttest"] = bind(
  "stats",
  ExploreStatsPlotAnimation as ModeComponent<ExploreStatsPlotMode>,
  "group_tests",
);
entries["stats.anova"] = bind(
  "stats",
  ExploreStatsPlotAnimation as ModeComponent<ExploreStatsPlotMode>,
  "group_tests",
);
for (const mode of PLOT_METHODS) {
  entries[`plot.${mode}`] = bind(
    "plot",
    ExploreStatsPlotAnimation as ModeComponent<ExploreStatsPlotMode>,
    mode,
  );
}

const BLOCK_ANIMATION_REGISTRY: Readonly<Record<string, LearnAnimationEntry>> = entries;

/** Return the matching calm SVG animation component and initial mode for a block ID, or null. */
export function getAnimationForBlock(blockId: string): LearnAnimationEntry | null {
  return BLOCK_ANIMATION_REGISTRY[blockId] ?? null;
}

export { AnimationStage } from "./AnimationStage";
export { ExploreStatsPlotAnimation } from "./ExploreStatsPlotAnimation";
export { KFoldAnimation } from "./KFoldAnimation";
export { ModelAnimation } from "./ModelAnimation";
export { PreprocessAnimation } from "./PreprocessAnimation";
export { SelectionAnimation } from "./SelectionAnimation";
export { SplitDataAnimation } from "./SplitDataAnimation";
export {
  CV_METHODS,
  DATA_METHODS,
  EXPLORE_METHODS,
  MODEL_METHODS,
  PLOT_METHODS,
  PREPROCESS_MODES,
  SELECTION_MODES,
  SPLIT_METHODS,
  STATS_METHODS,
} from "./types";
export type {
  AnimationFamily,
  AnimationScene,
  CvMethod,
  DataMethod,
  ExploreMethod,
  LearnAnimationComponentProps,
  LearnAnimationEntry,
  ModelMethod,
  PlotMethod,
  PreprocessMode,
  SceneContext,
  SelectionMode,
  SplitMethod,
  StatsMethod,
} from "./types";
export { useAnimationClock } from "./useAnimationClock";
