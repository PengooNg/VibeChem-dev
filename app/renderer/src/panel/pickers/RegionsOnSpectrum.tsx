// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/RegionsOnSpectrum.tsx — the parts of the spectrum a block works on,
// drawn on the average spectrum or typed as numbers. No region means the whole spectrum. A region is a
// brush: its middle moves it, its edges resize it, and a drag beside it draws another one.
import { Plus, Trash2 } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { FOCUS, ICON_BUTTON } from "@/panel/FieldRow";
import { NumberField } from "@/panel/NumberControls";
import { isOpenBound, openBound, type Range, roundOnAxis, toRanges } from "@/panel/paramUi";
import type { SpectrumGuide } from "@/panel/spectraPath";
import { panWindow } from "@/plots/rangeWindow";
import { Button } from "@/ui/Button";
import { SliderThumb } from "@/ui/Slider";
import { cn } from "@/ui/utils";

import { axisView, overlapping } from "./axisView";
import { SpectrumStrip } from "./spectrumStrip";

/** A shorter drag is a click that slipped. */
const MIN_SHARE = 0.01;
const isWhole = (ranges: readonly Range[]) => ranges.every((range) => range.every(isOpenBound));

export interface RegionsOnSpectrumProps {
  id: string;
  labelId: string;
  value: unknown;
  spectrum: SpectrumGuide | null;
  /** The block joins the regions, so a part in two of them counts once. */
  joined?: boolean;
  hasError?: boolean;
  onPreview: (value: Range[]) => void;
  onCommit: (value: Range[]) => void;
}

