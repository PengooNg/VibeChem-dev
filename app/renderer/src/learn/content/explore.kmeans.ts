// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/explore.kmeans.ts — k-Means clustering Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#kmeans and KMeans.references.
import type { LearnContent } from "../types";

const kmeansLearn: LearnContent = {
  blockId: "explore.kmeans",
  intro: {
    summaryKey: "blocks.explore.kmeans.summary",
    overviewKey: "blocks.explore.kmeans.overview",
    intuitionKey: "blocks.explore.kmeans.intuition",
    popoverUseKey: "blocks.explore.kmeans.popover_use",
  },
  math: [
    {
      tex: String.raw`\min_{C_0,\dots,C_{k-1}} \sum_{c=0}^{k-1} \sum_{i \in C_c} \|x_i - \mu_c\|_2^2, \qquad \mu_c = \frac{1}{|C_c|}\sum_{i \in C_c} x_i`,
      display: true,
      symbols: [
        { symbol: String.raw`C_c`, meaningKey: "blocks.explore.kmeans.sym.C_c" },
        { symbol: String.raw`k`, meaningKey: "blocks.explore.kmeans.sym.k" },
        { symbol: String.raw`x_i`, meaningKey: "blocks.explore.kmeans.sym.x_i" },
        { symbol: String.raw`\mu_c`, meaningKey: "blocks.explore.kmeans.sym.mu_c" },
      ],
    },
  ],
  params: [
    {
      paramId: "n_clusters",
      labelKey: "blocks.explore.kmeans.params.n_clusters",
      defaultText: "3",
      rangeKey: "blocks.explore.kmeans.param_n_clusters_range",
      effectKey: "blocks.explore.kmeans.param_n_clusters_effect",
    },
    {
      paramId: "init",
      labelKey: "blocks.explore.kmeans.params.init",
      defaultText: "k-means++",
      rangeKey: "blocks.explore.kmeans.param_init_range",
      effectKey: "blocks.explore.kmeans.param_init_effect",
    },
    {
      paramId: "n_init",
      labelKey: "blocks.explore.kmeans.params.n_init",
      defaultText: "10",
      rangeKey: "blocks.explore.kmeans.param_n_init_range",
      effectKey: "blocks.explore.kmeans.param_n_init_effect",
    },
    {
      paramId: "max_iter",
      labelKey: "blocks.explore.kmeans.params.max_iter",
      defaultText: "300",
      rangeKey: "blocks.explore.kmeans.param_max_iter_range",
      effectKey: "blocks.explore.kmeans.param_max_iter_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.explore.kmeans.params.seed",
      defaultText: "0",
      rangeKey: "blocks.explore.kmeans.param_seed_range",
      effectKey: "blocks.explore.kmeans.param_seed_effect",
    },
  ],
  uses: [
    { modality: "Raman", textKey: "blocks.explore.kmeans.use_raman" },
    { modality: "IR", textKey: "blocks.explore.kmeans.use_ir" },
    { modality: "NIR", textKey: "blocks.explore.kmeans.use_nir" },
  ],
  limits: [
    "blocks.explore.kmeans.limit_k_choice",
    "blocks.explore.kmeans.limit_spherical",
    "blocks.explore.kmeans.limit_outliers",
  ],
  refs: ["lloyd1982kmeans", "arthur2007kmeanspp", "pedregosa2011sklearn"],
};

export default kmeansLearn;
