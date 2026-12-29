// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/columns.ts — readable names for the columns and words the blocks write into
// their tables (docs/METHODS.md). A name that is not listed is the user's own and stays as it is.
import type { TFunction } from "i18next";

import type { TableCell } from "./types";

/** The columns every table of samples has. */
const SAMPLE = new Set(["sample_id", "row_index", "group_id"]);
/** The columns of the statistics, clustering, PCA and fold tables. */
const RESULT = new Set([
  ...["x_name", "y_name", "test", "method", "group", "group_a", "group_b", "source", "part"],
  ...["n", "n_a", "n_b", "n_total", "n_samples", "n_groups", "n_pairs", "count", "df", "ss", "ms"],
  ...["statistic", "t_statistic", "f_value", "p_value", "reject_h0", "estimate", "null_value"],
  ...["se", "std", "mean", "median", "min", "max", "q25", "q75", "iqr", "skewness", "kurtosis"],
  ...["ci_low", "ci_high", "model_a", "model_b", "rmse_a", "rmse_b", "delta_rmse"],
  ...["mean_sq_err_diff", "voet_p_value", "voet_p_adj", "reject_voet", "ttest_stat"],
  ...["ttest_p_value", "ttest_p_adj", "wilcoxon_stat", "wilcoxon_p_value", "wilcoxon_p_adj"],
  ...["cluster", "leaf_order", "distance", "t2", "q", "leverage", "fold", "repeat"],
]);
/** Columns that hold a word of a fixed list. */
const WORDS = new Set(["test", "method", "source", "part"]);
/** Engine-made columns with a prefix: PCA/PLS components, loadings, coefficients and predictions. */
const MADE = /^(pc|lv|loading|coef|y_true|y_pred)_(.+)$/;
/** Band integration columns (`explore/integrate.py`): `<method>_<lo>[_<hi>][_<duplicate>]`. */
const INTEGRATE =
  /^(area_baseline_abs|area_separate_baseline|area_baseline|area_zero|peak_height_baseline|peak_height_zero|peak_position_baseline|peak_position_zero|value_at)_(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?:_(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?))?(?:_(\d+))?$/i;
/** Short diagnostic names the engine writes into model and score tables. */
const SHORT: Readonly<Record<string, string>> = {
  lv: "LV",
  vip: "VIP",
  rmsecv: "RMSECV",
  dmodx: "DModX",
};
/** Per-class SIMCA diagnostics (`model/simca.py`): `t2_<class>`, `q_<class>`. */
const DISTANCE = /^(t2|q)_(.+)$/;

function integrateLabel(match: RegExpExecArray, t: TFunction): string {
  const [, method = "", loText = "", hiText, dup] = match;
  const label = t(`blocks.explore.integrate.params.method.options.${method}`, {
    defaultValue: method,
  });
  const lo = Number(loText);
  const hi = hiText === undefined ? undefined : Number(hiText);
  // `(-1e9, 1e9)` is the default whole-spectrum band of `explore.integrate`.
  const whole = hi !== undefined && lo <= -1e8 && hi >= 1e8;
  const clean = (text: string) => text.replace("-", "−");
  const range = whole
    ? ""
    : hiText === undefined
      ? clean(loText)
      : `${clean(loText)}–${clean(hiText)}`;
  const detail = [range, dup].filter(Boolean).join(", ");
  return detail === "" ? label : `${label} (${detail})`;
}

/** The header of a column; `result`: the table is a block's result, not the user's data. */
export function columnLabel(name: string, result: boolean, t: TFunction): string {
  if (SAMPLE.has(name) || (result && RESULT.has(name))) {
    return t(`viewers.column.${name}`, { defaultValue: name });
  }
  if (name === "class_true") return t("plots.diagnostics.y_true_class", { defaultValue: name });
  if (name === "class_pred")
    return t("plots.diagnostics.x_predicted_class", { defaultValue: name });
  if (name === "axis") return t("panel.column.position", { defaultValue: name });
  const made = MADE.exec(name);
  if (made?.[1] !== undefined) {
    return t(`panel.column.made.${made[1]}`, { name: made[2] });
  }
  const band = INTEGRATE.exec(name);
  if (band !== null) return integrateLabel(band, t);
  if (result) {
    const short = SHORT[name];
    if (short !== undefined) return short;
    const distance = DISTANCE.exec(name);
    if (distance?.[1] !== undefined) {
      return `${distance[1] === "t2" ? "T²" : "Q"} (${distance[2]})`;
    }
    if (name.startsWith("r_") && name.length > 2) {
      return `${t("plots.exploration.correlation_axis")}: ${name.slice(2)}`;
    }
  }
  return name;
}

/** Axis or legend label for a column name in a plot block (includes T², Q and leverage). */
export function plotColumnLabel(name: string, t: TFunction): string {
  if (name === "t2" || name === "q" || name === "leverage" || name === "dmodx") {
    return columnLabel(name, true, t);
  }
  return columnLabel(name, false, t);
}

/** A cell of that column in words: a test by its name, a model by its number, yes or no. */
export function cellLabel(name: string, cell: TableCell, t: TFunction): TableCell {
  if (typeof cell === "boolean") return t(cell ? "viewers.value.yes" : "viewers.value.no");
  if (typeof cell !== "string") return cell;
  if (WORDS.has(name)) return t(`viewers.value.${cell}`, { defaultValue: cell });
  const model = name.startsWith("model_") ? /^model_(\d+)$/.exec(cell) : null;
  return model === null ? cell : t("viewers.value.model", { number: Number(model[1]) });
}
