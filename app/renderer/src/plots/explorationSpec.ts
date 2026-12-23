// SPDX-License-Identifier: GPL-3.0-or-later
// Convert decoded engine tables and projection summaries into renderer-agnostic plot models.
import type { TFunction } from "i18next";

import type { DecodedTable, Schemas } from "@/api/client";

import type { ExplorationChartSpec } from "./explorationCharts";
import {
  boxViolin,
  buildXYSeries,
  byLabel,
  column,
  dendrogramGeometry,
  histogramKde,
  meanSdByGroup,
  numericColumns,
  paddedRange,
  scaleBiplot,
  tableMatrix,
  type PlotKind,
  type XYSeries,
} from "./explorationData";
import type { DendrogramModel } from "./DendrogramCanvas";
import type { HeatmapModel } from "./HeatmapCanvas";
import { axisLabel, columnFormatter, formatValue, unitSymbol } from "./units";

export type Projection = NonNullable<Schemas["StateSummary"]["projection"]>;
export type GeneralChartKind = Exclude<
  PlotKind,
  | "heatmap"
  | "correlation_matrix"
  | "correlation_spectrum"
  | "pca_loadings"
  | "pca_biplot"
  | "pca_variance"
  | "dendrogram"
>;

const number = (value: number, digits = 4) => formatValue(value, digits).replaceAll("-", "−");
/** Read-outs of one quantity share their decimals, so the text does not jump (U08). */
const numbers = (values: ArrayLike<number>) => {
  const text = columnFormatter(values, 4);
  return (value: number) => text(value).replaceAll("-", "−");
};
/** Columns that count: folds and repeats have nothing between them, latent variables have an order. */
const INDEX_COLUMN = /^(fold|repeat|lv|n_lv)$/;
const FOLD_COLUMN = /^(fold|repeat)$/;
const percent = (value: number) => `${number(value, 3)} %`;
const title = (kind: PlotKind, t: TFunction) => t(`plots.exploration.kind.${kind}`);

function quantity(name: string, unit: string, t: TFunction): string {
  return t("plots.exploration.axis_quantity", {
    name,
    unit: unit === "" ? t("plots.exploration.unit_arbitrary") : unit,
  });
}

function xySummary(
  kind: PlotKind,
  spec: Pick<XYSeries, "x" | "y" | "xRange" | "yRange">,
  xLabel: string,
  yLabel: string,
  t: TFunction,
): string {
  return t("plots.exploration.summary_xy", {
    title: title(kind, t),
    count: spec.x.length,
    xLabel,
    xMin: number(spec.xRange[0]),
    xMax: number(spec.xRange[1]),
    yLabel,
    yMin: number(spec.yRange[0]),
    yMax: number(spec.yRange[1]),
  });
}

function colourText(series: XYSeries, pointIndex: number): string {
  const point = series.points[pointIndex];
  const encoding = series.colour;
  if (point?.colour === undefined || encoding === undefined) return "";
  const value =
    encoding.kind === "category"
      ? (encoding.categories?.[point.colour] ?? String(point.colour))
      : number(point.colour);
  return ` · ${encoding.name}=${value}`;
}

function xyReadouts(series: XYSeries, xLabel: string, yLabel: string, t: TFunction): string[] {
  const xText = numbers(series.x);
  const yText = numbers(series.y);
  return series.points.map((point, index) => {
    let text = t("plots.exploration.readout_xy", {
      id: point.sampleId,
      xLabel,
      x: xText(point.x),
      yLabel,
      y: yText(point.y),
    });
    if (point.t2 !== undefined || point.q !== undefined) {
      text += t("plots.exploration.readout_diagnostics", {
        t2: point.t2 === undefined ? "–" : number(point.t2),
        q: point.q === undefined ? "–" : number(point.q),
      });
    }
    return text + colourText(series, index);
  });
}

function valueReadouts(series: XYSeries, xLabel: string, yLabel: string, t: TFunction): string[] {
  const xText = numbers(series.x);
  const yText = numbers(series.y);
  return series.points.map(({ x, y }) =>
    t("plots.exploration.readout_values", { xLabel, x: xText(x), yLabel, y: yText(y) }),
  );
}

