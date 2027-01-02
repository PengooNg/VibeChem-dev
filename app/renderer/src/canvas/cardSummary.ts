// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/cardSummary.ts — compact scientific parameter notation rendered below
// (or above, when tuning pills are present) a block card (`BlockWidget` / `PillNodeShell`).
import type { TFunction } from "i18next";

import { comparisonOf } from "@/drawer/compareModels";
import { isVisible, type ParamSpec, resolvedValues } from "@/inspector/schema";
import { type PipelineNode, WHEN_KEY, whenKey, whenMapOf } from "@/state/pipeline";

const SUPERSCRIPTS: Readonly<Record<string, string>> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "-": "⁻",
  "+": "",
};

const toSup = (exp: number): string =>
  String(exp)
    .split("")
    .map((ch) => SUPERSCRIPTS[ch] ?? ch)
    .join("");

const short = (value: number): string => String(Number(value.toPrecision(3)));

/** Formats a number concisely, using scientific superscripts (e.g. `10⁶`, `10⁻³`) for extreme scales. */
export function formatSci(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 1e4 || abs <= 1e-3) {
    const exp = Math.floor(Math.log10(abs));
    const mantissa = Number((value / 10 ** exp).toPrecision(2));
    if (mantissa === 1) return `10${toSup(exp)}`;
    if (mantissa === -1) return `-10${toSup(exp)}`;
    return `${String(mantissa)}×10${toSup(exp)}`;
  }
  return short(value);
}

/** A setting of the text: its parameter, how it reads (`{}` is the value), and when it is left out. */
type Item = readonly [param: string, form: string, only?: "changed"];

const LAMBDA: Item = ["lam", "λ={}"];
const WINDOW: Item = ["window", "w={}"];
const PENALTY: Item = ["alpha", "α={}"];
/** The level of a test: everybody knows 0.05. */
const LEVEL: Item = ["alpha", "α={}", "changed"];
const LV: Item = ["n_components", "{} LV"];
const PC: Item = ["n_components", "{} PC"];
const FOLDS: Item = ["k", "{}-fold"];
const TARGET: Item = ["target", "{}", "changed"];
const RULE: Item = ["lv_rule", "{}", "changed"];
const TEST_SHARE = "Test {}";
const SIZE: readonly Item[] = [
  ["test_fraction", TEST_SHARE],
  ["n_test", TEST_SHARE],
];
const TEST_OF: readonly Item[] = [["test", "{}"], ["column", "{}"], ["group_column", "{}"], LEVEL];
const PRESET: Item = ["preset", "{}", "changed"];
const VALUES: readonly Item[] = [PRESET, ["value", "{}"], ["group_by", "{}"]];
const XY: readonly Item[] = [PRESET, ["x", "x={}"], ["y", "y={}"]];

/**
 * What the card of each block says, in the symbols of the field. A block without a row says nothing:
 * it has no setting, or only ones that hardly anybody changes.
 */
