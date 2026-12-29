// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/PlotRangeSlider.tsx — thin overview strip under a plot: drag its window to move
// along the x axis, drag its edges to resize it, or use the arrow keys on either edge or the window. A
// press beside the window brings it there, and a drag goes on from that.
import {
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { SliderThumb } from "@/ui/Slider";
import { useGlide } from "@/ui/useGlide";
import { cn } from "@/ui/utils";

import type { PlotArea } from "./chartView";
import { linear, traceLine, tracePlan, valueRange } from "./lineTrace";
import { fitWindow, moveEdge, panWindow, type RangeTrack, type RangeWindow } from "./rangeWindow";
import { formatValue } from "./units";

/** Drawing units of the overview line; the strip stretches them to its own size. */
const WIDTH = 400;
const HEIGHT = 24;
/** The window is never narrower than this share of the axis. */
const MIN_SHARE = 1 / 200;

type Part = "low" | "high" | "window";

interface RangePartProps extends ComponentProps<"div"> {
  part: Part;
  disabled: boolean;
  dragging: boolean;
  onGrab: (event: PointerEvent<HTMLElement>, part: Part) => void;
  onKey: (event: KeyboardEvent<HTMLElement>, part: Part) => void;
}

/** The window or one of its edges: a slider for the pointer and the keyboard. */
function RangePart({ part, disabled, dragging, onGrab, onKey, ...rest }: RangePartProps) {
  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      data-range={part}
      data-dragging={dragging ? "" : undefined}
      onPointerDown={(event) => {
        onGrab(event, part);
      }}
      onKeyDown={(event) => {
        onKey(event, part);
      }}
      {...rest}
    />
  );
}

interface PlotRangeSliderProps {
  /** The whole x axis. */
  min: number;
  max: number;
  /** The visible part, low value first. */
  value: RangeWindow;
  onChange: (value: RangeWindow) => void;
  /** Name of the x axis, for the accessible names. */
  label: string;
  valueText?: (value: number) => string;
  /** The axis runs right to left. */
  inverted?: boolean;
  /** A locked view shows the strip but does not move it. */
  disabled?: boolean;
  /** The data in small: one line over the whole axis, x ascending. */
  overview?: { x: ArrayLike<number>; y: ArrayLike<number> } | undefined;
  /** Where the plot area lies, so the strip sits right under it. */
  area?: Pick<PlotArea, "left" | "width"> | undefined;
}

