// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/select.spa.ts — Successive projections selection Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const selectSpaLearn: LearnContent = {
  blockId: "select.spa",
  intro: {
    summaryKey: "blocks.select.spa.summary",
    overviewKey: "blocks.select.spa.overview",
    intuitionKey: "blocks.select.spa.intuition",
    popoverUseKey: "blocks.select.spa.popover_use",
  },
  math: [
    {
      tex: String.raw`\mathbf{v}_j^{(t+1)} = \mathbf{v}_j^{(t)} - \frac{\mathbf{v}_j^{(t)\top}\mathbf{v}_{k_t}^{(t)}}{\mathbf{v}_{k_t}^{(t)\top}\mathbf{v}_{k_t}^{(t)}}\mathbf{v}_{k_t}^{(t)}, \qquad k_{t+1} = \arg\max_{j \notin \{k_1,\dots,k_t\}} \left\|\mathbf{v}_j^{(t+1)}\right\|_2`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\mathbf{v}_j^{(t)}`,
          meaningKey: "blocks.select.spa.sym.v_j_t",
        },
        {
          symbol: String.raw`k_t, k_{t+1}`,
          meaningKey: "blocks.select.spa.sym.k_t",
        },
        {
          symbol: String.raw`j`,
          meaningKey: "blocks.select.spa.sym.j",
        },
        {
          symbol: String.raw`\|\cdot\|_2`,
          meaningKey: "blocks.select.spa.sym.norm",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_segments",
      labelKey: "blocks.select.spa.params.n_segments",
      defaultText: "10",
      rangeKey: "blocks.select.spa.param_n_segments_range",
      effectKey: "blocks.select.spa.param_n_segments_effect",
    },
    {
      paramId: "max_variables",
      labelKey: "blocks.select.spa.params.max_variables",
      defaultText: "20",
      rangeKey: "blocks.select.spa.param_max_variables_range",
      effectKey: "blocks.select.spa.param_max_variables_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.select.spa.use_nir" },
    { modality: "IR", textKey: "blocks.select.spa.use_ir" },
    { modality: "Raman", textKey: "blocks.select.spa.use_raman" },
  ],
  limits: [
    "blocks.select.spa.limit_single_target",
    "blocks.select.spa.limit_collinearity_not_relevance",
    "blocks.select.spa.limit_cost_and_constant",
    "blocks.select.spa.limit_leakage",
  ],
  refs: ["araujo2001spa"],
};

export default selectSpaLearn;
