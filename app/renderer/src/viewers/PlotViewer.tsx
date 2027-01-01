// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/PlotViewer.tsx — box plot, histogram, bars or scatter as inline SVG
// (UI_GUIDE.md §0 C15). The statistics are those of the exploration plots (plots/explorationData.ts).
import { type ReactNode, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { type BoxGroup, boxViolin, histogramKde, paddedRange } from "@/plots/explorationData";
import { categoricalColour } from "@/plots/palette";
import { usePalette } from "@/plots/PaletteSelect";
import { boxReadout, reading, readoutText } from "@/plots/readout";
import { nearestPointIndex } from "@/plots/scatterData";

import { ElementActions } from "./ElementActions";
import { formatNumber } from "./format";
import { HEIGHT, type Range, toX, toY, WIDTH } from "./geometry";
import { PlotFrame, RangeAxis } from "./PlotFrame";
import type { PlotSeriesData } from "./types";

type PlotOf<K extends PlotSeriesData["plot"]> = Extract<PlotSeriesData, { plot: K }>;

/** How close the pointer must be to a point to read it, in drawing units. */
const HIT = 40;
/** A box or bar takes this share of its slot. */
const FILL = 0.55;

/** Category names under their slots. */
function CategoryAxis({
  items,
  label,
}: {
  items: readonly { name: string; note: string }[];
  label: string;
}) {
  return (
    <>
      <div className="flex">
        {items.map(({ name, note }, i) => (
          <div key={i} title={`${name}: ${note}`} className="min-w-0 flex-1 px-0.5 text-center">
            <p className="text-foreground truncate">{name}</p>
            <p className="truncate tabular-nums">{note}</p>
          </div>
        ))}
      </div>
      <p className="text-center break-words">{label}</p>
    </>
  );
}

const slot = (index: number, count: number) => {
  const width = WIDTH / count;
  return { centre: (index + 0.5) * width, half: (width * FILL) / 2 };
};

/**
 * The box of a group: from its values, or from its five numbers when not all values are here. Its
 * whiskers then reach the lowest and highest value, and which ones are outliers is not known.
 */
function boxOf(group: PlotOf<"box">["groups"][number]): BoxGroup & { partial: boolean } {
  const own = boxViolin([group])[0] as BoxGroup;
  const { summary } = group;
  if (summary === undefined || summary.n === own.count) return { ...own, partial: false };
  const { n: count, min: lower, max: upper, q1, median, q3 } = summary;
  const outliers = new Float64Array();
  return { ...own, count, lower, upper, q1, median, q3, outliers, partial: true };
}

function BoxPlot({ data }: { data: PlotOf<"box"> }) {
  const { t } = useTranslation();
  const boxes = useMemo(() => data.groups.map(boxOf), [data.groups]);
  const range = paddedRange(boxes.flatMap((b) => [b.lower, b.upper, ...b.outliers]));
  const line = { stroke: "var(--primary)", strokeWidth: 1.5 };
  const read = (b: (typeof boxes)[number]) =>
    boxReadout(
      { ...b, outliers: b.partial ? undefined : b.outliers.length },
      (value) => formatNumber(value),
      t,
    );
  const [at, setAt] = useState(-1);
  const hovered = boxes[at];
  return (
    <PlotFrame
      summary={boxes.map((b) => readoutText(read(b))).join("; ")}
      onPointer={(pointer) => {
        setAt(pointer === null ? -1 : Math.floor((pointer.x / WIDTH) * boxes.length));
      }}
      readout={hovered === undefined || hovered.count === 0 ? null : read(hovered)}
      values={5}
      yLabel={data.yLabel}
      yMin={formatNumber(range[0])}
      yMax={formatNumber(range[1])}
      xAxis={
        <CategoryAxis
          label={data.xLabel}
          items={boxes.map((b) => ({
            name: b.label,
            note: t("viewers.plot.values", { n: formatNumber(b.count) }),
          }))}
        />
      }
    >
      {boxes.map((b, i) => {
        if (b.count === 0) return null;
        const { centre, half } = slot(i, boxes.length);
        const y = (value: number) => toY(value, range);
        return (
          <g key={i} data-box={b.label}>
            <line x1={centre} x2={centre} y1={y(b.upper)} y2={y(b.q3)} {...line} />
            <line x1={centre} x2={centre} y1={y(b.q1)} y2={y(b.lower)} {...line} />
            <rect
              x={centre - half}
              width={half * 2}
              y={y(b.q3)}
              height={y(b.q1) - y(b.q3)}
              fill="var(--primary)"
              fillOpacity="0.16"
              {...line}
            />
            <line
              data-median
              x1={centre - half}
              x2={centre + half}
              y1={y(b.median)}
              y2={y(b.median)}
              {...line}
              strokeWidth={2.5}
            />
            <path
              data-outliers={b.outliers.length}
              d={Array.from(b.outliers, (v) => `M${String(centre)} ${y(v).toFixed(1)}h0`).join("")}
              stroke="var(--primary)"
              strokeWidth="5"
              strokeLinecap="round"
            />
          </g>
        );
      })}
    </PlotFrame>
  );
}

function Histogram({ data }: { data: PlotOf<"histogram"> }) {
  const { t } = useTranslation();
  const { edges, counts } = useMemo(() => histogramKde(data.values), [data.values]);
  const range: Range = [edges[0] ?? 0, edges[edges.length - 1] ?? 1];
  const top = Math.max(1, ...counts);
  const total = counts.reduce((sum, n) => sum + n, 0);
  const [from, to] = [formatNumber(range[0]), formatNumber(range[1])];
  return (
    <PlotFrame
      summary={t("viewers.plot.histogram_summary", {
        defaultValue: "Histogram of {{x}}: {{n}} values from {{from}} to {{to}}.",
        x: data.xLabel,
        n: formatNumber(total),
        from,
        to,
      })}
      yLabel={data.yLabel}
      yMin="0"
      yMax={formatNumber(top)}
      xAxis={<RangeAxis from={from} to={to} label={data.xLabel} />}
    >
      {Array.from(counts, (count, i) => {
        const [lo, hi] = [edges[i] ?? 0, edges[i + 1] ?? 0];
        const y = toY(count, [0, top]);
        return (
          <rect
            key={i}
            data-bin={count}
            x={toX(lo, range)}
            width={toX(hi, range) - toX(lo, range)}
            y={y}
            height={HEIGHT - y}
            fill="var(--primary)"
            fillOpacity="0.7"
            stroke="var(--surface)"
          >
            <title>{`${formatNumber(lo)} – ${formatNumber(hi)}: ${formatNumber(count)}`}</title>
          </rect>
        );
      })}
    </PlotFrame>
  );
}

function Bars({ data }: { data: PlotOf<"bar"> }) {
  const finite = data.bars.map((b) => (Number.isFinite(b.value) ? b.value : 0));
  const range: Range = [Math.min(0, ...finite), Math.max(0, ...finite) || 1];
  const zero = toY(0, range);
  return (
    <PlotFrame
      summary={`${data.yLabel}: ${data.bars.map((b) => `${b.label} ${formatNumber(b.value)}`).join("; ")}`}
      yLabel={data.yLabel}
      yMin={formatNumber(range[0])}
      yMax={formatNumber(range[1])}
      xAxis={
        <CategoryAxis
          label={data.xLabel}
          items={data.bars.map((b) => ({ name: b.label, note: formatNumber(b.value) }))}
        />
      }
    >
      {finite.map((value, i) => {
        const { centre, half } = slot(i, finite.length);
        const y = toY(value, range);
        return (
          <rect
            key={i}
            data-bar={data.bars[i]?.label}
            x={centre - half}
            width={half * 2}
            y={Math.min(y, zero)}
            height={Math.abs(zero - y)}
            fill="var(--primary)"
          />
        );
      })}
    </PlotFrame>
  );
}

function Scatter({ data, viewKey }: { data: PlotOf<"scatter">; viewKey: string | undefined }) {
  const { t } = useTranslation();
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const several = new Set(data.points.map((p) => p.group ?? "")).size > 1;
  const { palette, select } = usePalette(viewKey, several ? "categorical" : undefined);
  const drawn = useMemo(() => {
    const points = data.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    const xs = Float64Array.from(points, (p) => p.x);
    const ys = Float64Array.from(points, (p) => p.y);
    const same = data.reference === "identity";
    const both = same ? [...xs, ...ys] : [];
    const xRange = paddedRange(same ? both : xs);
    const yRange = paddedRange(same ? both : ys, 0.05, data.reference === "zero");
    const names = [...new Set(points.map((p) => p.group ?? ""))];
    const groups = names.map((name, i) => ({
      name,
      // Colour and shape: never colour alone (C6).
      cap: i % 2 === 0 ? ("round" as const) : ("square" as const),
      colour: names.length === 1 ? "var(--primary)" : categoricalColour(i, palette, names.length),
      path: points
        .filter((p) => (p.group ?? "") === name)
        .map((p) => `M${toX(p.x, xRange).toFixed(1)} ${toY(p.y, yRange).toFixed(1)}h0`)
        .join(""),
    }));
    return { points, xs, ys, xRange, yRange, groups };
  }, [data.points, data.reference, palette]);

  const { points, xs, ys, xRange, yRange, groups } = drawn;
  const at =
    pointer === null
      ? -1
      : nearestPointIndex(
          xs,
          ys,
          (v) => toX(v, xRange),
          (v) => toY(v, yRange),
          pointer.x,
          pointer.y,
          HIT,
        );
  const point = points[at];
  const ends = (range: Range) => [formatNumber(range[0]), formatNumber(range[1])] as const;
  const [xFrom, xTo] = ends(xRange);
  const [yFrom, yTo] = ends(yRange);
  const zero = toY(0, yRange);
  return (
    <>
      {select !== null && (
        <div data-copy-skip className="mb-1">
          {select}
        </div>
      )}
      {groups.length > 1 && (
        <ul className="text-muted-foreground mb-1 flex flex-wrap gap-x-3 text-xs">
          {groups.map((g) => (
            <li key={g.name} className="inline-flex items-center gap-1.5">
              <svg aria-hidden width="8" height="8">
                <path d="M4 4h0" stroke={g.colour} strokeWidth="6" strokeLinecap={g.cap} />
              </svg>
              {g.name === "" ? "–" : g.name}
            </li>
          ))}
        </ul>
      )}
      <PlotFrame
        summary={t("viewers.plot.scatter_summary", {
          defaultValue:
            "{{n}} points. {{x}} from {{xFrom}} to {{xTo}}; {{y}} from {{yFrom}} to {{yTo}}.",
          n: formatNumber(points.length),
          x: data.xLabel,
          xFrom,
          xTo,
          y: data.yLabel,
          yFrom,
          yTo,
        })}
        yLabel={data.yLabel}
        yMin={yFrom}
        yMax={yTo}
        xAxis={<RangeAxis from={xFrom} to={xTo} label={data.xLabel} />}
        onPointer={setPointer}
        readout={
          point === undefined
            ? null
            : {
                ...(point.label === undefined ? {} : { name: point.label }),
                values: [
                  reading(data.xLabel, formatNumber(point.x, 4)),
                  reading(data.yLabel, formatNumber(point.y, 4)),
                ],
              }
        }
      >
        {data.reference !== undefined && (
          <line
            data-reference={data.reference}
            x1="0"
            x2={WIDTH}
            y1={data.reference === "identity" ? HEIGHT : zero}
            y2={data.reference === "identity" ? 0 : zero}
            stroke="var(--muted-foreground)"
            strokeDasharray="4 3"
          />
        )}
        {groups.map((g) => (
          <path
            key={g.name}
            data-group={g.name}
            d={g.path}
            stroke={g.colour}
            strokeWidth="5"
            strokeLinecap={g.cap}
            opacity="0.75"
          />
        ))}
      </PlotFrame>
    </>
  );
}

function isEmpty(data: PlotSeriesData): boolean {
  const some = (values: ArrayLike<number>) => Array.from(values).some(Number.isFinite);
  switch (data.plot) {
    case "box":
      return !data.groups.some((g) => g.summary !== undefined || some(g.values));
    case "histogram":
      return !some(data.values);
    case "bar":
      return !some(data.bars.map((b) => b.value));
    case "scatter":
      return !data.points.some((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  }
}

function draw(data: PlotSeriesData, viewKey: string | undefined): ReactNode {
  switch (data.plot) {
    case "box":
      return <BoxPlot data={data} />;
    case "histogram":
      return <Histogram data={data} />;
    case "bar":
      return <Bars data={data} />;
    case "scatter":
      return <Scatter data={data} viewKey={viewKey} />;
  }
}

export function PlotViewer({
  data,
  viewKey,
}: {
  data: PlotSeriesData;
  viewKey?: string | undefined;
}) {
  const { t } = useTranslation();
  const plotRef = useRef<HTMLDivElement>(null);
  const empty = isEmpty(data);
  return (
    <figure data-plot={data.plot} data-element-key={viewKey} className="min-w-0">
      <div className="mb-1 flex items-center justify-between gap-2">
        {data.title !== undefined ? (
          <figcaption className="text-foreground min-w-0 truncate text-xs font-semibold">
            {data.title}
          </figcaption>
        ) : (
          <span />
        )}
        {!empty && (
          <ElementActions
            targetRef={plotRef}
            elementKey={viewKey}
            title={data.title ?? data.yLabel}
          />
        )}
      </div>
      {empty ? (
        <p className="text-muted-foreground text-xs">{t("plots.exploration.empty")}</p>
      ) : (
        <div ref={plotRef}>{draw(data, viewKey)}</div>
      )}
    </figure>
  );
}