export function PlotRangeSlider({
  min,
  max,
  value,
  onChange,
  label,
  valueText = (at) => formatValue(at, 5),
  inverted = false,
  disabled = false,
  overview,
  area,
}: PlotRangeSliderProps) {
  const { t } = useTranslation();
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ part: Part; from: number; range: RangeWindow } | null>(null);
  const [dragging, setDragging] = useState<Part | null>(null);
  /** The window follows the plot, a drag and a key at once; only a press beside it lets it glide. */
  const direct = useRef(true);
  const span = max - min;
  const track: RangeTrack = { min, max, minSpan: span * MIN_SHARE };
  const range = fitWindow(track, value);

  const line = useMemo(() => {
    const heights = overview === undefined ? null : valueRange([overview.y]);
    if (overview === undefined || heights === null) return "";
    const toX = inverted ? linear(min, max, WIDTH, 0) : linear(min, max, 0, WIDTH);
    let path = "";
    const add = (command: string) => (x: number, y: number) => {
      path += `${command}${x.toFixed(1)} ${y.toFixed(1)}`;
    };
    traceLine(
      { moveTo: add("M"), lineTo: add("L") },
      overview.y,
      tracePlan(overview.x, 0, overview.x.length - 1, toX),
      linear(heights[0], heights[1], HEIGHT - 3, 3),
    );
    return path;
  }, [overview, min, max, inverted]);

  /** Position on the strip, 0 to 1 from the left. */
  const at = (x: number): number => (span > 0 ? (inverted ? max - x : x - min) / span : 0);
  const [lowAt, highAt] = [at(range[0]), at(range[1])];
  useGlide(strip, "--low", lowAt, direct);
  useGlide(strip, "--high", highAt, direct);

  if (!(span > 0)) return null;

  /** The change in x of a move to the right by `share` of the strip. */
  const right = (share: number): number => (inverted ? -1 : 1) * share * span;

  const move = (part: Part, from: RangeWindow, by: number): void => {
    const next =
      part === "window"
        ? panWindow(track, from, from[0] + by)
        : moveEdge(track, from, part, (part === "low" ? from[0] : from[1]) + by);
    if (next[0] !== range[0] || next[1] !== range[1]) onChange(next);
  };

  const onGrab = (event: PointerEvent<HTMLElement>, part: Part): void => {
    event.stopPropagation();
    if (disabled || event.button !== 0) return;
    drag.current = { part, from: event.clientX, range };
    setDragging(part);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onSlide = (event: PointerEvent<HTMLElement>): void => {
    const width = strip.current?.getBoundingClientRect().width ?? 0;
    if (drag.current === null || disabled || width <= 0) return;
    const { part, from, range: start } = drag.current;
    direct.current = true;
    move(part, start, right((event.clientX - from) / width));
  };
  /** Also when the pointer is lost without a release. */
  const onRelease = (): void => {
    drag.current = null;
    direct.current = true;
    setDragging(null);
  };
  /** A press beside the window brings its centre there, and holds it. */
  const onStripDown = (event: PointerEvent<HTMLElement>): void => {
    const box = strip.current?.getBoundingClientRect();
    if (disabled || event.button !== 0 || box === undefined || box.width <= 0) return;
    const share = (event.clientX - box.left) / box.width;
    const centre = inverted ? max - share * span : min + share * span;
    const next = panWindow(track, range, centre - (range[1] - range[0]) / 2);
    direct.current = false;
    drag.current = { part: "window", from: event.clientX, range: next };
    setDragging("window");
    event.currentTarget.setPointerCapture(event.pointerId);
    onChange(next);
  };

  const onKey = (event: KeyboardEvent<HTMLElement>, part: Part): void => {
    if (disabled || event.nativeEvent.isComposing) return;
    const step = event.shiftKey ? 0.1 : 0.01;
    // Left and right follow the picture; up, down, Home and End follow the value.
    const moves: Record<string, number> = {
      ArrowRight: right(step),
      ArrowLeft: right(-step),
      ArrowUp: step * span,
      ArrowDown: -step * span,
      PageUp: 0.1 * span,
      PageDown: -0.1 * span,
      Home: -span,
      End: span,
    };
    const by = moves[event.key];
    if (by === undefined) return;
    event.preventDefault();
    move(part, range, by);
  };

  const actions = { disabled, onGrab, onKey };
  const edge = (part: "low" | "high") => {
    const x = part === "low" ? range[0] : range[1];
    // The hit area reaches outwards, so the two edges of a narrow window stay apart.
    const onLeft = (part === "low") !== inverted;
    return (
      <RangePart
        part={part}
        dragging={dragging === part}
        {...actions}
        aria-label={
          part === "low"
            ? t("plots.view.range_low", {
                defaultValue: "Lowest visible value: {{axis}}",
                axis: label,
              })
            : t("plots.view.range_high", {
                defaultValue: "Highest visible value: {{axis}}",
                axis: label,
              })
        }
        aria-valuemin={part === "low" ? min : range[0]}
        aria-valuemax={part === "low" ? range[1] : max}
        aria-valuenow={x}
        aria-valuetext={valueText(x)}
        style={{ left: `calc(var(--${part}) * 100%)` }}
        className={cn(
          "group/thumb focus-visible:outline-focus absolute inset-y-0 flex w-8 touch-none items-center rounded-sm focus-visible:outline-2",
          // The two capsules bracket the window from outside and never touch.
          onLeft ? "-translate-x-6 justify-end pr-2" : "-translate-x-2 justify-start pl-2",
          disabled ? "cursor-not-allowed" : "cursor-ew-resize",
        )}
      >
        <SliderThumb />
      </RangePart>
    );
  };

  return (
    <div
      role="group"
      aria-label={t("plots.view.range", { defaultValue: "Visible range" })}
      aria-disabled={disabled}
      style={area === undefined ? undefined : { marginLeft: area.left, width: area.width }}
      className={`h-8 min-w-0 select-none ${disabled ? "opacity-45" : ""}`}
    >
      {/* The parts capture the pointer; what they get rises to here. */}
      <div
        ref={strip}
        onPointerDown={onStripDown}
        onPointerMove={onSlide}
        onPointerUp={onRelease}
        onPointerCancel={onRelease}
        onLostPointerCapture={onRelease}
        style={{ "--low": lowAt, "--high": highAt } as CSSProperties}
        className="relative flex h-8 touch-none items-center"
      >
        <svg
          aria-hidden
          viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
          preserveAspectRatio="none"
          className="bg-surface-2 h-6 w-full rounded-sm"
        >
          <path
            d={line}
            fill="none"
            stroke="var(--text-muted)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <RangePart
          part="window"
          dragging={dragging === "window"}
          {...actions}
          aria-label={t("plots.view.range_window", {
            defaultValue: "Move the visible range: {{axis}}",
            axis: label,
          })}
          aria-valuemin={min}
          aria-valuemax={max - (range[1] - range[0])}
          aria-valuenow={range[0]}
          aria-valuetext={`${valueText(range[0])} – ${valueText(range[1])}`}
          style={{
            left: `calc(var(--${inverted ? "high" : "low"}) * 100%)`,
            right: `calc((1 - var(--${inverted ? "low" : "high"})) * 100%)`,
          }}
          className={cn(
            "group focus-visible:outline-focus absolute inset-y-0 touch-none focus-visible:outline-2",
            disabled ? "cursor-not-allowed" : "cursor-grab data-dragging:cursor-grabbing",
          )}
        >
          <span
            aria-hidden
            className="border-primary bg-primary/15 group-data-dragging:bg-primary/25 absolute inset-x-0 inset-y-1 border-y transition-colors duration-(--dur-1) motion-reduce:transition-none in-data-[motion=reduced]:transition-none"
          />
        </RangePart>
        {edge("low")}
        {edge("high")}
      </div>
    </div>
  );
}
