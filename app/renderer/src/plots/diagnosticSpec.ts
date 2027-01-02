// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/diagnosticSpec.ts — pure plot models for the T6.10b diagnostic views.
import type { TFunction } from "i18next";

import type { DecodedTable, Predictions, RocCurves, Schemas } from "@/api/client";

import type { ExplorationChartSpec, ExtraLine } from "./explorationCharts";
import { column, paddedRange, type PlotKind, type XYPoint } from "./explorationData";
import type { HeatmapModel } from "./HeatmapCanvas";
import { distances, type ReadoutData, reading } from "./readout";
import { axisLabel, columnFormatter, defaultInvertX, formatValue, withUnit } from "./units";

export type CvCurveSummary = Schemas["CvCurveSummary"];
export type OuterFoldChoice = Schemas["OuterFoldChoice"];
export type ModelSpectraSummary = Schemas["ModelSpectraSummary"];
export type ConfusionSummary = Schemas["ConfusionSummary"];
export type PermutationSummary = Schemas["PermutationSummary"];
export type SelectionFoldEntry = Schemas["SelectionFoldEntry"];

const number = (value: number, digits = 4): string =>
  formatValue(value, digits).replaceAll("-", "−");
/** Read-outs of one quantity share their decimals, so the text does not jump (U08). */
const numbers = (values: readonly (number | null)[]): ((value: number) => string) => {
  const text = columnFormatter(
    values.map((value) => value ?? Number.NaN),
    4,
  );
  return (value) => text(value).replaceAll("-", "−");
};
/** Folds and latent variables lie on whole numbers, with half a step of air at both ends (F-15). */
const countRange = (values: readonly number[]): [number, number] =>
  values.length === 0 ? [0, 1] : [Math.min(...values) - 0.5, Math.max(...values) + 0.5];
const percent = (value: number): string => `${number(value, 3)} %`;
const title = (kind: PlotKind, t: TFunction): string => t(`plots.exploration.kind.${kind}`);
const measure = (value: string, unit: string | null | undefined): string =>
  unit == null || unit === "" ? value : `${value}\u2009${unit}`;
const finiteOr = (value: number | null | undefined): number | undefined =>
  value != null && Number.isFinite(value) ? value : undefined;

/** The steps of a combination by name; `chain` is the JSON of `chain_label` (validate/grid_search.py). */
function chainSteps(chain: string, t: TFunction): string {
  try {
    const steps = JSON.parse(chain) as { block_id: string }[];
    return steps
      .map(({ block_id: id }) => t(`blocks.${id}.title`, { defaultValue: id }))
      .join(" → ");
  } catch {
    return chain;
  }
}

/** One variable's selection frequency across unique CV folds (`(repeat, fold)` pairs). */
export interface SelectionFrequency {
  axis: number;
  count: number;
  frequency: number;
  folds: number;
}