const NOTATION: Readonly<Partial<Record<string, readonly Item[]>>> = {
  "data.average": [["method", "{}", "changed"]],
  "data.impute": [
    ["action", "{}", "changed"],
    ["strategy", "{}"],
    ["fill_value", "= {}"],
  ],
  "data.interpolate": [
    ["kind", "{}", "changed"],
    ["n_points", "n={}"],
  ],
  "data.select": [
    ["column_mode", "{}", "changed"],
    ["column_ranges", "{}"],
    ["filter_column", "{}"],
  ],
  "data.transform_columns": [
    ["method", "{}"],
    ["exponent", "n={}"],
    ["columns", "{}"],
  ],
  "explore.correlation": [["method", "{}", "changed"]],
  "explore.hierarchical": [
    ["linkage", "{}"],
    ["n_clusters", "k={}"],
    ["height", "h={}"],
  ],
  "explore.integrate": [["ranges", "{}"]],
  "explore.kmeans": [["n_clusters", "k={}"]],
  "explore.pca": [PC],
  "explore.snr": [["output", "{}", "changed"]],
  "model.elastic_net": [PENALTY, ["l1_ratio", "L1={}"]],
  "model.knn": [
    ["n_neighbors", "k={}"],
    ["weights", "{}", "changed"],
    ["metric", "{}", "changed"],
  ],
  "model.lasso": [PENALTY],
  "model.pca_lda": [PC],
  "model.pcr": [PC],
  "model.pls": [LV],
  "model.plsda": [LV],
  "model.qda": [["reg_param", "reg={}", "changed"]],
  "model.ridge": [PENALTY],
  "model.simca": [PC, LEVEL],
  "plot.bar": VALUES,
  "plot.box": VALUES,
  "plot.distribution": [...VALUES, ["bins", "n={}"]],
  "plot.heatmap": [["content", "{}", "changed"]],
  "plot.line": XY,
  "plot.linear_projection": [
    ["x_component", "x=PC{}", "changed"],
    ["y_component", "y=PC{}", "changed"],
  ],
  "plot.scatter": XY,
  "plot.spectra": [
    ["show", "{}", "changed"],
    ["color_by", "{}"],
    ["x_range", "{}"],
  ],
  "plot.spectral_map": [["ranges", "{}"]],
  "plot.violin": VALUES,
  "preprocess.autoscale": [TARGET],
  "preprocess.baseline": [["method", "{}"], ["poly_order", "p={}"], LAMBDA, ["p", "p={}"], WINDOW],
  "preprocess.convert": [["conversion", "{}"]],
  "preprocess.cut": [["ranges", "{}"]],
  "preprocess.despike": [
    ["method", "{}"],
    ["threshold", "z={}"],
    ["width", "w={}"],
  ],
  "preprocess.detrend": [["degree", "p={}"]],
  "preprocess.emsc": [["order", "p={}"]],
  "preprocess.mean_centre": [TARGET],
  "preprocess.normalise": [
    ["method", "{}"],
    ["attribute", "{}"],
  ],
  "preprocess.pareto": [TARGET],
  "preprocess.pca_denoise": [PC],
  "preprocess.range_scale": [TARGET],
  "preprocess.savgol": [WINDOW, ["polyorder", "p={}"], ["deriv", "d={}", "changed"]],
  "preprocess.scale": [
    ["method", "{}"],
    TARGET,
    ["scale", "×{}", "changed"],
    ["offset", "+{}", "changed"],
  ],
  "preprocess.shift_scale": [
    ["scale", "×{}", "changed"],
    ["offset", "+{}", "changed"],
  ],
  "preprocess.smooth": [["method", "{}"], ["sigma", "σ={}"], WINDOW],
  "select.cars": [["n_runs", "N={}"]],
  "select.ipls": [["n_intervals", "k={}"]],
  "select.jackknife": [["t_threshold", "t ≥ {}"]],
  "select.selectivity_ratio": [PENALTY, ["threshold", "SR ≥ {}"]],
  "select.spa": [["max_variables", "n ≤ {}"]],
  "select.vip": [["threshold", "VIP ≥ {}"]],
  "split.by_column": [["column", "{}"]],
  "split.by_group": [["group_column", "{}"], ...SIZE],
  "split.duplex": SIZE,
  "split.kennard_stone": SIZE,
  "split.random": SIZE,
  "split.spxy": SIZE,
  "stats.correlation": [["method", "{}", "changed"], LEVEL],
  "stats.describe": [
    ["column", "{}"],
    ["group_column", "{}"],
  ],
  "stats.anova": TEST_OF,
  "stats.group_tests": TEST_OF,
  "stats.normality": TEST_OF,
  "stats.rank_tests": TEST_OF,
  "stats.ttest": TEST_OF,
  "validate.compare": [LEVEL],
  "validate.contiguous_blocks": [FOLDS],
  "validate.cv": [RULE],
  "validate.grid_search": [RULE],
  "validate.group_kfold": [FOLDS, ["group_column", "{}"]],
  "validate.iso12099": [LEVEL],
  "validate.kfold": [FOLDS],
  "validate.monte_carlo": [["n_splits", "{}×"], ...SIZE],
  "validate.nested_cv": [RULE],
  "validate.permutation": [["n_permutations", "n={}"]],
  "validate.repeated_kfold": [["repeats", "{}×"], FOLDS],
  "validate.validation": [RULE],
  "validate.venetian_blinds": [FOLDS],
};

