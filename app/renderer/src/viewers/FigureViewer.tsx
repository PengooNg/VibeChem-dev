// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/FigureViewer.tsx — the `Figure` output of a plot block, drawn with the Stage 8
// charts: one per panel, its warnings, and "Add to figure" for the figure composer.
import type { TFunction } from "i18next";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { codedText } from "@/api/errorText";
import { ExplorationChart } from "@/plots/ExplorationChart";
import type { ExplorationChartSpec } from "@/plots/explorationCharts";
import {
  type FigurePanel,
  type FigureSeries,
  MAX_FIGURE_PANELS,
  useFigureComposer,
} from "@/plots/figureComposer";
import { requestAddFigurePanel } from "@/panel/popoutLink";
import { withFigureDetails } from "@/plots/figureStyle";
import { HeatmapCanvas } from "@/plots/HeatmapCanvas";
import { Stage8PlotRenderer } from "@/plots/Stage8PlotRenderer";
import { type BiplotData, biplotSpec } from "@/plots/stage8Specs";
import { defaultInvertX } from "@/plots/units";
import { Button } from "@/ui/Button";

import { composerPanel, figureCharts, type FigureData, type Limits } from "./figure";
import { TextViewer } from "./TextViewer";

let panelSerial = 0;
const nextId = () => `result-panel-${String(panelSerial++)}`;

/** Dots of a loading in a file, whose panels hold points or lines, never both (`Panel`, figures.py). */
const LOADING_DOTS = 24;
/** Series of a biplot: the default palette has 8 colours, and a loading must not look like a group. */
const BIPLOT_SERIES = 8;
/** Loadings that must fit in; with more groups than that leaves, the groups are not told apart. */
const MIN_LOADINGS = 3;

/** A biplot for a file: the scores as points, and the longest loadings as dots from the origin. */
function biplotPanel(data: BiplotData, t: TFunction): FigurePanel | null {
  const groups = new Set(data.points.map((point) => point.group));
  const grouped = groups.size <= BIPLOT_SERIES - MIN_LOADINGS;
  const scores = new Map<string, FigureSeries>();
  for (const { x, y, group } of data.points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const label =
      (grouped ? group : undefined) ?? t("plots.figure.scores", { defaultValue: "Scores" });
    const series = scores.get(label) ?? { x: [], y: [], label };
    series.x.push(x);
    series.y.push(y);
    scores.set(label, series);
  }
  if (scores.size === 0) return null;
  const arrows = BIPLOT_SERIES - scores.size;
  const { title, vectors = [] } = biplotSpec(data, { arrows, colourGroups: false }, t);
  const steps = Array.from({ length: LOADING_DOTS }, (_, i) => (i + 1) / LOADING_DOTS);
  return {
    id: nextId(),
    kind: "scatter",
    series: [
      ...scores.values(),
      ...vectors.map(({ label, x, y }) => ({
        x: steps.map((step) => x * step),
        y: steps.map((step) => y * step),
        label,
      })),
    ],
    x_label: data.xLabel,
    y_label: data.yLabel,
    title,
    invert_x: false,
  };
}

/**
 * The rows of a heat map as lines, for a file, which has no heat map. Only where its columns are
 * numbers, such as wavelengths: a line between named columns would mean nothing.
 */
function rowsPanel(figure: FigureData, title: string, t: TFunction): FigurePanel | null {
  const [item] = figure.series;
  if (item?.type !== "heatmap" || figure.encodings?.["content"] === "correlation") return null;
  const x = (item.x ?? []).map((at) => (at === null || at === "" ? Number.NaN : Number(at)));
  if (x.length < 2 || !x.every(Number.isFinite)) return null;
  // Clustering has changed the order of the columns.
  const order = x.map((_, i) => i).sort((a, b) => (x[a] ?? 0) - (x[b] ?? 0));
  const label = figure.axis_labels?.x;
  const [chart] = figureCharts(
    {
      kind: "spectra",
      title,
      series: [
        {
          type: "lines",
          panel: 0,
          name: "",
          x: order.map((i) => x[i] ?? null),
          y: (item.z ?? []).map((row) => order.map((i) => row[i] ?? null)),
          labels: (item.y ?? []) as (string | number | null)[],
        },
      ],
      encodings: { x_reversed: defaultInvertX(label?.unit ?? "") },
      ...(label === undefined ? {} : { axis_labels: { x: label } }),
    },
    t,
  );
  return chart?.type === "chart" ? composerPanel(chart.spec, nextId(), t) : null;
}

/**
 * The panels of a figure that a file can hold, those of a combined figure included, and how many of
 * its charts stay out.
 */
