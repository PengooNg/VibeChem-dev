// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/select.vip.ts — Variable selection by VIP Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const selectVipLearn: LearnContent = {
  blockId: "select.vip",
  intro: {
    summaryKey: "blocks.select.vip.summary",
    overviewKey: "blocks.select.vip.overview",
    intuitionKey: "blocks.select.vip.intuition",
    popoverUseKey: "blocks.select.vip.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathrm{VIP}_j = \sqrt{\frac{p \sum_{a=1}^{A} \mathrm{SS}_a \left(w_{j,a}/\|\mathbf{w}_a\|\right)^2}{\sum_{a=1}^{A}\mathrm{SS}_a}}, \qquad \mathrm{selected}_j = [\mathrm{VIP}_j > \tau]`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathrm{VIP}_j`,
          meaningKey: "blocks.select.vip.sym.VIP_j",
        },
        {
          symbol: String.raw`p`,
          meaningKey: "blocks.select.vip.sym.p",
        },
        {
          symbol: String.raw`A`,
          meaningKey: "blocks.select.vip.sym.A",
        },
        {
          symbol: String.raw`\mathrm{SS}_a`,
          meaningKey: "blocks.select.vip.sym.SS_a",
        },
        {
          symbol: String.raw`w_{j,a}, \|\mathbf{w}_a\|`,
          meaningKey: "blocks.select.vip.sym.w_ja",
        },
        {
          symbol: String.raw`\tau`,
          meaningKey: "blocks.select.vip.sym.tau",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.select.vip.params.n_components",
      defaultText: "10",
      rangeKey: "blocks.select.vip.param_n_components_range",
      effectKey: "blocks.select.vip.param_n_components_effect",
    },
    {
      paramId: "n_components_mode",
      labelKey: "blocks.select.vip.params.n_components_mode",
      defaultText: "search_max",
      rangeKey: "blocks.select.vip.param_n_components_mode_range",
      effectKey: "blocks.select.vip.param_n_components_mode_effect",
    },
    {
      paramId: "n_segments",
      labelKey: "blocks.select.vip.params.n_segments",
      defaultText: "10",
      rangeKey: "blocks.select.vip.param_n_segments_range",
      effectKey: "blocks.select.vip.param_n_segments_effect",
    },
    {
      paramId: "threshold",
      labelKey: "blocks.select.vip.params.threshold",
      defaultText: "1",
      rangeKey: "blocks.select.vip.param_threshold_range",
      effectKey: "blocks.select.vip.param_threshold_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.select.vip.use_nir" },
    { modality: "IR", textKey: "blocks.select.vip.use_ir" },
    { modality: "Raman", textKey: "blocks.select.vip.use_raman" },
  ],
  limits: [
    "blocks.select.vip.limit_leakage",
    "blocks.select.vip.limit_threshold",
    "blocks.select.vip.limit_collinearity_pls2",
    "blocks.select.vip.limit_empty",
  ],
  refs: ["wold1993vip", "chong2005vip", "mehmood2012review"],
};

export default selectVipLearn;