/** Whether the text of a block needs its settings, which are read from the engine once per kind of block. */
export const readsSettings = ({ blockId, tryParams }: PipelineNode["data"]): boolean =>
  blockId in NOTATION || tryParams != null;

/** Choices with a sign of their own; "" where the next setting says it. The others go by their name. */
const SIGNS: Readonly<Partial<Record<string, string>>> = {
  "column_mode.include": "",
  "strategy.constant": "",
  "method.log10": "log₁₀",
  "method.ln": "ln",
  "method.sqrt": "√x",
  "method.power": "xⁿ",
  "method.inverse": "1/x",
  "conversion.transmittance_to_absorbance": "T → A",
  "conversion.absorbance_to_transmittance": "A → T",
  "conversion.reflectance_to_log_inverse": "R → log(1/R)",
  "conversion.reflectance_to_kubelka_munk": "R → K–M",
  "method.vector": "L2",
  "method.min_max": "0–1",
  "method.attribute": "",
  "method.whitaker_hayes": "Whitaker–Hayes",
  "method.coca_lopez": "Coca-López",
  "method.shift_scale": "",
  "target.y": "Y",
  "lv_rule.one_se": "1 SE",
};

/** Settings shown at most. */
const MOST = 3;
/** A longer name of a choice takes more room than it is worth: the panel has it. */
const LONGEST_CHOICE = 24;
/** Where the choices that are tried do not fit in so many characters, they are counted. */
const MAX_LINE = 34;

type NodeData = PipelineNode["data"];
type Specs = readonly ParamSpec[];

