// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/Slider.tsx — every slider of the app: one thumb (`Slider`), two thumbs on one
// track (`RangeSlider`), and the − and + beside a slider (`StepperRow`). The brushes on a spectrum
// and under a plot take their thumb (`SliderThumb`) from here and move as these do (useGlide.ts).
//
// Two looks. `capsule`: a 4 px track and an upright 6 × 16 px pill. `ruler`: a hairline over a scale,
// and a 10 px diamond. Both have 32 px to hit (UI_GUIDE.md §0 C1).
//
// The thumb is under the pointer while it is dragged and at once where a key puts it. Any other new
// value (a press on the track, − and +, Undo, a typed number) glides there on a critically damped
// spring with a small pulse. Reduced motion, of the system or of All settings, switches both off.
//
// `Slider` is the native input, so its keys, its value and its events are the browser's own; only
// what it looks like is drawn beside it. `RangeSlider` follows the WAI-ARIA slider pattern.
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

import { useGlide } from "./useGlide";
import { useHoldRepeat } from "./useHoldRepeat";
import { cn } from "./utils";

const RING = "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";
const STILL = "motion-reduce:transition-none in-data-[motion=reduced]:transition-none";
const STEP_BUTTON =
  "text-muted-foreground inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md " +
  "transition-[background-color,color,scale] duration-(--dur-1) ease-(--ease-out) " +
  "not-aria-disabled:hover:text-foreground not-aria-disabled:hover:bg-hover not-aria-disabled:active:scale-95 " +
  `aria-disabled:cursor-not-allowed aria-disabled:opacity-40 ${STILL} ${RING}`;

const share = (value: number, min: number, max: number) =>
  max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;

export type SliderVariant = "capsule" | "ruler";

// ---- Look ----

/** The drawn thumb. It takes its state from the nearest `group/thumb`, and never the pointer. */
export function SliderThumb({
  variant = "capsule",
  className,
  ...rest
}: ComponentProps<"span"> & { variant?: SliderVariant }) {
  return (
    <span
      {...rest}
      aria-hidden
      data-variant={variant}
      className={cn(
        "bg-primary pointer-events-none block shrink-0 shadow-(--thumb-shadow)",
        `transition-[scale,box-shadow] duration-(--dur-1) ease-(--ease-out) ${STILL}`,
        "group-hover/thumb:scale-110",
        "group-active/thumb:scale-115 group-active/thumb:shadow-[var(--thumb-shadow),0_2px_6px_rgb(15_23_42/0.25)]",
        "group-data-dragging/thumb:scale-115 group-data-dragging/thumb:shadow-[var(--thumb-shadow),0_2px_6px_rgb(15_23_42/0.25)]",
        variant === "capsule" ? "h-4 w-1.5 rounded-full" : "size-2.5 rotate-45",
        className,
      )}
    />
  );
}

/** Twenty parts, every fifth line longer. */
const lines = (parts: number) =>
  `repeating-linear-gradient(to right, var(--muted-foreground) 0 1px, transparent 1px calc((100% - 1px) / ${String(parts)}))`;
const SCALE: CSSProperties = {
  backgroundImage: `${lines(20)}, ${lines(4)}`,
  backgroundSize: "100% 3px, 100% 6px",
  backgroundRepeat: "no-repeat",
};

/** The line the thumb runs on, filled between two CSS lengths from its ends. */
function Track({
  variant,
  left,
  right,
  className,
  unset = false,
}: {
  variant: SliderVariant;
  left: string;
  right: string;
  /** Nothing is chosen: the line stays bare. */
  unset?: boolean;
  /** How far the line reaches past the middle of the thumb at both ends. */
  className: string;
}) {
  const line = cn(
    "absolute top-1/2 -translate-y-1/2",
    variant === "capsule" ? "h-1 rounded-full" : "h-0.5",
  );
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      <span className={cn(line, "bg-(--slider-track)", className)} />
      {!unset && <span className={cn(line, "bg-primary")} style={{ left, right }} />}
      {variant === "ruler" && (
        <span
          data-testid="slider-scale"
          className="absolute inset-x-0 top-[calc(50%+8px)] h-1.5 opacity-60"
          style={SCALE}
        />
      )}
    </span>
  );
}

// ---- One thumb ----

