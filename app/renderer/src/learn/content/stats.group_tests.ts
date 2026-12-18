// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/stats.group_tests.ts — Parametric group tests Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#stats-group-tests and the block's references metadata.
import type { LearnContent } from "../types";

const statsGroupTestsLearn: LearnContent = {
  blockId: "stats.group_tests",
  intro: {
    summaryKey: "blocks.stats.group_tests.summary",
    overviewKey: "blocks.stats.group_tests.overview",
    intuitionKey: "blocks.stats.group_tests.intuition",
    popoverUseKey: "blocks.stats.group_tests.popover_use",
  },
  math: [
    {
      tex: String.raw`t_1 = \frac{\bar{x} - \mu_0}{s/\sqrt{n}}, \qquad t_{\mathrm{paired}} = \frac{\bar{d}}{s_d/\sqrt{n}}, \qquad \mathrm{df} = n - 1`,
      display: true,
      symbols: [
        {
          symbol: String.raw`t_1`,
          meaningKey: "blocks.stats.group_tests.sym.t1",
        },
        {
          symbol: String.raw`\bar{x}`,
          meaningKey: "blocks.stats.group_tests.sym.xbar",
        },
        {
          symbol: String.raw`\mu_0`,
          meaningKey: "blocks.stats.group_tests.sym.mu0",
        },
        {
          symbol: String.raw`s`,
          meaningKey: "blocks.stats.group_tests.sym.s",
        },
        {
          symbol: String.raw`n`,
          meaningKey: "blocks.stats.group_tests.sym.n",
        },
        {
          symbol: String.raw`t_{\mathrm{paired}}`,
          meaningKey: "blocks.stats.group_tests.sym.t_paired",
        },
        {
          symbol: String.raw`\bar{d}`,
          meaningKey: "blocks.stats.group_tests.sym.dbar",
        },
        {
          symbol: String.raw`s_d`,
          meaningKey: "blocks.stats.group_tests.sym.s_d",
        },
        {
          symbol: String.raw`\mathrm{df}`,
          meaningKey: "blocks.stats.group_tests.sym.df",
        },
      ],
    },
    {
      tex: String.raw`t_{\mathrm{ind}} = \frac{\bar{x}_1 - \bar{x}_2}{\sqrt{s_1^2/n_1 + s_2^2/n_2}}, \qquad \mathrm{df}_{\mathrm{Welch}} = \frac{\left(s_1^2/n_1 + s_2^2/n_2\right)^2}{\frac{(s_1^2/n_1)^2}{n_1 - 1} + \frac{(s_2^2/n_2)^2}{n_2 - 1}}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`t_{\mathrm{ind}}`,
          meaningKey: "blocks.stats.group_tests.sym.t_ind",
        },
        {
          symbol: String.raw`\bar{x}_1`,
          meaningKey: "blocks.stats.group_tests.sym.xbar1",
        },
        {
          symbol: String.raw`\bar{x}_2`,
          meaningKey: "blocks.stats.group_tests.sym.xbar2",
        },
        {
          symbol: String.raw`s_1`,
          meaningKey: "blocks.stats.group_tests.sym.s1",
        },
        {
          symbol: String.raw`s_2`,
          meaningKey: "blocks.stats.group_tests.sym.s2",
        },
        {
          symbol: String.raw`n_1`,
          meaningKey: "blocks.stats.group_tests.sym.n1",
        },
        {
          symbol: String.raw`n_2`,
          meaningKey: "blocks.stats.group_tests.sym.n2",
        },
        {
          symbol: String.raw`\mathrm{df}_{\mathrm{Welch}}`,
          meaningKey: "blocks.stats.group_tests.sym.df_Welch",
        },
      ],
    },
    {
      tex: String.raw`F = \frac{SS / \mathrm{df}}{SS_{\mathrm{resid}} / \mathrm{df}_{\mathrm{resid}}}, \qquad p = \operatorname{sf}_{F_{\mathrm{df},\,\mathrm{df}_{\mathrm{resid}}}}(F)`,
      display: true,
      symbols: [
        {
          symbol: String.raw`F`,
          meaningKey: "blocks.stats.group_tests.sym.F",
        },
        {
          symbol: String.raw`SS`,
          meaningKey: "blocks.stats.group_tests.sym.SS",
        },
        {
          symbol: String.raw`\mathrm{df}`,
          meaningKey: "blocks.stats.group_tests.sym.df_anova",
        },
        {
          symbol: String.raw`SS_{\mathrm{resid}}`,
          meaningKey: "blocks.stats.group_tests.sym.SS_resid",
        },
        {
          symbol: String.raw`\mathrm{df}_{\mathrm{resid}}`,
          meaningKey: "blocks.stats.group_tests.sym.df_resid",
        },
        {
          symbol: String.raw`p`,
          meaningKey: "blocks.stats.group_tests.sym.p",
        },
        {
          symbol: String.raw`\operatorname{sf}_{F_{\mathrm{df},\,\mathrm{df}_{\mathrm{resid}}}}`,
          meaningKey: "blocks.stats.group_tests.sym.sf",
        },
      ],
    },
    {
      tex: String.raw`SS_{\mathrm{resid}} = \mathrm{RSS}(\mathbf{X}_0, \mathbf{X}_A, \mathbf{X}_B, \mathbf{X}_{AB}), \qquad \mathrm{df}_{\mathrm{resid}} = N - ab`,
      display: true,
      symbols: [
        {
          symbol: String.raw`SS_{\mathrm{resid}}`,
          meaningKey: "blocks.stats.group_tests.sym.SS_resid",
        },
        {
          symbol: String.raw`\mathrm{RSS}(\cdot)`,
          meaningKey: "blocks.stats.group_tests.sym.RSS",
        },
        {
          symbol: String.raw`\mathbf{X}_0`,
          meaningKey: "blocks.stats.group_tests.sym.X0",
        },
        {
          symbol: String.raw`\mathbf{X}_A`,
          meaningKey: "blocks.stats.group_tests.sym.XA",
        },
        {
          symbol: String.raw`\mathbf{X}_B`,
          meaningKey: "blocks.stats.group_tests.sym.XB",
        },
        {
          symbol: String.raw`\mathbf{X}_{AB}`,
          meaningKey: "blocks.stats.group_tests.sym.XAB",
        },
        {
          symbol: String.raw`\mathrm{df}_{\mathrm{resid}}`,
          meaningKey: "blocks.stats.group_tests.sym.df_resid",
        },
        {
          symbol: String.raw`N`,
          meaningKey: "blocks.stats.group_tests.sym.N",
        },
        {
          symbol: String.raw`a`,
          meaningKey: "blocks.stats.group_tests.sym.a",
        },
        {
          symbol: String.raw`b`,
          meaningKey: "blocks.stats.group_tests.sym.b",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "test",
      labelKey: "blocks.stats.group_tests.params.test",
      defaultText: "ttest_ind",
      rangeKey: "blocks.stats.group_tests.param_test_range",
      effectKey: "blocks.stats.group_tests.param_test_effect",
    },
    {
      paramId: "target",
      labelKey: "blocks.stats.group_tests.params.target",
      defaultText: "y",
      rangeKey: "blocks.stats.group_tests.param_target_range",
      effectKey: "blocks.stats.group_tests.param_target_effect",
    },
    {
      paramId: "column",
      labelKey: "blocks.stats.group_tests.params.column",
      defaultText: '""',
      effectKey: "blocks.stats.group_tests.param_column_effect",
    },
    {
      paramId: "wavelength",
      labelKey: "blocks.stats.group_tests.params.wavelength",
      defaultText: "0.0",
      effectKey: "blocks.stats.group_tests.param_wavelength_effect",
    },
    {
      paramId: "group_by",
      labelKey: "blocks.stats.group_tests.params.group_by",
      defaultText: "classes",
      rangeKey: "blocks.stats.group_tests.param_group_by_range",
      effectKey: "blocks.stats.group_tests.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.stats.group_tests.params.group_column",
      defaultText: '""',
      effectKey: "blocks.stats.group_tests.param_group_column_effect",
    },
    {
      paramId: "factor_b_by",
      labelKey: "blocks.stats.group_tests.params.factor_b_by",
      defaultText: "metadata",
      rangeKey: "blocks.stats.group_tests.param_factor_b_by_range",
      effectKey: "blocks.stats.group_tests.param_factor_b_by_effect",
    },
    {
      paramId: "factor_b_column",
      labelKey: "blocks.stats.group_tests.params.factor_b_column",
      defaultText: '""',
      effectKey: "blocks.stats.group_tests.param_factor_b_column_effect",
    },
    {
      paramId: "popmean",
      labelKey: "blocks.stats.group_tests.params.popmean",
      defaultText: "0.0",
      effectKey: "blocks.stats.group_tests.param_popmean_effect",
    },
    {
      paramId: "equal_var",
      labelKey: "blocks.stats.group_tests.params.equal_var",
      defaultText: "false",
      rangeKey: "blocks.stats.group_tests.param_equal_var_range",
      effectKey: "blocks.stats.group_tests.param_equal_var_effect",
    },
    {
      paramId: "alternative",
      labelKey: "blocks.stats.group_tests.params.alternative",
      defaultText: "two-sided",
      rangeKey: "blocks.stats.group_tests.param_alternative_range",
      effectKey: "blocks.stats.group_tests.param_alternative_effect",
    },
    {
      paramId: "ss_type",
      labelKey: "blocks.stats.group_tests.params.ss_type",
      defaultText: "2",
      rangeKey: "blocks.stats.group_tests.param_ss_type_range",
      effectKey: "blocks.stats.group_tests.param_ss_type_effect",
    },
    {
      paramId: "tukey_hsd",
      labelKey: "blocks.stats.group_tests.params.tukey_hsd",
      defaultText: "true",
      rangeKey: "blocks.stats.group_tests.param_tukey_hsd_range",
      effectKey: "blocks.stats.group_tests.param_tukey_hsd_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.stats.group_tests.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.stats.group_tests.param_alpha_range",
      effectKey: "blocks.stats.group_tests.param_alpha_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.stats.group_tests.use_nir" },
    { modality: "IR", textKey: "blocks.stats.group_tests.use_ir" },
    { modality: "General", textKey: "blocks.stats.group_tests.use_general" },
  ],
  limits: [
    "blocks.stats.group_tests.limit_multiple_comparisons",
    "blocks.stats.group_tests.limit_assumptions",
    "blocks.stats.group_tests.limit_two_way_unbalanced",
    "blocks.stats.group_tests.limit_small_groups",
  ],
  refs: ["virtanen2020scipy"],
};

export default statsGroupTestsLearn;
