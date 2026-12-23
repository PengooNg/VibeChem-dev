// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/data.transform_columns.ts — Transform columns Learn content (TASKS.md T7.06).
// Matches docs/METHODS.md#transform-columns and TransformColumns.references.
import type { LearnContent } from "../types";

const transformColumnsLearn: LearnContent = {
  blockId: "data.transform_columns",
  intro: {
    summaryKey: "blocks.data.transform_columns.summary",
    overviewKey: "blocks.data.transform_columns.overview",
    intuitionKey: "blocks.data.transform_columns.intuition",
    popoverUseKey: "blocks.data.transform_columns.popover_use",
  },
  math: [
    {
      tex: String.raw`u = v + \mathrm{offset}, \qquad z = \begin{cases} \log_{10} u & \text{log10} \\ \ln u & \text{ln} \\ \sqrt{u} & \text{sqrt} \\ u^{p} & \text{power} \\ 1 / u & \text{inverse} \end{cases}`,
      display: true,
      symbols: [
        { symbol: String.raw`z`, meaningKey: "blocks.data.transform_columns.sym.z" },
        { symbol: String.raw`v`, meaningKey: "blocks.data.transform_columns.sym.v" },
        { symbol: String.raw`u`, meaningKey: "blocks.data.transform_columns.sym.u" },
        {
          symbol: String.raw`\mathrm{offset}`,
          meaningKey: "blocks.data.transform_columns.sym.offset",
        },
        { symbol: String.raw`p`, meaningKey: "blocks.data.transform_columns.sym.p" },
      ],
    },
  ],
  params: [
    {
      paramId: "target",
      labelKey: "blocks.data.transform_columns.params.target",
      defaultText: "y",
      rangeKey: "blocks.data.transform_columns.param_target_range",
      effectKey: "blocks.data.transform_columns.param_target_effect",
    },
    {
      paramId: "columns",
      labelKey: "blocks.data.transform_columns.params.columns",
      defaultText: '""',
      effectKey: "blocks.data.transform_columns.param_columns_effect",
    },
    {
      paramId: "method",
      labelKey: "blocks.data.transform_columns.params.method",
      defaultText: "log10",
      rangeKey: "blocks.data.transform_columns.param_method_range",
      effectKey: "blocks.data.transform_columns.param_method_effect",
    },
    {
      paramId: "exponent",
      labelKey: "blocks.data.transform_columns.params.exponent",
      defaultText: "2",
      effectKey: "blocks.data.transform_columns.param_exponent_effect",
    },
    {
      paramId: "offset",
      labelKey: "blocks.data.transform_columns.params.offset",
      defaultText: "0",
      effectKey: "blocks.data.transform_columns.param_offset_effect",
    },
    {
      paramId: "overwrite",
      labelKey: "blocks.data.transform_columns.params.overwrite",
      defaultText: "true",
      rangeKey: "blocks.data.transform_columns.param_overwrite_range",
      effectKey: "blocks.data.transform_columns.param_overwrite_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.data.transform_columns.use_nir" },
    { modality: "IR", textKey: "blocks.data.transform_columns.use_ir" },
    { modality: "General", textKey: "blocks.data.transform_columns.use_general" },
  ],
  limits: [
    "blocks.data.transform_columns.limit_domain",
    "blocks.data.transform_columns.limit_units",
    "blocks.data.transform_columns.limit_export",
    "blocks.data.transform_columns.limit_not_needed",
  ],
  refs: [],
};

export default transformColumnsLearn;
