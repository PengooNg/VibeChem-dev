// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/NumberControls.tsx — a number setting: a box to type in and a slider over
// its usual values, or a row of buttons where there are only a few.
//
// The slider calls `onPreview` for every value on the way and `onCommit` once when it is let go, so
// one drag is one undo step. The others only commit.
import { Dices, Minus, Plus } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { type ParamValues, sameValue } from "@/inspector/schema";
import { formatValue, unitSymbol } from "@/plots/units";
import { cn } from "@/ui/utils";

import { FieldRow, type FieldRowProps, FOCUS, ICON_BUTTON } from "./FieldRow";
import { type InputFacts, limitOf, narrowerThanStep, segmentsOf, withUnits } from "./numberRanges";
import {
  endText,
  type EnumParam,
  type NumberParam,
  optionText,
  parseNumber,
  plainNumber,
  sliderTrack,
  snapNumber,
  unitText,
} from "./paramUi";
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
  /** Esc cancels the edit: the field hands over after dropping the typed text. */
  onCancel?: () => void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  onCommit: (value: number | null) => void;
}

/**
 * A number typed as text, committed on Enter or blur. Text that is not a number stays in the field,
 * marked as an error; Esc drops it. `null` is a bound that is open: an empty field.
 */
export function NumberField({
  value,
  allowEmpty = false,
  hasError = false,
  unit = "",
  className,
  autoFocus,
  onCancel,
  onCommit,
  ...rest
}: NumberFieldProps) {
  const [typed, setTyped] = useState<{ text: string; over: number | null } | null>(null);
  const cancelled = useRef(false);
  // A value that changed meanwhile (undo, reset, the slider) replaces what was typed over the old.
  const draft = typed !== null && Object.is(typed.over, value) ? typed.text : null;
  const isEmpty = (text: string) => allowEmpty && text.trim() === "";
  const invalid = draft !== null && !isEmpty(draft) && parseNumber(draft) === null;
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      return;
    }
    if (draft === null || invalid) return;
    setTyped(null);
    onCommit(isEmpty(draft) ? null : parseNumber(draft));
  };
  return (
    <span
      className={cn(
        "bg-surface text-foreground has-[:focus-visible]:outline-focus flex h-8 min-w-0 cursor-text items-center rounded-md border text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2",
        (hasError || invalid) && "border-state-error",
        className,
      )}
    >
      <input
        {...rest}
        autoFocus={autoFocus}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={hasError || invalid}
        value={draft ?? (value === null ? "" : plainNumber(value))}
        onChange={(event) => {
          cancelled.current = false;
          setTyped({ text: event.target.value, over: value });
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") commit();
          else if (event.key === "Escape" && (draft !== null || onCancel !== undefined)) {
            event.preventDefault(); // this Esc is for the field, not for the panel
            cancelled.current = true;
            setTyped(null);
            onCancel?.();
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
    onCommit(next);
  };
  const decrease = t("inspector.decrease", { defaultValue: "Decrease" });
  const increase = t("inspector.increase", { defaultValue: "Increase" });
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1">
      <button
        type="button"
        aria-label={decrease}
        title={decrease}
        disabled={atMin}
        onClick={() => {
          stepBy(-1);
        }}
        className={ICON_BUTTON}
      >
        <Minus aria-hidden size={14} />
      </button>
      <div className="min-w-0 flex-1">
        <input
          {...aria}
          type="range"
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
          onKeyUp={release}
          onBlur={release}
          className={cn("accent-primary m-0 block h-8 w-full cursor-pointer rounded-md", FOCUS)}
        />
        <div
          aria-hidden
          className="text-muted-foreground pointer-events-none -mt-2 flex justify-between text-xs tabular-nums"
        >
          <span>{endText(track.ends[0])}</span>
          <span>{endText(track.ends[1])}</span>
        </div>
      </div>
      <button
        type="button"
        aria-label={increase}
        title={increase}
        disabled={atMax}
        onClick={() => {
          stepBy(1);
        }}
        className={ICON_BUTTON}
      >
        <Plus aria-hidden size={14} />
      </button>
    </div>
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

/** One number setting: name, readout or box, and slider. A random seed has a button for another one. */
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
  const hasSlider = sliderTrack(param, facts) !== null;
  const unit = unitText(param, facts, t);
  const number = `${shown < 0 ? "\u2212" : ""}${plainNumber(Math.abs(shown))}`;
  const readout = unit === "" ? number : `${number}\u2009${unit}`;
  return (
    <FieldRow
      {...row}
      param={param}
      htmlFor={hasSlider && !editing ? undefined : id}
      labelId={labelId}
      isDefault={sameValue(stored, param.default)}
      warnings={hasError ? warnings : [...warnings, ...hints]}
      aside={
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
                if (next === null) return;
                setEditing(false);
                onCommit(snapNumber(param, next));
              }}
              onCancel={() => {
                setEditing(false);
              }}
            />
          ) : (
            <button
              type="button"
              title={t("inspector.click_to_edit", { defaultValue: "Click to type a value" })}
              onClick={() => {
                setEditing(true);
              }}
              className={cn(
                "text-foreground hover:bg-surface-2 inline-flex min-h-8 shrink-0 cursor-pointer items-center justify-end rounded-md px-2 text-xs whitespace-nowrap tabular-nums",
                FOCUS,
              )}
            >
              {readout}
            </button>
          )}
        </>
      }
    >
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
    </FieldRow>
  );
}

export interface SegmentedControlProps {
  /** Id of the element that names the control. */
  labelId: string;
  /** An enum, or a whole number with few usual values. */
  param: EnumParam | NumberParam;
  value: unknown;
  hasError?: boolean;
  onCommit: (value: unknown) => void;
}

export function SegmentedControl({
  labelId,
  param,
  value,
  hasError = false,
  onCommit,
}: SegmentedControlProps) {
  const { t } = useTranslation();
  const choices = segmentsOf(param, value) ?? [];
  const chosen = choices.findIndex((choice) => Object.is(choice, value));
  const last = choices.length - 1;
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
    const target = event.currentTarget.parentElement?.children[next];
    if (target instanceof HTMLElement) target.focus();
    onCommit(choices[next]);
  };
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      aria-invalid={hasError}
      className={cn(
        "bg-surface-2 flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg border p-0.5",
        hasError && "border-state-error",
      )}
    >
      {choices.map((choice, index) => {
        const on = index === chosen;
        return (
          <button
            key={String(choice)}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={index === Math.max(chosen, 0) ? 0 : -1}
            onClick={() => {
              if (!on) onCommit(choice);
            }}
            onKeyDown={(event) => {
              onKeyDown(event, index);
            }}
            className={cn(
              "min-h-8 min-w-8 grow cursor-pointer rounded-md px-3 text-xs transition-colors duration-(--dur-1) motion-reduce:transition-none",
              FOCUS,
              on
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {optionText(param, choice, t)}
          </button>
        );
      })}
    </div>
  );
}