export function RegionsOnSpectrum({
  id,
  labelId,
  value,
  spectrum,
  joined = false,
  hasError = false,
  onPreview,
  onCommit,
}: RegionsOnSpectrumProps) {
  const { t } = useTranslation();
  const strip = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<Range[] | null>(null);
  const [held, setHeld] = useState<{ index: number; side: 0 | 1 } | null>(null);
  /** The region that is moved as a whole: where it was taken, and what it was. */
  const [grabbed, setGrabbed] = useState<{ index: number; at: number; from: Range } | null>(null);
  /** Where a new region was begun, and the regions there were. */
  const [begun, setBegun] = useState<{ at: number; before: Range[] } | null>(null);
  const stored = toRanges(value);
  const ranges = dragged ?? stored;
  const whole = isWhole(ranges);
  const view = axisView(spectrum);
  const overlap = joined ? overlapping(ranges) : null;

  const preview = (next: Range[]) => {
    setDragged(next);
    onPreview(next);
  };
  const release = () => {
    setHeld(null);
    setGrabbed(null);
    if (dragged === null) return;
    setDragged(null);
    onCommit(dragged);
  };
  const moved = (index: number, side: 0 | 1, target: number): Range[] =>
    ranges.map((range, i) => {
      if (i !== index || view === null) return range;
      const v = roundOnAxis(view.clamp(target), view.span);
      return side === 0 ? [Math.min(v, range[1]), range[1]] : [range[0], Math.max(v, range[0])];
    });
  /** Region `index` with its low end at `low` and its width kept, on the axis. */
  const panned = (index: number, from: Range, low: number): Range[] =>
    ranges.map((range, i) => {
      if (i !== index || view === null) return range;
      const track = { min: view.from, max: view.to, minSpan: 0 };
      const [a, b] = panWindow(track, from, low);
      return [roundOnAxis(a, view.span), roundOnAxis(b, view.span)];
    });
  const pointedAt = (event: ReactPointerEvent): number | null => {
    const box = strip.current?.getBoundingClientRect();
    return box === undefined || box.width === 0 || view === null
      ? null
      : view.at(event.clientX, box);
  };

  // ---- A new region: drag over the spectrum ----
  const onBegin = (event: ReactPointerEvent<HTMLDivElement>) => {
    const at = pointedAt(event);
    if (at === null || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setBegun({ at, before: whole ? [] : stored });
  };
  const onDraw = (event: ReactPointerEvent) => {
    const at = pointedAt(event);
    if (begun === null || at === null || view === null) return;
    const ends = [begun.at, at].map((v) => roundOnAxis(view.clamp(v), view.span));
    const [low, high] = [Math.min(...ends), Math.max(...ends)];
    if (high - low >= view.span * MIN_SHARE) preview([...begun.before, [low, high]]);
  };
  const onEnd = () => {
    setBegun(null);
    if (begun !== null) release();
  };

  const onHandleMove = (event: ReactPointerEvent) => {
    const at = pointedAt(event);
    if (held !== null && at !== null) preview(moved(held.index, held.side, at));
  };
  const onHandleKey = (event: ReactKeyboardEvent, index: number, side: 0 | 1) => {
    const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const range = ranges[index];
    if (direction === 0 || range === undefined || view === null) return;
    event.preventDefault();
    const step =
      (view.span / (event.shiftKey ? 20 : 200)) * (view.inverted ? -direction : direction);
    preview(moved(index, side, view.clamp(range[side]) + step));
  };

  const onGrabMove = (event: ReactPointerEvent) => {
    const at = pointedAt(event);
    if (grabbed === null || at === null) return;
    const { index, from } = grabbed;
    const next = panned(index, from, from[0] + at - grabbed.at);
    if (next[index]?.[0] !== ranges[index]?.[0]) preview(next);
  };
  const onGrabKey = (event: ReactKeyboardEvent, index: number) => {
    const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const range = ranges[index];
    if (direction === 0 || range === undefined || view === null) return;
    event.preventDefault();
    const step =
      (view.span / (event.shiftKey ? 20 : 200)) * (view.inverted ? -direction : direction);
    preview(panned(index, range, range[0] + step));
  };

  const sideLabel = (index: number, side: 0 | 1) =>
    t(side === 0 ? "panel.range.low" : "panel.range.high", { n: index + 1 });
  /** Both parts of a region in one row; an open end reads "Start" or "End". */
  const bound = (index: number, side: 0 | 1, range: Range) => (
    <NumberField
      id={index === 0 && side === 0 ? id : undefined}
      aria-label={sideLabel(index, side)}
      value={isOpenBound(range[side]) ? null : range[side]}
      allowEmpty
      placeholder={t(side === 0 ? "panel.range.from_start" : "panel.range.to_end")}
      hasError={hasError}
      unit={view?.unit}
      className="w-0 flex-1"
      onCommit={(next) => {
        const end = next ?? openBound(side);
        onCommit(
          ranges.map((r, i): Range => {
            if (i !== index) return r;
            const other = r[side === 0 ? 1 : 0];
            return [Math.min(end, other), Math.max(end, other)];
          }),
        );
      }}
    />
  );

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2">
      {view !== null && spectrum !== null && (
        <SpectrumStrip
          view={view}
          spectrum={spectrum}
          stripRef={strip}
          className="cursor-crosshair"
          onPointerDown={onBegin}
          onPointerMove={onDraw}
          onPointerUp={onEnd}
          onPointerCancel={onEnd}
          onLostPointerCapture={onEnd}
          bands={ranges.map((range, index) => {
            const [a, b] = [view.percent(range[0]), view.percent(range[1])];
            return (
              <rect
                key={index}
                data-testid="range-band"
                x={`${String(Math.min(a, b))}%`}
                width={`${String(Math.abs(a - b))}%`}
                height="100%"
                fill="var(--primary)"
                fillOpacity={0.18}
              />
            );
          })}
        >
          {!whole &&
            ranges.map((range, index) => {
              // An open end has no width to keep, and one off the axis no place to move it from.
              if (range.some((v) => view.clamp(v) !== v)) return null;
              const [a, b] = [view.percent(range[0]), view.percent(range[1])];
              return (
                <div
                  key={`move:${String(index)}`}
                  role="slider"
                  tabIndex={0}
                  data-dragging={grabbed?.index === index ? "" : undefined}
                  aria-label={t("panel.range.move", {
                    n: index + 1,
                    defaultValue: "Move range {{n}}",
                  })}
                  aria-valuemin={view.from}
                  aria-valuemax={view.to - (range[1] - range[0])}
                  aria-valuenow={range[0]}
                  aria-valuetext={`${view.text(range[0])} – ${view.text(range[1])}`}
                  style={{
                    left: `${String(Math.min(a, b))}%`,
                    width: `${String(Math.abs(a - b))}%`,
                  }}
                  onPointerDown={(event) => {
                    event.stopPropagation(); // not the start of a new region
                    const at = pointedAt(event);
                    if (event.button !== 0 || at === null) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setGrabbed({ index, at, from: range });
                  }}
                  onPointerMove={onGrabMove}
                  onPointerUp={release}
                  onPointerCancel={release}
                  onLostPointerCapture={release}
                  onKeyDown={(event) => {
                    onGrabKey(event, index);
                  }}
                  onKeyUp={release}
                  onBlur={release}
                  className={cn(
                    "hover:bg-primary/10 data-dragging:bg-primary/15 absolute inset-y-0 cursor-grab touch-none transition-colors duration-(--dur-1) data-dragging:cursor-grabbing motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
                    FOCUS,
                  )}
                />
              );
            })}
          {!whole &&
            ranges.map((range, index) =>
              ([0, 1] as const).map((side) => {
                // The grab area lies outside the band, so a narrow band keeps both edges in reach.
                const leftEdge = (side === 0) !== view.inverted;
                return (
                  <div
                    key={`${String(index)}:${String(side)}`}
                    role="slider"
                    tabIndex={0}
                    data-dragging={held?.index === index && held.side === side ? "" : undefined}
                    aria-label={sideLabel(index, side)}
                    aria-valuemin={view.from}
                    aria-valuemax={view.to}
                    aria-valuenow={view.clamp(range[side])}
                    aria-valuetext={view.text(view.clamp(range[side]))}
                    style={{ left: `${String(view.percent(range[side]))}%` }}
                    onPointerDown={(event) => {
                      event.stopPropagation(); // not the start of a new region
                      event.currentTarget.setPointerCapture(event.pointerId);
                      setHeld({ index, side });
                    }}
                    onPointerMove={onHandleMove}
                    onPointerUp={release}
                    onPointerCancel={release}
                    onLostPointerCapture={release}
                    onKeyDown={(event) => {
                      onHandleKey(event, index, side);
                    }}
                    onKeyUp={release}
                    onBlur={release}
                    className={cn(
                      "group/thumb absolute inset-y-0 flex w-8 cursor-ew-resize touch-none items-center rounded-sm",
                      leftEdge ? "-translate-x-[calc(100%-1px)] justify-end" : "-translate-x-px",
                      FOCUS,
                    )}
                  >
                    <span aria-hidden className="bg-primary absolute inset-y-0 w-0.5" />
                    <SliderThumb className="relative" />
                  </div>
                );
              }),
            )}
        </SpectrumStrip>
      )}

      {!whole &&
        ranges.map((range, index) => (
          // The number of regions is in the key, so a removed row takes its unfinished text with it.
          <div
            key={`${String(ranges.length)}:${String(index)}`}
            className="flex items-center gap-1.5"
          >
            {bound(index, 0, range)}
            <span aria-hidden className="text-muted-foreground">
              –
            </span>
            {bound(index, 1, range)}
            <button
              type="button"
              aria-label={t("panel.range.remove", { n: index + 1 })}
              title={t("panel.range.remove", { n: index + 1 })}
              onClick={() => {
                const rest = ranges.filter((_, i) => i !== index);
                onCommit(rest.length > 0 ? rest : [[openBound(0), openBound(1)]]);
              }}
              className={ICON_BUTTON}
            >
              <Trash2 aria-hidden size={16} />
            </button>
          </div>
        ))}
      {overlap !== null && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("panel.range.overlap", { a: overlap[0], b: overlap[1] })}
        </p>
      )}
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
        {whole && <span className="text-sm">{t("panel.range.whole")}</span>}
        <Button
          className="text-xs"
          disabled={view === null}
          title={view === null ? t("panel.pick.connect") : t("panel.range.draw")}
          onClick={() => {
            if (view === null) return;
            const added = [0.4, 0.6].map((share) =>
              roundOnAxis(view.from + view.span * share, view.span),
            );
            onCommit([...(whole ? [] : ranges), [added[0] ?? view.from, added[1] ?? view.to]]);
          }}
        >
          <Plus aria-hidden size={16} />
          {t("panel.range.add")}
        </Button>
      </div>
    </div>
  );
}
