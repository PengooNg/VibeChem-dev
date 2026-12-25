// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/payloads.ts — turn engine answers (DATA_MODEL.md §2.8, §4.2) into what the
// viewers draw. Pure; the requests are in useResultPayloads.ts.
import type { TFunction } from "i18next";

import type { DecodedTable, Predictions, Schemas, SpectraPreview } from "@/api/client";
import { variableColumns } from "@/plots/spectraStats";
import { formatValue, signalLabel } from "@/plots/units";

import { cellLabel, columnLabel } from "./columns";
import { isFigure } from "./figure";
import { isMissing } from "./format";
import type { NumberSet, TableCell, TableData, ViewerPayload } from "./types";

type ResultsSummary = Schemas["ResultsSummary"];

/** What the viewers read of a `Spectra` summary; a dataset has it too. */
export type SpectraInfo = Pick<Schemas["SpectraSummary"], "axis" | "signal_unit" | "shape">;

/** One stored result: an output of a node, or a dataset of the project. */
export interface ResultSource {
  resultKey: string;
  portType: string;
  summary: Schemas["Summary"] | SpectraInfo;
}

/** The numbers that answer "how good is it?", and their order; a result shows those it has. */
const LEAD = [
  ...["rmsep", "rmsecv", "r2p", "r2cv", "accuracy_p", "accuracy_cv", "sensitivity_p"],
  ...["sensitivity_cv", "p_value", "p_a", "p_b", "p_ab", "min_voet_p", "n_significant"],
];
/** Then the others (names of METHODS.md §8); a name not listed follows, as sent. */
const ORDER = [
  ...[...LEAD, "n_lv", "bias", "bias_p", "bias_cv", "sep", "secv"],
  ...["rpd_p", "rpd_cv", "rpiq_p", "rpiq_cv", "slope", "slope_p", "slope_cv"],
  ...["intercept", "intercept_p", "intercept_cv", "press"],
];
/** Values in the units of Y; the others are ratios, counts or squares. */
const IN_Y_UNITS = new Set([
  ...["rmsec", "rmsecv", "rmsep", "sec", "secv", "sep", "bias", "bias_c", "bias_cv", "bias_p"],
  ...["bias_ucl", "intercept", "intercept_c", "intercept_cv", "intercept_p"],
]);

const rank = (name: string) => {
  const at = ORDER.indexOf(name);
  return at === -1 ? ORDER.length : at;
};

/** Statistics have names of their own: their `p_value` is of a test, `bias_p` is no bias (METHODS.md). */
function metricName(name: string, statistics: boolean, t: TFunction): string {
  // Bias, slope and the like are called the same for every set of samples.
  const common = t(`metrics.names.${name.replace(/_[pc]$/, "_cv")}`, { defaultValue: name });
  const own = t(`metrics.names.${name}`, { defaultValue: common });
  return statistics ? t(`metrics.statistics.${name}`, { defaultValue: own }) : own;
}

/** What the leading numbers of a prediction mean; `digits` is for its own rounding. */
function metricNote(
  metrics: ResultsSummary["metrics"],
  results: ResultsSummary,
  t: TFunction,
): string | undefined {
  if (results.kind === "statistics") return undefined;
  const { p_value: p } = metrics;
  if (results.kind === "permutation" && p != null) {
    return t(p < 0.05 ? "metrics.note.permutation_real" : "metrics.note.permutation_chance");
  }
  const error = metrics["rmsep"] ?? metrics["rmsecv"];
  const r2 = metrics["rmsep"] == null ? metrics["r2cv"] : metrics["r2p"];
  if (error != null && r2 != null && r2 < 1) {
    // R² compares with the mean of the same samples: its error follows from the two numbers.
    const mean = error / Math.sqrt(1 - r2);
    const text = (value: number) =>
      `${formatValue(value, 2)}${results.y_unit ? `\u2009${results.y_unit}` : ""}`;
    return t(r2 <= 0 ? "metrics.note.no_better" : "metrics.note.error", {
      error: text(error),
      mean: text(mean),
    });
  }
  const rows = results.confusion?.matrix;
  if (rows === undefined) return undefined;
  const sizes = rows.map((row) => row.reduce((sum: number, n) => sum + (n ?? 0), 0));
  const total = sizes.reduce((sum, n) => sum + n, 0);
  if (total === 0) return undefined;
  return t("metrics.note.classes", {
    right: rows.reduce((sum, row, i) => sum + (row[i] ?? 0), 0),
    total,
    largest: Math.max(...sizes),
  });
}