function xySpec(
  kind: "scatter" | "line" | "pca_scores",
  series: XYSeries,
  xLabel: string,
  yLabel: string,
  t: TFunction,
): ExplorationChartSpec {
  return {
    kind,
    title: title(kind, t),
    xLabel,
    yLabel,
    summary: xySummary(kind, series, xLabel, yLabel, t),
    x: series.x,
    y: series.y,
    points: series.points,
    ...(series.colour === undefined ? {} : { colour: series.colour }),
    readouts: xyReadouts(series, xLabel, yLabel, t),
    xRange: series.xRange,
    yRange: series.yRange,
  };
}

export function generalChartSpec(
  kind: GeneralChartKind,
  table: DecodedTable,
  selection: { x: string; y: string; group: string | null; colour: string | null },
  unitFor: (name: string) => string,
  t: TFunction,
): ExplorationChartSpec {
  if (kind === "scatter" || kind === "line" || kind === "pca_scores") {
    const spec = xySpec(
      kind,
      buildXYSeries(table, selection.x, selection.y, kind === "scatter" ? selection.colour : null),
      quantity(selection.x, unitFor(selection.x), t),
      quantity(selection.y, unitFor(selection.y), t),
      t,
    );
    if (!INDEX_COLUMN.test(selection.x)) return spec;
    return {
      ...spec,
      integerX: true,
      markers: FOLD_COLUMN.test(selection.x) ? "only" : "with_line",
    };
  }

  const valueColumn = column(table, selection.y);
  const unit = unitFor(selection.y);
  if (kind === "histogram_kde") {
    const histogram = histogramKde(valueColumn?.kind === "number" ? valueColumn.values : []);
    let maxY = 0;
    for (const value of histogram.density) maxY = Math.max(maxY, value);
    for (const value of histogram.kde.y) maxY = Math.max(maxY, value);
    maxY = Math.max(maxY * 1.08, 0.001);
    const xLabel = quantity(selection.y, unit, t);
    const yLabel =
      unit === ""
        ? t("plots.exploration.density_arbitrary")
        : t("plots.exploration.density_unit", { unit });
    const xRange: [number, number] = [
      histogram.edges[0] ?? 0,
      histogram.edges[histogram.edges.length - 1] ?? 1,
    ];
    const yRange: [number, number] = [0, maxY];
    const readouts = Array.from({ length: histogram.counts.length }, (_, index) =>
      t("plots.exploration.readout_histogram", {
        from: number(histogram.edges[index] ?? 0),
        to: number(histogram.edges[index + 1] ?? 0),
        count: histogram.counts[index] ?? 0,
        density: number(histogram.density[index] ?? 0),
      }),
    );
    return {
      kind,
      title: title(kind, t),
      xLabel,
      yLabel,
      summary: t("plots.exploration.summary_xy", {
        title: title(kind, t),
        count: valueColumn?.kind === "number" ? table.numRows : 0,
        xLabel,
        xMin: number(xRange[0]),
        xMax: number(xRange[1]),
        yLabel,
        yMin: number(0),
        yMax: number(maxY),
      }),
      x: histogram.centres,
      y: histogram.density,
      histogram,
      readouts: Array.from(readouts),
      xRange,
      yRange,
    };
  }

  if (kind === "box_violin") {
    const groupColumn = selection.group === null ? undefined : column(table, selection.group);
    const groups = new Map<string, number[]>();
    if (valueColumn?.kind === "number") {
      for (let row = 0; row < table.numRows; row++) {
        const value = valueColumn.values[row] ?? Number.NaN;
        if (!Number.isFinite(value)) continue;
        const rawLabel =
          groupColumn === undefined
            ? "all"
            : groupColumn.kind === "number"
              ? String(groupColumn.values[row] ?? "")
              : String(groupColumn.values[row] ?? "");
        const group = groups.get(rawLabel) ?? [];
        group.push(value);
        groups.set(rawLabel, group);
      }
    }
    const boxes = boxViolin(
      Array.from(groups)
        .sort(([a], [b]) => byLabel(a, b))
        .map(([label, values]) => ({
          label:
            label === "all" && groupColumn === undefined
              ? t("plots.exploration.all_samples")
              : label,
          values,
        })),
    );
    const x = Float64Array.from({ length: boxes.length }, (_, index) => index);
    const y = Float64Array.from(boxes, (box) => box.median);
    const categories = boxes.map((box) => box.label);
    const xRange: [number, number] = [-0.6, Math.max(0.6, boxes.length - 0.4)];
    const yRange = paddedRange(valueColumn?.kind === "number" ? valueColumn.values : [], 0.08);
    const xLabel = t("plots.exploration.group_axis");
    const yLabel = quantity(selection.y, unit, t);
    const text = numbers(valueColumn?.kind === "number" ? valueColumn.values : []);
    const readouts = boxes.map((box) =>
      t("plots.exploration.readout_box", {
        group: box.label,
        count: box.count,
        lower: text(box.lower),
        q1: text(box.q1),
        median: text(box.median),
        q3: text(box.q3),
        upper: text(box.upper),
        outliers: box.outliers.length,
      }),
    );
    return {
      kind,
      title: title(kind, t),
      xLabel,
      yLabel,
      summary: t("plots.exploration.summary_groups", {
        title: title(kind, t),
        count: boxes.reduce((sum, box) => sum + box.count, 0),
        groups: boxes.length,
        yLabel,
        yMin: number(yRange[0]),
        yMax: number(yRange[1]),
      }),
      x,
      y,
      boxes,
      categories,
      readouts,
      xRange,
      yRange,
    };
  }

  const bars = meanSdByGroup(table, selection.group, selection.y || null).map((bar) => ({
    ...bar,
    label:
      bar.label === "all" && selection.group === null
        ? t("plots.exploration.all_samples")
        : bar.label,
  }));
  const x = Float64Array.from({ length: bars.length }, (_, index) => index);
  const y = Float64Array.from(bars, (bar) => bar.mean);
  const rangeValues: number[] = [0];
  for (const bar of bars) rangeValues.push(bar.mean - bar.sd, bar.mean + bar.sd);
  const xRange: [number, number] = [-0.6, Math.max(0.6, bars.length - 0.4)];
  const yRange = paddedRange(rangeValues, 0.06, true);
  const xLabel = t("plots.exploration.group_axis");
  const yLabel =
    selection.y === "" ? t("plots.exploration.count_axis") : quantity(selection.y, unit, t);
  const text = numbers(bars.flatMap((bar) => [bar.mean, bar.sd]));
  const readouts = bars.map((bar) =>
    t("plots.exploration.readout_bar", {
      group: bar.label,
      mean: text(bar.mean),
      sd: text(bar.sd),
      count: bar.count,
    }),
  );
  return {
    kind: "bar",
    title: title("bar", t),
    xLabel,
    yLabel,
    summary: t("plots.exploration.summary_groups", {
      title: title("bar", t),
      count: bars.reduce((sum, bar) => sum + bar.count, 0),
      groups: bars.length,
      yLabel,
      yMin: number(yRange[0]),
      yMax: number(yRange[1]),
    }),
    x,
    y,
    bars,
    categories: bars.map((bar) => bar.label),
    readouts,
    xRange,
    yRange,
  };
}

