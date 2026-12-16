// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.baseline.ts — Baseline correction Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#baseline and Baseline.references.
import type { LearnContent } from "../types";

const baselineLearn: LearnContent = {
  blockId: "preprocess.baseline",
  intro: {
    summaryKey: "blocks.preprocess.baseline.summary",
    overviewKey: "blocks.preprocess.baseline.overview",
    intuitionKey: "blocks.preprocess.baseline.intuition",
    popoverUseKey: "blocks.preprocess.baseline.popover_use",
  },
  math: [
    {
      tex: String.raw`\hat{b} = \arg\min_{b} \left\{ \sum_{j=1}^{p} w_j (y_j - b_j)^2 + \lambda \sum_{j=2}^{p-1} (b_{j-1} - 2b_j + b_{j+1})^2 \right\}`,
      display: true,
      symbols: [
        { symbol: String.raw`\hat{b}`, meaningKey: "blocks.preprocess.baseline.sym.b_hat" },
        { symbol: String.raw`y_j`, meaningKey: "blocks.preprocess.baseline.sym.y_j" },
        { symbol: String.raw`w_j`, meaningKey: "blocks.preprocess.baseline.sym.w_j" },
        { symbol: String.raw`\lambda`, meaningKey: "blocks.preprocess.baseline.sym.lam" },
      ],
    },
    {
      tex: String.raw`z_j^{(m)} = \min\!\left(z_j^{(m-1)},\; \tfrac{1}{2}\big(z_{j-m}^{(m-1)} + z_{j+m}^{(m-1)}\big)\right), \qquad m = 1, \dots, M`,
      display: true,
      symbols: [
        { symbol: String.raw`z_j^{(m)}`, meaningKey: "blocks.preprocess.baseline.sym.z_m" },
        { symbol: String.raw`M`, meaningKey: "blocks.preprocess.baseline.sym.M" },
      ],
    },
  ],
  params: [
    {
      paramId: "method",
      labelKey: "blocks.preprocess.baseline.params.method",
      defaultText: "polynomial",
      rangeKey: "blocks.preprocess.baseline.param_method_range",
      effectKey: "blocks.preprocess.baseline.param_method_effect",
    },
    {
      paramId: "poly_order",
      labelKey: "blocks.preprocess.baseline.params.poly_order",
      defaultText: "5",
      rangeKey: "blocks.preprocess.baseline.param_poly_order_range",
      effectKey: "blocks.preprocess.baseline.param_poly_order_effect",
    },
    {
      paramId: "lam",
      labelKey: "blocks.preprocess.baseline.params.lam",
      defaultText: "1e6",
      rangeKey: "blocks.preprocess.baseline.param_lam_range",
      effectKey: "blocks.preprocess.baseline.param_lam_effect",
    },
    {
      paramId: "p",
      labelKey: "blocks.preprocess.baseline.params.p",
      defaultText: "0.01",
      rangeKey: "blocks.preprocess.baseline.param_p_range",
      effectKey: "blocks.preprocess.baseline.param_p_effect",
    },
    {
      paramId: "iterations",
      labelKey: "blocks.preprocess.baseline.params.iterations",
      defaultText: "50",
      rangeKey: "blocks.preprocess.baseline.param_iterations_range",
      effectKey: "blocks.preprocess.baseline.param_iterations_effect",
    },
    {
      paramId: "window",
      labelKey: "blocks.preprocess.baseline.params.window",
      defaultText: "40",
      rangeKey: "blocks.preprocess.baseline.param_window_range",
      unitKey: "blocks.preprocess.baseline.param_window_unit",
      effectKey: "blocks.preprocess.baseline.param_window_effect",
    },
  ],
  uses: [
    { modality: "Raman", textKey: "blocks.preprocess.baseline.use_raman" },
    { modality: "IR", textKey: "blocks.preprocess.baseline.use_ir" },
    { modality: "NIR", textKey: "blocks.preprocess.baseline.use_nir" },
  ],
  limits: [
    "blocks.preprocess.baseline.limit_overfit",
    "blocks.preprocess.baseline.limit_negative_peaks",
    "blocks.preprocess.baseline.limit_poly_edges",
    "blocks.preprocess.baseline.limit_lambda_scale",
  ],
  refs: ["eilers2005asls", "zhang2010airpls", "ryan1988snip", "morhac2008snip"],
};

export default baselineLearn;
