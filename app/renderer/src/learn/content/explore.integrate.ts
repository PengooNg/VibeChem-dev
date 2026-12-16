// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/explore.integrate.ts — Band integration Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#integrate and Integrate.references.
import type { LearnContent } from "../types";

const integrateLearn: LearnContent = {
  blockId: "explore.integrate",
  intro: {
    summaryKey: "blocks.explore.integrate.summary",
    overviewKey: "blocks.explore.integrate.overview",
    intuitionKey: "blocks.explore.integrate.intuition",
    popoverUseKey: "blocks.explore.integrate.popover_use",
  },
  math: [
    {
      tex: String.raw`A = \sum_{j=1}^{m-1} \frac{u_j + u_{j+1}}{2}\,(\lambda_{j+1} - \lambda_j), \qquad u_j = x_j - b(\lambda_j)`,
      display: true,
      symbols: [
        { symbol: String.raw`A`, meaningKey: "blocks.explore.integrate.sym.A" },
        { symbol: String.raw`u_j`, meaningKey: "blocks.explore.integrate.sym.u_j" },
        { symbol: String.raw`b(\lambda_j)`, meaningKey: "blocks.explore.integrate.sym.b" },
        { symbol: String.raw`\lambda_j`, meaningKey: "blocks.explore.integrate.sym.lambda_j" },
      ],
    },
  ],
  params: [
    {
      paramId: "method",
      labelKey: "blocks.explore.integrate.params.method",
      defaultText: "area_baseline",
      rangeKey: "blocks.explore.integrate.param_method_range",
      effectKey: "blocks.explore.integrate.param_method_effect",
    },
    {
      paramId: "ranges",
      labelKey: "blocks.explore.integrate.params.ranges",
      defaultText: "[[-1e9, 1e9]]",
      effectKey: "blocks.explore.integrate.param_ranges_effect",
    },
    {
      paramId: "baseline_ranges",
      labelKey: "blocks.explore.integrate.params.baseline_ranges",
      defaultText: "[[-1e9, 1e9]]",
      effectKey: "blocks.explore.integrate.param_baseline_ranges_effect",
    },
  ],
  uses: [
    { modality: "IR", textKey: "blocks.explore.integrate.use_ir" },
    { modality: "Raman", textKey: "blocks.explore.integrate.use_raman" },
    { modality: "NIR", textKey: "blocks.explore.integrate.use_nir" },
  ],
  limits: [
    "blocks.explore.integrate.limit_overlap",
    "blocks.explore.integrate.limit_baseline",
    "blocks.explore.integrate.limit_empty_range",
  ],
  refs: ["virtanen2020scipy"],
};

export default integrateLearn;
