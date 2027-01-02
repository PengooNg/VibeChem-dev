// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/NumberControls.tsx — number & short-choice settings under the 6-Row
// Control Matrix:
//   - Unified `NumberField`: select-all on focus, Enter/blur commit & close (even untouched),
//     Escape or invalid/empty bounce cleanly back to the previous valid value.
//   - `IntegerStepper`: compact `− [ value ] +` with `useHoldRepeat` + click-to-type `NumberField`.
//   - `SliderTrack` + click-to-type readout / `NumberField` for continuous/wide bounded params.
//   - S3 `SegmentedControl`: macOS instrument track, smoothly gliding active pill (instant on
//     keyboard & reduced motion), subtle 1px vertical dividers fading next to the active segment,
//     never wrapping onto 2 rows.
import { Dices, Minus, Plus } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { type ParamValues, sameValue } from "@/inspector/schema";
import { formatValue, unitSymbol } from "@/plots/units";
import { Slider, StepperRow } from "@/ui/Slider";
import { useEffectiveReducedMotion } from "@/ui/useEffectiveReducedMotion";
import { useHoldRepeat } from "@/ui/useHoldRepeat";
import { cn } from "@/ui/utils";

import { FieldRow, type FieldRowProps, FOCUS, ICON_BUTTON } from "./FieldRow";
import {
  type InputFacts,
  isExactNumber,
  isIntegerStepper,
  limitOf,
  narrowerThanStep,
  segmentsOf,
  withUnits,
} from "./numberRanges";
import {
  endText,
  type EnumParam,
  type NumberParam,
  numberScale,
  optionText,
  paramLabel,
  parseNumber,
  plainNumber,
  sliderTrack,
  snapNumber,
  unitText,
} from "./paramUi";
import { useUndoHold } from "./undoHold";
import { useInputFacts } from "./useInputFacts";

export interface NumberFieldProps {
  id?: string;
  value: number | null;
  allowEmpty?: boolean;
  hasError?: boolean;
  /** Shown behind the number, inside the box. */
  unit?: string;
  className?: string;
  placeholder?: string;
  autoFocus?: boolean;
  /**
   * Called when editing finishes cleanly without a new value (untouched Enter/blur, Esc, or
   * invalid/empty bounce-back when `!allowEmpty`). `viaKey` is true when triggered by Esc/Enter so
   * click-to-edit hosts can return focus to their readout button.
   */
  onCancel?: (viaKey?: boolean) => void;
  /** Called after a valid value is committed on Enter or blur. */
  onDone?: (viaKey?: boolean) => void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  onCommit: (value: number | null) => void;
}

/**
 * Unified number text box with bounce-back safety:
 * - Selects all text automatically on focus.
 * - Enter or blur commits valid text and closes editing mode (`onDone`); if untouched
 *   (`draft === null`), still closes editing mode cleanly (`onCancel`).
 * - Escape or invalid/empty input (when `!allowEmpty`) bounces cleanly back to the previous valid
 *   value — no stuck red invalid text after blur.
 * - Any external value change (slider drag, stepper, Undo) immediately drops stale draft.
 */
