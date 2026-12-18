// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/preprocess.shift_scale.ts — Shift and scale Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#shift-scale and ShiftScale.references.
import type { LearnContent } from "../types";

const shiftScaleLearn: LearnContent = {
  blockId: "preprocess.shift_scale",
  intro: {
    summaryKey: "blocks.preprocess.shift_scale.summary",
    overviewKey: "blocks.preprocess.shift_scale.overview",
    intuitionKey: "blocks.preprocess.shift_scale.intuition",
    popoverUseKey: "blocks.preprocess.shift_scale.popover_use",
  },
  math: [
    {
      tex: String.raw`z_{i,j} = \mathrm{scale} \cdot x_{i,j} + \mathrm{offset}`,
      display: true,
      symbols: [
        { symbol: String.raw`z_{i,j}`, meaningKey: "blocks.preprocess.shift_scale.sym.z_ij" },
        { symbol: String.raw`x_{i,j}`, meaningKey: "blocks.preprocess.shift_scale.sym.x_ij" },
        {
          symbol: String.raw`\mathrm{scale}`,
          meaningKey: "blocks.preprocess.shift_scale.sym.scale",
        },
        {
          symbol: String.raw`\mathrm{offset}`,
          meaningKey: "blocks.preprocess.shift_scale.sym.offset",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "offset",
      labelKey: "blocks.preprocess.shift_scale.params.offset",
      defaultText: "0",
      effectKey: "blocks.preprocess.shift_scale.param_offset_effect",
    },
    {
      paramId: "scale",
      labelKey: "blocks.preprocess.shift_scale.params.scale",
      defaultText: "1",
      effectKey: "blocks.preprocess.shift_scale.param_scale_effect",
    },
  ],
  uses: [
    { modality: "IR", textKey: "blocks.preprocess.shift_scale.use_ir" },
    { modality: "NIR", textKey: "blocks.preprocess.shift_scale.use_nir" },
    { modality: "General", textKey: "blocks.preprocess.shift_scale.use_general" },
  ],
  limits: [
    "blocks.preprocess.shift_scale.limit_unit",
    "blocks.preprocess.shift_scale.limit_zero_scale",
    "blocks.preprocess.shift_scale.limit_not_adaptive",
  ],
  refs: [],
};

export default shiftScaleLearn;
