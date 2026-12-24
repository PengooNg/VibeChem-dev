// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/payloads.ts — turn engine answers (DATA_MODEL.md §2.8, §4.2) into what the
// viewers draw. Pure; the requests are in useResultPayloads.ts.
import type { TFunction } from "i18next";

import type { DecodedTable, Predictions, Schemas, SpectraPreview } from "@/api/client";
import { variableColumns } from "@/plots/spectraStats";
import { signalLabel } from "@/plots/units";

import { isFigure } from "./figure";
import { isMissing } from "./format";
import type { NumberItem, TableCell, TableData, ViewerPayload } from "./types";

type ResultsSummary = Schemas["ResultsSummary"];

/** What the viewers read of a `Spectra` summary; a dataset has it too. */
export type SpectraInfo = Pick<Schemas["SpectraSummary"], "axis" | "signal_unit" | "shape">;

/** One stored result: an output of a node, or a dataset of the project. */
export interface ResultSource {
  resultKey: string;
  portType: string;
  summary: Schemas["Summary"] | SpectraInfo;
}

/** The main numbers first (names of METHODS.md §8); a name not listed follows, as sent. */
const ORDER = [
  ...["rmsep", "rmsecv", "r2p", "r2cv", "bias", "bias_p", "bias_cv", "sep", "secv"],
  ...["rpd_p", "rpd_cv", "rpiq_p", "rpiq_cv", "slope", "slope_p", "slope_cv"],
  ...["intercept", "intercept_p", "intercept_cv", "press", "n_lv"],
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

function metricItems(
  metrics: ResultsSummary["metrics"],
  results: ResultsSummary,
  t: TFunction,
): NumberItem[] {
  // In a statistics result `bias_p` is a p-value, not the bias of a prediction set (METHODS.md).
  const inYUnits = (name: string) =>
    IN_Y_UNITS.has(name) && !(name === "bias_p" && results.kind === "statistics");
  return Object.entries(metrics)
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([name, value]) => ({
      id: name,
      label: t(`metrics.names.${name}`, { defaultValue: name }),
      value,
      ...(results.y_unit && inYUnits(name) ? { unit: results.y_unit } : {}),
    }));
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
export function summaryPayloads(summary: ResultSource["summary"], t: TFunction): ViewerPayload[] {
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
      items: metricItems(metrics, summary, t),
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
      { kind: "numbers", data: { items: metricItems(summary.metrics, summary, t), variants } },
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
  if ("producer" in summary) return statePayloads(summary, t);
  return [];
}

/** A fitted `Model` or `Transform`: it has no preview, only what its summary says. */
function statePayloads(state: Schemas["StateSummary"], t: TFunction): ViewerPayload[] {
  const projection = state.projection ?? null;
  const components = projection?.n_components ?? state.model_spectra?.n_components;
  if (components === undefined) {
    return [
      {
        kind: "text",
        data: {
          tone: "info",
          verdict: t("viewers.text.fitted", {
            defaultValue: "This step is fitted. It has no table or plot of its own.",
          }),
        },
      },
    ];
  }
  const label = t("viewers.numbers.components", { defaultValue: "Components" });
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
  const names: Record<string, string> = {
    sample_id: t("viewers.table.sample_id", { defaultValue: "Sample" }),
    row_index: t("viewers.table.row_index", { defaultValue: "Row" }),
  };
  return {
    ...data,
    columns: data.columns.map((column) => {
      const unit = units.get(column.label);
      return { ...column, label: names[column.label] ?? column.label, ...(unit ? { unit } : {}) };
    }),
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
