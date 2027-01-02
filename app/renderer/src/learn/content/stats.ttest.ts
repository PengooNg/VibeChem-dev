// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/stats.ttest.ts — t-tests Learn content (matches docs/METHODS.md#stats-group-tests).
import type { LearnContent } from "../types";

const statsTTestLearn: LearnContent = {
  blockId: "stats.ttest",
  intro: {
    summaryKey: "blocks.stats.ttest.summary",
    overviewKey: "blocks.stats.ttest.overview",
    popoverUseKey: "blocks.stats.ttest.popover_use",
  },
  math: [
    {
      tex: String.raw`t_1 = \frac{\bar{x} - \mu_0}{s/\sqrt{n}}, \qquad t_{\mathrm{paired}} = \frac{\bar{d}}{s_d/\sqrt{n}}, \qquad \mathrm{df} = n - 1`,
      display: true,
      symbols: [
        { symbol: String.raw`t_1`, meaningKey: "blocks.stats.group_tests.sym.t1" },
        { symbol: String.raw`\bar{x}`, meaningKey: "blocks.stats.group_tests.sym.xbar" },
        { symbol: String.raw`\mu_0`, meaningKey: "blocks.stats.group_tests.sym.mu0" },
        { symbol: String.raw`s`, meaningKey: "blocks.stats.group_tests.sym.s" },
        { symbol: String.raw`n`, meaningKey: "blocks.stats.group_tests.sym.n" },
        {
          symbol: String.raw`t_{\mathrm{paired}}`,
          meaningKey: "blocks.stats.group_tests.sym.t_paired",
        },
        { symbol: String.raw`\bar{d}`, meaningKey: "blocks.stats.group_tests.sym.dbar" },
        { symbol: String.raw`s_d`, meaningKey: "blocks.stats.group_tests.sym.s_d" },
        { symbol: String.raw`\mathrm{df}`, meaningKey: "blocks.stats.group_tests.sym.df" },
      ],
    },
    {
      tex: String.raw`t_{\mathrm{ind}} = \frac{\bar{x}_1 - \bar{x}_2}{\sqrt{s_1^2/n_1 + s_2^2/n_2}}, \qquad \mathrm{df}_{\mathrm{Welch}} = \frac{\left(s_1^2/n_1 + s_2^2/n_2\right)^2}{\frac{(s_1^2/n_1)^2}{n_1 - 1} + \frac{(s_2^2/n_2)^2}{n_2 - 1}}`,
      display: true,
      symbols: [
        { symbol: String.raw`t_{\mathrm{ind}}`, meaningKey: "blocks.stats.group_tests.sym.t_ind" },
        { symbol: String.raw`\bar{x}_1`, meaningKey: "blocks.stats.group_tests.sym.xbar1" },
        { symbol: String.raw`\bar{x}_2`, meaningKey: "blocks.stats.group_tests.sym.xbar2" },
        { symbol: String.raw`s_1`, meaningKey: "blocks.stats.group_tests.sym.s1" },
        { symbol: String.raw`s_2`, meaningKey: "blocks.stats.group_tests.sym.s2" },
        { symbol: String.raw`n_1`, meaningKey: "blocks.stats.group_tests.sym.n1" },
        { symbol: String.raw`n_2`, meaningKey: "blocks.stats.group_tests.sym.n2" },
        {
          symbol: String.raw`\mathrm{df}_{\mathrm{Welch}}`,
          meaningKey: "blocks.stats.group_tests.sym.df_Welch",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "test",
      labelKey: "blocks.stats.ttest.params.test",
      effectKey: "blocks.stats.group_tests.param_test_effect",
    },
    {
      paramId: "target",
      labelKey: "blocks.stats.ttest.params.target",
      effectKey: "blocks.stats.group_tests.param_target_effect",
    },
    {
      paramId: "column",
      labelKey: "blocks.stats.ttest.params.column",
      effectKey: "blocks.stats.group_tests.param_column_effect",
    },
    {
      paramId: "wavelength",
      labelKey: "blocks.stats.ttest.params.wavelength",
      effectKey: "blocks.stats.group_tests.param_wavelength_effect",
    },
    {
      paramId: "group_by",
      labelKey: "blocks.stats.ttest.params.group_by",
      effectKey: "blocks.stats.group_tests.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.stats.ttest.params.group_column",
      effectKey: "blocks.stats.group_tests.param_group_column_effect",
    },
    {
      paramId: "mu",
      labelKey: "blocks.stats.ttest.params.mu",
      effectKey: "blocks.stats.group_tests.param_popmean_effect",
    },
    {
      paramId: "equal_var",
      labelKey: "blocks.stats.ttest.params.equal_var",
      effectKey: "blocks.stats.group_tests.param_equal_var_effect",
    },
    {
      paramId: "alternative",
      labelKey: "blocks.stats.ttest.params.alternative",
      effectKey: "blocks.stats.group_tests.param_alternative_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.stats.ttest.params.alpha",
      effectKey: "blocks.stats.group_tests.param_alpha_effect",
    },
    {
      paramId: "confidence",
      labelKey: "blocks.stats.ttest.params.confidence",
      effectKey: "blocks.stats.ttest.param_confidence_effect",
    },
  ],
  limits: [
    "blocks.stats.group_tests.limit_multiple_comparisons",
    "blocks.stats.group_tests.limit_assumptions",
    "blocks.stats.group_tests.limit_small_groups",
  ],
  refs: ["virtanen2020scipy"],
};

export default statsTTestLearn;