export interface SliderProps extends Omit<
  ComponentProps<"input">,
  "type" | "min" | "max" | "value" | "defaultValue" | "dir"
> {
  min: number;
  max: number;
  value: number;
  variant?: SliderVariant;
  /**
   * The values fall from left to right, as wavenumbers are drawn. ← and → follow the picture, ↑ and ↓
   * the value.
   */
  descending?: boolean;
}

/** `className` and `style` go to the box around the slider. */
export function Slider({
  min,
  max,
  value,
  variant = "capsule",
  descending = false,
  className,
  style,
  ...rest
}: SliderProps) {
  const box = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  /** A drag or a key moves it now. */
  const direct = useRef(false);
  const at = share(value, min, max);
  useGlide(box, "--at", at, direct, thumb);
  const follow = () => {
    direct.current = true;
  };
  const settle = () => {
    direct.current = false;
  };
  const place = "calc(var(--at) * 100%)";
  const lowEnd = variant === "capsule" ? "-3px" : "0px";
  const fromEnd = "calc((1 - var(--at)) * 100%)";
  return (
    <div
      ref={box}
      data-slider={variant}
      style={{ ...style, "--at": at } as CSSProperties}
      className={cn(
        "group/thumb relative h-8 w-full min-w-16 has-disabled:pointer-events-none has-disabled:opacity-45",
        className,
      )}
      // The press itself is a jump; only what comes after it is a drag.
      onPointerDown={settle}
      onPointerMove={(event) => {
        if (event.buttons !== 0) follow();
      }}
      onPointerUp={settle}
      onPointerCancel={settle}
      onLostPointerCapture={settle}
      onKeyDown={follow}
      onKeyUp={settle}
      onBlur={settle}
    >
      <input
        {...rest}
        type="range"
        dir={descending ? "rtl" : undefined}
        min={min}
        max={max}
        value={value}
        // The native thumb is unseen, as wide as the drawn one and 32 px high (C1). The browser does
        // not move it on a press on itself: a wider one would swallow the presses near its end. The
        // padding and half the thumb make the 16 px the drawn line stands in.
        className={cn(
          "absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-md bg-transparent px-[13px] disabled:cursor-not-allowed",
          "[&::-webkit-slider-runnable-track]:h-8 [&::-webkit-slider-runnable-track]:bg-transparent",
          "[&::-webkit-slider-thumb]:h-8 [&::-webkit-slider-thumb]:w-1.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:bg-transparent",
          RING,
        )}
      />
      <span aria-hidden className="pointer-events-none absolute inset-x-4 inset-y-0">
        <Track
          variant={variant}
          // Filled from the very end of the line, which reaches past the middle of the thumb.
          left={descending ? fromEnd : lowEnd}
          right={descending ? lowEnd : fromEnd}
          className={variant === "capsule" ? "-inset-x-[3px]" : "inset-x-0"}
        />
        <span
          className="absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2"
          style={{ left: descending ? fromEnd : place }}
        >
          <SliderThumb ref={thumb} variant={variant} />
        </span>
      </span>
    </div>
  );
}

// ---- − and + ----

function StepButton({
  direction,
  name,
  ended,
  onStep,
  onStepEnd,
}: {
  direction: -1 | 1;
  name: string;
  ended: boolean;
  onStep: (direction: -1 | 1) => void;
  onStepEnd?: () => void;
}) {
  const Icon = direction === -1 ? Minus : Plus;
  const hold = useHoldRepeat({
    onStep: () => {
      onStep(direction);
    },
    onEnd: onStepEnd,
    disabled: ended,
  });
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      aria-disabled={ended}
      {...hold}
      className={STEP_BUTTON}
    >
      <Icon aria-hidden size={14} />
    </button>
  );
}

/**
 * A slider between its − and + buttons, with its two ends below the track. A button that can go no
 * further stays focusable, so a keyboard user who reaches the end is not thrown out of the panel.
 */
