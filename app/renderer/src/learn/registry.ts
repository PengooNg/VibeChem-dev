// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/registry.ts — lazy per-block Learn content registry (UI_GUIDE.md §7).
//
// Nothing in `learn/content/` or `i18n/*/learn.json` is imported at app start: each block's module
// and the `learn` i18n namespace are loaded on demand via dynamic `import()`.
import { createElement } from "react";

import i18next from "@/i18n";

import type * as Animations from "./animations";
import type { LearnAnimation, LearnContent, LearnLoader } from "./types";

/** The animations are a chunk of their own, loaded with the first page. */
let animations: typeof Animations | null = null;
/** One loader per block, so the slot that shows it does not load again on every render. */
const animationLoaders = new Map<string, LearnAnimation>();

/** The loader for a page's animation, or undefined (no slot is drawn). */
export function findLearnAnimation(content: LearnContent): LearnAnimation | undefined {
  if (content.animation !== undefined) return content.animation;
  const id = content.animationId ?? content.blockId;
  const entry = animations?.getAnimationForBlock(id);
  if (entry === undefined || entry === null) return undefined;
  let loader = animationLoaders.get(id);
  if (loader === undefined) {
    // The animation runs its own clock, so it takes none of the slot's props.
    const Animation = () => createElement(entry.Component);
    loader = () => Promise.resolve({ default: Animation });
    animationLoaders.set(id, loader);
  }
  return loader;
}

const BUILTIN_LOADERS: Readonly<Record<string, LearnLoader>> = {
  "data.average": () => import("./content/data.average"),
  "data.dataset": () => import("./content/data.dataset"),
  "data.impute": () => import("./content/data.impute"),
  "data.interpolate": () => import("./content/data.interpolate"),
  "data.select": () => import("./content/data.select"),
  "data.transform_columns": () => import("./content/data.transform_columns"),
  "explore.correlation": () => import("./content/explore.correlation"),
  "explore.hierarchical": () => import("./content/explore.hierarchical"),
  "explore.integrate": () => import("./content/explore.integrate"),
  "explore.kmeans": () => import("./content/explore.kmeans"),
  "explore.pca": () => import("./content/explore.pca"),
  "explore.snr": () => import("./content/explore.snr"),
  "model.elastic_net": () => import("./content/model.elastic_net"),
  "model.knn": () => import("./content/model.knn"),
  "model.lasso": () => import("./content/model.lasso"),
  "model.lda": () => import("./content/model.lda"),
  "model.mlr": () => import("./content/model.mlr"),
  "model.pca_lda": () => import("./content/model.pca_lda"),
  "model.pcr": () => import("./content/model.pcr"),
  "model.pls": () => import("./content/model.pls"),
  "model.plsda": () => import("./content/model.plsda"),
  "model.qda": () => import("./content/model.qda"),
  "model.ridge": () => import("./content/model.ridge"),
  "model.simca": () => import("./content/model.simca"),
  "plot.bar": () => import("./content/plot.bar"),
  "plot.box": () => import("./content/plot.box"),
  "plot.combine": () => import("./content/plot.combine"),
  "plot.distribution": () => import("./content/plot.distribution"),
  "plot.heatmap": () => import("./content/plot.heatmap"),
  "plot.line": () => import("./content/plot.line"),
  "plot.linear_projection": () => import("./content/plot.linear_projection"),
  "plot.scatter": () => import("./content/plot.scatter"),
  "plot.spectra": () => import("./content/plot.spectra"),
  "plot.spectral_map": () => import("./content/plot.spectral_map"),
  "plot.violin": () => import("./content/plot.violin"),
  "preprocess.autoscale": () => import("./content/preprocess.autoscale"),
  "preprocess.baseline": () => import("./content/preprocess.baseline"),
  "preprocess.convert": () => import("./content/preprocess.convert"),
  "preprocess.cut": () => import("./content/preprocess.cut"),
  "preprocess.despike": () => import("./content/preprocess.despike"),
  "preprocess.detrend": () => import("./content/preprocess.detrend"),
  "preprocess.emsc": () => import("./content/preprocess.emsc"),
  "preprocess.mean_centre": () => import("./content/preprocess.mean_centre"),
  "preprocess.msc": () => import("./content/preprocess.msc"),
  "preprocess.normalise": () => import("./content/preprocess.normalise"),
  "preprocess.normalise_reference": () => import("./content/preprocess.normalise_reference"),
  "preprocess.pareto": () => import("./content/preprocess.pareto"),
  "preprocess.pca_denoise": () => import("./content/preprocess.pca_denoise"),
  "preprocess.range_scale": () => import("./content/preprocess.range_scale"),
  "preprocess.savgol": () => import("./content/preprocess.savgol"),
  "preprocess.scale": () => import("./content/preprocess.scale"),
  "preprocess.shift_scale": () => import("./content/preprocess.shift_scale"),
  "preprocess.smooth": () => import("./content/preprocess.smooth"),
  "preprocess.snv": () => import("./content/preprocess.snv"),
  "select.cars": () => import("./content/select.cars"),
  "select.ipls": () => import("./content/select.ipls"),
  "select.jackknife": () => import("./content/select.jackknife"),
  "select.selectivity_ratio": () => import("./content/select.selectivity_ratio"),
  "select.spa": () => import("./content/select.spa"),
  "select.vip": () => import("./content/select.vip"),
  "split.by_column": () => import("./content/split.by_column"),
  "split.by_group": () => import("./content/split.by_group"),
  "split.duplex": () => import("./content/split.duplex"),
  "split.kennard_stone": () => import("./content/split.kennard_stone"),
  "split.random": () => import("./content/split.random"),
  "split.spxy": () => import("./content/split.spxy"),
  "stats.anova": () => import("./content/stats.anova"),
  "stats.correlation": () => import("./content/stats.correlation"),
  "stats.describe": () => import("./content/stats.describe"),
  "stats.group_tests": () => import("./content/stats.group_tests"),
  "stats.normality": () => import("./content/stats.normality"),
  "stats.rank_tests": () => import("./content/stats.rank_tests"),
  "stats.ttest": () => import("./content/stats.ttest"),
  "validate.compare": () => import("./content/validate.compare"),
  "validate.contiguous_blocks": () => import("./content/validate.contiguous_blocks"),
  "validate.cv": () => import("./content/validate.cv"),
  "validate.grid_search": () => import("./content/validate.grid_search"),
  "validate.group_kfold": () => import("./content/validate.group_kfold"),
  "validate.iso12099": () => import("./content/validate.iso12099"),
  "validate.kfold": () => import("./content/validate.kfold"),
  "validate.loo": () => import("./content/validate.loo"),
  "validate.monte_carlo": () => import("./content/validate.monte_carlo"),
  "validate.nested_cv": () => import("./content/validate.nested_cv"),
  "validate.permutation": () => import("./content/validate.permutation"),
  "validate.repeated_kfold": () => import("./content/validate.repeated_kfold"),
  "validate.test_set": () => import("./content/validate.test_set"),
  "validate.validation": () => import("./content/validate.validation"),
  "validate.venetian_blinds": () => import("./content/validate.venetian_blinds"),
};