export function generalHeatmap(
  table: DecodedTable,
  correlation: boolean,
  t: TFunction,
): HeatmapModel {
  const matrix = tableMatrix(table);
  const kind = correlation ? "correlation_matrix" : "heatmap";
  const xLabel = t("plots.exploration.variables_column");
  const yLabel = t(
    correlation ? "plots.exploration.variables_row" : "plots.exploration.samples_row",
  );
  const valueLabel = correlation
    ? t("plots.exploration.correlation_axis")
    : t("plots.exploration.value_axis");
  const min = correlation ? -1 : matrix.min;
  const max = correlation ? 1 : matrix.max;
  return {
    ...matrix,
    min,
    max,
    kind,
    title: title(kind, t),
    xLabel,
    yLabel,
    valueLabel,
    summary: t("plots.exploration.summary_matrix", {
      title: title(kind, t),
      rows: matrix.sourceRows,
      cols: matrix.sourceCols,
      shownRows: matrix.rows,
      shownCols: matrix.cols,
      valueLabel,
      min: number(min),
      max: number(max),
    }),
  };
}

export function correlationSpectrumSpec(table: DecodedTable, t: TFunction): ExplorationChartSpec {
  const numeric = numericColumns(table);
  const xColumn =
    numeric.find((col) => col.name === "wavelength" || col.name === "wavenumber") ??
    numeric.find((col) => !col.name.startsWith("r_")) ??
    numeric[0];
  const yColumn =
    numeric.find((col) => col.name.startsWith("r_")) ??
    numeric.find((col) => col.name !== xColumn?.name);
  if (xColumn === undefined || yColumn === undefined)
    return xySpec(
      "line",
      buildXYSeries(table, "", ""),
      quantity("", "", t),
      t("plots.exploration.correlation_axis"),
      t,
    );
  const series = buildXYSeries(table, xColumn.name, yColumn.name);
  const xLabel = axisLabel(
    xColumn.name === "wavenumber" ? "cm-1" : xColumn.name === "wavelength" ? "nm" : "index",
    t,
  );
  const yLabel = t("plots.exploration.correlation_axis");
  return {
    kind: "correlation_spectrum",
    title: title("correlation_spectrum", t),
    xLabel,
    yLabel,
    summary: xySummary("correlation_spectrum", series, xLabel, yLabel, t),
    x: series.x,
    y: series.y,
    readouts: valueReadouts(series, xLabel, yLabel, t),
    xRange: series.xRange,
    yRange: [-1, 1],
    zero: "y",
  };
}

