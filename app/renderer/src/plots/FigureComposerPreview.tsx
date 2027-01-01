// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/FigureComposerPreview.tsx — the page of the figure composer, drawn to scale in
// points (1/72 inch) as `figures.py` will draw it. The titles are typed where they are printed.
import { type CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import {
  figureColours,
  type FigureComposerInput,
  type FigurePanel,
  type LivePreflight,
  MAX_LEGEND_SERIES,
  panelLetter,
  type PanelText,
} from "./figureComposer";

type Range = readonly [number, number];

const PT_PER_MM = 72 / 25.4;
const MAX_POINTS = 400;
/** The page is paper, so it stays white with dark ink in both themes. */
const INK = "#1a1a1a";
const FONT = '"DejaVu Sans", "Segoe UI", sans-serif';

/** The range of one axis with a margin of 5 % at each end, as in the file. */
function rangeOf(panels: readonly FigurePanel[], axis: "x" | "y"): Range {
  let low = Infinity;
  let high = -Infinity;
  for (const { series } of panels) {
    for (const item of series) {
      for (const value of item[axis]) {
        if (value < low) low = value;
        if (value > high) high = value;
      }
    }
  }
  if (!Number.isFinite(low)) return [0, 1];
  const margin = (high - low) * 0.05 || Math.abs(low) * 0.05 || 0.5;
  return [low - margin, high + margin];
}

/** Round values inside the range with `room` for that many steps, as matplotlib picks and writes them. */
function ticksOf([low, high]: Range, room: number): { value: number; text: string }[] {
  const rough = (high - low) / Math.min(9, Math.max(1, Math.floor(room)));
  const power = 10 ** Math.floor(Math.log10(rough));
  const steps = [0.5, 1, 2, 2.5, 5, 10].map((factor) => factor * power);
  // The smallest step that is not too small, or one below it when that leaves a single number.
  let at = steps.findIndex((step) => step >= rough * (1 - 1e-9));
  const count = (step: number) => Math.floor(high / step) - Math.ceil(low / step) + 1;
  while (at > 0 && count(steps[at] ?? 1) < 2) at -= 1;
  const step = steps[at] ?? power;
  const digits = Math.min(
    8,
    Math.max(0, ...[0, 1, 2].map((n) => n - Math.floor(Math.log10(step)))),
  );
  const values = Array.from({ length: count(step) }, (_, i) => (Math.ceil(low / step) + i) * step);
  // No more decimals than the numbers need, the same for all of them.
  const decimals = Array.from({ length: digits + 1 }, (_, n) => n).find((n) =>
    values.every((value) => Math.abs(value - Number(value.toFixed(n))) < step * 1e-6),
  );
  return values.map((value) => ({
    value,
    text: (value === 0 ? 0 : value).toFixed(decimals ?? digits).replace("-", "−"),
  }));
}

/** The width of a text in font sizes, as figures.py reckons it. */
const widthOf = (text: string) =>
  Array.from(text).reduce((sum, char) => sum + ((char.codePointAt(0) ?? 0) > 0x2e80 ? 1 : 0.62), 0);

/** `name` in at most `room` font sizes, cut in the middle (`_fitted_name` of figures.py). */
function fittedName(name: string, room: number): string {
  let kept = name.length;
  let short = name;
  while (widthOf(short) > room && kept > 2) {
    kept -= 1;
    const tail = Math.floor(kept / 2);
    short = `${name.slice(0, kept - tail).trimEnd()}…${name.slice(name.length - tail).trimStart()}`;
  }
  return short;
}

interface PanelLegend {
  entries: { name: string; colour: string | null }[];
  /** The length of the line beside a name, and the width of it all, in font sizes. */
  sample: number;
  width: number;
}

const at = (value: number) => value.toFixed(2);

/** Room round the plot of a panel for its numbers and titles, in font sizes, measured in saved files. */
const ROOM = {
  tight: { left: 4.3, top: 1.7, right: 0.6, bottom: 3.1 },
  normal: { left: 4.8, top: 1.85, right: 0.9, bottom: 3.7 },
  wide: { left: 5.3, top: 2.4, right: 1.1, bottom: 3.9 },
} as const;

export function FigurePreview({
  state,
  size,
  onText,
}: {
  state: FigureComposerInput;
  size: LivePreflight;
  onText: (panelId: string, text: Partial<PanelText>) => void;
}) {
  const { t } = useTranslation();
  const { panels, fontPt: em, linePt } = state;
  const several = panels.length > 1;
  const shareX = state.shareX && several;
  const shareY = state.shareY && several;
  const colours = figureColours(state);
  const names = [
    ...new Set(panels.flatMap((panel) => panel.series.map((series) => series.label ?? ""))),
  ].filter((name) => name !== "");
  const oneLegend =
    state.sharedLegend && several && names.length > 0 && names.length <= MAX_LEGEND_SERIES;
  /** The colour of each series of a panel (`_draw_panel` of figures.py). */
  const coloursOf = ({ series }: FigurePanel): string[] => {
    const labels = series.map((item) => item.label ?? "").filter((name) => name !== "");
    const own = [...new Set(labels)];
    // Lines with the same name are one group, when a legend can explain its colour.
    const repeated = own.length <= MAX_LEGEND_SERIES && own.length < labels.length;
    const styled = oneLegend ? names : repeated ? own : null;
    return series.map(({ label }, index) => {
      // A series that the legend does not name is grey.
      if (styled !== null && (label ?? "") === "") return "#999999";
      const number = styled === null ? index : styled.indexOf(label ?? "");
      return colours[number % colours.length] ?? INK;
    });
  };

  const width = size.widthMm * PT_PER_MM;
  const height = size.heightMm * PT_PER_MM;
  const cellW = width / size.columns;
  const cellH = (height - (oneLegend ? em * 2 : 0)) / size.rows;
  const allX = rangeOf(panels, "x");
  const allY = rangeOf(panels, "y");
  /** The legend right of each plot: as wide and as long as its panel allows (`_panel_legend`). */
  const legends = panels.map((panel): PanelLegend | null => {
    const own = [...new Set(panel.series.map((item) => item.label ?? ""))].filter(Boolean);
    if (oneLegend || own.length === 0 || own.length > MAX_LEGEND_SERIES) return null;
    const panelColours = coloursOf(panel);
    const sample = cellW / em > 25 ? 2 : 1;
    const room = Math.max(3, (0.4 * cellW) / em - sample - 1.6);
    const rows = Math.max(2, Math.floor((cellH / em - 2.5) / 1.35));
    const entries: PanelLegend["entries"] = own
      .slice(0, own.length > rows ? rows - 1 : rows)
      .map((name) => ({
        name: fittedName(name, room),
        colour: panelColours[panel.series.findIndex((item) => item.label === name)] ?? INK,
      }));
    if (own.length > rows) entries.push({ name: "…", colour: null });
    const longest = Math.max(...entries.map(({ name }) => widthOf(name)));
    return { entries, sample, width: longest + sample + 1.6 };
  });
  /** The frame of a panel, inside room for its numbers, titles and legend. */
  const room = ROOM[state.panelSpacing];
  const boxOf = (index: number) => {
    const left = em * room.left;
    const top = em * room.top;
    // The plots of one column are equally wide.
    const column = legends.filter((_, i) => i % size.columns === index % size.columns);
    const legend = Math.max(0, ...column.map((item) => item?.width ?? 0));
    return {
      x: (index % size.columns) * cellW + left,
      y: Math.floor(index / size.columns) * cellH + top,
      w: Math.max(em, cellW - left - em * (room.right + legend)),
      h: Math.max(em, cellH - top - em * room.bottom),
    };
  };
  /** A length in points as a CSS length: the page is as wide as its container. */
  const css = (points: number) => `calc(${at((points / width) * 100)} * 1cqw)`;

  return (
    <div
      className="relative mx-auto overflow-hidden bg-white"
      style={{
        containerType: "inline-size",
        aspectRatio: `${String(width)} / ${String(height)}`,
        width: `min(100%, calc(60vh * ${at(width / height)}))`,
      }}
    >
      <svg
        role="img"
        aria-label={t("plots.figure.preview")}
        data-frame-style={state.frameStyle}
        data-tick-direction={state.tickDirection}
        data-panel-spacing={state.panelSpacing}
        viewBox={`0 0 ${at(width)} ${at(height)}`}
        className="absolute inset-0 h-full w-full"
        style={{ fontFamily: FONT, fontSize: em, fill: INK }}
      >
        {panels.map((panel, index) => {
          const box = boxOf(index);
          const xRange = shareX ? allX : rangeOf([panel], "x");
          const yRange = shareY ? allY : rangeOf([panel], "y");
          // One shared axis has one direction: that of the first panel (as figures.py).
          const inverted = (shareX ? (panels[0] ?? panel) : panel).invert_x;
          const px = (value: number) => {
            const part = (value - xRange[0]) / (xRange[1] - xRange[0]);
            return box.x + (inverted ? 1 - part : part) * box.w;
          };
          const py = (value: number) =>
            box.y + (1 - (value - yRange[0]) / (yRange[1] - yRange[0])) * box.h;
          const xTicks = ticksOf(xRange, box.w / (em * 3));
          const yTicks = ticksOf(yRange, box.h / (em * 2));
          const tickLen = em * 0.35;
          const tickDir = state.tickDirection === "in" ? -1 : 1;
          const maxPoints = Math.max(
            40,
            Math.min(MAX_POINTS, Math.floor(4000 / Math.max(1, panel.series.length))),
          );
          const legend = legends[index] ?? null;
          const seriesColours = coloursOf(panel);
          const drawn = panel.series.map((series, number) => {
            const stride = Math.max(1, Math.ceil(series.x.length / maxPoints));
            return {
              colour: seriesColours[number] ?? INK,
              points: series.x.flatMap((x, i) => {
                const y = series.y[i];
                return i % stride === 0 && y !== undefined ? [[at(px(x)), at(py(y))]] : [];
              }),
            };
          });
          return (
            <g key={panel.id} data-panel={panel.id}>
              {several && state.panelLabels && (
                <text x={at(box.x)} y={at(box.y - em * 0.3)} fontWeight="bold">
                  {panelLetter(index, state.panelLetterStyle)}
                </text>
              )}
              {state.showGrid && (
                <g
                  data-grid
                  stroke="#cccccc"
                  strokeWidth={Math.max(0.4, linePt * 0.5)}
                  strokeDasharray="1.5 1.5"
                  opacity={0.8}
                >
                  {xTicks.map(({ value: tick }) => (
                    <line
                      key={`gx${String(tick)}`}
                      x1={at(px(tick))}
                      x2={at(px(tick))}
                      y1={at(box.y)}
                      y2={at(box.y + box.h)}
                    />
                  ))}
                  {yTicks.map(({ value: tick }) => (
                    <line
                      key={`gy${String(tick)}`}
                      x1={at(box.x)}
                      x2={at(box.x + box.w)}
                      y1={at(py(tick))}
                      y2={at(py(tick))}
                    />
                  ))}
                </g>
              )}
              <rect
                data-frame={state.frameStyle}
                x={at(box.x)}
                y={at(box.y)}
                width={at(box.w)}
                height={at(box.h)}
                fill="none"
                stroke={state.frameStyle === "box" ? INK : "none"}
                strokeWidth={linePt * 0.8}
              />
              {state.frameStyle === "open" && (
                <path
                  data-frame-axes="open"
                  d={`M${at(box.x)},${at(box.y)} V${at(box.y + box.h)} H${at(box.x + box.w)}`}
                  fill="none"
                  stroke={INK}
                  strokeWidth={linePt * 0.8}
                />
              )}
              <g data-ticks={state.tickDirection} stroke={INK} strokeWidth={linePt * 0.7}>
                {xTicks.map(({ value: tick }) => (
                  <line
                    key={`tx${String(tick)}`}
                    x1={at(px(tick))}
                    x2={at(px(tick))}
                    y1={at(box.y + box.h)}
                    y2={at(box.y + box.h + tickDir * tickLen)}
                  />
                ))}
                {yTicks.map(({ value: tick }) => (
                  <line
                    key={`ty${String(tick)}`}
                    x1={at(box.x)}
                    x2={at(box.x - tickDir * tickLen)}
                    y1={at(py(tick))}
                    y2={at(py(tick))}
                  />
                ))}
              </g>
              {xTicks.map(({ value: tick, text }) => (
                <text
                  key={`x${String(tick)}`}
                  x={at(px(tick))}
                  y={at(box.y + box.h + em * 1.2)}
                  textAnchor="middle"
                >
                  {text}
                </text>
              ))}
              {yTicks.map(({ value: tick, text }) => (
                <text
                  key={`y${String(tick)}`}
                  x={at(box.x - em * 0.4)}
                  y={at(py(tick) + em * 0.35)}
                  textAnchor="end"
                >
                  {text}
                </text>
              ))}
              {drawn.map(({ colour, points }, number) =>
                panel.kind === "line" ? (
                  <polyline
                    key={number}
                    points={points.map((point) => point.join(",")).join(" ")}
                    fill="none"
                    stroke={colour}
                    strokeWidth={linePt}
                    strokeLinejoin="round"
                  />
                ) : (
                  <g key={number} fill={colour}>
                    {points.map(([x, y], i) => (
                      <circle key={i} cx={x} cy={y} r={linePt * 1.25} />
                    ))}
                  </g>
                ),
              )}
              {legend?.entries.map(({ name, colour }, row) => {
                const x = box.x + box.w + em * 0.8;
                const y = box.y + em * (0.9 + 1.35 * row);
                const end = x + em * legend.sample;
                return (
                  <g key={name}>
                    {colour !== null &&
                      (panel.kind === "line" ? (
                        <line
                          x1={at(x)}
                          x2={at(end)}
                          y1={at(y - em * 0.35)}
                          y2={at(y - em * 0.35)}
                          stroke={colour}
                          strokeWidth={linePt}
                        />
                      ) : (
                        <ellipse
                          cx={at((x + end) / 2)}
                          cy={at(y - em * 0.35)}
                          rx={linePt * 1.25}
                          ry={linePt * 1.25}
                          fill={colour}
                        />
                      ))}
                    <text x={at(end + em * 0.6)} y={at(y)}>
                      {name}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
        {oneLegend && (
          <text data-shared-legend x={at(width / 2)} y={at(height - em * 0.7)} textAnchor="middle">
            {names.map((name, index) => (
              <tspan
                key={name}
                fill={colours[index % colours.length]}
                dx={index === 0 ? 0 : at(em)}
              >
                {name}
              </tspan>
            ))}
          </text>
        )}
      </svg>
      {panels.map((panel, index) => {
        const box = boxOf(index);
        const letter = several ? panelLetter(index, "a") : "";
        const field = (key: keyof PanelText, label: string, place: CSSProperties) => (
          <input
            type="text"
            aria-label={`${label} ${letter}`.trim()}
            title={panel[key] ?? undefined}
            placeholder={label}
            value={panel[key] ?? ""}
            onChange={(event) => {
              const { value } = event.target;
              onText(panel.id, { [key]: value === "" ? null : value });
            }}
            className="focus-visible:outline-focus absolute cursor-text rounded-sm bg-transparent text-center text-ellipsis placeholder:text-transparent hover:bg-black/5 hover:placeholder:text-neutral-500 focus-visible:outline-2 focus-visible:placeholder:text-neutral-500"
            style={{
              color: INK,
              fontFamily: FONT,
              fontSize: css(em),
              height: css(em * 1.5),
              ...place,
            }}
          />
        );
        return (
          <div key={panel.id}>
            {field("title", t("plots.figure.chart_title"), {
              left: css(box.x + (box.w - cellW) / 2),
              width: css(cellW),
              top: css(box.y - em * 1.6),
            })}
            {field("x_label", t("plots.figure.x_title"), {
              left: css(box.x + (box.w - cellW) / 2),
              width: css(cellW),
              top: css(box.y + box.h + em * 1.5),
            })}
            {field("y_label", t("plots.figure.y_title"), {
              left: css(box.x - em * 3.9 - cellH / 2),
              width: css(cellH),
              top: css(box.y + box.h / 2 - em * 0.75),
              transform: "rotate(-90deg)",
            })}
          </div>
        );
      })}
    </div>
  );
}
