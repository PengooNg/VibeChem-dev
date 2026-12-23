// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/CuratedControls.tsx — the Block panel's own parameter controls, picked by
// the `control` hint of DATA_MODEL.md §5.1 (plan_phase7.md §8, Stage 6.3).
//
// A control that moves (slider, range edge) calls `onPreview` for every value on the way and
// `onCommit` once at the end, also when it ends where it began. The others only commit.
import { Check, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { CombinedGroupPicker } from "@/inspector/CombinedGroupPicker";
import {
  type Issue,
  type ParamValues,
  sameValue,
  segmentsOf,
  validateParam,
} from "@/inspector/schema";
import { defaultInvertX, formatValue, unitSymbol } from "@/plots/units";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import {
  controlOf,
  type EnumParam,
  isOpenBound,
  type NumberParam,
  openBound,
  optionText,
  paramLabel,
  parseNumber,
  type Range,
  type RangesParam,
  roundOnAxis,
  sliderTrack,
  snapNumber,
  type StringParam,
  takesCombinedGroups,
  takesSeveralColumns,
  toRanges,
  type UiParam,
} from "./paramUi";
import { linePath } from "./spectraPath";

const FOCUS =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 outline-none";
const FIELD = `bg-surface text-foreground h-8 rounded-md border px-2 text-sm ${FOCUS}`;
const ICON_BUTTON =
  "text-muted-foreground hover:text-foreground hover:bg-surface-2 inline-flex size-8 shrink-0 " +
  `cursor-pointer items-center justify-center rounded-md disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;

interface ControlProps<T> {
  /** Id of the control's text field, for a `<label>`. */
  id: string;
  /** Id of the element that names the control. */
  labelId: string;
  value: unknown;
  hasError?: boolean;
  onCommit: (value: T) => void;
}

/** The number as it is typed: `1e9` rather than nine zeros. */
function plainNumber(value: number): string {
  const text = String(value);
  const short = value.toExponential().replace("e+", "e");
  return text.length > 7 && short.length < text.length ? short : text;
}

/**
 * A number typed as text, committed on Enter or blur. Text that is not a number stays in the field,
 * marked as an error; Esc drops it. `null` is a bound that is open: an empty field.
 */
function NumberField({
  value,
  allowEmpty = false,
  hasError = false,
  className,
  onCommit,
  ...rest
}: {
  id?: string;
  value: number | null;
  allowEmpty?: boolean;
  hasError?: boolean;
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  onCommit: (value: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const isEmpty = (text: string) => allowEmpty && text.trim() === "";
  const invalid = draft !== null && !isEmpty(draft) && parseNumber(draft) === null;
  const commit = () => {
    if (draft === null || invalid) return;
    setDraft(null);
    onCommit(isEmpty(draft) ? null : parseNumber(draft));
  };
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      aria-invalid={hasError || invalid}
      value={draft ?? (value === null ? "" : plainNumber(value))}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") commit();
        else if (event.key === "Escape" && draft !== null) {
          event.preventDefault(); // this Esc is for the field, not for the panel
          setDraft(null);
        }
      }}
      className={cn(
        FIELD,
        "min-w-0 cursor-text font-mono tabular-nums",
        (hasError || invalid) && "border-state-error",
        className,
      )}
    />
  );
}

/** The slider itself; without a range to slide over there is none. */
export function SliderTrack({
  param,
  value,
  dragged,
  onDrag,
  onCommit,
  ...aria
}: {
  param: NumberParam;
  value: number;
  /** The value on the way, while the slider moves; the parent keeps it. */
  dragged: number | null;
  onDrag: (value: number | null) => void;
  onCommit: (value: number) => void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  const track = sliderTrack(param);
  if (track === null) return null;
  const shown = dragged ?? value;
  const unit = param.unit ?? null;
  const release = () => {
    if (dragged === null) return;
    onDrag(null);
    onCommit(dragged);
  };
  return (
    <input
      {...aria}
      type="range"
      aria-valuetext={
        unit === null ? plainNumber(shown) : `${plainNumber(shown)} ${unitSymbol(unit) || unit}`
      }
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
      className={cn("accent-primary h-8 min-w-0 flex-1 cursor-pointer rounded-md", FOCUS)}
    />
  );
}

export interface SliderControlProps extends ControlProps<number> {
  param: NumberParam;
  onPreview: (value: number) => void;
}

/** A slider with its number beside it; a parameter without a range has the number only. */
export function SliderControl({
  id,
  labelId,
  param,
  value,
  hasError = false,
  onPreview,
  onCommit,
}: SliderControlProps) {
  const [dragged, setDragged] = useState<number | null>(null);
  const unit = param.unit ?? null;
  const stored = typeof value === "number" ? value : param.default;
  return (
    <div className="flex items-center gap-2">
      <SliderTrack
        aria-labelledby={labelId}
        param={param}
        value={stored}
        dragged={dragged}
        onDrag={(next) => {
          setDragged(next);
          if (next !== null) onPreview(next);
        }}
        onCommit={onCommit}
      />
      <NumberField
        id={id}
        aria-labelledby={labelId}
        value={dragged ?? stored}
        hasError={hasError}
        className="w-[10ch] shrink-0 text-right"
        onCommit={(next) => {
          if (next !== null) onCommit(snapNumber(param, next));
        }}
      />
      {unit !== null && (
        <span className="text-muted-foreground shrink-0 text-xs">{unitSymbol(unit) || unit}</span>
      )}
    </div>
  );
}

export interface SegmentedControlProps extends Omit<ControlProps<unknown>, "id"> {
  /** An enum, or a whole number with few usual values. */
  param: EnumParam | NumberParam;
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
              "min-h-8 min-w-8 cursor-pointer rounded-md px-3 text-xs transition-colors duration-(--dur-1) motion-reduce:transition-none",
              FOCUS,
              on
                ? "bg-primary text-primary-foreground font-medium"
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

/** The spectrum the ranges are picked on: the axis, and one signal value per point when known. */
export interface SpectrumGuide {
  axis: readonly number[];
  signal: readonly (number | null)[];
  unit: string;
}

export interface RangeOnSpectrumControlProps extends ControlProps<Range[]> {
  param: RangesParam;
  spectrum: SpectrumGuide | null;
  onPreview: (value: Range[]) => void;
}

const STRIP = { width: 400, height: 64 };

export function RangeOnSpectrumControl({
  id,
  labelId,
  param,
  value,
  spectrum,
  hasError = false,
  onPreview,
  onCommit,
}: RangeOnSpectrumControlProps) {
  const { t } = useTranslation();
  const strip = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<Range[] | null>(null);
  const [held, setHeld] = useState<{ index: number; side: 0 | 1 } | null>(null);
  const ranges = dragged ?? toRanges(value);
  const mayBeOpen = toRanges(param.default).some((range) => range.some(isOpenBound));

  // The axis the strip spans: the spectrum's, else just around the ranges there are.
  const ends = spectrum === null ? [] : [spectrum.axis[0], spectrum.axis.at(-1)];
  const known = (ends.length > 0 ? ends : toRanges(value).flat()).filter(
    (v): v is number => typeof v === "number" && !isOpenBound(v),
  );
  const pad = ends.length > 0 ? 0 : (Math.max(...known) - Math.min(...known)) * 0.1;
  const from = Math.min(...known) - pad;
  const to = Math.max(...known) + pad;
  const span = to - from;
  const hasAxis = known.length > 0 && span > 0;
  const unit = spectrum?.unit ?? "";
  const inverted = defaultInvertX(unit);
  const percent = (v: number) => {
    const share = (Math.min(to, Math.max(from, v)) - from) / span;
    return (inverted ? 1 - share : share) * 100;
  };
  const text = (v: number) => `${formatValue(v)} ${unitSymbol(unit)}`.trim();

  const moved = (index: number, side: 0 | 1, target: number): Range[] =>
    ranges.map((range, i) => {
      if (i !== index) return range;
      const v = roundOnAxis(Math.min(to, Math.max(from, target)), span);
      return side === 0 ? [Math.min(v, range[1]), range[1]] : [range[0], Math.max(v, range[0])];
    });
  const preview = (next: Range[]) => {
    setDragged(next);
    onPreview(next);
  };
  const release = () => {
    setHeld(null);
    if (dragged === null) return;
    setDragged(null);
    onCommit(dragged);
  };
  const onPointerMove = (event: ReactPointerEvent) => {
    const box = strip.current?.getBoundingClientRect();
    if (held === null || box === undefined || box.width === 0) return;
    const share = (event.clientX - box.left) / box.width;
    preview(moved(held.index, held.side, from + (inverted ? 1 - share : share) * span));
  };
  const onHandleKey = (event: ReactKeyboardEvent, index: number, side: 0 | 1) => {
    const direction = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const range = ranges[index];
    if (direction === 0 || range === undefined) return;
    event.preventDefault();
    const at = Math.min(to, Math.max(from, range[side]));
    const step = (span / (event.shiftKey ? 20 : 200)) * (inverted ? -direction : direction);
    preview(moved(index, side, at + step));
  };

  const sideLabel = (index: number, side: 0 | 1) =>
    side === 0
      ? t("panel.range.low", { n: index + 1, defaultValue: "Range {{n}}: low end" })
      : t("panel.range.high", { n: index + 1, defaultValue: "Range {{n}}: high end" });

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2">
      {hasAxis ? (
        <div className="bg-surface-2 rounded-md border px-6 pt-1">
          <div ref={strip} data-testid="range-strip" className="relative h-16">
            <svg
              aria-hidden
              viewBox={`0 0 ${String(STRIP.width)} ${String(STRIP.height)}`}
              preserveAspectRatio="none"
              className="absolute inset-0 size-full"
            >
              {ranges.map((range, index) => {
                const [a, b] = [percent(range[0]), percent(range[1])];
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
              {spectrum !== null && (
                <path
                  d={linePath(spectrum.axis, [spectrum.signal], STRIP, inverted)}
                  fill="none"
                  stroke="var(--text-muted)"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
            {ranges.map((range, index) =>
              ([0, 1] as const).map((side) => {
                // The grab area lies outside the band, so a narrow band keeps both edges in reach.
                const leftEdge = (side === 0) !== inverted;
                return (
                  <div
                    key={`${String(index)}:${String(side)}`}
                    role="slider"
                    tabIndex={0}
                    aria-label={sideLabel(index, side)}
                    aria-valuemin={from}
                    aria-valuemax={to}
                    aria-valuenow={Math.min(to, Math.max(from, range[side]))}
                    aria-valuetext={text(Math.min(to, Math.max(from, range[side])))}
                    style={{ left: `${String(percent(range[side]))}%` }}
                    onPointerDown={(event) => {
                      event.currentTarget.setPointerCapture(event.pointerId);
                      setHeld({ index, side });
                    }}
                    onPointerMove={onPointerMove}
                    onPointerUp={release}
                    onPointerCancel={release}
                    onKeyDown={(event) => {
                      onHandleKey(event, index, side);
                    }}
                    onKeyUp={release}
                    onBlur={release}
                    className={cn(
                      "absolute inset-y-0 flex w-8 cursor-ew-resize touch-none rounded-sm",
                      leftEdge ? "-translate-x-[calc(100%-1px)] justify-end" : "-translate-x-px",
                      FOCUS,
                    )}
                  >
                    <span aria-hidden className="bg-primary h-full w-0.5" />
                  </div>
                );
              }),
            )}
          </div>
          <div
            aria-hidden
            className={cn(
              "text-muted-foreground flex justify-between py-1 text-xs tabular-nums",
              inverted && "flex-row-reverse",
            )}
          >
            <span>{text(from)}</span>
            <span>{text(to)}</span>
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          {t("panel.range.no_spectrum", {
            defaultValue: "Connect data to pick ranges on a spectrum.",
          })}
        </p>
      )}

      {ranges.map((range, index) => (
        // The number of ranges is in the key, so a removed row takes its unfinished text with it.
        <div
          key={`${String(ranges.length)}:${String(index)}`}
          className="flex items-center gap-1.5"
        >
          {([0, 1] as const).map((side) => (
            <NumberField
              key={side}
              id={index === 0 && side === 0 ? id : undefined}
              aria-label={sideLabel(index, side)}
              value={isOpenBound(range[side]) ? null : range[side]}
              allowEmpty={mayBeOpen}
              placeholder={
                side === 0
                  ? t("panel.range.from_start", { defaultValue: "Start" })
                  : t("panel.range.to_end", { defaultValue: "End" })
              }
              hasError={hasError}
              className="flex-1"
              onCommit={(next) => {
                const bound = next ?? openBound(side);
                onCommit(
                  ranges.map((r, i): Range => {
                    if (i !== index) return r;
                    const other = r[side === 0 ? 1 : 0];
                    return [Math.min(bound, other), Math.max(bound, other)];
                  }),
                );
              }}
            />
          ))}
          <button
            type="button"
            disabled={ranges.length <= 1}
            aria-label={t("panel.range.remove", {
              n: index + 1,
              defaultValue: "Remove range {{n}}",
            })}
            onClick={() => {
              onCommit(ranges.filter((_, i) => i !== index));
            }}
            className={ICON_BUTTON}
          >
            <Trash2 aria-hidden size={16} />
          </button>
        </div>
      ))}
      <Button
        className="self-start text-xs"
        onClick={() => {
          const added: Range = hasAxis
            ? [roundOnAxis(from + span * 0.4, span), roundOnAxis(from + span * 0.6, span)]
            : (ranges.at(-1) ?? [openBound(0), openBound(1)]);
          onCommit([...ranges, added]);
        }}
      >
        <Plus aria-hidden size={16} />
        {t("panel.range.add", { defaultValue: "Add range" })}
      </Button>
    </div>
  );
}

/**
 * Several columns as chips and as the comma-separated text they are stored as. Like
 * `CombinedGroupPicker`, but the columns stay separate, and none can mean all of them.
 */
function ColumnsPicker({
  id,
  labelId,
  value,
  columns,
  allWhenEmpty,
  hasError = false,
  onCommit,
}: ControlProps<string> & {
  value: string;
  columns: readonly string[];
  /** An empty value takes every Y column. */
  allWhenEmpty: boolean;
}) {
  const { t } = useTranslation();
  const selected = [...new Set(value.split(",").map((name) => name.trim()))].filter(
    (name) => name !== "",
  );
  // Without data there is no list yet, so no name can be called missing.
  const missing = columns.length === 0 ? [] : selected.filter((name) => !columns.includes(name));
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {columns.length > 0 && (
        <div role="group" aria-labelledby={labelId} className="flex flex-wrap gap-1.5">
          {[...columns, ...missing].map((name) => {
            const on = selected.includes(name);
            // The comma separates names, so such a column cannot be written in the value.
            const unusable = name.includes(",");
            return (
              <button
                key={name}
                type="button"
                aria-pressed={on}
                disabled={unusable}
                title={
                  unusable
                    ? t("inspector.group_picker.comma", {
                        defaultValue: "A column with a comma in its name cannot be used here.",
                      })
                    : undefined
                }
                onClick={() => {
                  onCommit(
                    (on ? selected.filter((n) => n !== name) : [...selected, name]).join(", "),
                  );
                }}
                className={cn(
                  "hover:bg-surface-2 inline-flex min-h-8 max-w-full min-w-8 cursor-pointer items-center justify-center gap-1 rounded-md border px-2 text-xs transition-colors duration-(--dur-1) motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-45",
                  FOCUS,
                  on && "border-primary bg-surface-2 text-primary font-medium",
                )}
              >
                {on && <Check aria-hidden size={12} className="shrink-0" />}
                <span className="min-w-0 break-words">
                  {missing.includes(name)
                    ? t("panel.column.missing", {
                        name,
                        defaultValue: "{{name}} (not in the data)",
                      })
                    : name}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <input
        id={id}
        type="text"
        value={value}
        aria-invalid={hasError}
        aria-describedby={selected.length === 0 ? `${id}-none` : undefined}
        placeholder={t("inspector.group_picker.placeholder", {
          defaultValue: "Column names, separated by commas",
        })}
        onChange={(event) => {
          onCommit(event.target.value);
        }}
        className={cn(FIELD, "w-full cursor-text", hasError && "border-state-error")}
      />
      {selected.length === 0 && (
        <p id={`${id}-none`} className="text-muted-foreground text-xs">
          {allWhenEmpty ? (
            <span className="bg-surface-2 text-foreground inline-block rounded-sm border px-1.5 py-0.5">
              {t("panel.column.all_y", { defaultValue: "All Y columns" })}
            </span>
          ) : (
            t("inspector.group_picker.none", { defaultValue: "No column chosen yet." })
          )}
        </p>
      )}
    </div>
  );
}

export interface ColumnPickerControlProps extends ControlProps<string> {
  param: StringParam;
  columns: readonly string[];
  /** The data has replicate groups, which can stand in the place of a column. */
  hasReplicates?: boolean;
  /** Where several columns can be named: none named means every Y column. */
  allWhenEmpty?: boolean;
}

export function ColumnPickerControl({
  id,
  labelId,
  param,
  value,
  columns,
  hasReplicates = false,
  allWhenEmpty = false,
  hasError = false,
  onCommit,
}: ColumnPickerControlProps) {
  const { t } = useTranslation();
  const name = typeof value === "string" ? value : "";
  if (takesSeveralColumns(param)) {
    return (
      <ColumnsPicker
        id={id}
        labelId={labelId}
        value={name}
        columns={columns}
        allWhenEmpty={allWhenEmpty}
        hasError={hasError}
        onCommit={onCommit}
      />
    );
  }
  if (param.param_id === "group_column") {
    const several = takesCombinedGroups(param);
    return (
      <CombinedGroupPicker
        id={id}
        value={name}
        availableColumns={columns}
        hasReplicates={several && hasReplicates}
        hasError={hasError}
        onChange={(next) => {
          // The picker adds a chip after the others; a block that takes one column keeps the newest.
          onCommit(several ? next : (next.split(",").at(-1) ?? "").trim());
        }}
      />
    );
  }
  if (columns.length === 0) {
    // Without data there is no list yet, but the column can already be named.
    return (
      <input
        id={id}
        type="text"
        value={name}
        aria-invalid={hasError}
        placeholder={t("panel.column.name", { defaultValue: "Column name" })}
        onChange={(event) => {
          onCommit(event.target.value);
        }}
        className={cn(FIELD, "w-full cursor-text", hasError && "border-state-error")}
      />
    );
  }
  return (
    <select
      id={id}
      value={name}
      aria-invalid={hasError}
      onChange={(event) => {
        onCommit(event.target.value);
      }}
      className={cn(FIELD, "w-full cursor-pointer", hasError && "border-state-error")}
    >
      <option value="">{t("panel.column.none", { defaultValue: "Choose a column" })}</option>
      {name !== "" && !columns.includes(name) && (
        <option value={name}>
          {t("panel.column.missing", { name, defaultValue: "{{name}} (not in the data)" })}
        </option>
      )}
      {columns.map((column) => (
        <option key={column} value={column}>
          {column}
        </option>
      ))}
    </select>
  );
}

export interface CuratedFieldProps {
  param: UiParam;
  value: unknown;
  allValues: ParamValues;
  engineErrors: readonly Issue[];
  engineWarnings: readonly Issue[];
  spectrum: SpectrumGuide | null;
  columns: readonly string[];
  hasReplicates: boolean;
  onPreview: (value: unknown) => void;
  onCommit: (value: unknown) => void;
  onReset: () => void;
}

/** One curated parameter: its name, its control, "Reset to default" and what is wrong with it. */
export function CuratedField({
  param,
  value,
  allValues,
  engineErrors,
  engineWarnings,
  spectrum,
  columns,
  hasReplicates,
  onPreview,
  onCommit,
  onReset,
}: CuratedFieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const labelId = `${id}-label`;
  const label = paramLabel(param, t);

  const issueText = (issue: Issue): string => {
    const reason = issue.params["reason"];
    const own = t(issue.message_key, {
      port: issue.port_id,
      to_port: issue.port_id,
      ...issue.params,
      defaultValue: issue.code,
    });
    return issue.code === "BLOCK_PARAM_INVALID" && typeof reason === "string"
      ? t(`errors.block.param_invalid_reason.${reason}`, { ...issue.params, defaultValue: own })
      : own;
  };
  const local = validateParam(param, value, allValues);
  const errors = [
    ...new Set([
      ...engineErrors.map(issueText),
      ...(local === null
        ? []
        : [
            t(`errors.block.param_invalid_reason.${local.reason}`, {
              constraint: local.constraint ?? "",
              defaultValue: t("errors.block.param_invalid", { reason: local.reason }),
            }),
          ]),
    ]),
  ];
  const shared = { id, labelId, value, hasError: errors.length > 0, onCommit };

  const control = () => {
    const kind = controlOf(param);
    if (kind === "slider" && (param.type === "int" || param.type === "float")) {
      return <SliderControl {...shared} param={param} onPreview={onPreview} />;
    }
    if (kind === "segmented" && (param.type === "enum" || param.type === "int")) {
      return (
        <SegmentedControl
          labelId={labelId}
          value={value}
          hasError={errors.length > 0}
          onCommit={onCommit}
          param={param}
        />
      );
    }
    if (kind === "range_on_spectrum" && param.type === "wavelength_ranges") {
      return (
        <RangeOnSpectrumControl
          {...shared}
          param={param}
          spectrum={spectrum}
          onPreview={onPreview}
        />
      );
    }
    if (kind === "column_picker" && param.type === "string") {
      return (
        <ColumnPickerControl
          {...shared}
          param={param}
          columns={columns}
          hasReplicates={hasReplicates}
          allWhenEmpty={allValues["target"] === "y"}
        />
      );
    }
    return null;
  };

  return (
    <div className="flex flex-col gap-1" data-param-id={param.param_id}>
      <div className="flex min-h-8 items-center justify-between gap-1">
        <label
          id={labelId}
          htmlFor={controlOf(param) === "segmented" ? undefined : id}
          title={t(param.tooltip_key, { defaultValue: "" }) || undefined}
          className="text-foreground min-w-0 text-xs font-medium break-words"
        >
          {label}
        </label>
        <button
          type="button"
          aria-label={t("inspector.reset_field", { name: label })}
          title={t("inspector.reset_default")}
          disabled={sameValue(value, param.default)}
          onClick={onReset}
          className={ICON_BUTTON}
        >
          <RotateCcw aria-hidden size={16} />
        </button>
      </div>
      {control()}
      {errors.map((message) => (
        <p key={message} role="alert" className="text-state-error text-xs">
          {message}
        </p>
      ))}
      {engineWarnings.map((issue, index) => (
        <p key={index} role="status" className="text-state-warning text-xs">
          {issueText(issue)}
        </p>
      ))}
    </div>
  );
}
