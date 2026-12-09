// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.savgol.ts — Savitzky-Golay Learn pilot (TASKS.md T4.10c).
// Matches docs/METHODS.md#savgol and SavitzkyGolay.references.
import type { LearnContent } from "../types";

const savgolLearn: LearnContent = {
  blockId: "preprocess.savgol",
  intro: {
    summaryKey: "blocks.preprocess.savgol.summary",
    overviewKey: "blocks.preprocess.savgol.overview",
    intuitionKey: "blocks.preprocess.savgol.intuition",
    popoverUseKey: "blocks.preprocess.savgol.popover_use",
  },
  math: [
    {
      tex: String.raw`\hat{x}_{i,j}^{(d)} = \frac{d!}{\Delta\lambda^{d}} \sum_{k=-m}^{m} c_k^{(w, P, d)} x_{i, j+k}, \quad m = \frac{w - 1}{2}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\hat{x}_{i,j}^{(d)}`,
          meaningKey: "blocks.preprocess.savgol.sym.x_hat",
        },
        { symbol: String.raw`x_{i, j+k}`, meaningKey: "blocks.preprocess.savgol.sym.x_ijk" },
        { symbol: String.raw`w`, meaningKey: "blocks.preprocess.savgol.sym.w" },
        { symbol: String.raw`m`, meaningKey: "blocks.preprocess.savgol.sym.m" },
        { symbol: String.raw`P`, meaningKey: "blocks.preprocess.savgol.sym.P" },
        { symbol: String.raw`d`, meaningKey: "blocks.preprocess.savgol.sym.d" },
        { symbol: String.raw`c_k^{(w, P, d)}`, meaningKey: "blocks.preprocess.savgol.sym.c_k" },
        {
          symbol: String.raw`\Delta\lambda`,
          meaningKey: "blocks.preprocess.savgol.sym.delta_lambda",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "window",
      labelKey: "blocks.preprocess.savgol.params.window",
      defaultText: "11",
      rangeKey: "blocks.preprocess.savgol.param_window_range",
      unitKey: "blocks.preprocess.savgol.param_window_unit",
      effectKey: "blocks.preprocess.savgol.param_window_effect",
    },
    {
      paramId: "polyorder",
      labelKey: "blocks.preprocess.savgol.params.polyorder",
      defaultText: "2",
      rangeKey: "blocks.preprocess.savgol.param_polyorder_range",
      effectKey: "blocks.preprocess.savgol.param_polyorder_effect",
    },
    {
      paramId: "deriv",
      labelKey: "blocks.preprocess.savgol.params.deriv",
      defaultText: "0",
      rangeKey: "blocks.preprocess.savgol.param_deriv_range",
      effectKey: "blocks.preprocess.savgol.param_deriv_effect",
    },
    {
      paramId: "mode",
      labelKey: "blocks.preprocess.savgol.params.mode",
      defaultText: "interp",
      rangeKey: "blocks.preprocess.savgol.param_mode_range",
      effectKey: "blocks.preprocess.savgol.param_mode_effect",
    },
  ],
  uses: [
    {
      modality: "NIR",
      textKey: "blocks.preprocess.savgol.use_nir",
    },
    {
      modality: "IR",
      textKey: "blocks.preprocess.savgol.use_ir",
    },
    {
      modality: "Raman",
      textKey: "blocks.preprocess.savgol.use_raman",
    },
  ],
  limits: [
    "blocks.preprocess.savgol.limit_broadening",
    "blocks.preprocess.savgol.limit_noise",
    "blocks.preprocess.savgol.limit_spacing",
    "blocks.preprocess.savgol.limit_edges",
  ],
  refs: ["savitzky1964", "steinier1972"],
};

export default savgolLearn;
