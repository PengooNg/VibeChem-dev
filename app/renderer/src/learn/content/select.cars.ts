// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/select.cars.ts — Competitive adaptive reweighted sampling Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const selectCarsLearn: LearnContent = {
  blockId: "select.cars",
  intro: {
    summaryKey: "blocks.select.cars.summary",
    overviewKey: "blocks.select.cars.overview",
    intuitionKey: "blocks.select.cars.intuition",
    popoverUseKey: "blocks.select.cars.popover_use",
  },
  math: [
    {
      tex: String.raw`r_i = a e^{-\kappa i}, \quad a = \left(\frac{p}{2}\right)^{1/(N-1)}, \quad \kappa = \frac{\ln(p/2)}{N-1}, \quad w_j = \frac{|b_j|}{\sum_{l=1}^{p}|b_l|}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`r_i`,
          meaningKey: "blocks.select.cars.sym.r_i",
        },
        {
          symbol: String.raw`i`,
          meaningKey: "blocks.select.cars.sym.i",
        },
        {
          symbol: String.raw`a, \kappa`,
          meaningKey: "blocks.select.cars.sym.a_kappa",
        },
        {
          symbol: String.raw`p, N`,
          meaningKey: "blocks.select.cars.sym.p_N",
        },
        {
          symbol: String.raw`w_j`,
          meaningKey: "blocks.select.cars.sym.w_j",
        },
        {
          symbol: String.raw`b_j`,
          meaningKey: "blocks.select.cars.sym.b_j",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.select.cars.params.n_components",
      defaultText: "10",
      rangeKey: "blocks.select.cars.param_n_components_range",
      effectKey: "blocks.select.cars.param_n_components_effect",
    },
    {
      paramId: "n_components_mode",
      labelKey: "blocks.select.cars.params.n_components_mode",
      defaultText: "search_max",
      rangeKey: "blocks.select.cars.param_n_components_mode_range",
      effectKey: "blocks.select.cars.param_n_components_mode_effect",
    },
    {
      paramId: "n_segments",
      labelKey: "blocks.select.cars.params.n_segments",
      defaultText: "10",
      rangeKey: "blocks.select.cars.param_n_segments_range",
      effectKey: "blocks.select.cars.param_n_segments_effect",
    },
    {
      paramId: "n_runs",
      labelKey: "blocks.select.cars.params.n_runs",
      defaultText: "50",
      rangeKey: "blocks.select.cars.param_n_runs_range",
      effectKey: "blocks.select.cars.param_n_runs_effect",
    },
    {
      paramId: "sample_ratio",
      labelKey: "blocks.select.cars.params.sample_ratio",
      defaultText: "0.8",
      rangeKey: "blocks.select.cars.param_sample_ratio_range",
      effectKey: "blocks.select.cars.param_sample_ratio_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.select.cars.params.seed",
      defaultText: "0",
      rangeKey: "blocks.select.cars.param_seed_range",
      effectKey: "blocks.select.cars.param_seed_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.select.cars.use_nir" },
    { modality: "IR", textKey: "blocks.select.cars.use_ir" },
    { modality: "Raman", textKey: "blocks.select.cars.use_raman" },
  ],
  limits: [
    "blocks.select.cars.limit_seed",
    "blocks.select.cars.limit_leakage",
    "blocks.select.cars.limit_single_target",
    "blocks.select.cars.limit_empty_and_cost",
  ],
  refs: ["li2009cars"],
};

export default selectCarsLearn;