export function selectionStabilityFrequencies(
  selections: readonly SelectionFoldEntry[],
): SelectionFrequency[] {
  const byFold = new Map<string, Set<number>>();
  for (const entry of selections) {
    const key = `${String(entry.repeat)}:${String(entry.fold)}`;
    let selected = byFold.get(key);
    if (selected === undefined) {
      selected = new Set<number>();
      byFold.set(key, selected);
    }
    for (const value of entry.selected) {
      if (typeof value === "number" && Number.isFinite(value)) selected.add(value);
    }
  }
  const folds = byFold.size;
  const counts = new Map<number, number>();
  for (const selected of byFold.values()) {
    for (const value of selected) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return Array.from(counts, ([axis, count]) => ({
    axis,
    count,
    folds,
    frequency: folds > 0 ? count / folds : 0,
  })).sort((left, right) => left.axis - right.axis);
}

export function cvCurveSpec(
  cvCurve: CvCurveSummary,
  yUnit: string | null | undefined,
  t: TFunction,
): ExplorationChartSpec {
  const xs: number[] = [];
  const ys: number[] = [];
  const seX: number[] = [];
  const seUpper: number[] = [];
  const seLower: number[] = [];
  const rangeY: number[] = [];
  const readouts: ReadoutData[] = [];
  const count = Math.min(cvCurve.lv.length, cvCurve.rmsecv.length);
  const foldSe = cvCurve.rmsecv_fold_se ?? null;
  const text = numbers(cvCurve.rmsecv);
  for (let i = 0; i < count; i++) {
    const lv = cvCurve.lv[i];
    const rmsecv = cvCurve.rmsecv[i];
    if (lv === undefined || !Number.isFinite(lv)) continue;
    if (rmsecv == null || !Number.isFinite(rmsecv)) continue;
    const se = finiteOr(foldSe?.[i]);
    xs.push(lv);
    ys.push(rmsecv);
    rangeY.push(rmsecv);
    if (se !== undefined) {
      seX.push(lv);
      seUpper.push(rmsecv + se);
      seLower.push(rmsecv - se);
      rangeY.push(rmsecv + se, rmsecv - se);
    }
    const chosen = cvCurve.n_lv != null && lv === cvCurve.n_lv;
    readouts.push({
      name: t(chosen ? "plots.readout.lv_chosen" : "plots.readout.lv", { lv: number(lv) }),
      values: [
        ["RMSECV", measure(text(rmsecv), yUnit)],
        ...(se === undefined
          ? []
          : [[t("plots.readout.standard_error"), measure(text(se), yUnit)] as const]),
      ],
    });
  }
  const chosenLv = cvCurve.n_lv ?? null;
  let chosenText: string;
  if (chosenLv === null) {
    chosenText = t("plots.diagnostics.chosen_lv_unknown");
  } else {
    const at = xs.findIndex((lv) => lv === chosenLv);
    const value = at >= 0 ? ys[at] : undefined;
    chosenText =
      value === undefined
        ? t("plots.diagnostics.chosen_lv_only", { nLv: chosenLv })
        : t("plots.diagnostics.chosen_lv_value", { nLv: chosenLv, value: text(value) });
  }
  const x = Float64Array.from(xs);
  const y = Float64Array.from(ys);
  const xRange = countRange(xs);
  const yRange = paddedRange(rangeY, 0.08);
  const extraLines: ExtraLine[] =
    seX.length === 0
      ? []
      : [
          {
            x: Float64Array.from(seX),
            y: Float64Array.from(seUpper),
            colour: "muted",
            dashed: true,
          },
          {
            x: Float64Array.from(seX),
            y: Float64Array.from(seLower),
            colour: "muted",
            dashed: true,
          },
        ];
  return {
    kind: "cv_curve",
    title: title("cv_curve", t),
    xLabel: t("plots.readout.latent_variables"),
    yLabel: withUnit("RMSECV", yUnit),
    summary: t("plots.diagnostics.summary_cv_curve", {
      title: title("cv_curve", t),
      count: xs.length,
      chosen: chosenText,
      yMin: number(yRange[0] ?? 0),
      yMax: number(yRange[1] ?? 1),
    }),
    x,
    y,
    readouts,
    xRange,
    yRange,
    integerX: true,
    markers: "with_line",
    ...(extraLines.length === 0 ? {} : { extraLines }),
  };
}

export function outerFoldSpec(
  outer: readonly OuterFoldChoice[],
  yUnit: string | null | undefined,
  t: TFunction,
): ExplorationChartSpec {
  const xs: number[] = [];
  const ys: number[] = [];
  const readouts: ReadoutData[] = [];
  const text = numbers(outer.map((entry) => entry.inner_rmsecv ?? null));
  const repeated = outer.some((entry) => entry.repeat > 0);
  for (const entry of outer) {
    const inner = entry.inner_rmsecv;
    if (inner == null || !Number.isFinite(inner)) continue;
    if (!Number.isFinite(entry.fold)) continue;
    xs.push(entry.fold + 1);
    ys.push(inner);
    const steps = chainSteps(entry.chain, t);
    readouts.push({
      name: t(repeated ? "plots.readout.fold_repeat" : "plots.readout.fold", {
        fold: entry.fold + 1,
        repeat: entry.repeat + 1,
      }),
      values: [
        [t("plots.readout.inner_rmsecv"), measure(text(inner), yUnit)],
        [t("plots.readout.latent_variables"), String(entry.n_lv)],
        ...(steps === "" ? [] : [[t("plots.readout.steps"), steps] as const]),
      ],
    });
  }
  const choices =
    outer.length === 0
      ? t("plots.diagnostics.none")
      : outer
          .map((entry) =>
            t("plots.diagnostics.outer_choice", {
              fold: entry.fold + 1,
              repeat: entry.repeat + 1,
              nLv: entry.n_lv,
            }),
          )
          .join("; ");
  const x = Float64Array.from(xs);
  const y = Float64Array.from(ys);
  const xRange = countRange(xs);
  const yRange = paddedRange(y, 0.08);
  return {
    kind: "cv_curve",
    title: title("cv_curve", t),
    xLabel: t("plots.diagnostics.x_outer_fold"),
    yLabel: withUnit(t("plots.readout.inner_rmsecv"), yUnit),
    summary: t("plots.diagnostics.summary_outer", {
      title: title("cv_curve", t),
      count: outer.length,
      choices,
      yMin: number(yRange[0] ?? 0),
      yMax: number(yRange[1] ?? 1),
    }),
    x,
    y,
    readouts,
    xRange,
    yRange,
    integerX: true,
    // There is nothing between two folds, so no line joins them.
    markers: "only",
  };
}

export function influenceSpec(
  predictions: Predictions,
  mode: "leverage_residual" | "t2_q",
  colName: string,
  yUnit: string | null | undefined,
  t: TFunction,
): ExplorationChartSpec {
  const points: XYPoint[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  const readouts: ReadoutData[] = [];
  let xLabel: string;
  let yLabel: string;
  let modeLabel: string;

  if (mode === "leverage_residual") {
    const selected = predictions.columns.find((candidate) => candidate.name === colName);
    const fallback = selected ?? predictions.columns[0];
    const residual = fallback?.residual;
    const usesDmodx = residual === undefined;
    const yValues = residual ?? predictions.dmodx ?? new Float64Array(0);
    const xValues = predictions.leverage ?? new Float64Array(0);
    const count = Math.min(xValues.length, yValues.length);
    const columnName = fallback?.name ?? colName;
    xLabel = t("plots.readout.leverage");
    yLabel = usesDmodx ? "DModX" : withUnit(t("plots.validation.residual"), yUnit);
    modeLabel = t("plots.diagnostics.mode_leverage_residual", { column: columnName });
    for (let i = 0; i < count; i++) {
      const x = xValues[i];
      const y = yValues[i];
      if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
        continue;
      }
      const t2 = finiteOr(predictions.t2?.[i]);
      const q = finiteOr(predictions.q?.[i]);
      const sampleId = predictions.sampleIds[i] ?? String(i + 1);
      points.push({
        row: i,
        sampleId,
        x,
        y,
        ...(t2 === undefined ? {} : { t2 }),
        ...(q === undefined ? {} : { q }),
      });
      xs.push(x);
      ys.push(y);
      readouts.push({
        name: sampleId,
        values: [
          [t("plots.readout.leverage"), number(x)],
          usesDmodx
            ? ["DModX", number(y)]
            : [t("plots.validation.residual_short"), measure(number(y), yUnit)],
          ...distances(t2, q),
        ],
      });
    }
  } else {
    const t2Values = predictions.t2 ?? new Float64Array(0);
    const qValues = predictions.q ?? new Float64Array(0);
    const count = Math.min(t2Values.length, qValues.length);
    xLabel = t("plots.diagnostics.x_t2");
    yLabel = t("plots.diagnostics.y_q");
    modeLabel = t("plots.diagnostics.mode_t2_q");
    for (let i = 0; i < count; i++) {
      const x = t2Values[i];
      const y = qValues[i];
      if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
        continue;
      }
      const sampleId = predictions.sampleIds[i] ?? String(i + 1);
      points.push({ row: i, sampleId, x, y, t2: x, q: y });
      xs.push(x);
      ys.push(y);
      readouts.push({ name: sampleId, values: distances(x, y) });
    }
  }

  const xRange = paddedRange(xs, 0.08);
  const yRange = paddedRange(ys, 0.08, mode === "leverage_residual");
  const x = Float64Array.from(xs);
  const y = Float64Array.from(ys);
  return {
    kind: "influence",
    title: title("influence", t),
    xLabel,
    yLabel,
    summary: t("plots.diagnostics.summary_influence", {
      title: title("influence", t),
      mode: modeLabel,
      count: points.length,
      xLabel,
      xMin: number(xRange[0] ?? 0),
      xMax: number(xRange[1] ?? 1),
      yLabel,
      yMin: number(yRange[0] ?? 0),
      yMax: number(yRange[1] ?? 1),
    }),
    x,
    y,
    points,
    readouts,
    xRange,
    yRange,
    ...(mode === "leverage_residual" ? { zero: "y" as const } : {}),
  };
}