export function NumberField({
  value,
  allowEmpty = false,
  hasError = false,
  unit = "",
  className,
  autoFocus,
  onCancel,
  onDone,
  onCommit,
  ...rest
}: NumberFieldProps) {
  const [typed, setTyped] = useState<{ text: string; over: number | null } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const handled = useRef(false);

  // Select all text when mounted with autoFocus (e.g. click-to-edit readout).
  useEffect(() => {
    if (autoFocus) inputRef.current?.select();
  }, [autoFocus]);

  // A value that changed meanwhile (undo, reset, slider, stepper) replaces what was typed over the old.
  const draft = typed !== null && Object.is(typed.over, value) ? typed.text : null;
  const isEmpty = (text: string) => allowEmpty && text.trim() === "";
  const invalid = draft !== null && !isEmpty(draft) && parseNumber(draft) === null;

  const commit = (viaKey: boolean) => {
    if (handled.current) {
      handled.current = false;
      return;
    }
    if (viaKey) handled.current = true;
    // Untouched Enter/blur: close editing cleanly without an unnecessary commit.
    if (draft === null) {
      onCancel?.(viaKey);
      return;
    }
    if (isEmpty(draft)) {
      setTyped(null);
      onCommit(null);
      onDone?.(viaKey);
      return;
    }
    const parsed = parseNumber(draft);
    // Invalid or empty (when !allowEmpty): bounce cleanly back to the previous valid value.
    if (parsed === null) {
      setTyped(null);
      onCancel?.(viaKey);
      return;
    }
    setTyped(null);
    onCommit(parsed);
    onDone?.(viaKey);
  };

  return (
    <span
      className={cn(
        "bg-surface text-foreground has-[:focus-visible]:outline-focus flex h-8 min-w-0 cursor-text items-center rounded-md border text-xs has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2",
        (hasError || invalid) && "border-state-error",
        className,
      )}
    >
      <input
        {...rest}
        ref={inputRef}
        autoFocus={autoFocus}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={hasError || invalid}
        value={draft ?? (value === null ? "" : plainNumber(value))}
        onFocus={(event) => {
          handled.current = false;
          event.currentTarget.select();
        }}
        onChange={(event) => {
          handled.current = false;
          setTyped({ text: event.target.value, over: value });
        }}
        onBlur={() => {
          commit(false);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            commit(true);
          } else if (
            event.key === "Escape" &&
            (draft !== null || onCancel !== undefined || onDone !== undefined)
          ) {
            event.preventDefault(); // this Esc is for the field, not for the panel
            handled.current = true;
            setTyped(null);
            onCancel?.(true);
          }
        }}
        className="h-full w-full min-w-0 bg-transparent px-2 text-[length:inherit] tabular-nums outline-none [text-align:inherit]"
      />
      {unit !== "" && (
        <span aria-hidden className="text-muted-foreground shrink-0 pr-2 text-xs">
          {unit}
        </span>
      )}
    </span>
  );
}