function pcAxis(projection: Projection, component: number, t: TFunction): string {
  const ratio = projection.explained_variance_ratio[component];
  return ratio === null || ratio === undefined || !Number.isFinite(ratio)
    ? t("plots.exploration.pc_axis_unknown", { component: component + 1 })
    : t("plots.exploration.pc_axis", {
        component: component + 1,
        variance: percent(ratio * 100),
      });
}

export function pcaScoresSpec(
  scores: DecodedTable,
  projection: Projection,
  pcX: number,
  pcY: number,
  t: TFunction,
): ExplorationChartSpec {
  return xySpec(
    "pca_scores",
    buildXYSeries(scores, `pc_${String(pcX + 1)}`, `pc_${String(pcY + 1)}`),
    pcAxis(projection, pcX, t),
    pcAxis(projection, pcY, t),
    t,
  );
}

export function pcaLoadingsSpec(
  loadings: DecodedTable,
  projection: Projection,
  pc: number,
  t: TFunction,
): ExplorationChartSpec {
  const pcName = `pc_${String(pc + 1)}`;
  const series = buildXYSeries(loadings, "axis", pcName);
  const unit = projection.axis_unit;
  const baseAxis = axisLabel(unit, t);
  const xLabel =
    unit === "cm-1" ? t("plots.exploration.reversed_axis", { axis: baseAxis }) : baseAxis;
  const yLabel = t("plots.exploration.pc_loading_axis", { component: pc + 1 });
  const yRange = paddedRange(series.y, 0.08, true);
  return {
    kind: "pca_loadings",
    title: title("pca_loadings", t),
    xLabel,
    yLabel,
    summary: t("plots.exploration.summary_xy", {
      title: title("pca_loadings", t),
      count: series.x.length,
      xLabel,
      xMin: number(series.xRange[0]),
      xMax: number(series.xRange[1]),
      yLabel,
      yMin: number(yRange[0]),
      yMax: number(yRange[1]),
    }),
    x: series.x,
    y: series.y,
    readouts: valueReadouts(series, xLabel, yLabel, t),
    xRange: series.xRange,
    yRange,
    zero: "y",
    xDirection: unit === "cm-1" ? -1 : 1,
  };
}

export function pcaBiplotSpec(
  scores: DecodedTable,
  loadings: DecodedTable,
  projection: Projection,
  pcX: number,
  pcY: number,
  t: TFunction,
): ExplorationChartSpec {
  const series = buildXYSeries(scores, `pc_${String(pcX + 1)}`, `pc_${String(pcY + 1)}`);
  const loadX = column(loadings, `pc_${String(pcX + 1)}`);
  const loadY = column(loadings, `pc_${String(pcY + 1)}`);
  const axis = column(loadings, "axis");
  const labels = Array.from({ length: loadings.numRows }, (_, row) => {
    const value = axis?.kind === "number" ? axis.values[row] : axis?.values[row];
    const symbol = unitSymbol(projection.axis_unit);
    return `${number(Number(value))}${symbol === "" ? "" : ` ${symbol}`}`;
  });
  const { vectors } = scaleBiplot(
    series.x,
    series.y,
    loadX?.kind === "number" ? loadX.values : [],
    loadY?.kind === "number" ? loadY.values : [],
    labels,
    12,
  );
  const xValues = [...series.x, ...vectors.map((vector) => vector.x), 0];
  const yValues = [...series.y, ...vectors.map((vector) => vector.y), 0];
  const xRange = paddedRange(xValues, 0.08, true);
  const yRange = paddedRange(yValues, 0.08, true);
  const xLabel = pcAxis(projection, pcX, t);
  const yLabel = pcAxis(projection, pcY, t);
  return {
    kind: "pca_biplot",
    title: title("pca_biplot", t),
    xLabel,
    yLabel,
    summary: `${xySummary("pca_biplot", { ...series, xRange, yRange }, xLabel, yLabel, t)} ${t("plots.exploration.summary_biplot_vectors", { count: vectors.length })}`,
    x: series.x,
    y: series.y,
    points: series.points,
    vectors,
    readouts: xyReadouts(series, xLabel, yLabel, t),
    xRange,
    yRange,
    zero: "both",
  };
}