const loaders = new Map<string, LearnLoader>(Object.entries(BUILTIN_LOADERS));
const cache = new Map<string, Promise<LearnContent>>();
let i18nPromise: Promise<void> | null = null;

/** Load the `learn` i18n namespace (all four languages) once on demand so it stays out of the start chunk. */
export function ensureLearnI18n(): Promise<void> {
  if (i18nPromise !== null) return i18nPromise;
  i18nPromise = Promise.all([
    import("@/i18n/en/learn.json"),
    import("@/i18n/ja/learn.json"),
    import("@/i18n/vi/learn.json"),
    import("@/i18n/zh/learn.json"),
    import("./overviews.i18n.json"),
  ]).then(([en, ja, vi, zh, overviews]) => {
    i18next.addResourceBundle("en", "learn", en.default, true, true);
    i18next.addResourceBundle("ja", "learn", ja.default, true, true);
    i18next.addResourceBundle("vi", "learn", vi.default, true, true);
    i18next.addResourceBundle("zh", "learn", zh.default, true, true);
    for (const [lng, bundle] of Object.entries(overviews.default)) {
      i18next.addResourceBundle(lng, "learn", bundle, true, true);
    }
  });
  return i18nPromise;
}

/** Whether a block has registered Learn content (blocks without it keep the plain tooltip). */
export function hasLearnContent(blockId: string): boolean {
  return loaders.has(blockId);
}

/** Registered block ids in insertion order. */
export function listLearnBlockIds(): readonly string[] {
  return Array.from(loaders.keys());
}

/** Lazily load a block's Learn content and the `learn` i18n namespace. Returns null if unregistered. */
export async function loadLearnContent(blockId: string): Promise<LearnContent | null> {
  const loader = loaders.get(blockId);
  if (loader === undefined) return null;
  let pending = cache.get(blockId);
  if (pending === undefined) {
    pending = Promise.all([loader(), ensureLearnI18n(), import("./animations")]).then(
      ([mod, , loaded]) => {
        animations = loaded;
        return mod.default;
      },
    );
    cache.set(blockId, pending);
  }
  return pending;
}

/** Register (or override) a block's Learn loader; returns an unregister function (used in tests). */
export function registerLearnContent(blockId: string, loader: LearnLoader): () => void {
  const previous = loaders.get(blockId);
  loaders.set(blockId, loader);
  cache.delete(blockId);
  return () => {
    cache.delete(blockId);
    if (previous === undefined) loaders.delete(blockId);
    else loaders.set(blockId, previous);
  };
}

/** Clear the loaded-content cache (for tests). */
export function clearLearnCache(): void {
  cache.clear();
}
