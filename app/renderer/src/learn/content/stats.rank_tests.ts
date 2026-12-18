// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/stats.rank_tests.ts — Non-parametric rank tests Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#stats-rank-tests and the block's references metadata.
import type { LearnContent } from "../types";

const statsRankTestsLearn: LearnContent = {
  blockId: "stats.rank_tests",
  intro: {
    summaryKey: "blocks.stats.rank_tests.summary",
    overviewKey: "blocks.stats.rank_tests.overview",
    intuitionKey: "blocks.stats.rank_tests.intuition",
    popoverUseKey: "blocks.stats.rank_tests.popover_use",
  },
  math: [
    {
      tex: String.raw`U_1 = R_1 - \frac{n_1(n_1 + 1)}{2}, \qquad \mu_U = \frac{n_1 n_2}{2}, \qquad \sigma_U = \sqrt{\frac{n_1 n_2 (n_1 + n_2 + 1)}{12}}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`U_1`,
          meaningKey: "blocks.stats.rank_tests.sym.U1",
        },
        {
          symbol: String.raw`R_1`,
          meaningKey: "blocks.stats.rank_tests.sym.R1",
        },
        {
          symbol: String.raw`n_1`,
          meaningKey: "blocks.stats.rank_tests.sym.n1",
        },
        {
          symbol: String.raw`n_2`,
          meaningKey: "blocks.stats.rank_tests.sym.n2",
        },
        {
          symbol: String.raw`\mu_U`,
          meaningKey: "blocks.stats.rank_tests.sym.mu_U",
        },
        {
          symbol: String.raw`\sigma_U`,
          meaningKey: "blocks.stats.rank_tests.sym.sigma_U",
        },
      ],
    },
    {
      tex: String.raw`d_i = x_i - y_i, \qquad W^+ = \sum_{i:\, d_i > 0} R_i, \qquad W^- = \sum_{i:\, d_i < 0} R_i`,
      display: true,
      symbols: [
        {
          symbol: String.raw`d_i`,
          meaningKey: "blocks.stats.rank_tests.sym.d_i",
        },
        {
          symbol: String.raw`x_i`,
          meaningKey: "blocks.stats.rank_tests.sym.x_i",
        },
        {
          symbol: String.raw`y_i`,
          meaningKey: "blocks.stats.rank_tests.sym.y_i",
        },
        {
          symbol: String.raw`W^+`,
          meaningKey: "blocks.stats.rank_tests.sym.W_plus",
        },
        {
          symbol: String.raw`W^-`,
          meaningKey: "blocks.stats.rank_tests.sym.W_minus",
        },
        {
          symbol: String.raw`R_i`,
          meaningKey: "blocks.stats.rank_tests.sym.R_i",
        },
      ],
    },
    {
      tex: String.raw`H = \frac{\frac{12}{N(N+1)}\sum_{g=1}^{k}\frac{R_g^2}{n_g} - 3(N+1)}{1 - \frac{\sum_{j}(t_j^3 - t_j)}{N^3 - N}}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`H`,
          meaningKey: "blocks.stats.rank_tests.sym.H",
        },
        {
          symbol: String.raw`N`,
          meaningKey: "blocks.stats.rank_tests.sym.N",
        },
        {
          symbol: String.raw`k`,
          meaningKey: "blocks.stats.rank_tests.sym.k",
        },
        {
          symbol: String.raw`R_g`,
          meaningKey: "blocks.stats.rank_tests.sym.R_g",
        },
        {
          symbol: String.raw`n_g`,
          meaningKey: "blocks.stats.rank_tests.sym.n_g",
        },
        {
          symbol: String.raw`t_j`,
          meaningKey: "blocks.stats.rank_tests.sym.t_j",
        },
        {
          symbol: String.raw`j`,
          meaningKey: "blocks.stats.rank_tests.sym.j",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "test",
      labelKey: "blocks.stats.rank_tests.params.test",
      defaultText: "mann_whitney",
      rangeKey: "blocks.stats.rank_tests.param_test_range",
      effectKey: "blocks.stats.rank_tests.param_test_effect",
    },
    {
      paramId: "target",
      labelKey: "blocks.stats.rank_tests.params.target",
      defaultText: "y",
      rangeKey: "blocks.stats.rank_tests.param_target_range",
      effectKey: "blocks.stats.rank_tests.param_target_effect",
    },
    {
      paramId: "column",
      labelKey: "blocks.stats.rank_tests.params.column",
      defaultText: '""',
      effectKey: "blocks.stats.rank_tests.param_column_effect",
    },
    {
      paramId: "wavelength",
      labelKey: "blocks.stats.rank_tests.params.wavelength",
      defaultText: "0.0",
      effectKey: "blocks.stats.rank_tests.param_wavelength_effect",
    },
    {
      paramId: "group_by",
      labelKey: "blocks.stats.rank_tests.params.group_by",
      defaultText: "classes",
      rangeKey: "blocks.stats.rank_tests.param_group_by_range",
      effectKey: "blocks.stats.rank_tests.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.stats.rank_tests.params.group_column",
      defaultText: '""',
      effectKey: "blocks.stats.rank_tests.param_group_column_effect",
    },
    {
      paramId: "alternative",
      labelKey: "blocks.stats.rank_tests.params.alternative",
      defaultText: "two-sided",
      rangeKey: "blocks.stats.rank_tests.param_alternative_range",
      effectKey: "blocks.stats.rank_tests.param_alternative_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.stats.rank_tests.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.stats.rank_tests.param_alpha_range",
      effectKey: "blocks.stats.rank_tests.param_alpha_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.stats.rank_tests.use_nir" },
    { modality: "IR", textKey: "blocks.stats.rank_tests.use_ir" },
    { modality: "General", textKey: "blocks.stats.rank_tests.use_general" },
  ],
  limits: [
    "blocks.stats.rank_tests.limit_independence",
    "blocks.stats.rank_tests.limit_distribution_shape",
    "blocks.stats.rank_tests.limit_small_groups_ties",
    "blocks.stats.rank_tests.limit_multiple_testing",
  ],
  refs: ["virtanen2020scipy"],
};

export default statsRankTestsLearn;
