// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/animations/index.ts — public API and block-to-animation registry for
// Stage 9.2 Learn SVG animations so LearnPanel.tsx can mount them in two lines.
import { createElement } from "react";

import { KFoldAnimation } from "./KFoldAnimation";
import { PreprocessAnimation } from "./PreprocessAnimation";
import { SelectionAnimation } from "./SelectionAnimation";
import type { LearnAnimationComponentProps, LearnAnimationEntry } from "./types";

function KFoldBound(props: LearnAnimationComponentProps) {
  return createElement(KFoldAnimation, { initialMethod: "kfold", ...props });
}

function VenetianBound(props: LearnAnimationComponentProps) {
  return createElement(KFoldAnimation, { initialMethod: "venetian", ...props });
}

function ContiguousBound(props: LearnAnimationComponentProps) {
  return createElement(KFoldAnimation, { initialMethod: "contiguous", ...props });
}

function GroupKFoldBound(props: LearnAnimationComponentProps) {
  return createElement(KFoldAnimation, { initialMethod: "group_kfold", ...props });
}

function LooBound(props: LearnAnimationComponentProps) {
  return createElement(KFoldAnimation, { initialMethod: "loo", ...props });
}

function NestedCvBound(props: LearnAnimationComponentProps) {
  return createElement(KFoldAnimation, { initialMethod: "nested_cv", ...props });
}

function SnvBound(props: LearnAnimationComponentProps) {
  return createElement(PreprocessAnimation, { initialMode: "snv", ...props });
}

function SavGolBound(props: LearnAnimationComponentProps) {
  return createElement(PreprocessAnimation, { initialMode: "savgol", ...props });
}

function BaselineBound(props: LearnAnimationComponentProps) {
  return createElement(PreprocessAnimation, { initialMode: "baseline", ...props });
}

function IplsBound(props: LearnAnimationComponentProps) {
  return createElement(SelectionAnimation, { initialMode: "ipls", ...props });
}

function CarsBound(props: LearnAnimationComponentProps) {
  return createElement(SelectionAnimation, { initialMode: "cars", ...props });
}

const KFOLD_ENTRY: LearnAnimationEntry = {
  family: "cv",
  initialMode: "kfold",
  Component: KFoldBound,
};
const VENETIAN_ENTRY: LearnAnimationEntry = {
  family: "cv",
  initialMode: "venetian",
  Component: VenetianBound,
};
const CONTIGUOUS_ENTRY: LearnAnimationEntry = {
  family: "cv",
  initialMode: "contiguous",
  Component: ContiguousBound,
};
const GROUP_KFOLD_ENTRY: LearnAnimationEntry = {
  family: "cv",
  initialMode: "group_kfold",
  Component: GroupKFoldBound,
};
const LOO_ENTRY: LearnAnimationEntry = {
  family: "cv",
  initialMode: "loo",
  Component: LooBound,
};
const NESTED_CV_ENTRY: LearnAnimationEntry = {
  family: "cv",
  initialMode: "nested_cv",
  Component: NestedCvBound,
};
const SNV_ENTRY: LearnAnimationEntry = {
  family: "preprocess",
  initialMode: "snv",
  Component: SnvBound,
};
const SAVGOL_ENTRY: LearnAnimationEntry = {
  family: "preprocess",
  initialMode: "savgol",
  Component: SavGolBound,
};
const BASELINE_ENTRY: LearnAnimationEntry = {
  family: "preprocess",
  initialMode: "baseline",
  Component: BaselineBound,
};
const IPLS_ENTRY: LearnAnimationEntry = {
  family: "selection",
  initialMode: "ipls",
  Component: IplsBound,
};
const CARS_ENTRY: LearnAnimationEntry = {
  family: "selection",
  initialMode: "cars",
  Component: CarsBound,
};

const BLOCK_ANIMATION_REGISTRY: Readonly<Record<string, LearnAnimationEntry>> = {
  "validate.cv": KFOLD_ENTRY,
  "validate.kfold": KFOLD_ENTRY,
  "validate.repeated_kfold": KFOLD_ENTRY,
  "validate.venetian_blinds": VENETIAN_ENTRY,
  "validate.contiguous_blocks": CONTIGUOUS_ENTRY,
  "validate.group_kfold": GROUP_KFOLD_ENTRY,
  "validate.loo": LOO_ENTRY,
  "validate.nested_cv": NESTED_CV_ENTRY,
  "preprocess.snv": SNV_ENTRY,
  "preprocess.savgol": SAVGOL_ENTRY,
  "preprocess.smooth": SAVGOL_ENTRY,
  "preprocess.baseline": BASELINE_ENTRY,
  "preprocess.detrend": BASELINE_ENTRY,
  "select.ipls": IPLS_ENTRY,
  "select.cars": CARS_ENTRY,
};

/** Return the matching calm SVG animation component and initial mode for a block ID, or null. */
export function getAnimationForBlock(blockId: string): LearnAnimationEntry | null {
  return BLOCK_ANIMATION_REGISTRY[blockId] ?? null;
}

export { AnimationStage } from "./AnimationStage";
export { KFoldAnimation } from "./KFoldAnimation";
export { PreprocessAnimation } from "./PreprocessAnimation";
export { SelectionAnimation } from "./SelectionAnimation";
export { CV_METHODS, PREPROCESS_MODES, SELECTION_MODES } from "./types";
export type {
  CvMethod,
  LearnAnimationComponentProps,
  LearnAnimationEntry,
  ModeOption,
  PreprocessMode,
  SelectionMode,
} from "./types";
export { useAnimationClock } from "./useAnimationClock";
