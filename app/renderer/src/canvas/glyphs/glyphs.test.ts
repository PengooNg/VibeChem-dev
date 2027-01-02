// SPDX-License-Identifier: GPL-3.0-or-later
// Checks of the glyph set: coverage of the registered blocks, the S3 sheet, and well-formed data.
import { describe, expect, it } from "vitest";

import { LANGUAGES, resources } from "@/i18n";

import { BLOCK_CLASSES, GLYPHS, S3_GLYPHS } from "./glyphs";

// Every block in `vibechem_core.blocks.default_registry()`. shortcut: hand-kept list (a unit test
// has no engine); e2e/library.spec.ts fails on a live block without a glyph or strings.
const REGISTERED = [
  "data.average",
  "data.dataset",
  "data.impute",
  "data.interpolate",
  "data.select",
  "data.transform_columns",
  "explore.correlation",
  "explore.hierarchical",
  "explore.integrate",
  "explore.kmeans",
  "explore.pca",
  "explore.snr",
  "plot.spectra",
  "plot.scatter",
  "plot.box",
  "plot.violin",
  "plot.distribution",
  "plot.bar",
  "plot.line",
  "plot.heatmap",
  "plot.spectral_map",
  "plot.linear_projection",
  "plot.combine",
  "preprocess.autoscale",
  "preprocess.baseline",
  "preprocess.convert",
  "preprocess.cut",
  "preprocess.detrend",
  "preprocess.despike",
  "preprocess.emsc",
  "preprocess.mean_centre",
  "preprocess.msc",
  "preprocess.normalise",
  "preprocess.normalise_reference",
  "preprocess.pareto",
  "preprocess.pca_denoise",
  "preprocess.range_scale",
  "preprocess.savgol",
  "preprocess.scale",
  "preprocess.shift_scale",
  "preprocess.smooth",
  "preprocess.snv",
  "split.by_column",
  "split.by_group",
  "split.duplex",
  "split.kennard_stone",
  "split.random",
  "split.spxy",
  "validate.compare",
  "validate.contiguous_blocks",
  "validate.cv",
  "validate.grid_search",
  "validate.group_kfold",
  "validate.iso12099",
  "validate.kfold",
  "validate.loo",
  "validate.monte_carlo",
  "validate.nested_cv",
  "validate.permutation",
  "validate.repeated_kfold",
  "validate.test_set",
  "validate.validation",
  "validate.venetian_blinds",
  "model.elastic_net",
  "model.knn",
  "model.lasso",
  "model.lda",
  "model.mlr",
  "model.pca_lda",
  "model.pcr",
  "model.pls",
  "model.plsda",
  "model.qda",
  "model.ridge",
  "model.simca",
  "select.cars",
  "select.ipls",
  "select.jackknife",
  "select.selectivity_ratio",
  "select.spa",
  "select.vip",
  "stats.anova",
  "stats.describe",
  "stats.normality",
  "stats.group_tests",
  "stats.rank_tests",
  "stats.correlation",
  "stats.ttest",
];

describe("glyph set", () => {
  it.each(REGISTERED)("has a non-provisional glyph for registered block %s", (id) => {
    expect(GLYPHS[id]).toBeDefined();
    expect(GLYPHS[id]?.provisional).toBeUndefined();
  });

  it.each(REGISTERED)("has a title and a tooltip in every language for %s", (id) => {
    for (const lng of LANGUAGES) {
      let node: unknown = resources[lng].common.blocks;
      for (const part of id.split(".")) node = (node as Record<string, unknown>)[part];
      expect(node, lng).toMatchObject({ title: expect.any(String), tip: expect.any(String) });
    }
  });

  it("marks every unregistered key provisional", () => {
    const extra = Object.entries(GLYPHS).filter(([id]) => !REGISTERED.includes(id));
    expect(extra.filter(([, g]) => g.provisional !== true).map(([id]) => id)).toEqual([]);
  });

  it("uses only UI_GUIDE §2.2 classes and plain path syntax, with unique React keys", () => {
    for (const [id, g] of Object.entries(GLYPHS)) {
      expect(BLOCK_CLASSES, id).toContain(g.cls);
      for (const d of g.d) expect(d, id).toMatch(/^[MmLlHhVvCcSsAaZz0-9.\s-]+$/);
      expect(new Set(g.d).size, id).toBe(g.d.length);
      const dots = (g.dots ?? []).map(([x, y]) => `${String(x)},${String(y)}`);
      expect(new Set(dots).size, id).toBe(dots.length);
    }
  });

  it("gives validation and plots a hue of their own, as their sections of the block menu have", () => {
    const own: Record<string, string> = { validate: "validation", plot: "plot" };
    for (const id of REGISTERED) {
      const family = id.split(".")[0] ?? "";
      expect(GLYPHS[id]?.cls, id).toBe(own[family] ?? family);
    }
  });

  it("has 20 distinct S3 glyphs that all exist", () => {
    expect(new Set(S3_GLYPHS).size).toBe(20);
    for (const id of S3_GLYPHS) expect(GLYPHS[id], id).toBeDefined();
  });

  it("gives every glyph a distinct drawing", () => {
    const drawings = Object.values(GLYPHS).map((g) => JSON.stringify([g.d, g.dots ?? []]));
    expect(new Set(drawings).size).toBe(drawings.length);
  });
});