export function modelSpectraSpec(
  table: DecodedTable,
  meta: ModelSpectraSummary,
  mode: "coefficients" | "vip" | "loadings",
  seriesName: string,
  t: TFunction,
): ExplorationChartSpec {
  const axisColumn = column(table, "axis");
  const axisValues = axisColumn?.kind === "number" ? axisColumn.values : new Float64Array(0);
  let metricColumn: (typeof table.columns)[number] | undefined;
  let seriesLabel: string;
  if (mode === "coefficients") {
    const plain = seriesName.startsWith("coef_") ? seriesName.slice(5) : seriesName;
    const wanted = plain === "" ? undefined : `coef_${plain}`;
    metricColumn =
      (wanted === undefined ? undefined : column(table, wanted)) ??
      table.columns.find((candidate) => candidate.name.startsWith("coef_"));
    seriesLabel = plain !== "" ? plain : (metricColumn?.name.slice(5) ?? "");
  } else if (mode === "vip") {
    metricColumn = column(table, "vip");
    seriesLabel = t("plots.diagnostics.series_vip");
  } else {
    const plain = seriesName.startsWith("loading_") ? seriesName.slice(8) : seriesName;
    const wanted = plain === "" ? undefined : `loading_${plain}`;
    metricColumn =
      (wanted === undefined ? undefined : column(table, wanted)) ??
      table.columns.find((candidate) => candidate.name.startsWith("loading_"));
    seriesLabel = plain !== "" ? plain : (metricColumn?.name.slice(8) ?? "");
  }
  const metricValues = metricColumn?.kind === "number" ? metricColumn.values : new Float64Array(0);
  const xs: number[] = [];
  const ys: number[] = [];
  const readouts: ReadoutData[] = [];
  const count = Math.min(axisValues.length, metricValues.length);
  const xLabel = axisLabel(meta.axis_unit, t, defaultInvertX(meta.axis_unit));
  const yLabel =
    mode === "coefficients"
      ? t("plots.diagnostics.y_coefficient")
      : mode === "vip"
        ? t("plots.diagnostics.y_vip")
        : t("plots.diagnostics.y_loading", { series: seriesLabel === "" ? "–" : seriesLabel });
  for (let i = 0; i < count; i++) {
    const x = axisValues[i];
    const y = metricValues[i];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
      continue;
    }
    xs.push(x);
    ys.push(y);
    readouts.push({ values: [reading(xLabel, number(x)), reading(yLabel, number(y))] });
  }
  const x = Float64Array.from(xs);
  const y = Float64Array.from(ys);
  const xRange = paddedRange(x, 0.03);
  const yRange = mode === "vip" ? paddedRange([...ys, 1], 0.08) : paddedRange(ys, 0.08, true);
  const extraLines: ExtraLine[] =
    mode === "vip"
      ? [
          {
            x: Float64Array.from([xRange[0], xRange[1]]),
            y: Float64Array.from([1, 1]),
            colour: "muted",
            dashed: true,
          },
        ]
      : [];
  const baseSummary = t("plots.diagnostics.summary_model_spectra", {
    title: title("model_spectra", t),
    series: seriesLabel === "" ? "–" : seriesLabel,
    count: xs.length,
    xLabel,
    xMin: number(xRange[0] ?? 0),
    xMax: number(xRange[1] ?? 1),
    yLabel,
    yMin: number(yRange[0] ?? 0),
    yMax: number(yRange[1] ?? 1),
  });
  const summary =
    mode === "vip" ? `${baseSummary} ${t("plots.diagnostics.vip_reference_note")}` : baseSummary;
  return {
    kind: "model_spectra",
    title: title("model_spectra", t),
    xLabel,
    yLabel,
    summary,
    x,
    y,
    readouts,
    xRange,
    yRange,
    xDirection: defaultInvertX(meta.axis_unit) ? -1 : 1,
    ...(mode === "vip"
      ? { extraLines }
      : mode === "coefficients" || mode === "loadings"
        ? { zero: "y" as const }
        : {}),
  };
}

