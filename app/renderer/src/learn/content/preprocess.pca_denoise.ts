// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.pca_denoise.ts — PCA denoising Learn content (TASKS.md T6.18a).
// Matches packages/core/src/vibechem_core/blocks/preprocess/pca_denoise.py and PCADenoise.references.
import type { LearnContent } from "../types";

const pcaDenoiseLearn: LearnContent = {
  blockId: "preprocess.pca_denoise",
  intro: {
    summaryKey: "blocks.preprocess.pca_denoise.summary",
    overviewKey: "blocks.preprocess.pca_denoise.overview",
    intuitionKey: "blocks.preprocess.pca_denoise.intuition",
    popoverUseKey: "blocks.preprocess.pca_denoise.popover_use",
  },
  math: [
    {
      tex: String.raw`\tilde{x}_i = \bar{x} + (x_i - \bar{x})\, V_A V_A^{\top}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`\tilde{x}_i`,
          meaningKey: "blocks.preprocess.pca_denoise.sym.x_tilde",
        },
        { symbol: String.raw`x_i`, meaningKey: "blocks.preprocess.pca_denoise.sym.x_i" },
        { symbol: String.raw`\bar{x}`, meaningKey: "blocks.preprocess.pca_denoise.sym.x_bar" },
        { symbol: String.raw`V_A`, meaningKey: "blocks.preprocess.pca_denoise.sym.V_A" },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.preprocess.pca_denoise.params.n_components",
      defaultText: "5",
      rangeKey: "blocks.preprocess.pca_denoise.param_n_components_range",
      effectKey: "blocks.preprocess.pca_denoise.param_n_components_effect",
    },
  ],
  uses: [
    { modality: "Raman", textKey: "blocks.preprocess.pca_denoise.use_raman" },
    { modality: "IR", textKey: "blocks.preprocess.pca_denoise.use_ir" },
    { modality: "NIR", textKey: "blocks.preprocess.pca_denoise.use_nir" },
  ],
  limits: [
    "blocks.preprocess.pca_denoise.limit_minor_signal",
    "blocks.preprocess.pca_denoise.limit_fitted",
    "blocks.preprocess.pca_denoise.limit_outliers",
  ],
  refs: ["pedregosa2011sklearn"],
};

export default pcaDenoiseLearn;
