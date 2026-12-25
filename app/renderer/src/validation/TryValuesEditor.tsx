// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/validation/TryValuesEditor.tsx — "Try several" under one setting of a block: the
// values a Validation block compares (plan_phase7.md §6.7). One click proposes values around the one
// in use; a number then has a range or single values, a choice has a checkbox each.
import { Plus, X } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { fieldErrorText } from "@/api/errorText";
import {
  formatNumber,
  type NumberParam,
  type ParamSpec,
  type ParamValues,
  sameValue,
} from "@/inspector/schema";
import { FIELD, FOCUS } from "@/panel/FieldRow";
import { NumberField } from "@/panel/NumberControls";
import { optionText, paramLabel, unitText } from "@/panel/paramUi";
import { rangeOver, singlesOf, spelledRange } from "@/panel/tryHelpers";
import { useInputFacts } from "@/panel/useInputFacts";
import { OptionCheck } from "@/plots/PlotOptions";
import { LV_MODELS, tryCount, type TryValues, usePipeline } from "@/state/pipeline";
import { cn } from "@/ui/utils";

import {
  asRange,
  canTry,
  formatTry,
  MAX_TRY_VALUES,
  numbersOf,
  parseTry,
  proposeTry,
  type TryError,
  type TryRange,
} from "./tryValues";

type Choice = string | number | boolean;

/** Up to how many values are written out one by one. */
const LISTED = 8;
const LINK = `text-muted-foreground hover:text-foreground hover:bg-surface-2 inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs ${FOCUS}`;

export interface TryValuesEditorProps {
  nodeId: string;
  param: ParamSpec;
  /** Every setting of the block, for limits that depend on another one. */
  allValues: ParamValues;
  /** The words "Try several" in the language of the app. */
  label: string;
  /** After a change: what depends on the block is out of date. */
  onChanged?: () => void;
}

export function TryValuesEditor(props: TryValuesEditorProps) {
  return canTry(props.param) ? <Editor {...props} /> : null;
}

