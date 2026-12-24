// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/data.select.ts — Select / exclude rows and columns Learn content (TASKS.md T6.18a).
// Matches docs/METHODS.md#select and Select.references.
import type { LearnContent } from "../types";

const selectLearn: LearnContent = {
  blockId: "data.select",
  intro: {
    summaryKey: "blocks.data.select.summary",
    overviewKey: "blocks.data.select.overview",
    popoverUseKey: "blocks.data.select.popover_use",
  },
  math: [
    {
      tex: String.raw`I_{\mathrm{keep}} = \{i : (s_i \in L) \leftrightarrow (\mathrm{row\_mode} = \mathrm{include})\}, \qquad J_{\mathrm{keep}} = \{j : (\exists r,\, a_r \le \lambda_j \le b_r) \leftrightarrow (\mathrm{col\_mode} = \mathrm{include})\}`,
      display: true,
      symbols: [
        { symbol: String.raw`s_i`, meaningKey: "blocks.data.select.sym.s_i" },
        { symbol: String.raw`L`, meaningKey: "blocks.data.select.sym.L" },
        { symbol: String.raw`\lambda_j`, meaningKey: "blocks.data.select.sym.lambda_j" },
        { symbol: String.raw`[a_r, b_r]`, meaningKey: "blocks.data.select.sym.range" },
      ],
    },
  ],
  params: [
    {
      paramId: "row_mode",
      labelKey: "blocks.data.select.params.row_mode",
      defaultText: "include",
      rangeKey: "blocks.data.select.param_row_mode_range",
      effectKey: "blocks.data.select.param_row_mode_effect",
    },
    {
      paramId: "row_sample_ids",
      labelKey: "blocks.data.select.params.row_sample_ids",
      defaultText: '""',
      effectKey: "blocks.data.select.param_row_sample_ids_effect",
    },
    {
      paramId: "filter_column",
      labelKey: "blocks.data.select.params.filter_column",
      defaultText: '""',
      effectKey: "blocks.data.select.param_filter_column_effect",
    },
    {
      paramId: "filter_values",
      labelKey: "blocks.data.select.params.filter_values",
      defaultText: '""',
      effectKey: "blocks.data.select.param_filter_values_effect",
    },
    {
      paramId: "drop_missing_y",
      labelKey: "blocks.data.select.params.drop_missing_y",
      defaultText: "false",
      effectKey: "blocks.data.select.param_drop_missing_y_effect",
    },
    {
      paramId: "column_mode",
      labelKey: "blocks.data.select.params.column_mode",
      defaultText: "all",
      rangeKey: "blocks.data.select.param_column_mode_range",
      effectKey: "blocks.data.select.param_column_mode_effect",
    },
    {
      paramId: "column_ranges",
      labelKey: "blocks.data.select.params.column_ranges",
      defaultText: "[[-1e9, 1e9]]",
      effectKey: "blocks.data.select.param_column_ranges_effect",
    },
    {
      paramId: "reason",
      labelKey: "blocks.data.select.params.reason",
      defaultText: '""',
      effectKey: "blocks.data.select.param_reason_effect",
    },
  ],
  limits: [
    "blocks.data.select.limit_empty",
    "blocks.data.select.limit_unknown_id",
    "blocks.data.select.limit_comma",
  ],
  refs: [],
};

export default selectLearn;
