// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/select.ipls.ts — Interval PLS selection Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const selectIplsLearn: LearnContent = {
  blockId: "select.ipls",
  intro: {
    summaryKey: "blocks.select.ipls.summary",
    overviewKey: "blocks.select.ipls.overview",
    intuitionKey: "blocks.select.ipls.intuition",
    popoverUseKey: "blocks.select.ipls.popover_use",
  },
  math: [
    {
      tex: String.raw`M = n_{\mathrm{intervals}}, \quad |I_m| = \left\lfloor \frac{p}{M} \right\rfloor + \mathbf{1}_{m \le p \bmod M}, \quad S^{*} = \arg\min_{S} \mathrm{RMSECV}(S)`,
      display: true,
      symbols: [
        {
          symbol: String.raw`M`,
          meaningKey: "blocks.select.ipls.sym.M",
        },
        {
          symbol: String.raw`I_m`,
          meaningKey: "blocks.select.ipls.sym.I_m",
        },
        {
          symbol: String.raw`p`,
          meaningKey: "blocks.select.ipls.sym.p",
        },
        {
          symbol: String.raw`S, S^{*}`,
          meaningKey: "blocks.select.ipls.sym.S_star",
        },
        {
          symbol: String.raw`\mathrm{RMSECV}(S)`,
          meaningKey: "blocks.select.ipls.sym.RMSECV_S",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.select.ipls.params.n_components",
      defaultText: "10",
      rangeKey: "blocks.select.ipls.param_n_components_range",
      effectKey: "blocks.select.ipls.param_n_components_effect",
    },
    {
      paramId: "n_components_mode",
      labelKey: "blocks.select.ipls.params.n_components_mode",
      defaultText: "search_max",
      rangeKey: "blocks.select.ipls.param_n_components_mode_range",
      effectKey: "blocks.select.ipls.param_n_components_mode_effect",
    },
    {
      paramId: "n_segments",
      labelKey: "blocks.select.ipls.params.n_segments",
      defaultText: "10",
      rangeKey: "blocks.select.ipls.param_n_segments_range",
      effectKey: "blocks.select.ipls.param_n_segments_effect",
    },
    {
      paramId: "n_intervals",
      labelKey: "blocks.select.ipls.params.n_intervals",
      defaultText: "20",
      rangeKey: "blocks.select.ipls.param_n_intervals_range",
      effectKey: "blocks.select.ipls.param_n_intervals_effect",
    },
    {
      paramId: "direction",
      labelKey: "blocks.select.ipls.params.direction",
      defaultText: "forward",
      rangeKey: "blocks.select.ipls.param_direction_range",
      effectKey: "blocks.select.ipls.param_direction_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.select.ipls.use_nir" },
    { modality: "IR", textKey: "blocks.select.ipls.use_ir" },
    { modality: "Raman", textKey: "blocks.select.ipls.use_raman" },
  ],
  limits: [
    "blocks.select.ipls.limit_leakage",
    "blocks.select.ipls.limit_greedy",
    "blocks.select.ipls.limit_bounds",
    "blocks.select.ipls.limit_empty",
  ],
  refs: ["norgaard2000ipls", "leardi2004ipls", "wold2001pls"],
};

export default selectIplsLearn;