/** Compact `− [ value ] +` stepper for small discrete step-by-1 integers with press-and-hold. */
export function IntegerStepper({
  id,
  labelId,
  param,
  value,
  facts = {},
  hasError = false,
  onCommit,
}: {
  id: string;
  labelId: string;
  param: NumberParam;
  value: number;
  facts?: InputFacts;
  hasError?: boolean;
  onCommit: (value: number) => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const readoutRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const liveValue = useRef(value);
  useEffect(() => {
    liveValue.current = value;
  }, [value]);

  useEffect(() => {
    if (!editing && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      readoutRef.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  const { min, max, step } = numberScale(param);
  const upperBound =
    max !== null
      ? Math.min(max, limitOf(param, facts) ?? max)
      : (limitOf(param, facts) ?? Infinity);
  const lowerBound = min ?? -Infinity;
  const atMin = value <= lowerBound;
  const atMax = value >= upperBound;
  const label = paramLabel(param, t);
  const unit = unitText(param, facts, t);

  const undo = useUndoHold();
  const stepBy = (direction: -1 | 1) => {
    const base = liveValue.current;
    const raw = base + direction * step;
    const clamped = Math.min(upperBound, Math.max(lowerBound, raw));
    const next = snapNumber(param, clamped);
    if (next === base) return;
    liveValue.current = next;
    undo.begin();
    onCommit(next);
  };

  const decHold = useHoldRepeat({
    onStep: () => {
      stepBy(-1);
    },
    onEnd: undo.end,
    disabled: atMin,
  });
  const incHold = useHoldRepeat({
    onStep: () => {
      stepBy(1);
    },
    onEnd: undo.end,
    disabled: atMax,
  });

  const decName = t("import.ranges.decrease", { label, defaultValue: "Decrease {{label}}" });
  const incName = t("import.ranges.increase", { label, defaultValue: "Increase {{label}}" });
  const number = `${value < 0 ? "\u2212" : ""}${plainNumber(Math.abs(value))}`;
  const readout = unit === "" ? number : `${number}\u2009${unit}`;

  const btnCls = cn(
    "text-muted-foreground inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md",
    "transition-[background-color,color,scale] duration-(--dur-1) ease-(--ease-out)",
    "not-aria-disabled:hover:text-foreground not-aria-disabled:hover:bg-hover not-aria-disabled:active:scale-95",
    "aria-disabled:cursor-not-allowed aria-disabled:opacity-40",
    "motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
    FOCUS,
  );

  const closeEdit = (viaKey?: boolean) => {
    if (viaKey === true) restoreFocusRef.current = true;
    setEditing(false);
  };

  return (
    <div
      data-testid="integer-stepper"
      className={cn(
        "bg-surface inline-flex h-8 shrink-0 items-center rounded-md border shadow-(--shadow-control)",
        hasError && "border-state-error",
      )}
    >
      <button
        type="button"
        aria-label={decName}
        title={decName}
        aria-disabled={atMin}
        {...decHold}
        className={cn(btnCls, "rounded-r-none border-r")}
      >
        <Minus aria-hidden size={14} />
      </button>
      {editing ? (
        <NumberField
          id={id}
          aria-labelledby={labelId}
          value={value}
          hasError={hasError}
          unit={unit}
          className="h-full w-16 rounded-none border-0 text-center"
          autoFocus
          onCommit={(next) => {
            if (next !== null) onCommit(snapNumber(param, next));
          }}
          onDone={closeEdit}
          onCancel={closeEdit}
        />
      ) : (
        <button
          ref={readoutRef}
          id={`${id}-value`}
          type="button"
          aria-labelledby={`${labelId} ${id}-value`} // "Polynomial degree 2"
          title={t("inspector.click_to_edit", { defaultValue: "Click to type a value" })}
          onClick={() => {
            setEditing(true);
          }}
          className={cn(
            "text-foreground hover:bg-hover inline-flex h-full min-w-10 cursor-pointer items-center justify-center px-2 text-xs font-medium whitespace-nowrap tabular-nums",
            FOCUS,
          )}
        >
          {readout}
        </button>
      )}
      <button
        type="button"
        aria-label={incName}
        title={incName}
        aria-disabled={atMax}
        {...incHold}
        className={cn(btnCls, "rounded-l-none border-l")}
      >
        <Plus aria-hidden size={14} />
      </button>
    </div>
  );
}

/** The slider itself, with its two ends below; without a range to slide over there is none. */
export function SliderTrack({
  param,
  facts,
  value,
  dragged,
  onDrag,
  onCommit,
  ...aria
}: {
  param: NumberParam;
  facts?: InputFacts;
  value: number;
  /** The value on the way, while the slider moves; the parent keeps it. */
  dragged: number | null;
  onDrag: (value: number | null) => void;
  onCommit: (value: number) => void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  const { t } = useTranslation();
  const undo = useUndoHold();
  const track = sliderTrack(param, facts);
  if (track === null) return null;
  const shown = dragged ?? value;
  const release = () => {
    if (dragged === null) return;
    onDrag(null);
    onCommit(dragged);
  };
  const atMin = track.toTrack(shown) <= track.min;
  const atMax = track.toTrack(shown) >= track.max;
  const stepBy = (direction: -1 | 1) => {
    const next =
      track.log === true
        ? track.fromTrack(
            Math.min(track.max, Math.max(track.min, track.toTrack(shown) + direction * track.step)),
          )
        : Math.min(
            track.max,
            Math.max(
              track.min,
              snapNumber(
                param,
                param.type === "float"
                  ? Number((shown + direction * track.step).toPrecision(10))
                  : shown + direction * track.step,
              ),
            ),
          );
    if (next === shown) return;
    onDrag(null);
    undo.begin();
    onCommit(next);
  };
  return (
    <StepperRow
      label={paramLabel(param, t)}
      ends={[endText(track.ends[0]), endText(track.ends[1])]}
      atMin={atMin}
      atMax={atMax}
      onStep={stepBy}
      onStepEnd={undo.end}
    >
      <Slider
        {...aria}
        aria-valuetext={`${plainNumber(shown)} ${unitText(param, facts ?? {}, t)}`.trim()}
        min={track.min}
        max={track.max}
        step={track.step}
        value={track.toTrack(shown)}
        onChange={(event) => {
          onDrag(track.fromTrack(Number(event.target.value)));
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
        onKeyUp={release}
        onBlur={release}
      />
    </StepperRow>
  );
}

const isSeed = (param: NumberParam) => param.param_id === "seed";

export interface NumberRowProps extends Omit<
  FieldRowProps,
  "param" | "htmlFor" | "labelId" | "isDefault" | "aside" | "children"
> {
  /** The block the setting belongs to: its input decides what is worth sliding over. */
  nodeId: string | null;
  param: NumberParam;
  value: unknown;
  /** Every setting of the block: one can decide what another one counts. */
  allValues?: ParamValues;
  /** Facts the caller knows better than the dataset does, such as the axis after a cut. */
  facts?: InputFacts;
  onPreview?: (value: number) => void;
  onCommit: (value: number) => void;
}

/** One number setting: stepper, slider + readout, or unified box (6-Row Control Matrix). */
export function NumberRow({
  nodeId,
  param,
  value,
  allValues = {},
  facts: given,
  warnings = [],
  onPreview,
  onCommit,
  ...row
}: NumberRowProps) {
  const { t } = useTranslation();
  const id = useId();
  const labelId = `${id}-label`;
  const facts = withUnits({ ...useInputFacts(nodeId), ...given }, allValues);
  const [dragged, setDragged] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const readoutRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);

  useEffect(() => {
    if (!editing && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      readoutRef.current?.focus({ preventScroll: true });
    }
  }, [editing]);

  const stored = typeof value === "number" ? value : param.default;
  const shown = dragged ?? stored;
  const hasError = (row.errors ?? []).length > 0;
  const limit = limitOf(param, facts);
  const hints = [
    ...(limit !== null && shown > limit ? [t("inspector.data_limit", { max: limit })] : []),
    ...(narrowerThanStep(param, shown, facts)
      ? [
          t("inspector.width_too_small", {
            step: `${formatValue(facts.step ?? 0, 2)} ${unitSymbol(facts.unit ?? "")}`.trim(),
          }),
        ]
      : []),
  ];

  const stepper = isIntegerStepper(param);
  const exact = isExactNumber(param);
  const hasSlider = !stepper && !exact && sliderTrack(param, facts) !== null;
  const unit = unitText(param, facts, t);
  const number = `${shown < 0 ? "\u2212" : ""}${plainNumber(Math.abs(shown))}`;
  const readout = unit === "" ? number : `${number}\u2009${unit}`;

  const closeEdit = (viaKey?: boolean) => {
    if (viaKey === true) restoreFocusRef.current = true;
    setEditing(false);
  };

  return (
    <FieldRow
      {...row}
      param={param}
      htmlFor={stepper || (hasSlider && !editing) ? undefined : id}
      labelId={labelId}
      isDefault={sameValue(stored, param.default)}
      warnings={hasError ? warnings : [...warnings, ...hints]}
      aside={
        stepper ? (
          <IntegerStepper
            id={id}
            labelId={labelId}
            param={param}
            value={stored}
            facts={facts}
            hasError={hasError}
            onCommit={onCommit}
          />
        ) : (
          <>
            {isSeed(param) && (
              <button
                type="button"
                aria-label={t("inspector.new_seed")}
                title={t("inspector.new_seed")}
                onClick={() => {
                  const [random = 0] = crypto.getRandomValues(new Uint32Array(1));
                  onCommit(random % 101);
                }}
                className={ICON_BUTTON}
              >
                <Dices aria-hidden size={16} />
              </button>
            )}
            {!hasSlider ? (
              <NumberField
                id={id}
                aria-labelledby={labelId}
                value={shown}
                hasError={hasError}
                unit={unit}
                className="w-28 shrink-0 text-right"
                onCommit={(next) => {
                  // As typed: a number the setting does not take is marked, never changed.
                  if (next !== null) onCommit(next);
                }}
              />
            ) : editing ? (
              <NumberField
                id={id}
                aria-labelledby={labelId}
                value={shown}
                hasError={hasError}
                unit={unit}
                className="w-28 shrink-0 text-right"
                autoFocus
                onCommit={(next) => {
                  if (next !== null) onCommit(snapNumber(param, next));
                }}
                onDone={closeEdit}
                onCancel={closeEdit}
              />
            ) : (
              <button
                ref={readoutRef}
                type="button"
                title={t("inspector.click_to_edit", { defaultValue: "Click to type a value" })}
                onClick={() => {
                  setEditing(true);
                }}
                className={cn(
                  "text-foreground hover:bg-hover inline-flex min-h-8 shrink-0 cursor-pointer items-center justify-end rounded-md px-2 text-xs whitespace-nowrap tabular-nums",
                  FOCUS,
                )}
              >
                {readout}
              </button>
            )}
          </>
        )
      }
    >
      {hasSlider ? (
        <SliderTrack
          aria-labelledby={labelId}
          param={param}
          facts={facts}
          value={stored}
          dragged={dragged}
          onDrag={(next) => {
            setDragged(next);
            if (next !== null) onPreview?.(next);
          }}
          onCommit={onCommit}
        />
      ) : undefined}
    </FieldRow>
  );
}

export interface SegmentedControlProps {
  /** Id of the element that names the control. */
  labelId: string;
  /** An enum (2–4 choices), or a whole number with 2–4 usual values. */
  param: EnumParam | NumberParam;
  value: unknown;
  hasError?: boolean;
  onCommit: (value: unknown) => void;
}

/**
 * S3 Segmented Control — macOS Instrument Track + Subtle Fading Dividers:
 * - Borderless neutral track (`#f3f4f6` Day / `#111318` Night), single-row (`flex-nowrap`).
 * - Elevated active pill (`bg-surface` Day / `#2c313c` Night) sliding smoothly (`180ms ease-out`),
 *   instant on keyboard arrows and reduced motion.
 * - 1px vertical dividers between inactive segments that fade to `opacity-0` adjacent to the active
 *   segment.
 */
export function SegmentedControl({
  labelId,
  param,
  value,
  hasError = false,
  onCommit,
}: SegmentedControlProps) {
  const { t } = useTranslation();
  const reducedMotion = useEffectiveReducedMotion();
  const choices = segmentsOf(param, value) ?? [];
  const chosen = choices.findIndex((choice) => Object.is(choice, value));
  const last = choices.length - 1;

  const trackRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const instantNext = useRef(true);
  const [indicator, setIndicator] = useState<{
    left: number;
    width: number;
    instant: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    const update = (instant: boolean) => {
      const activeEl = chosen >= 0 ? buttonRefs.current[chosen] : null;
      if (activeEl == null) {
        setIndicator(null);
        return;
      }
      const left = activeEl.offsetLeft;
      const width = activeEl.offsetWidth;
      setIndicator((prev) =>
        prev !== null && prev.left === left && prev.width === width
          ? prev
          : { left, width, instant: instant || reducedMotion || prev === null },
      );
    };
    update(instantNext.current);
    instantNext.current = false;
    const el = trackRef.current;
    if (el === null || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      update(true);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [chosen, choices.length, reducedMotion]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const to: Readonly<Record<string, number>> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowDown: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowUp: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const next = to[event.key];
    if (next === undefined) return;
    event.preventDefault();
    instantNext.current = true;
    const target = buttonRefs.current[next];
    if (target instanceof HTMLElement) target.focus();
    onCommit(choices[next]);
  };

  return (
    <div
      ref={trackRef}
      role="radiogroup"
      aria-labelledby={labelId}
      aria-invalid={hasError}
      data-segmented="s3"
      className={cn(
        "relative inline-flex w-fit max-w-full flex-nowrap items-center rounded-[7px] bg-(--segment-track) p-[2px]",
        hasError && "ring-state-error ring-1",
      )}
    >
      {indicator !== null && indicator.width > 0 && (
        <span
          aria-hidden
          data-testid="segmented-pill"
          style={{
            transform: `translateX(${String(indicator.left - 2)}px)`,
            width: `${String(indicator.width)}px`,
          }}
          className={cn(
            "pointer-events-none absolute top-[2px] bottom-[2px] left-[2px] rounded-[5px] bg-(--segment-pill) shadow-(--thumb-shadow)",
            !indicator.instant &&
              "transition-[transform,width] duration-(--dur-2) ease-(--ease-out) motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
          )}
        />
      )}
      {choices.map((choice, index) => {
        const on = index === chosen;
        const hideDividerAfter = index === last || index === chosen || index + 1 === chosen;
        return (
          // Not `relative`: the pill goes by `offsetLeft`, which counts from the nearest positioned
          // parent, and that must be the track.
          <div key={String(choice)} className="flex min-w-0 shrink-0 items-center">
            <button
              ref={(el) => {
                buttonRefs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={index === Math.max(chosen, 0) ? 0 : -1}
              onClick={() => {
                instantNext.current = false;
                if (!on) onCommit(choice);
              }}
              onKeyDown={(event) => {
                onKeyDown(event, index);
              }}
              className={cn(
                "relative z-[1] min-h-7 min-w-8 shrink-0 cursor-pointer rounded-[5px] px-3 text-xs whitespace-nowrap transition-colors duration-(--dur-1) after:absolute after:-inset-y-0.5 after:inset-x-0 motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
                FOCUS,
                on
                  ? "text-foreground font-semibold"
                  : "text-muted-foreground hover:text-foreground font-medium",
                // Fallback highlight before layout measurement (e.g. jsdom with zero offsetWidth).
                on &&
                  (indicator === null || indicator.width === 0) &&
                  "bg-(--segment-pill) shadow-(--thumb-shadow)",
              )}
            >
              {optionText(param, choice, t)}
            </button>
            {index < last && (
              <span
                aria-hidden
                data-segment-divider
                data-hidden={hideDividerAfter ? "true" : "false"}
                className={cn(
                  "pointer-events-none h-3.5 w-px shrink-0 bg-(--segment-line) transition-opacity duration-(--dur-1) motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
                  hideDividerAfter ? "opacity-0" : "opacity-100",
                )}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