function Editor({ nodeId, param, allValues, label, onChanged }: TryValuesEditorProps) {
  const { t } = useTranslation();
  const facts = useInputFacts(nodeId);
  const paramId = param.param_id;
  const stored = usePipeline(
    (s) => s.nodes.find((n) => n.id === nodeId)?.data.tryParams?.[paramId],
  ) as TryValues | undefined;
  /** One fit gives the errors of every number of LVs, so more of them cost nothing. */
  const isFree = usePipeline(
    (s) =>
      paramId === "n_components" &&
      LV_MODELS.has(s.nodes.find((n) => n.id === nodeId)?.data.blockId ?? ""),
  );
  /** One ticked choice is nothing to compare, so it waits here for a second one. */
  const [waiting, setWaiting] = useState<readonly Choice[] | null>(null);
  const root = useRef<HTMLDivElement>(null);
  /** The button that was clicked is gone: the focus goes to what came in its place. */
  const refocus = (what: string) => {
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(what)?.focus());
  };
  const isNumber = param.type === "int" || param.type === "float";
  const heading = `${label}: ${paramLabel(param, t)}`;

  const save = (values: TryValues | null) => {
    if (sameValue(values ?? undefined, stored)) return;
    usePipeline.getState().setTryParam(nodeId, paramId, values);
    onChanged?.();
  };

  if (stored === undefined && waiting === null) {
    return (
      <div ref={root} data-try-editor={paramId} className="flex">
        <button
          type="button"
          aria-label={heading}
          onClick={() => {
            refocus("input");
            const current = allValues[paramId];
            if (param.type === "bool") save([true, false]);
            else if (!isNumber) setWaiting([current as Choice]);
            else {
              save(
                proposeTry(
                  param,
                  typeof current === "number" ? current : param.default,
                  allValues,
                  facts,
                ),
              );
            }
          }}
          className={cn(LINK, "-ml-1.5")}
        >
          <Plus aria-hidden size={14} />
          {label}
        </button>
      </div>
    );
  }

  const stop = () => {
    refocus("button");
    setWaiting(null);
    save(null);
  };
  let body: ReactNode;
  if (param.type === "enum" || param.type === "bool") {
    const choices: readonly Choice[] =
      param.type === "bool" ? [true, false] : (param.choices as readonly Choice[]);
    const ticked = Array.isArray(stored) ? (stored as readonly Choice[]) : (waiting ?? []);
    body = (
      <>
        <div className="flex min-w-0 flex-wrap gap-x-4">
          {choices.map((choice) => (
            <OptionCheck
              key={String(choice)}
              label={
                param.type === "bool"
                  ? t(choice === true ? "inspector.on" : "inspector.off")
                  : optionText(param, choice, t)
              }
              checked={ticked.includes(choice)}
              onChange={(on) => {
                const next = choices.filter((c) => (c === choice ? on : ticked.includes(c)));
                setWaiting(next.length < 2 ? next : null);
                save(next.length > 1 ? next : null);
              }}
            />
          ))}
        </div>
        {ticked.length < 2 && (
          <p role="status" className="text-muted-foreground text-xs">
            {t("inspector.try_two")}
          </p>
        )}
      </>
    );
  } else if (isNumber && stored !== undefined) {
    body = (
      <NumberValues
        param={param}
        stored={stored}
        allValues={allValues}
        unit={unitText(param, facts, t)}
        onSave={save}
      />
    );
  }
  return (
    <div
      ref={root}
      data-try-editor={paramId}
      role="group"
      aria-label={heading}
      className="bg-surface-2 min-w-0 rounded-md px-2 pb-2"
    >
      <div className="flex items-center justify-between gap-2">
        <span aria-hidden className="text-foreground text-xs">
          {label}
        </span>
        {stored !== undefined && (
          <span
            data-testid="try-size"
            className="text-muted-foreground min-w-0 flex-1 text-xs tabular-nums"
          >
            {isFree
              ? t("inspector.try_free", { defaultValue: "1 fit tests all LV" })
              : t("inspector.try_times", {
                  n: tryCount(stored),
                  defaultValue: "×{{n, number}} values",
                })}
          </span>
        )}
        <button type="button" onClick={stop} className={cn(LINK, "-mr-1.5")}>
          <X aria-hidden size={14} />
          {t("inspector.try_stop")}
        </button>
      </div>
      {body}
    </div>
  );
}