/** The name of a choice as the panel has it, without the explanation in brackets. */
export function choiceText(blockId: string, param: string, value: unknown, t: TFunction): string {
  const id = String(value);
  const name = t(`blocks.${blockId}.params.${param}.options.${id}`, { defaultValue: id });
  return SIGNS[`${param}.${id}`] ?? name.replace(/\s*[(（].*$/, "");
}

/**
 * The settings a block tries values of, with those that are only tried inside a method: of every
 * method, or with `params` of the one that is set there.
 */
export function triedParams(
  tried: NodeData["tryParams"],
  params?: Readonly<Record<string, unknown>>,
): string[] {
  const branches = Object.entries(whenMapOf(tried)).flatMap(([id, all]) =>
    Object.entries(all).flatMap(([value, branch]) =>
      params === undefined || whenKey(params[id]) === value ? [branch] : [],
    ),
  );
  const own = Object.keys(tried ?? {}).filter((param) => param !== WHEN_KEY);
  return [...new Set([...own, ...branches.flatMap((branch) => Object.keys(branch))])];
}

/** "900–1700" and how many more; "" for the whole axis. */
function rangesText(ranges: readonly (readonly [number, number])[]): string {
  const [first, ...more] = ranges.filter(([from, to]) => from > -1e9 || to < 1e9);
  if (first === undefined) return "";
  const text = `${short(first[0])}–${short(first[1])}`;
  return more.length === 0 ? text : `${text} +${String(more.length)}`;
}

/** A value, or what is tried instead of it: "0.01", "5–25", "Ward / Single"; "" when it says nothing. */
function valueText(blockId: string, spec: ParamSpec, value: unknown, tried: unknown, t: TFunction) {
  const param = spec.param_id;
  const number = (x: number) => (param === "test_fraction" ? `${short(x * 100)}%` : formatSci(x));
  const { from, to } = (tried ?? {}) as { from?: number; to?: number };
  const list: readonly unknown[] = Array.isArray(tried)
    ? tried
    : [from, to].filter(Number.isFinite);
  const all = list.length === 0 ? [value] : list;
  if (spec.type === "int" || spec.type === "float") {
    const numbers = all.filter((x) => typeof x === "number");
    const ends = [Math.min(...numbers), Math.max(...numbers)].map(number);
    return [...new Set(ends)].join("–");
  }
  if (spec.type === "enum") return all.map((x) => choiceText(blockId, param, x, t)).join(" / ");
  if (spec.type === "wavelength_ranges") return rangesText(value as [number, number][]);
  if (spec.type !== "string") return "";
  const [first = "", ...more] = String(value).split(",");
  return more.length === 0 ? first.trim() : `${first.trim()} +${String(more.length)}`;
}

/** A setting without its value: "λ", "LV". */
const symbolOf = (form: string) => form.replace(/\s*[=≤≥]?\s*\{\}\s*/, "");

/** The settings of a block that its text may hold: those of its row, then others that are tried. */
function itemsOf({ blockId, tryParams }: NodeData, specs: Specs, t: TFunction): readonly Item[] {
  const row = NOTATION[blockId] ?? [];
  const tried = new Set(triedParams(tryParams));
  const others = specs
    .filter(({ param_id: id }) => tried.has(id) && !row.some(([param]) => param === id))
    .map(({ param_id: id }): Item => {
      const name = t(`blocks.${blockId}.params.${id}`, { defaultValue: id });
      return [id, `${name}={}`];
    });
  return [...row, ...others];
}

/**
 * What a setting such as the method tries, with the settings that are tuned inside each choice:
 * "AsLS (λ, p), airPLS (λ)", or "4 choices (λ, p)" where that takes more than `most` characters.
 */
export function choicesTried(
  data: NodeData,
  param: string,
  specs: Specs,
  t: TFunction,
  most = MAX_LINE,
): string {
  const { blockId, tryParams } = data;
  const raw = tryParams?.[param];
  const values = resolvedValues(specs, data.params);
  const items = itemsOf(data, specs, t).filter(([id]) => id !== param);
  const inside = (symbols: readonly string[]) =>
    symbols.length === 0 ? "" : ` (${[...new Set(symbols)].join(", ")})`;
  const choices = (Array.isArray(raw) ? (raw as unknown[]) : []).map((value) => {
    const tried = { ...tryParams, ...whenMapOf(tryParams)[param]?.[whenKey(value)] };
    const at = { ...values, [param]: value };
    const symbols = items.flatMap(([id, form]) => {
      const spec = specs.find((p) => p.param_id === id);
      return id in tried && spec !== undefined && isVisible(spec, at, specs)
        ? [symbolOf(form)]
        : [];
    });
    return { name: choiceText(blockId, param, value, t) || String(value), symbols };
  });
  const text = choices.map(({ name, symbols }) => name + inside(symbols)).join(", ");
  if (text.length <= most) return text;
  const count = t("canvas.pill.choices", {
    count: choices.length,
    defaultValue_one: "{{count, number}} choice",
    defaultValue_other: "{{count, number}} choices",
  });
  return count + inside(choices.flatMap(({ symbols }) => symbols));
}

/**
 * The settings of a block as short notation: "AsLS · λ=10⁶, p=0.01". A setting that is tuned shows
 * what it tries. `specs` are the block's settings, which hold the defaults; "" until they are read.
 */
export function settingsText(data: NodeData, t: TFunction, specs: Specs | undefined): string {
  if (specs === undefined) return "";
  const { blockId } = data;
  const values = resolvedValues(specs, data.params);
  const tried: Readonly<Record<string, unknown>> = data.tryParams ?? {};
  const when = whenMapOf(data.tryParams);
  const isTried = (id: string) => id in tried && id !== WHEN_KEY;
  // Of several methods, the settings of one would be as good as wrong.
  const method = specs.find(
    ({ param_id: id, type }) => type === "enum" && Array.isArray(tried[id]) && id in when,
  );
  const several =
    method ??
    specs.find(
      ({ param_id: id, type }) =>
        type === "enum" && isTried(id) && specs.some((p) => p.visible_if?.param_id === id),
    );
  if (several !== undefined) return choicesTried(data, several.param_id, specs, t);

  // Values that are only tried with the choice that is set now.
  const scoped = Object.assign(
    {},
    ...Object.entries(when).map(([id, branches]) => branches[whenKey(values[id])]),
  ) as Record<string, unknown>;
  const shown = itemsOf(data, specs, t).flatMap(([id, form, only]) => {
    const spec = specs.find((p) => p.param_id === id);
    if (spec === undefined || !isVisible(spec, values, specs)) return [];
    const tuned = isTried(id) ? tried[id] : scoped[id];
    if (only === "changed" && tuned === undefined && values[id] === spec.default) return [];
    const value = valueText(blockId, spec, values[id], tuned, t);
    const isNumber = spec.type === "int" || spec.type === "float";
    if (value === "" || (spec.type === "enum" && value.length > LONGEST_CHOICE)) return [];
    const most = values["n_components_mode"] === "search_max" && id === "n_components" ? "≤ " : "";
    const text =
      form === FOLDS[1]
        ? t("canvas.pill.kfold", { k: value, defaultValue: "{{k, number}}-fold" })
        : form === TEST_SHARE
          ? t("canvas.pill.test_share", { share: value, defaultValue: "Test {{share}}" })
          : form.replace("{}", most + value).replace("+-", "−");
    return [{ text, isNumber, tuned: tuned !== undefined }];
  });
  // What is tuned comes before what is fixed when not all of it fits.
  const first = [...shown].sort((a, b) => Number(b.tuned) - Number(a.tuned)).slice(0, MOST);
  return shown
    .filter((item) => first.includes(item))
    .reduce((line, { text, isNumber }, i, all) => {
      if (i === 0) return text;
      const gap = line.endsWith("×") ? " " : isNumber && all[i - 1]?.isNumber ? ", " : " · ";
      return line + gap + text;
    }, "");
}

/**
 * The main number in a stored Results summary; "" when it has none. The first test gives it, and
 * `kind` is that test's; what it lacks is taken from the others.
 */
export function metricText(summary: object | undefined, t: TFunction): string {
  const models = comparisonOf(summary) ?? [];
  const best = models.find((m) => m.is_best) ?? models[0];
  const {
    kind,
    metrics = {},
    permutation,
  } = (summary ?? {}) as {
    kind?: string;
    metrics?: Record<string, unknown>;
    permutation?: { p_value?: unknown } | null;
  };
  const accuracy = t("canvas.pill.accuracy", { defaultValue: "accuracy" });
  const { accuracy_p: testAccuracy } = (best ?? {}) as { accuracy_p?: unknown };
  const folds = [
    ["RMSECV", best?.rmsecv ?? metrics["rmsecv"]],
    [accuracy, best?.accuracy ?? metrics["accuracy_cv"]],
  ] as const;
  const testSet = [
    ["RMSEP", best?.rmsep ?? metrics["rmsep"]],
    [accuracy, testAccuracy ?? metrics["accuracy_p"]],
  ] as const;
  const shuffled = [
    [
      t("canvas.pill.p_value", { defaultValue: "p-value" }),
      best?.perm_p ?? permutation?.p_value ?? metrics["p_value"],
    ],
  ] as const;
  const rows =
    kind === "test_set"
      ? [...testSet, ...folds]
      : kind === "permutation"
        ? [...shuffled, ...folds, ...testSet]
        : [...folds, ...testSet];
  for (const [name, value] of rows) {
    if (typeof value === "number" && Number.isFinite(value)) return `${name} ${short(value)}`;
  }
  return "";
}