export function pcaVarianceSpec(projection: Projection, t: TFunction): ExplorationChartSpec {
  const count = Math.max(projection.n_components, projection.explained_variance_ratio.length);
  const ratios = Float64Array.from({ length: count }, (_, index) => {
    const ratio = projection.explained_variance_ratio[index];
    return ratio === null || ratio === undefined || !Number.isFinite(ratio) ? 0 : ratio * 100;
  });
  const cumulative = new Float64Array(count);
  let running = 0;
  for (let i = 0; i < count; i++) {
    running += ratios[i] ?? 0;
    cumulative[i] = running;
  }
  const x = Float64Array.from({ length: count }, (_, index) => index);
  const categories = Array.from({ length: count }, (_, index) =>
    t("plots.exploration.pc_short", { component: index + 1 }),
  );
  const bars = Array.from(ratios, (ratio, index) => ({
    label: categories[index] ?? `PC ${String(index + 1)}`,
    mean: ratio,
    sd: 0,
    count: 1,
  }));
  const maxY = Math.max(100, cumulative[count - 1] ?? 0);
  const xLabel = t("plots.exploration.pc_index_axis");
  const yLabel = t("plots.exploration.variance_axis");
  return {
    kind: "pca_variance",
    title: title("pca_variance", t),
    xLabel,
    yLabel,
    summary: t("plots.exploration.summary_variance", {
      title: title("pca_variance", t),
      components: count,
      cumulative: percent(cumulative[count - 1] ?? 0),
    }),
    x,
    y: ratios,
    bars,
    categories,
    extraLines: [{ x, y: cumulative, colour: "viridis" }],
    readouts: categories.map((label, index) =>
      t("plots.exploration.readout_variance", {
        component: label,
        individual: percent(ratios[index] ?? 0),
        cumulative: percent(cumulative[index] ?? 0),
      }),
    ),
    xRange: [-0.6, Math.max(0.6, count - 0.4)],
    yRange: [0, maxY],
  };
}

export function hierarchicalDendrogram(
  mergesTable: DecodedTable,
  clustersTable: DecodedTable,
  t: TFunction,
): DendrogramModel {
  const numeric = (table: DecodedTable, name: string) => {
    const col = column(table, name);
    return col?.kind === "number" ? col.values : new Float64Array(table.numRows);
  };
  const text = (table: DecodedTable, name: string, row: number) => {
    const col = column(table, name);
    if (col === undefined) return "";
    return col.kind === "number" ? String(col.values[row] ?? "") : String(col.values[row] ?? "");
  };
  const left = numeric(mergesTable, "left");
  const right = numeric(mergesTable, "right");
  const distance = numeric(mergesTable, "distance");
  const mergeId = numeric(mergesTable, "merge_id");
  const rangeStart = numeric(mergesTable, "range_start");
  const rangeEnd = numeric(mergesTable, "range_end");
  const leafOrder = numeric(clustersTable, "leaf_order");
  const geometry = dendrogramGeometry(
    Array.from({ length: mergesTable.numRows }, (_, row) => ({
      mergeId: mergeId[row] ?? clustersTable.numRows + row,
      left: left[row] ?? 0,
      right: right[row] ?? 0,
      distance: distance[row] ?? 0,
      rangeStart: rangeStart[row] ?? 0,
      rangeEnd: rangeEnd[row] ?? 0,
    })),
    Array.from({ length: clustersTable.numRows }, (_, row) => ({
      sampleId: text(clustersTable, "sample_id", row) || String(row + 1),
      cluster: text(clustersTable, "cluster", row),
      leafOrder: leafOrder[row] ?? row,
    })),
  );
  return {
    kind: "dendrogram",
    title: title("dendrogram", t),
    xLabel: t("plots.exploration.leaf_axis"),
    yLabel: t("plots.exploration.distance_axis"),
    geometry,
    summary: t("plots.exploration.summary_dendrogram", {
      title: title("dendrogram", t),
      leaves: geometry.leaves.length,
      merges: mergesTable.numRows,
      distance: number(geometry.maxDistance),
    }),
  };
}
