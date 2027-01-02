// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/stats.anova.ts — ANOVA Learn content (matches docs/METHODS.md#stats-group-tests).
import type { LearnContent } from "../types";

const statsAnovaLearn: LearnContent = {
  blockId: "stats.anova",
  intro: {
    summaryKey: "blocks.stats.anova.summary",
    overviewKey: "blocks.stats.anova.overview",
    popoverUseKey: "blocks.stats.anova.popover_use",
  },
  math: [
    {
      tex: String.raw`F = \frac{SS / \mathrm{df}}{SS_{\mathrm{resid}} / \mathrm{df}_{\mathrm{resid}}}, \qquad p = \operatorname{sf}_{F_{\mathrm{df},\,\mathrm{df}_{\mathrm{resid}}}}(F)`,
      display: true,
      symbols: [
        { symbol: String.raw`F`, meaningKey: "blocks.stats.group_tests.sym.F" },
        { symbol: String.raw`SS`, meaningKey: "blocks.stats.group_tests.sym.SS" },
        { symbol: String.raw`\mathrm{df}`, meaningKey: "blocks.stats.group_tests.sym.df_anova" },
        {
          symbol: String.raw`SS_{\mathrm{resid}}`,
          meaningKey: "blocks.stats.group_tests.sym.SS_resid",
        },
        {
          symbol: String.raw`\mathrm{df}_{\mathrm{resid}}`,
          meaningKey: "blocks.stats.group_tests.sym.df_resid",
        },
        { symbol: String.raw`p`, meaningKey: "blocks.stats.group_tests.sym.p" },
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
        { symbol: String.raw`\mathrm{RSS}(\cdot)`, meaningKey: "blocks.stats.group_tests.sym.RSS" },
        { symbol: String.raw`\mathbf{X}_0`, meaningKey: "blocks.stats.group_tests.sym.X0" },
        { symbol: String.raw`\mathbf{X}_A`, meaningKey: "blocks.stats.group_tests.sym.XA" },
        { symbol: String.raw`\mathbf{X}_B`, meaningKey: "blocks.stats.group_tests.sym.XB" },
        { symbol: String.raw`\mathbf{X}_{AB}`, meaningKey: "blocks.stats.group_tests.sym.XAB" },
        {
          symbol: String.raw`\mathrm{df}_{\mathrm{resid}}`,
          meaningKey: "blocks.stats.group_tests.sym.df_resid",
        },
        { symbol: String.raw`N`, meaningKey: "blocks.stats.group_tests.sym.N" },
        { symbol: String.raw`a`, meaningKey: "blocks.stats.group_tests.sym.a" },
        { symbol: String.raw`b`, meaningKey: "blocks.stats.group_tests.sym.b" },
      ],
    },
  ],
  params: [
    {
      paramId: "test",
      labelKey: "blocks.stats.anova.params.test",
      effectKey: "blocks.stats.group_tests.param_test_effect",
    },
    {
      paramId: "target",
      labelKey: "blocks.stats.anova.params.target",
      effectKey: "blocks.stats.group_tests.param_target_effect",
    },
    {
      paramId: "column",
      labelKey: "blocks.stats.anova.params.column",
      effectKey: "blocks.stats.group_tests.param_column_effect",
    },
    {
      paramId: "wavelength",
      labelKey: "blocks.stats.anova.params.wavelength",
      effectKey: "blocks.stats.group_tests.param_wavelength_effect",
    },
    {
      paramId: "group_by",
      labelKey: "blocks.stats.anova.params.group_by",
      effectKey: "blocks.stats.group_tests.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.stats.anova.params.group_column",
      effectKey: "blocks.stats.group_tests.param_group_column_effect",
    },
    {
      paramId: "factor_b_by",
      labelKey: "blocks.stats.anova.params.factor_b_by",
      effectKey: "blocks.stats.group_tests.param_factor_b_by_effect",
    },
    {
      paramId: "factor_b_column",
      labelKey: "blocks.stats.anova.params.factor_b_column",
      effectKey: "blocks.stats.group_tests.param_factor_b_column_effect",
    },
    {
      paramId: "ss_type",
      labelKey: "blocks.stats.anova.params.ss_type",
      effectKey: "blocks.stats.group_tests.param_ss_type_effect",
    },
    {
      paramId: "tukey_hsd",
      labelKey: "blocks.stats.anova.params.tukey_hsd",
      effectKey: "blocks.stats.group_tests.param_tukey_hsd_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.stats.anova.params.alpha",
      effectKey: "blocks.stats.group_tests.param_alpha_effect",
    },
  ],
  limits: [
    "blocks.stats.group_tests.limit_multiple_comparisons",
    "blocks.stats.group_tests.limit_assumptions",
    "blocks.stats.group_tests.limit_two_way_unbalanced",
    "blocks.stats.group_tests.limit_small_groups",
  ],
  refs: ["virtanen2020scipy"],
};

export default statsAnovaLearn;
