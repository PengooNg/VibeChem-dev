// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/Slider.tsx — every slider of the app: one thumb (`Slider`), two thumbs on one
// track (`RangeSlider`), and the − and + beside a slider (`StepperRow`).
//
// One look for all (`.slider`, `.slider-thumb` in index.css): a 4 px track filled up to the thumb, a
// 12 px thumb, 32 px to hit (UI_GUIDE.md §0 C1). `Slider` is the native input, so its keys, its value
// and its events are the browser's own. `RangeSlider` follows the WAI-ARIA slider pattern.
import { Minus, Plus } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { cn } from "./utils";

const RING = "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";
const STEP_BUTTON =
  "text-muted-foreground hover:text-foreground hover:bg-hover inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md " +
  "transition-[background-color,color,scale] duration-(--dur-1) ease-(--ease-out) enabled:active:scale-95 motion-reduce:transition-none " +
  `disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent ${RING}`;

const share = (value: number, min: number, max: number) =>
  max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;

export interface SliderProps extends Omit<
  ComponentProps<"input">,
  "type" | "min" | "max" | "value" | "defaultValue"
> {
  min: number;
  max: number;
  value: number;
}

export function Slider({ min, max, value, className, style, ...rest }: SliderProps) {
  return (
    <input
      {...rest}
      type="range"
      min={min}
      max={max}
      value={value}
      style={{ ...style, "--at": share(value, min, max) } as CSSProperties}
      className={cn("slider w-full rounded-md", RING, className)}
    />
  );
}

/** A slider between its − and + buttons, with its two ends below the track. */
export function StepperRow({
  ends,
  atMin,
  atMax,
  onStep,
  children,
}: {
  ends: readonly [string, string];
  atMin: boolean;
  atMax: boolean;
  onStep: (direction: -1 | 1) => void;
  /** The slider. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const decrease = t("inspector.decrease", { defaultValue: "Decrease" });
  const increase = t("inspector.increase", { defaultValue: "Increase" });
  return (
    // Aligned at the top: the buttons are centred on the track, not on the track and its ends.
    <div className="flex min-w-0 flex-1 items-start gap-1">
      <button
        type="button"
        aria-label={decrease}
        title={decrease}
        disabled={atMin}
        onClick={() => {
          onStep(-1);
        }}
        className={STEP_BUTTON}
      >
        <Minus aria-hidden size={14} />
      </button>
      <div className="min-w-0 flex-1">
        {children}
        <div
          aria-hidden
          className="text-muted-foreground pointer-events-none -mt-2 flex justify-between text-[11px] tabular-nums"
        >
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </div>
      </div>
      <button
        type="button"
        aria-label={increase}
        title={increase}
        disabled={atMax}
        onClick={() => {
          onStep(1);
        }}
        className={STEP_BUTTON}
      >
        <Plus aria-hidden size={14} />
      </button>
    </div>
  );
}

export type RangeEndName = "from" | "to";

/** The first and the last of whole numbers `min` to `max`, as two thumbs that never cross. */
export function RangeSlider({
  min,
  max,
  from,
  to,
  labels,
  valueText,
  onMove,
  className,
}: {
  min: number;
  max: number;
  from: number;
  to: number;
  labels: Readonly<Record<RangeEndName, string>>;
  valueText: (value: number) => string;
  onMove: (end: RangeEndName, value: number) => void;
  className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  /** The held thumb and how far from its middle it was taken; no `end` yet while both lie together. */
  const held = useRef<{ end: RangeEndName | null; grip: number } | null>(null);
  const [dragging, setDragging] = useState<RangeEndName | null>(null);
  const values = { from, to };

  const move = (end: RangeEndName, raw: number) => {
    const value = Math.min(max, Math.max(min, raw));
    const next = end === "from" ? Math.min(value, to) : Math.max(value, from);
    if (next !== values[end]) onMove(end, next);
  };
  const valueAt = (clientX: number): number => {
    const box = track.current?.getBoundingClientRect();
    if (box === undefined || box.width <= 0) return min;
    return Math.round(min + share(clientX, box.left, box.right) * (max - min));
  };
  const take = (end: RangeEndName) => {
    setDragging(end);
    // So that the arrow keys go on from where the pointer left it.
    track.current
      ?.querySelector<HTMLElement>(`[data-thumb="${end}"]`)
      ?.focus({ preventScroll: true });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const value = valueAt(event.clientX);
    const onThumb = (event.target as Element).closest("[data-thumb]") !== null;
    // The nearest one, also where the hit areas of the two overlap.
    const near = Math.abs(value - from) - Math.abs(value - to);
    const end = near < 0 || value < from ? "from" : near > 0 || value > to ? "to" : null;
    held.current = { end, grip: onThumb && end !== null ? value - values[end] : 0 };
    if (end !== null) {
      take(end);
      if (!onThumb) move(end, value);
    }
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const grab = held.current;
    if (grab === null) return;
    const value = valueAt(event.clientX) - grab.grip;
    if (grab.end === null) {
      // Both thumbs in one place: the direction of the pull says which one it is.
      if (value === from) return;
      grab.end = value < from ? "from" : "to";
      take(grab.end);
    }
    move(grab.end, value);
  };
  const release = () => {
    held.current = null;
    setDragging(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, end: RangeEndName) => {
    const step = event.shiftKey ? 10 : 1;
    const moves: Readonly<Record<string, number>> = {
      ArrowLeft: values[end] - step,
      ArrowDown: values[end] - step,
      ArrowRight: values[end] + step,
      ArrowUp: values[end] + step,
      PageDown: values[end] - 10,
      PageUp: values[end] + 10,
      Home: min,
      End: max,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    move(end, next);
  };

  const percent = (value: number) => share(value, min, max) * 100;
  return (
    <div className={cn("flex h-8 min-w-16 flex-1 items-center px-2", className)}>
      <div
        ref={track}
        className="relative h-8 w-full cursor-pointer touch-none select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <span
          aria-hidden
          className="absolute -inset-x-1.5 top-1/2 h-1 -translate-y-1/2 rounded-full bg-(--slider-track)"
        />
        <span
          aria-hidden
          className="bg-primary absolute top-1/2 h-1 -translate-y-1/2"
          style={{ left: `${String(percent(from))}%`, right: `${String(100 - percent(to))}%` }}
        />
        {(["from", "to"] as const).map((end) => (
          <div
            key={end}
            role="slider"
            tabIndex={0}
            data-thumb={end}
            data-dragging={dragging === end ? "" : undefined}
            aria-label={labels[end]}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={values[end]}
            aria-valuetext={valueText(values[end])}
            style={{ left: `${String(percent(values[end]))}%` }}
            className={cn(
              "absolute top-1/2 flex size-8 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-full data-dragging:cursor-grabbing",
              "focus-visible:outline-focus focus-visible:outline-2 focus-visible:-outline-offset-6",
            )}
            onKeyDown={(event) => {
              onKeyDown(event, end);
            }}
          >
            <span aria-hidden className="slider-thumb pointer-events-none block" />
          </div>
        ))}
      </div>
    </div>
  );
}
