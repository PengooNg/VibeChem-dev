// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.monte_carlo.ts — Monte-Carlo CV Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateMonteCarloLearn: LearnContent = {
  blockId: "validate.monte_carlo",
  intro: {
    summaryKey: "blocks.validate.monte_carlo.summary",
    overviewKey: "blocks.validate.monte_carlo.overview",
    popoverUseKey: "blocks.validate.monte_carlo.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathrm{RMSECV}_{r} = \sqrt{\frac{1}{|\mathcal{V}_r|}\sum_{i \in \mathcal{V}_r} e_{i,r}^2}, \qquad \mathrm{RMSECV} = \frac{1}{R}\sum_{r=1}^{R} \mathrm{RMSECV}_{r}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathrm{RMSECV}_{r}`,
          meaningKey: "blocks.validate.monte_carlo.sym.RMSECV_r",
        },
        {
          symbol: String.raw`\mathcal{V}_r`,
          meaningKey: "blocks.validate.monte_carlo.sym.V_r",
        },
        {
          symbol: String.raw`e_{i,r}`,
          meaningKey: "blocks.validate.monte_carlo.sym.e_ir",
        },
        {
          symbol: String.raw`R`,
          meaningKey: "blocks.validate.monte_carlo.sym.R",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_splits",
      labelKey: "blocks.validate.monte_carlo.params.n_splits",
      defaultText: "20",
      rangeKey: "blocks.validate.monte_carlo.param_n_splits_range",
      effectKey: "blocks.validate.monte_carlo.param_n_splits_effect",
    },
    {
      paramId: "size_by",
      labelKey: "blocks.validate.monte_carlo.params.size_by",
      defaultText: "fraction",
      rangeKey: "blocks.validate.monte_carlo.param_size_by_range",
      effectKey: "blocks.validate.monte_carlo.param_size_by_effect",
    },
    {
      paramId: "test_fraction",
      labelKey: "blocks.validate.monte_carlo.params.test_fraction",
      defaultText: "0.25",
      rangeKey: "blocks.validate.monte_carlo.param_test_fraction_range",
      effectKey: "blocks.validate.monte_carlo.param_test_fraction_effect",
    },
    {
      paramId: "n_test",
      labelKey: "blocks.validate.monte_carlo.params.n_test",
      defaultText: "1",
      rangeKey: "blocks.validate.monte_carlo.param_n_test_range",
      effectKey: "blocks.validate.monte_carlo.param_n_test_effect",
    },
    {
      paramId: "group_aware",
      labelKey: "blocks.validate.monte_carlo.params.group_aware",
      defaultText: "true",
      effectKey: "blocks.validate.monte_carlo.param_group_aware_effect",
    },
    // The same two settings as in Split by group, so the same texts.
    {
      paramId: "group_by",
      labelKey: "blocks.validate.monte_carlo.params.group_by",
      defaultText: "group_ids",
      rangeKey: "blocks.split.by_group.param_group_by_range",
      effectKey: "blocks.split.by_group.param_group_by_effect",
    },
    {
      paramId: "group_column",
      labelKey: "blocks.validate.monte_carlo.params.group_column",
      defaultText: '""',
      effectKey: "blocks.split.by_group.param_group_column_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.validate.monte_carlo.params.seed",
      defaultText: "0",
      rangeKey: "blocks.validate.monte_carlo.param_seed_range",
      effectKey: "blocks.validate.monte_carlo.param_seed_effect",
    },
  ],
  limits: [
    "blocks.validate.monte_carlo.limit_not_partition",
    "blocks.validate.monte_carlo.limit_variance",
    "blocks.validate.monte_carlo.limit_groups",
    "blocks.validate.monte_carlo.limit_size",
  ],
  refs: ["xu2001mccv", "esbensen2010validation", "pedregosa2011sklearn"],
};

export default validateMonteCarloLearn;
