// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/explore.hierarchical.ts — Hierarchical clustering Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#hierarchical and Hierarchical.references.
import type { LearnContent } from "../types";

const hierarchicalLearn: LearnContent = {
  blockId: "explore.hierarchical",
  intro: {
    summaryKey: "blocks.explore.hierarchical.summary",
    overviewKey: "blocks.explore.hierarchical.overview",
    intuitionKey: "blocks.explore.hierarchical.intuition",
    popoverUseKey: "blocks.explore.hierarchical.popover_use",
  },
  math: [
    {
      tex: String.raw`d_{\mathrm{Ward}}(A, B) = \sqrt{\frac{2|A||B|}{|A| + |B|}} \,\|\bar{x}_A - \bar{x}_B\|_2`,
      display: true,
      symbols: [
        {
          symbol: String.raw`d_{\mathrm{Ward}}(A, B)`,
          meaningKey: "blocks.explore.hierarchical.sym.d_ward",
        },
        { symbol: String.raw`|A|, |B|`, meaningKey: "blocks.explore.hierarchical.sym.sizes" },
        {
          symbol: String.raw`\bar{x}_A, \bar{x}_B`,
          meaningKey: "blocks.explore.hierarchical.sym.means",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "linkage",
      labelKey: "blocks.explore.hierarchical.params.linkage",
      defaultText: "ward",
      rangeKey: "blocks.explore.hierarchical.param_linkage_range",
      effectKey: "blocks.explore.hierarchical.param_linkage_effect",
    },
    {
      paramId: "metric",
      labelKey: "blocks.explore.hierarchical.params.metric",
      defaultText: "euclidean",
      rangeKey: "blocks.explore.hierarchical.param_metric_range",
      effectKey: "blocks.explore.hierarchical.param_metric_effect",
    },
    {
      paramId: "cut_mode",
      labelKey: "blocks.explore.hierarchical.params.cut_mode",
      defaultText: "n_clusters",
      rangeKey: "blocks.explore.hierarchical.param_cut_mode_range",
      effectKey: "blocks.explore.hierarchical.param_cut_mode_effect",
    },
    {
      paramId: "n_clusters",
      labelKey: "blocks.explore.hierarchical.params.n_clusters",
      defaultText: "3",
      rangeKey: "blocks.explore.hierarchical.param_n_clusters_range",
      effectKey: "blocks.explore.hierarchical.param_n_clusters_effect",
    },
    {
      paramId: "height",
      labelKey: "blocks.explore.hierarchical.params.height",
      defaultText: "0",
      rangeKey: "blocks.explore.hierarchical.param_height_range",
      effectKey: "blocks.explore.hierarchical.param_height_effect",
    },
    {
      paramId: "optimal_ordering",
      labelKey: "blocks.explore.hierarchical.params.optimal_ordering",
      defaultText: "false",
      rangeKey: "blocks.explore.hierarchical.param_optimal_ordering_range",
      effectKey: "blocks.explore.hierarchical.param_optimal_ordering_effect",
    },
  ],
  uses: [
    { modality: "IR", textKey: "blocks.explore.hierarchical.use_ir" },
    { modality: "Raman", textKey: "blocks.explore.hierarchical.use_raman" },
    { modality: "NIR", textKey: "blocks.explore.hierarchical.use_nir" },
  ],
  limits: [
    "blocks.explore.hierarchical.limit_ward_metric",
    "blocks.explore.hierarchical.limit_scaling",
    "blocks.explore.hierarchical.limit_not_fitted",
  ],
  refs: ["ward1963hierarchical", "virtanen2020scipy"],
};

export default hierarchicalLearn;
