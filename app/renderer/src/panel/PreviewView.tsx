// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/PreviewView.tsx — draws one live preview (DATA_MODEL.md §2.8): spectra before
// and after, split sizes, statistics or a table. Small SVG only; the full viewers are in plots/.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { axisLabel, defaultInvertX, formatValue, signalLabel } from "@/plots/units";

import { type Box, readBoxes, readRows, type Rows } from "./previewRows";
import { type Extent, extentOf, linePath, sampleRows, type Signal } from "./spectraPath";
import type { LivePreviewResponse } from "./useLivePreview";

/** Lines drawn per side; a small plot with more is only slower, not clearer. */
const MAX_LINES = 60;
const MAX_ROWS = 50;
const PLOT = { width: 400, height: 160 };

const number = (v: number) => formatValue(v).replaceAll("-", "−");

/** Both sides fit one y scale: they overlap and neither is more than four times as tall. */
function shareScale(a: Extent, b: Extent): boolean {
  const [x, y] = [a.max - a.min || 1e-12, b.max - b.min || 1e-12];
  return a.min <= b.max && b.min <= a.max && Math.max(x, y) / Math.min(x, y) <= 4;
}

function SpectraPlot({ preview }: { preview: LivePreviewResponse }) {
  const { t } = useTranslation();
  const unit = preview.axis_unit ?? "index";
  const inverted = defaultInvertX(unit);
  const plots = useMemo(() => {
    const axis = preview.axis ?? [];
    // Rows that do not have a value per axis point cannot be placed on this axis.
    const fitting = (rows: readonly Signal[] | null) =>
      (rows ?? []).filter((row) => row.length === axis.length && row.length > 0);
    const sides = [
      { id: "before", rows: fitting(preview.before) },
      { id: "after", rows: fitting(preview.after) },
    ].flatMap(({ id, rows }) => {
      const extent = extentOf(rows);
      return extent === null ? [] : [{ id, total: rows.length, rows, extent }];
    });
    const [a, b] = sides;
    const together =
      a !== undefined && b !== undefined && shareScale(a.extent, b.extent)
        ? [{ sides, extent: extentOf([[a.extent.min, a.extent.max, b.extent.min, b.extent.max]]) }]
        : sides.map((side) => ({ sides: [side], extent: side.extent }));
    return together.map((plot) => ({
      extent: plot.extent,
      sides: plot.sides.map((side) => ({
        id: side.id,
        total: side.total,
        d: linePath(axis, sampleRows(side.rows, MAX_LINES), PLOT, inverted, plot.extent),
      })),
    }));
  }, [preview, inverted]);

  const x = extentOf([preview.axis ?? []]);
  const drawn = new Set(plots.flatMap((p) => p.sides.map((s) => s.id)));
  const missing = (["before", "after"] as const).filter(
    (id) => (preview[id]?.length ?? 0) > 0 && !drawn.has(id),
  );
  const most = Math.max(0, ...plots.flatMap((p) => p.sides.map((s) => s.total)));
  const names: Readonly<Record<string, string>> = {
    before: t("panel.preview.before", { defaultValue: "Before" }),
    after: t("panel.preview.after", { defaultValue: "After" }),
  };
  if (x === null || plots.length === 0) return <Empty />;
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span>{signalLabel("", t)}</span>
        {plots
          .flatMap((p) => p.sides)
          .map(({ id }) => (
            <span key={id} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="h-0.5 w-4"
                style={{ background: id === "after" ? "var(--primary)" : "var(--text-muted)" }}
              />
              {names[id]}
            </span>
          ))}
      </div>
      {/* One grid for every plot and the x axis, so the same wavelength is at the same place. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-y-1">
        {plots.map(({ sides, extent }) => (
          <div key={sides.map((s) => s.id).join()} className="contents">
            <div className="text-muted-foreground flex flex-col justify-between pr-1.5 text-right text-xs tabular-nums">
              <span>{number(extent?.max ?? 0)}</span>
              <span>{number(extent?.min ?? 0)}</span>
            </div>
            <svg
              role="img"
              aria-label={sides.map((s) => names[s.id]).join(", ")}
              viewBox={`0 0 ${String(PLOT.width)} ${String(PLOT.height)}`}
              preserveAspectRatio="none"
              className="bg-surface h-[clamp(5rem,18vh,14rem)] w-full rounded-sm border"
            >
              {sides.map(({ id, d }) => (
                <path
                  key={id}
                  data-side={id}
                  d={d}
                  fill="none"
                  stroke={id === "after" ? "var(--primary)" : "var(--text-muted)"}
                  strokeOpacity={id === "after" ? 0.9 : 0.4}
                  strokeWidth={id === "after" ? 1.25 : 1}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
          </div>
        ))}
        <figcaption className="text-muted-foreground col-start-2 flex justify-between gap-2 text-xs tabular-nums">
          <span>{number(inverted ? x.max : x.min)}</span>
          <span className="text-center">{axisLabel(unit, t, inverted)}</span>
          <span>{number(inverted ? x.min : x.max)}</span>
        </figcaption>
      </div>
      {most > MAX_LINES && (
        <p className="text-muted-foreground text-xs">
          {t("panel.preview.lines", {
            shown: MAX_LINES,
            total: most,
            defaultValue: "{{shown, number}} of {{total, number}} spectra drawn",
          })}
        </p>
      )}
      {missing.map((id) => (
        <p key={id} className="text-state-warning text-xs">
          {t("panel.preview.other_axis", {
            side: names[id],
            defaultValue: "{{side}} is not drawn: it does not match this axis.",
          })}
        </p>
      ))}
    </figure>
  );
}

const PART_COLOURS = [
  "var(--primary)",
  "var(--block-split)",
  "var(--block-select)",
  "var(--block-deploy)",
];

function SplitBar({ counts }: { counts: Readonly<Record<string, number>> }) {
  const { t } = useTranslation();
  const known: Readonly<Record<string, string>> = {
    train: t("panel.preview.train", { defaultValue: "Training" }),
    test: t("panel.preview.test", { defaultValue: "Test" }),
  };
  const parts = Object.entries(counts).map(([id, n], i) => ({
    id,
    n,
    name: known[id] ?? id,
    colour: PART_COLOURS[i % PART_COLOURS.length],
  }));
  const total = parts.reduce((sum, p) => sum + p.n, 0);
  if (total === 0) return <Empty />;
  return (
    <div className="flex flex-col gap-3">
      <div aria-hidden className="flex h-8 gap-px overflow-hidden rounded-md">
        {parts.map((p) => (
          <div key={p.id} data-part={p.id} style={{ flexGrow: p.n, background: p.colour }} />
        ))}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 text-sm">
        {parts.map((p) => (
          <div key={p.id} className="contents">
            <span aria-hidden className="size-3 rounded-sm" style={{ background: p.colour }} />
            <dt>{p.name}</dt>
            <dd className="text-right font-mono tabular-nums">
              {t("panel.preview.samples", { n: p.n, defaultValue: "{{n, number}} samples" })}
            </dd>
            <dd className="text-muted-foreground text-right font-mono tabular-nums">
              {t("panel.preview.percent", {
                n: Math.round((p.n / total) * 100),
                defaultValue: "{{n, number}} %",
              })}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function BoxPlots({ boxes }: { boxes: readonly Box[] }) {
  const { t } = useTranslation();
  const range = extentOf(boxes.map((b) => [b.min, b.max]));
  if (range === null) return null;
  const at = (v: number) => ((v - range.min) / (range.max - range.min || 1)) * 100;
  const pc = (v: number) => `${String(v)}%`;
  return (
    <div
      role="img"
      aria-label={t("panel.preview.box_plot", {
        defaultValue: "Box plot: minimum, quartiles, median and maximum",
      })}
      className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 text-xs"
    >
      {boxes.map((b, i) => (
        <div key={i} className="contents">
          <span className="max-w-[16ch] truncate">{b.name}</span>
          <svg className="h-8 w-full overflow-visible" data-testid="box">
            <g stroke="var(--text-muted)">
              <line x1={pc(at(b.min))} x2={pc(at(b.max))} y1="50%" y2="50%" />
              <line x1={pc(at(b.min))} x2={pc(at(b.min))} y1="30%" y2="70%" />
              <line x1={pc(at(b.max))} x2={pc(at(b.max))} y1="30%" y2="70%" />
            </g>
            <rect
              x={pc(at(b.q25))}
              width={pc(at(b.q75) - at(b.q25))}
              y="15%"
              height="70%"
              fill="var(--surface-2)"
              stroke="var(--primary)"
            />
            <line
              x1={pc(at(b.median))}
              x2={pc(at(b.median))}
              y1="15%"
              y2="85%"
              stroke="var(--primary)"
              strokeWidth={2}
            />
          </svg>
        </div>
      ))}
      <span />
      <div className="text-muted-foreground flex justify-between tabular-nums">
        <span>{number(range.min)}</span>
        <span>{number(range.max)}</span>
      </div>
    </div>
  );
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "–";
  if (typeof value === "number") return number(value);
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function RowsTable({ rows }: { rows: Rows }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="max-w-full overflow-x-auto rounded-md border">
        <table className="w-full text-xs">
          <thead className="bg-surface-2">
            <tr>
              {rows.columns.map((c) => (
                <th key={c} scope="col" className="px-2 py-1 text-left font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.rows.slice(0, MAX_ROWS).map((row, r) => (
              <tr key={r} className="border-t">
                {row.map((v, c) => (
                  <td
                    key={c}
                    className={
                      typeof v === "number"
                        ? "px-2 py-1 text-right font-mono tabular-nums"
                        : "px-2 py-1"
                    }
                  >
                    {cell(v)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.rows.length > MAX_ROWS && (
        <p className="text-muted-foreground text-xs">
          {t("panel.preview.rows", {
            shown: MAX_ROWS,
            total: rows.rows.length,
            defaultValue: "First {{shown, number}} of {{total, number}} rows",
          })}
        </p>
      )}
    </>
  );
}

function Empty() {
  const { t } = useTranslation();
  return (
    <p className="text-muted-foreground text-xs">
      {t("panel.preview.empty", { defaultValue: "There is nothing to show for these settings." })}
    </p>
  );
}

function Stats({ preview }: { preview: LivePreviewResponse }) {
  const { t } = useTranslation();
  const metrics = Object.entries(preview.metrics ?? {});
  const tables = [readRows(preview.summary), readRows(preview.table)].filter((r) => r !== null);
  const boxes = tables.map(readBoxes).find((b) => b.length > 0) ?? [];
  if (metrics.length === 0 && tables.length === 0) return <Empty />;
  return (
    <div className="flex flex-col gap-3">
      {boxes.length > 0 && <BoxPlots boxes={boxes} />}
      {metrics.length > 0 && (
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs">
          {metrics.map(([name, v]) => (
            <div key={name} className="contents">
              <dt className="text-muted-foreground">
                {t(`metrics.names.${name}`, { defaultValue: name })}
              </dt>
              <dd className="text-right font-mono tabular-nums">{cell(v)}</dd>
            </div>
          ))}
        </dl>
      )}
      {tables.map((rows, i) => (
        <RowsTable key={i} rows={rows} />
      ))}
    </div>
  );
}

/** A warning as text: the engine's coded message, or the text it sent. */
function useWarnings(warnings: readonly unknown[] | null): string[] {
  const { t } = useTranslation();
  return (warnings ?? []).flatMap((w) => {
    if (typeof w === "string") return [w];
    if (typeof w !== "object" || w === null) return [];
    const { code, message_key: key, params } = w as Record<string, unknown>;
    const fallback = typeof code === "string" ? code : JSON.stringify(w);
    return [
      typeof key === "string"
        ? t(key, { ...(params as Record<string, unknown> | undefined), defaultValue: fallback })
        : fallback,
    ];
  });
}

export function PreviewView({ preview }: { preview: LivePreviewResponse }) {
  const warnings = useWarnings(preview.warnings);
  const table = preview.kind === "table" ? readRows(preview.table ?? preview.summary) : null;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {preview.kind === "spectra_before_after" && <SpectraPlot preview={preview} />}
      {preview.kind === "split" && <SplitBar counts={preview.split_counts ?? {}} />}
      {preview.kind === "stats" && <Stats preview={preview} />}
      {preview.kind === "table" && (table === null ? <Empty /> : <RowsTable rows={table} />)}
      {warnings.map((text, i) => (
        <p key={i} role="status" className="text-state-warning text-xs">
          {text}
        </p>
      ))}
    </div>
  );
}