export function confusionHeatmap(confusion: ConfusionSummary, t: TFunction): HeatmapModel {
  const classes = confusion.classes;
  const rows = confusion.matrix.length;
  const cols = rows > 0 ? Math.max(...confusion.matrix.map((row) => row.length)) : 0;
  const values = new Float64Array(rows * cols);
  let min = Infinity;
  let max = -Infinity;
  let total = 0;
  let correct = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const raw = confusion.matrix[row]?.[col];
      const value = raw != null && Number.isFinite(raw) ? raw : Number.NaN;
      values[row * cols + col] = value;
      if (!Number.isFinite(value)) continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
      total += value;
      if (row === col) correct += value;
    }
  }
  const accuracy = total > 0 ? (correct / total) * 100 : Number.NaN;
  return {
    values,
    rows,
    cols,
    rowLabels: Array.from({ length: rows }, (_, index) => classes[index] ?? String(index + 1)),
    colLabels: Array.from({ length: cols }, (_, index) => classes[index] ?? String(index + 1)),
    sourceRows: rows,
    sourceCols: cols,
    min: Number.isFinite(min) ? min : 0,
    max: Number.isFinite(max) ? max : 1,
    kind: "confusion_matrix",
    title: title("confusion_matrix", t),
    summary: t("plots.diagnostics.summary_confusion", {
      title: title("confusion_matrix", t),
      classes: classes.length,
      total,
      accuracy: percent(accuracy),
    }),
    xLabel: t("plots.diagnostics.x_predicted_class"),
    yLabel: t("plots.diagnostics.y_true_class"),
    valueLabel: t("plots.diagnostics.value_count"),
  };
}

