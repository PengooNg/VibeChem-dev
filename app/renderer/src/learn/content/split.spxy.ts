// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/split.spxy.ts — SPXY split Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const splitSpxyLearn: LearnContent = {
  blockId: "split.spxy",
  intro: {
    summaryKey: "blocks.split.spxy.summary",
    overviewKey: "blocks.split.spxy.overview",
    popoverUseKey: "blocks.split.spxy.popover_use",
  },
  math: [
    {
      tex: String.raw`d_{xy}(i,j) = \frac{d_x(i,j)}{\max d_x} + \frac{d_y(i,j)}{\max d_y}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`d_{xy}(i,j)`,
          meaningKey: "blocks.split.spxy.sym.d_xy",
        },
        {
          symbol: String.raw`d_x(i,j)`,
          meaningKey: "blocks.split.spxy.sym.d_x",
        },
        {
          symbol: String.raw`d_y(i,j)`,
          meaningKey: "blocks.split.spxy.sym.d_y",
        },
        {
          symbol: String.raw`\max d_x, \max d_y`,
          meaningKey: "blocks.split.spxy.sym.max_dx_dy",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "size_by",
      labelKey: "blocks.split.spxy.params.size_by",
      effectKey: "blocks.split.spxy.param_size_by_effect",
    },
    {
      paramId: "test_fraction",
      labelKey: "blocks.split.spxy.params.test_fraction",
      effectKey: "blocks.split.spxy.param_test_fraction_effect",
    },
    {
      paramId: "n_test",
      labelKey: "blocks.split.spxy.params.n_test",
      effectKey: "blocks.split.spxy.param_n_test_effect",
    },
    {
      paramId: "group_aware",
      labelKey: "blocks.split.spxy.params.group_aware",
      effectKey: "blocks.split.spxy.param_group_aware_effect",
    },
    {
      paramId: "start",
      labelKey: "blocks.split.spxy.params.start",
      effectKey: "blocks.split.spxy.param_start_effect",
    },
    {
      paramId: "space",
      labelKey: "blocks.split.spxy.params.space",
      effectKey: "blocks.split.spxy.param_space_effect",
    },
    {
      paramId: "variance",
      labelKey: "blocks.split.spxy.params.variance",
      effectKey: "blocks.split.spxy.param_variance_effect",
    },
  ],
  limits: [
    "blocks.split.spxy.limit_constant_y",
    "blocks.split.spxy.limit_outliers",
    "blocks.split.spxy.limit_optimistic_groups",
  ],
  refs: ["galvao2005spxy", "kennard1969", "esbensen2010validation"],
};

export default splitSpxyLearn;