export function StepperRow({
  label,
  ends,
  atMin,
  atMax,
  onStep,
  onStepEnd,
  descending = false,
  children,
}: {
  /** What is changed, for the names of the buttons: "Decrease Smoothing window". */
  label?: string;
  /** The lowest and the highest value. */
  ends: readonly [string, string];
  atMin: boolean;
  atMax: boolean;
  /** −1 lowers the value and 1 raises it, however the slider is drawn. */
  onStep: (direction: -1 | 1) => void;
  /** Called once when a hold or keyboard step ends (e.g. to commit one undo step). */
  onStepEnd?: () => void;
  /** As on the slider: each button stands at the end its values lie, so + is on the left. */
  descending?: boolean;
  /** The slider. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const button = (direction: -1 | 1) => {
    const ended = direction === -1 ? atMin : atMax;
    const name =
      direction === -1
        ? label === undefined
          ? t("inspector.decrease", { defaultValue: "Decrease" })
          : t("import.ranges.decrease", { label, defaultValue: "Decrease {{label}}" })
        : label === undefined
          ? t("inspector.increase", { defaultValue: "Increase" })
          : t("import.ranges.increase", { label, defaultValue: "Increase {{label}}" });
    return (
      <StepButton
        direction={direction}
        name={name}
        ended={ended}
        onStep={onStep}
        onStepEnd={onStepEnd}
      />
    );
  };
  const [first, last] = descending ? [ends[1], ends[0]] : ends;
  return (
    // Aligned at the top: the buttons are centred on the track, not on the track and its ends.
    <div className="flex min-w-0 flex-1 items-start">
      {button(descending ? 1 : -1)}
      <div className="min-w-0 flex-1">
        {children}
        <div
          aria-hidden
          data-slider-ends
          className="text-muted-foreground pointer-events-none -mt-2 flex justify-between px-3 text-xs tabular-nums"
        >
          <span>{first}</span>
          <span>{last}</span>
        </div>
      </div>
      {button(descending ? -1 : 1)}
    </div>
  );
}

// ---- Two thumbs ----

export type RangeEndName = "from" | "to";

/** A press this near the middle of a drawn thumb takes it where it is; farther off, it comes along. */
const GRIP_PX = 8;

/** The first and the last of whole numbers `min` to `max`, as two thumbs that never cross. */
export function RangeSlider({
  min,
  max,
  from,
  to,
  labels,
  valueText,
  onMove,
  onMoveEnd,
  variant = "capsule",
  descending = false,
  unset = false,
  className,
}: {
  /** The places on the track, counted from the left. */
  min: number;
  max: number;
  from: number;
  to: number;
  labels: Readonly<Record<RangeEndName, string>>;
  /** The value at a place, as a reader says it. */
  valueText: (value: number) => string;
  onMove: (end: RangeEndName, value: number) => void;
  /** A drag or a key press is over. */
  onMoveEnd?: (() => void) | undefined;
  variant?: SliderVariant;
  /**
   * The values `valueText` gives fall from left to right, as wavenumbers do. Places still count from
   * the left and ← and → follow the picture; ↑ and Page Up go to the higher value.
   */
  descending?: boolean;
  /** No range is chosen yet: a grey line with the thumbs waiting at `from` and `to`. */
  unset?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const fromThumb = useRef<HTMLSpanElement>(null);
  const toThumb = useRef<HTMLSpanElement>(null);
  /** The held thumb and how far from its middle it was taken; no `end` yet while both lie together. */
  const held = useRef<{ end: RangeEndName | null; grip: number } | null>(null);
  /** The thumb used last: it answers a press exactly midway between the two. */
  const used = useRef<RangeEndName>("from");
  /** A drag or a key moves a thumb now. */
  const direct = useRef(false);
  const [dragging, setDragging] = useState<RangeEndName | null>(null);
  const values = { from, to };
  const [fromAt, toAt] = [share(from, min, max), share(to, min, max)];
  useGlide(box, "--from", fromAt, direct, fromThumb);
  useGlide(box, "--to", toAt, direct, toThumb);

  const inside = (place: number) => Math.min(max, Math.max(min, Math.round(place)));
  const move = (end: RangeEndName, raw: number) => {
    const value = Math.min(max, Math.max(min, raw));
    const next = end === "from" ? Math.min(value, to) : Math.max(value, from);
    if (next !== values[end]) onMove(end, next);
  };
  /** The place under the pointer, neither rounded nor held inside the ends: a grip still comes off. */
  const placeAt = (clientX: number): number => {
    const area = track.current?.getBoundingClientRect();
    if (area === undefined || area.width <= 0) return min;
    return min + ((clientX - area.left) / area.width) * (max - min);
  };
  /** Is the pointer on the drawn thumb? Past an end of the track it always means that end. */
  const onThumb = (end: RangeEndName, clientX: number): boolean => {
    const area = track.current?.getBoundingClientRect();
    if (area === undefined || clientX <= area.left || clientX >= area.right) return false;
    // A capsule stands beside its value, outside the range.
    const beside = variant === "ruler" ? 0 : end === "from" ? -3 : 3;
    const middle = area.left + share(values[end], min, max) * area.width + beside;
    return Math.abs(clientX - middle) <= GRIP_PX;
  };
  const take = (end: RangeEndName) => {
    setDragging(end);
    used.current = end;
    // So that the arrow keys go on from where the pointer left it.
    track.current
      ?.querySelector<HTMLElement>(`[data-thumb="${end}"]`)
      ?.focus({ preventScroll: true });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    direct.current = false;
    const place = placeAt(event.clientX);
    const value = inside(place);
    // The nearest one, also where the hit areas of the two overlap.
    const near = Math.abs(value - from) - Math.abs(value - to);
    const end =
      near < 0 || value < from
        ? "from"
        : near > 0 || value > to
          ? "to"
          : from === to
            ? null
            : used.current;
    const gripped = end !== null && onThumb(end, event.clientX);
    held.current = { end, grip: gripped ? place - values[end] : 0 };
    if (end !== null) {
      take(end);
      if (!gripped) move(end, value);
    }
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const grab = held.current;
    if (grab === null) return;
    const value = inside(placeAt(event.clientX) - grab.grip);
    if (grab.end === null) {
      // Both thumbs in one place: the direction of the pull says which one it is.
      if (value === from) return;
      grab.end = value < from ? "from" : "to";
      take(grab.end);
    }
    direct.current = true;
    move(grab.end, value);
  };
  /** Also when the pointer is lost without a release: another window took it, or the pen left. */
  const release = () => {
    held.current = null;
    direct.current = false;
    setDragging(null);
    onMoveEnd?.();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, end: RangeEndName) => {
    const step = event.shiftKey ? 10 : 1;
    const up = descending ? -1 : 1;
    const moves: Readonly<Record<string, number>> = {
      ArrowLeft: values[end] - step,
      ArrowRight: values[end] + step,
      ArrowDown: values[end] - up * step,
      ArrowUp: values[end] + up * step,
      PageDown: values[end] - up * 10,
      PageUp: values[end] + up * 10,
      Home: min,
      End: max,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    direct.current = true;
    used.current = end;
    move(end, next);
  };
  const settle = () => {
    direct.current = false;
    onMoveEnd?.();
  };

  return (
    <div
      ref={box}
      data-slider={variant}
      style={{ "--from": fromAt, "--to": toAt } as CSSProperties}
      className={cn(
        "flex h-8 min-w-24 flex-1 cursor-pointer touch-none items-center select-none",
        // Room for the areas to hit: those of the capsules lie outside the range, 32 px each.
        variant === "capsule" ? "px-6" : "px-4",
        className,
      )}
      // On the whole box: a press beside the track, past an end, means that end.
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <div ref={track} className="relative h-8 w-full">
        <Track
          variant={variant}
          left="calc(var(--from) * 100%)"
          right="calc((1 - var(--to)) * 100%)"
          className={variant === "capsule" ? "-inset-x-1.5" : "inset-x-0"}
          unset={unset}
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
            style={{ left: `calc(var(--${end}) * 100%)` }}
            className={cn(
              "group/thumb absolute top-1/2 flex size-8 -translate-y-1/2 cursor-grab touch-none items-center rounded-md data-dragging:cursor-grabbing",
              "outline-none", // the ring is on the drawn thumb, which is not in the middle of this
              variant === "ruler"
                ? "-translate-x-1/2 justify-center"
                : // Brackets around the range: the two never touch, however short it is.
                  end === "from"
                  ? "-translate-x-full justify-end"
                  : "justify-start",
            )}
            onKeyDown={(event) => {
              onKeyDown(event, end);
            }}
            onKeyUp={settle}
            onBlur={settle}
          >
            <SliderThumb
              ref={end === "from" ? fromThumb : toThumb}
              variant={variant}
              className={cn(
                "group-focus-visible/thumb:outline-focus group-focus-visible/thumb:outline-2 group-focus-visible/thumb:outline-offset-3",
                unset && "bg-muted-foreground",
              )}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
