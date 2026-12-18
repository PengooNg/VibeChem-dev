// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/validate.contiguous_blocks.ts — Contiguous blocks CV Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md and the block's references metadata.
import type { LearnContent } from "../types";

const validateContiguousBlocksLearn: LearnContent = {
  blockId: "validate.contiguous_blocks",
  intro: {
    summaryKey: "blocks.validate.contiguous_blocks.summary",
    overviewKey: "blocks.validate.contiguous_blocks.overview",
    intuitionKey: "blocks.validate.contiguous_blocks.intuition",
    popoverUseKey: "blocks.validate.contiguous_blocks.popover_use",
  },
  math: [
    {
      tex: String.raw`n_f = \left\lfloor \frac{n}{k} \right\rfloor + \mathbf{1}_{f < n \bmod k}, \qquad \mathcal{V}_f = \{i : s_{f-1} \le i < s_f\}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`n_f`,
          meaningKey: "blocks.validate.contiguous_blocks.sym.n_f",
        },
        {
          symbol: String.raw`n, k`,
          meaningKey: "blocks.validate.contiguous_blocks.sym.n_k",
        },
        {
          symbol: String.raw`f`,
          meaningKey: "blocks.validate.contiguous_blocks.sym.f",
        },
        {
          symbol: String.raw`\mathcal{V}_f`,
          meaningKey: "blocks.validate.contiguous_blocks.sym.V_f",
        },
        {
          symbol: String.raw`s_{f-1}, s_f`,
          meaningKey: "blocks.validate.contiguous_blocks.sym.s",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "k",
      labelKey: "blocks.validate.contiguous_blocks.params.k",
      defaultText: "5",
      rangeKey: "blocks.validate.contiguous_blocks.param_k_range",
      effectKey: "blocks.validate.contiguous_blocks.param_k_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.validate.contiguous_blocks.use_nir" },
    { modality: "IR", textKey: "blocks.validate.contiguous_blocks.use_ir" },
    { modality: "General", textKey: "blocks.validate.contiguous_blocks.use_general" },
  ],
  limits: [
    "blocks.validate.contiguous_blocks.limit_order",
    "blocks.validate.contiguous_blocks.limit_groups",
    "blocks.validate.contiguous_blocks.limit_k",
  ],
  refs: ["eigenvector_cv"],
};

export default validateContiguousBlocksLearn;
