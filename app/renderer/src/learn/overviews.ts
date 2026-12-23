// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/overviews.ts — docs families and their "which one should I use?" pages
// (plan_phase7.md §11.1). Their EN/JA/VI text is `overviews.i18n.json`, loaded into the `learn`
// namespace with the rest of the Learn text.

/** Block id prefixes in the order of the docs index. */
export const FAMILIES = [
  ["data", "Data"],
  ["preprocess", "Preprocessing"],
  ["explore", "Exploration"],
  ["split", "Splits"],
  ["validate", "Validation"],
  ["select", "Variable selection"],
  ["model", "Models"],
  ["stats", "Statistics"],
  ["plot", "Plots"],
] as const;

export interface OverviewOption {
  /** Text key under `overviews.<id>.text`. */
  readonly key: string;
  /** The page this option links to. */
  readonly blockId?: string;
  /** `common` key of the option's name; the block's title when absent. */
  readonly labelKey?: string;
}

export interface Overview {
  readonly id: string;
  /** Family of the index that shows the link; null for the pages above the families. */
  readonly family: string | null;
  readonly options: readonly OverviewOption[];
}

const block = (blockId: string): OverviewOption => ({ key: blockId.split(".")[1] ?? "", blockId });
const step = (key: string, labelKey: string): OverviewOption => ({ key, labelKey });
const baseline = (method: string): OverviewOption => ({
  key: method,
  blockId: "preprocess.baseline",
  labelKey: `blocks.preprocess.baseline.params.method.options.${method}`,
});

export const OVERVIEWS: readonly Overview[] = [
  {
    id: "getting_started",
    family: null,
    options: [
      step("project", "project.new"),
      step("import", "import.button"),
      step("template", "templates.heading"),
    ],
  },
  {
    id: "preprocessing",
    family: "preprocess",
    options: [
      block("preprocess.despike"),
      block("preprocess.snv"),
      block("preprocess.msc"),
      block("preprocess.emsc"),
      block("preprocess.savgol"),
      block("preprocess.baseline"),
      block("preprocess.mean_centre"),
      block("preprocess.autoscale"),
    ],
  },
  {
    id: "baseline",
    family: "preprocess",
    options: [
      baseline("polynomial"),
      baseline("als"),
      baseline("airpls"),
      baseline("snip"),
      baseline("rubberband"),
      baseline("linear"),
      block("preprocess.detrend"),
      block("preprocess.savgol"),
    ],
  },
  {
    id: "splits",
    family: "split",
    options: [
      block("split.random"),
      block("split.by_group"),
      block("split.by_column"),
      block("split.kennard_stone"),
      block("split.spxy"),
      block("split.duplex"),
    ],
  },
  {
    id: "validation",
    family: "validate",
    options: [
      block("validate.kfold"),
      block("validate.group_kfold"),
      block("validate.venetian_blinds"),
      block("validate.contiguous_blocks"),
      block("validate.loo"),
      block("validate.repeated_kfold"),
      block("validate.nested_cv"),
      block("validate.test_set"),
      block("validate.permutation"),
    ],
  },
  {
    id: "variable_selection",
    family: "select",
    options: [
      block("select.vip"),
      block("select.selectivity_ratio"),
      block("select.jackknife"),
      block("select.ipls"),
      block("select.spa"),
      block("select.cars"),
    ],
  },
  {
    id: "regression",
    family: "model",
    options: [
      block("model.pls"),
      block("model.pcr"),
      block("model.ridge"),
      block("model.lasso"),
      block("model.elastic_net"),
      block("model.mlr"),
    ],
  },
  {
    id: "classification",
    family: "model",
    options: [
      block("model.plsda"),
      block("model.pca_lda"),
      block("model.lda"),
      block("model.qda"),
      block("model.knn"),
      block("model.simca"),
    ],
  },
];

/** Every `learn` key of an overview page. */
export function overviewKeys({ id, options }: Overview): string[] {
  const base = `overviews.${id}`;
  return [
    `${base}.title`,
    `${base}.intro`,
    ...options.map((o) => `${base}.text.${o.key}`),
    `${base}.rule`,
  ];
}