function metricSet(
  metrics: ResultsSummary["metrics"],
  results: ResultsSummary,
  t: TFunction,
  note?: string,
): NumberSet {
  const statistics = results.kind === "statistics";
  const inYUnits = (name: string) => IN_Y_UNITS.has(name) && !(name === "bias_p" && statistics);
  return {
    note,
    items: Object.entries(metrics)
      .sort(([a], [b]) => rank(a) - rank(b))
      .map(([name, value]) => ({
        id: name,
        label: metricName(name, statistics, t),
        value,
        ...(LEAD.includes(name) ? { lead: true } : {}),
        ...(results.y_unit && inYUnits(name) ? { unit: results.y_unit } : {}),
      })),
  };
}

/** Regression predictions can be drawn; a statistics result has the metrics but no predictions. */
export function hasPredictions(summary: ResultSource["summary"]): boolean {
  return (
    "metrics" in summary &&
    summary.kind !== "statistics" &&
    ("rmsecv" in summary.metrics || "rmsep" in summary.metrics)
  );
}

/** What the summary alone says, before any preview is fetched. */
export function summaryPayloads(
  summary: ResultSource["summary"],
  t: TFunction,
  portType = "",
): ViewerPayload[] {
  // The summary of a `Figure` output is its `FigureSpec` (`to_dict()`): all a chart needs.
  if (isFigure(summary)) return [{ kind: "figure", data: summary }];
  // A summary that only counts the series has nothing to draw: say so, never an empty result.
  if ("n_series" in summary) {
    const verdict = t("viewers.figure.no_points", {
      defaultValue: "The points of this plot were not sent, so it cannot be drawn.",
    });
    return [{ kind: "text", data: { tone: "info", verdict } }];
  }
  if ("metrics" in summary) {
    const variants = Object.entries(summary.per_column ?? {}).map(([label, metrics]) => ({
      label,
      // The classes of one column are not sent, so only a regression has a sentence.
      ...metricSet(metrics, summary, t, metricNote(metrics, { ...summary, confusion: null }, t)),
    }));
    return [
      ...(summary.leakage_safe
        ? []
        : [
            {
              kind: "text" as const,
              data: {
                tone: "warning" as const,
                verdict: t("viewers.text.leakage", {
                  defaultValue:
                    "The leakage check did not pass, so these scores may be too optimistic.",
                }),
              },
            },
          ]),
      {
        kind: "numbers",
        data: {
          ...metricSet(summary.metrics, summary, t, metricNote(summary.metrics, summary, t)),
          variants,
        },
      },
    ];
  }
  if ("n_folds" in summary) {
    const item = (id: string, label: string, value: number) => ({ id, label, value });
    return [
      ...(summary.groups_respected
        ? [
            {
              kind: "text" as const,
              data: {
                tone: "good" as const,
                verdict: t("viewers.text.groups_kept", {
                  defaultValue: "Samples of one group always stay in the same fold.",
                }),
              },
            },
          ]
        : []),
      {
        kind: "numbers",
        data: {
          items: [
            item("n_folds", t("viewers.numbers.folds", { defaultValue: "Folds" }), summary.n_folds),
            item(
              "n_repeats",
              t("viewers.numbers.repeats", { defaultValue: "Repeats" }),
              summary.n_repeats,
            ),
            item(
              "n_samples",
              t("viewers.numbers.samples", { defaultValue: "Samples" }),
              summary.n_samples,
            ),
          ],
        },
      },
    ];
  }
  if ("producer" in summary) return statePayloads(summary, portType, t);
  return [];
}

/** A fitted `Model` or `Transform`: it has no preview, only what its summary says. */
function statePayloads(
  state: Schemas["StateSummary"],
  portType: string,
  t: TFunction,
): ViewerPayload[] {
  const projection = state.projection ?? null;
  const components = projection?.n_components ?? state.model_spectra?.n_components;
  if (components === undefined) {
    return [
      {
        kind: "text",
        data: {
          tone: "info",
          verdict: t(
            portType === "Model" ? "viewers.text.model_ready" : "viewers.text.transform_ready",
          ),
        },
      },
    ];
  }
  // The components of PLS are latent variables.
  const label = t(
    state.producer.block_id.startsWith("model.pls")
      ? "viewers.numbers.latent_variables"
      : "viewers.numbers.components",
  );
  return [
    { kind: "numbers", data: { items: [{ id: "components", label, value: components }] } },
    ...(projection === null
      ? []
      : [
          {
            kind: "plot" as const,
            data: {
              plot: "bar" as const,
              xLabel: t("plots.exploration.pc_index_axis"),
              yLabel: t("plots.exploration.variance_axis"),
              bars: projection.explained_variance_ratio.map((ratio, i) => ({
                label: t("plots.exploration.pc_short", { component: i + 1 }),
                value: ratio === null ? Number.NaN : ratio * 100,
              })),
            },
          },
        ]),
  ];
}