export function rocCurveSpec(roc: RocCurves, t: TFunction): ExplorationChartSpec {
  const aucText = (auc: number | null): string =>
    auc == null || !Number.isFinite(auc) ? "–" : number(auc, 3);
  const xLabel = t("plots.diagnostics.x_fpr");
  const yLabel = t("plots.diagnostics.y_tpr");
  const chance = Float64Array.from([0, 1]);
  const aucs =
    roc.curves.length === 0
      ? t("plots.diagnostics.none")
      : roc.curves
          .map((curve) =>
            t("plots.diagnostics.auc_entry", {
              className: curve.className,
              auc: aucText(curve.auc),
            }),
          )
          .join("; ");
  return {
    kind: "roc_curve",
    title: title("roc_curve", t),
    xLabel,
    yLabel,
    summary: t("plots.diagnostics.summary_roc", {
      title: title("roc_curve", t),
      count: roc.curves.length,
      aucs,
    }),
    x: new Float64Array(0),
    y: new Float64Array(0),
    readouts: [],
    lines: roc.curves.map((curve, colour) => ({
      label: t("plots.diagnostics.auc_entry", {
        className: curve.className,
        auc: aucText(curve.auc),
      }),
      x: curve.fpr,
      y: curve.tpr,
      colour,
    })),
    lineReadout: (line, index) => ({
      name: line.label,
      values: [
        [xLabel, number(line.x[index] ?? Number.NaN, 3)],
        [yLabel, number(line.y[index] ?? Number.NaN, 3)],
      ],
    }),
    legend: roc.curves.map((curve) => curve.className),
    extraLines: [{ x: chance, y: chance, colour: "muted", dashed: true }],
    xRange: [0, 1],
    yRange: [0, 1],
  };
}

