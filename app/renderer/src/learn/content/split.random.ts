// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/split.random.ts — Random split Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const splitRandomLearn: LearnContent = {
  blockId: "split.random",
  intro: {
    summaryKey: "blocks.split.random.summary",
    overviewKey: "blocks.split.random.overview",
    intuitionKey: "blocks.split.random.intuition",
    popoverUseKey: "blocks.split.random.popover_use",
  },
  math: [
    {
      tex: String.raw`n_{h,\mathrm{test}} = \operatorname{round}\!\left(f \, n_h\right), \qquad h = 1, \dots, H`,
      display: true,
      symbols: [
        {
          symbol: String.raw`n_h`,
          meaningKey: "blocks.split.random.sym.n_h",
        },
        {
          symbol: String.raw`n_{h,\mathrm{test}}`,
          meaningKey: "blocks.split.random.sym.n_htest",
        },
        {
          symbol: String.raw`f`,
          meaningKey: "blocks.split.random.sym.f",
        },
        {
          symbol: String.raw`H`,
          meaningKey: "blocks.split.random.sym.H",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "size_by",
      labelKey: "blocks.split.random.params.size_by",
      defaultText: "fraction",
      rangeKey: "blocks.split.random.param_size_by_range",
      effectKey: "blocks.split.random.param_size_by_effect",
    },
    {
      paramId: "test_fraction",
      labelKey: "blocks.split.random.params.test_fraction",
      defaultText: "0.25",
      rangeKey: "blocks.split.random.param_test_fraction_range",
      effectKey: "blocks.split.random.param_test_fraction_effect",
    },
    {
      paramId: "n_test",
      labelKey: "blocks.split.random.params.n_test",
      defaultText: "1",
      rangeKey: "blocks.split.random.param_n_test_range",
      effectKey: "blocks.split.random.param_n_test_effect",
    },
    {
      paramId: "group_aware",
      labelKey: "blocks.split.random.params.group_aware",
      defaultText: "true",
      effectKey: "blocks.split.random.param_group_aware_effect",
    },
    {
      paramId: "stratify",
      labelKey: "blocks.split.random.params.stratify",
      defaultText: "none",
      rangeKey: "blocks.split.random.param_stratify_range",
      effectKey: "blocks.split.random.param_stratify_effect",
    },
    {
      paramId: "n_bins",
      labelKey: "blocks.split.random.params.n_bins",
      defaultText: "5",
      rangeKey: "blocks.split.random.param_n_bins_range",
      effectKey: "blocks.split.random.param_n_bins_effect",
    },
    {
      paramId: "seed",
      labelKey: "blocks.split.random.params.seed",
      defaultText: "0",
      rangeKey: "blocks.split.random.param_seed_range",
      effectKey: "blocks.split.random.param_seed_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.split.random.use_nir" },
    { modality: "IR", textKey: "blocks.split.random.use_ir" },
    { modality: "Raman", textKey: "blocks.split.random.use_raman" },
  ],
  limits: [
    "blocks.split.random.limit_small_strata",
    "blocks.split.random.limit_groups",
    "blocks.split.random.limit_seed",
  ],
  refs: ["pedregosa2011sklearn", "esbensen2010validation"],
};

export default splitRandomLearn;