/** The rows of a `view=table` preview, and how many of all its values are missing. */
export interface LoadedTable {
  data: TableData;
  missing: number;
}

const ROW_COLUMNS = new Set(["sample_id", "row_index"]);

/**
 * A decoded table as rows, columns under the engine's names. The axis columns of `Spectra` (one per
 * wavelength) are drawn, not listed, but their missing values count.
 */
export function loadedTable(
  table: DecodedTable,
  totalRows: number | undefined,
  portType: string,
): LoadedTable {
  let missing = 0;
  for (const column of table.columns) {
    for (const value of column.values) if (isMissing(value)) missing += 1;
  }
  const variables = new Set(variableColumns(table).map((column) => column.name));
  const columns =
    portType === "Spectra"
      ? table.columns.filter((c) => ROW_COLUMNS.has(c.name) || variables.has(c.name))
      : table.columns;
  return {
    missing,
    data: {
      columns: columns.map(({ name }, i) => ({
        id: String(i),
        label: name,
        // Data without spectra is read by the spread of each column (plan_phase7.md §8).
        ...(portType === "Table" && !ROW_COLUMNS.has(name) ? { histogram: true } : {}),
      })),
      rows: Array.from({ length: table.numRows }, (_, row) =>
        columns.map((column): TableCell => column.values[row] ?? null),
      ),
      ...(totalRows === undefined ? {} : { totalRows }),
    },
  };
}

/** The sample ID of each row, when the table has them. */
export function sampleIdsOf({ columns, rows }: TableData): string[] | undefined {
  const at = columns.findIndex((column) => column.label === "sample_id");
  return at === -1 ? undefined : rows.map((row) => String(row[at] ?? ""));
}

/** Readable names for the engine's own columns, and the units only a `Table` summary knows. */
export function labelledTable(
  data: TableData,
  summary: ResultSource["summary"],
  t: TFunction,
): TableData {
  const units = new Map(
    "columns" in summary ? summary.columns.map((column) => [column.name, column.unit]) : [],
  );
  // A spectra table holds the user's own columns; only the blocks' tables have words of the app.
  const result = !("axis" in summary);
  const names = data.columns.map((column) => column.label);
  // The number of a row says nothing beside the name of its sample.
  const kept = names.flatMap((name, i) =>
    name === "row_index" && names.includes("sample_id") ? [] : [i],
  );
  return {
    ...data,
    columns: data.columns
      .filter((_, i) => kept.includes(i))
      .map((column) => {
        const unit = units.get(column.label);
        const label = columnLabel(column.label, result, t);
        return { ...column, label, ...(unit ? { unit } : {}) };
      }),
    rows: data.rows.map((row) =>
      kept.map((i) => {
        const cell = row[i] ?? null;
        return result || typeof cell === "boolean" ? cellLabel(names[i] ?? "", cell, t) : cell;
      }),
    ),
  };
}

/** A `view=spectra` preview: the lines, or mean ± SD when there are too many to draw. */
export function spectraPayload(
  preview: SpectraPreview,
  info: SpectraInfo,
  t: TFunction,
  sampleIds?: readonly string[],
): ViewerPayload {
  const labels = { xUnit: info.axis.unit, yLabel: signalLabel(info.signal_unit, t) };
  if (preview.mode === "density") {
    const { x, mean, sdLo: lo, sdHi: hi, nSpectra: count } = preview;
    return { kind: "spectra", data: { ...labels, x, after: [mean], band: { lo, hi, count } } };
  }
  const ids =
    sampleIds === undefined
      ? undefined
      : preview.rows?.map((row) => sampleIds[row] ?? String(row + 1));
  return {
    kind: "spectra",
    data: { ...labels, x: preview.x, after: preview.y, ...(ids ? { sampleIds: ids } : {}) },
  };
}

/** Predicted against measured, one plot per Y column. */
export function predictionPayloads(
  predictions: Predictions,
  yUnit: string | null,
  t: TFunction,
): ViewerPayload[] {
  const label = (key: "measured" | "predicted") => {
    const name = t(`plots.validation.${key}`);
    return yUnit ? `${name} (${yUnit})` : name;
  };
  return predictions.columns.map((column) => ({
    kind: "plot",
    data: {
      plot: "scatter",
      title: t("plots.validation.pred_vs_meas_label", { column: column.name }),
      xLabel: label("measured"),
      yLabel: label("predicted"),
      reference: "identity",
      points: Array.from(column.measured, (x, i) => ({
        x,
        y: column.predicted[i] ?? Number.NaN,
        label: predictions.sampleIds[i] ?? String(i + 1),
      })),
    },
  }));
}