export function permutationSpec(perm: PermutationSummary, t: TFunction): ExplorationChartSpec {
  const categories = [t("plots.diagnostics.series_train"), t("plots.diagnostics.series_cv")];
  const scoreName =
    perm.score_name === ""
      ? t("plots.diagnostics.score_default")
      : t(`metrics.names.${perm.score_name}`, { defaultValue: perm.score_name });
  const points: XYPoint[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  const readouts: ReadoutData[] = [];
  const count = Math.max(perm.correlations.length, perm.scores_train.length, perm.scores_cv.length);
  for (let i = 0; i < count; i++) {
    const correlation = finiteOr(perm.correlations[i]);
    if (correlation === undefined) continue;
    const x = Math.abs(correlation);
    for (let seriesIndex = 0; seriesIndex < 2; seriesIndex++) {
      const y = finiteOr(seriesIndex === 0 ? perm.scores_train[i] : perm.scores_cv[i]);
      if (y === undefined) continue;
      points.push({ row: i, sampleId: String(i + 1), x, y, colour: seriesIndex });
      xs.push(x);
      ys.push(y);
      readouts.push({
        name: categories[seriesIndex] ?? "",
        values: [
          [t("plots.diagnostics.x_permutation_correlation"), number(x)],
          [scoreName, number(y)],
        ],
      });
    }
  }
  const rangeY = [...ys];
  const extraLines: ExtraLine[] = [];
  const addLine = (
    intercept: number | null | undefined,
    slope: number | null | undefined,
    colour: number,
  ) => {
    if (
      intercept == null ||
      slope == null ||
      !Number.isFinite(intercept) ||
      !Number.isFinite(slope)
    ) {
      return;
    }
    const end = intercept + slope;
    extraLines.push({
      x: Float64Array.from([0, 1]),
      y: Float64Array.from([intercept, end]),
      colour,
      dashed: false,
    });
    rangeY.push(intercept, end);
  };
  addLine(perm.intercept_train, perm.slope_train, 0);
  addLine(perm.intercept_cv, perm.slope_cv, 1);
  const pValue = finiteOr(perm.p_value);
  const interceptCv = finiteOr(perm.intercept_cv);
  const x = Float64Array.from(xs);
  const y = Float64Array.from(ys);
  const yRange = paddedRange(rangeY, 0.08);
  return {
    kind: "permutation",
    title: title("permutation", t),
    xLabel: t("plots.diagnostics.x_permutation_correlation"),
    yLabel: scoreName,
    summary: t("plots.diagnostics.summary_permutation", {
      title: title("permutation", t),
      n: perm.n_permutations,
      pValue: pValue === undefined ? "–" : number(pValue),
      interceptCv: interceptCv === undefined ? "–" : number(interceptCv),
    }),
    x,
    y,
    points,
    colour: { kind: "category", name: "", categories },
    legend: categories,
    readouts,
    xRange: [0, 1],
    yRange,
    ...(extraLines.length === 0 ? {} : { extraLines }),
  };
}

export function selectionStabilitySpec(
  selections: readonly SelectionFoldEntry[],
  axisUnit: string,
  t: TFunction,
): ExplorationChartSpec {
  const frequencies = selectionStabilityFrequencies(selections);
  const foldCount =
    frequencies[0]?.folds ??
    new Set(selections.map((entry) => `${String(entry.repeat)}:${String(entry.fold)}`)).size;
  const frequent = frequencies.filter(
    (entry) => entry.folds > 0 && entry.count * 2 >= entry.folds,
  ).length;
  const x = Float64Array.from(frequencies, (entry) => entry.axis);
  const y = Float64Array.from(frequencies, (entry) => entry.frequency);
  const xLabel = axisLabel(axisUnit, t, defaultInvertX(axisUnit));
  const xRange = paddedRange(x, 0.05);
  return {
    kind: "selection_stability",
    title: title("selection_stability", t),
    xLabel,
    yLabel: t("plots.diagnostics.y_selection_frequency"),
    summary: t("plots.diagnostics.summary_selection_stability", {
      title: title("selection_stability", t),
      folds: foldCount,
      variables: frequencies.length,
      frequent,
      threshold: percent(50),
    }),
    x,
    y,
    readouts: frequencies.map((entry) => ({
      values: [
        reading(xLabel, number(entry.axis)),
        [
          t("plots.readout.selected_in"),
          t("plots.readout.of_folds", { count: entry.count, folds: entry.folds }),
        ],
      ],
    })),
    xRange,
    yRange: [0, 1.05],
    xDirection: defaultInvertX(axisUnit) ? -1 : 1,
  };
}