/** Several numbers: from, to and step, or single ones as chips. */
function NumberValues({
  param,
  stored,
  allValues,
  unit,
  onSave,
}: {
  param: NumberParam;
  stored: TryValues;
  allValues: ParamValues;
  unit: string;
  onSave: (values: TryValues) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [typed, setTyped] = useState("");
  const [refused, setRefused] = useState<{
    error: TryError;
    /** The range as it was entered. */
    range: TryRange | null;
    over: string;
  } | null>(null);
  // Other values meanwhile (undo) leave nothing to complain about.
  const problem = refused?.over === formatTry(stored) ? refused : null;
  const error = problem?.error ?? null;
  const storedRange = asRange(stored);
  const range = problem?.range ?? storedRange;
  const list = storedRange === null ? [...(stored as readonly number[])] : [];
  /** From so many values of a range only some became single ones. */
  const [shortened, setShortened] = useState<{ from: number; over: string } | null>(null);

  /** Stores the values when they can be used; says why not otherwise. */
  const store = (text: string, entered: TryRange | null = null): boolean => {
    const result = parseTry(text, param, allValues);
    if ("error" in result) {
      setRefused({ error: result.error, range: entered, over: formatTry(stored) });
      return false;
    }
    setRefused(null);
    if (result.values !== null) onSave(result.values);
    return true;
  };
  const errorText = (wrong: TryError) =>
    wrong.reason === "order"
      ? t("inspector.try_order")
      : wrong.reason === "count"
        ? t("inspector.try_count", { max: MAX_TRY_VALUES })
        : fieldErrorText(wrong, param, t);

  const add = () => {
    if (typed.trim() === "") return;
    const text = spelledRange(typed);
    const result = parseTry(text, param, allValues);
    // A range adds each of its values; anything else is read together with the values there are.
    const added = "values" in result ? asRange(result.values ?? undefined) : null;
    const more = added === null ? [text] : numbersOf(added, MAX_TRY_VALUES);
    if (added === null && text.includes("..") && "error" in result) {
      setRefused({ error: result.error, range: null, over: formatTry(stored) });
    } else if (store([...list, ...more].join(", "))) setTyped("");
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {range !== null ? (
        <div className="flex min-w-0 items-end gap-2">
          <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
            {(["from", "to", "step"] as const).map((part) => (
              <div key={part} className="min-w-0">
                <label
                  id={`${id}-${part}-label`}
                  htmlFor={`${id}-${part}`}
                  className="text-muted-foreground text-xs"
                >
                  {t(`inspector.try_${part}`)}
                </label>
                <NumberField
                  id={`${id}-${part}`}
                  value={range[part]}
                  hasError={error !== null}
                  onCommit={(value) => {
                    if (value === null) return;
                    const next = { ...range, [part]: value };
                    store(formatTry(next), next);
                  }}
                />
              </div>
            ))}
          </div>
          {unit !== "" && (
            <span className="text-muted-foreground shrink-0 text-xs leading-8">{unit}</span>
          )}
        </div>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {list.map((value) => (
            <span
              key={value}
              className="bg-surface text-foreground inline-flex h-8 items-center rounded-md border pl-2 text-sm tabular-nums"
            >
              {formatNumber(value)}
              <button
                type="button"
                disabled={list.length <= 2}
                title={list.length <= 2 ? t("inspector.try_two") : undefined}
                aria-label={t("inspector.try_remove", { value: formatNumber(value) })}
                onClick={() => {
                  store(list.filter((v) => v !== value).join(", "));
                }}
                className={cn(
                  "text-muted-foreground hover:text-foreground inline-flex size-8 cursor-pointer items-center justify-center rounded-md disabled:cursor-not-allowed disabled:opacity-40",
                  FOCUS,
                )}
              >
                <X aria-hidden size={14} />
              </button>
            </span>
          ))}
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={t("inspector.try_add")}
            placeholder={t("inspector.try_add")}
            aria-invalid={error !== null}
            maxLength={2000}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              setRefused(null);
            }}
            onBlur={add}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") add();
              if (event.key === "Escape" && typed !== "") {
                event.preventDefault(); // the panel stays open
                setTyped("");
                setRefused(null);
              }
            }}
            className={cn(FIELD, "aria-invalid:border-state-error w-32 min-w-0 cursor-text")}
          />
        </div>
      )}
      {error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(error)}
        </p>
      )}
      {shortened !== null && shortened.over === formatTry(stored) && (
        <p role="status" className="text-muted-foreground text-xs tabular-nums">
          {t("inspector.try_shortened", {
            n: list.length,
            total: shortened.from,
            defaultValue:
              "Kept {{n, number}} of {{total, number}} values, with the first and the last.",
          })}
        </p>
      )}
      {range !== null && error === null && (
        <p className="text-muted-foreground text-xs tabular-nums">{triesText(range, t)}</p>
      )}
      <button
        type="button"
        onClick={() => {
          setRefused(null);
          if (storedRange !== null) {
            const count = tryCount(storedRange);
            const singles = singlesOf(storedRange);
            setShortened(singles.length < count ? { from: count, over: formatTry(singles) } : null);
            onSave(singles);
            return;
          }
          store(formatTry(rangeOver(list, param)));
        }}
        className={cn(LINK, "-ml-1.5 self-start")}
      >
        {t(range !== null ? "inspector.try_single" : "inspector.try_range")}
      </button>
    </div>
  );
}

/** "Tries 3, 5, 7, 9", or for many values how many and between which. */
function triesText(range: TryRange, t: ReturnType<typeof useTranslation>["t"]): string {
  const count = tryCount(range);
  const text = (value: number | undefined) => formatNumber(value ?? 0);
  if (count <= LISTED) {
    return t("inspector.try_list", { values: numbersOf(range, LISTED).map(text).join(", ") });
  }
  const last = Number((range.from + (count - 1) * range.step).toPrecision(10));
  return t("inspector.try_many", { n: count, first: text(range.from), last: text(last) });
}