// eslint-disable-next-line react-refresh/only-export-components -- the composer adds the same panels
export function figurePanels(
  figure: FigureData,
  t: TFunction,
  limits?: Limits,
): { panels: FigurePanel[]; left: number } {
  const titles = figure.subplots?.titles ?? [];
  const found = withFigureDetails(figureCharts(figure, t, limits), figure, limits).map(
    (chart, i): { panels: FigurePanel[]; left: number } => {
      if (chart.type === "figure") {
        const { panels, left } = figurePanels(chart.figure, t, chart.limits);
        const title = titles[i] ?? "";
        // The name the panel has in the combined figure.
        return {
          panels:
            panels.length === 1 && title !== ""
              ? panels.map((panel) => ({ ...panel, title }))
              : panels,
          left,
        };
      }
      const panel =
        chart.type === "chart"
          ? composerPanel(chart.spec, nextId(), t)
          : chart.type === "biplot"
            ? biplotPanel(chart.data, t)
            : null;
      return panel === null ? { panels: [], left: 1 } : { panels: [panel], left: 0 };
    },
  );
  return {
    panels: found.flatMap(({ panels }) => panels),
    left: found.reduce((sum, { left }) => sum + left, 0),
  };
}

function AddChart({ spec }: { spec: ExplorationChartSpec }) {
  const { t } = useTranslation();
  const panel = useMemo(() => composerPanel(spec, "", t), [spec, t]);
  return panel === null ? null : <AddToFigure panels={[panel]} />;
}

function AddBiplot({ data }: { data: BiplotData }) {
  const { t } = useTranslation();
  const panel = useMemo(() => biplotPanel(data, t), [data, t]);
  return panel === null ? null : <AddToFigure panels={[panel]} />;
}

function AddRows({ figure, title }: { figure: FigureData; title: string }) {
  const { t } = useTranslation();
  const panel = useMemo(() => rowsPanel(figure, title, t), [figure, title, t]);
  return panel === null ? null : (
    <AddToFigure
      panels={[panel]}
      label={t("plots.figure.add_rows", { defaultValue: "Add to figure as lines, one per row" })}
    />
  );
}

/** Every chart of a combined figure at once, in its order. */
function AddCombined({ figure }: { figure: FigureData }) {
  const { t } = useTranslation();
  const { panels, left } = useMemo(() => figurePanels(figure, t), [figure, t]);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {panels.length > 0 && (
        <AddToFigure
          panels={panels}
          label={t("plots.figure.add_all", { defaultValue: "Add all charts to figure" })}
        />
      )}
      {left > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("plots.figure.left_out", {
            left,
            defaultValue:
              "Charts that stay out, because a figure file holds only lines and points: {{left}}",
          })}
        </p>
      )}
    </div>
  );
}

function AddToFigure({ panels, label }: { panels: readonly FigurePanel[]; label?: string }) {
  const { t } = useTranslation();
  const count = useFigureComposer((state) => state.panels.length);
  return (
    <Button
      className="self-start text-xs"
      disabled={count + panels.length > MAX_FIGURE_PANELS}
      onClick={() => {
        for (const panel of panels) requestAddFigurePanel({ ...panel, id: nextId() });
      }}
    >
      {label ?? t("plots.exploration.add_to_figure")}
      {count > 0 && (
        <span
          aria-hidden
          className="bg-primary text-primary-foreground rounded-full px-1.5 text-xs leading-4 tabular-nums"
        >
          {count}
        </span>
      )}
    </Button>
  );
}

export function FigureViewer({
  figure,
  limits,
  viewKey,
}: {
  figure: FigureData;
  limits?: Limits;
  viewKey?: string | undefined;
}) {
  const { t } = useTranslation();
  const charts = useMemo(
    () => withFigureDetails(figureCharts(figure, t, limits), figure, limits),
    [figure, limits, t],
  );
  return (
    <div
      data-element-key={viewKey}
      className="flex min-w-0 flex-col gap-2"
      data-figure-kind={figure.kind}
    >
      {figure.warnings?.map(({ code, params }) => {
        const [area = "", ...name] = code.toLowerCase().split("_");
        return (
          <TextViewer
            key={`${code}-${JSON.stringify(params)}`}
            data={{
              tone: "warning",
              verdict:
                code === "BLOCK_MISSING_VALUES"
                  ? t("warnings.block.values_not_drawn", params)
                  : codedText(`errors.${area}.${name.join("_")}`, params ?? {}, t),
            }}
          />
        );
      })}
      {figure.kind === "combined" && charts.length > 0 && <AddCombined figure={figure} />}
      {charts.length === 0 && (
        <p className="text-muted-foreground text-xs">{t("plots.exploration.empty")}</p>
      )}
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-3">
        {charts.map((chart, index) => {
          const itemKey = viewKey === undefined ? undefined : `${viewKey}:panel:${String(index)}`;
          return (
            <figure key={index} className="flex min-w-0 flex-col gap-1">
              <figcaption className="text-foreground text-xs font-semibold break-words">
                {chart.title}
              </figcaption>
              {chart.type === "chart" ? (
                <>
                  <ExplorationChart spec={chart.spec} viewKey={itemKey} />
                  <AddChart spec={chart.spec} />
                </>
              ) : chart.type === "heatmap" ? (
                <>
                  <HeatmapCanvas model={chart.model} viewKey={itemKey} />
                  <AddRows figure={figure} title={chart.title} />
                </>
              ) : chart.type === "biplot" ? (
                <>
                  <Stage8PlotRenderer plot="biplot" data={chart.data} viewKey={itemKey} />
                  <AddBiplot data={chart.data} />
                </>
              ) : (
                <FigureViewer figure={chart.figure} limits={chart.limits} viewKey={itemKey} />
              )}
            </figure>
          );
        })}
      </div>
    </div>
  );
}
