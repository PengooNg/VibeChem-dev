// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/validation/TryValuesEditor.tsx — morphing in-place Tune controls with:
//   - Empty/deselected default on first `+ Tune` (never pre-populates guessed values).
//   - Misclick state memory (`tryMemory.ts`): `× Stop tune` stashes the last non-empty config so
//     re-clicking `+ Tune` restores it immediately; explicit `Clear` resets to 0.
//   - Control-specific in-place morphs:
//       * Segmented (2–4) → S3 multi-select segmented bar
//       * Boolean → `[Off] [On]` multi-select toggle
//       * Dropdown (5+) → multi-select toggle pills/chips
//       * Integer stepper → quick selectable integer chips + inline From/To/Step
//       * Continuous/bounded slider → dual-thumb `RangeSlider` + inline From/To/Step + Custom values
//       * Exact/unbounded number → inline From/To/Step + Custom values
//   - Supports both flat `node.try[paramId]` and scoped `node.try.when[ctrl][val][subParam]`.
import { Check, Plus, X } from "lucide-react";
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
import {
  type InputFacts,
  isExactNumber,
  isIntegerStepper,
  segmentsOf,
  stepperChipsOf,
} from "@/panel/numberRanges";
import {
  controlOf,
  endText,
  optionText,
  paramLabel,
  plainNumber,
  sliderTrack,
  snapNumber,
  type Track,
  unitText,
} from "@/panel/paramUi";
import { rangeOver, singlesOf, spelledRange } from "@/panel/tryHelpers";
import { type TuneChoice, tryMemoryKey, useTryMemory } from "@/panel/tryMemory";
import { useInputFacts } from "@/panel/useInputFacts";
import {
  endBatch,
  LV_MODELS,
  startBatch,
  tryCount,
  type TryValues,
  usePipeline,
  whenKey,
  whenMapOf,
} from "@/state/pipeline";
import { RangeSlider } from "@/ui/Slider";
import { cn } from "@/ui/utils";

import {
  asLogProgression,
  asRange,
  canTry,
  formatTry,
  logSpacedValues,
  MAX_TRY_VALUES,
  numbersOf,
  parseTry,
  type TryError,
  type TryRange,
} from "./tryValues";

/** Up to how many values are written out one by one. */
const LISTED = 8;
const LINK = `text-muted-foreground hover:text-foreground hover:bg-hover inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs ${FOCUS}`;

export interface TryWhenScope {
  parentParamId: string;
  parentValue: string | number | boolean;
}

export interface TryValuesEditorProps {
  nodeId: string;
  param: ParamSpec;
  /** Every setting of the block, for limits that depend on another one. */
  allValues: ParamValues;
  /** The words "Tune" / "Try several" in the language of the app. */
  label: string;
  /** Optional `try["when"]` scope when tuning a sub-parameter under a macro controller branch. */
  whenScope?: TryWhenScope;
  /** Whether this parameter is a macro controller (referenced by other params' `visible_if`). */
  isController?: boolean;
  /** After a change: what depends on the block is out of date. */
  onChanged?: () => void;
}

export function TryValuesEditor(props: TryValuesEditorProps) {
  return canTry(props.param) ? <Editor {...props} /> : null;
}

function Editor({
  nodeId,
  param,
  allValues,
  label,
  whenScope,
  isController = false,
  onChanged,
}: TryValuesEditorProps) {
  const { t } = useTranslation();
  const facts = useInputFacts(nodeId);
  const paramId = param.param_id;
  const scopeKey =
    whenScope === undefined ? "" : `${whenScope.parentParamId}=${whenKey(whenScope.parentValue)}`;
  const memKey = tryMemoryKey(nodeId, scopeKey, paramId);

  const stored = usePipeline((s) => {
    const tp = s.nodes.find((n) => n.id === nodeId)?.data.tryParams;
    if (whenScope === undefined) return tp?.[paramId] as TryValues | undefined;
    return whenMapOf(tp)[whenScope.parentParamId]?.[whenKey(whenScope.parentValue)]?.[paramId];
  });
  const isOpen = useTryMemory((s) => s.open[memKey] === true);
  const draftChoices = useTryMemory((s) => s.draftChoices[memKey]);

  /** One fit gives the errors of every number of LVs, so more of them cost nothing. */
  const isFree = usePipeline(
    (s) =>
      paramId === "n_components" &&
      LV_MODELS.has(s.nodes.find((n) => n.id === nodeId)?.data.blockId ?? ""),
  );

  const root = useRef<HTMLDivElement>(null);
  const refocus = (what: string) => {
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(what)?.focus());
  };

  const isNumber = param.type === "int" || param.type === "float";
  const heading = `${label}: ${paramLabel(param, t)}`;

  const save = (values: TryValues | null) => {
    if (sameValue(values ?? undefined, stored)) return;
    const store = usePipeline.getState();
    if (whenScope === undefined) {
      store.setTryParam(nodeId, paramId, values);
    } else {
      store.setWhenTryParam(
        nodeId,
        whenScope.parentParamId,
        whenScope.parentValue,
        paramId,
        values,
      );
    }
    if (values !== null) {
      const prev = useTryMemory.getState().memory[memKey];
      useTryMemory.getState().stash(memKey, {
        values,
        ...(prev?.whenBranches === undefined ? {} : { whenBranches: prev.whenBranches }),
      });
    }
    onChanged?.();
  };

  const startTune = () => {
    const mem = useTryMemory.getState();
    const stashed = mem.memory[memKey];
    mem.setOpen(memKey, true);
    if (stashed !== undefined) {
      // Misclick recovery: restore previous tune configuration immediately.
      const store = usePipeline.getState();
      const shouldRestoreWhen =
        isController && whenScope === undefined && stashed.whenBranches !== undefined;
      if (shouldRestoreWhen) startBatch();
      save(stashed.values);
      if (shouldRestoreWhen && stashed.whenBranches !== undefined) {
        store.setWhenBranches(nodeId, paramId, stashed.whenBranches);
      }
      if (shouldRestoreWhen) endBatch();
    } else {
      // First entry: EMPTY / DESELECTED (0 selected), never pre-populate guessed values.
      mem.setDraftChoices(memKey, []);
    }
    refocus('input, button[role="checkbox"], [role="slider"]');
  };

  const stopTune = () => {
    const mem = useTryMemory.getState();
    if (stored !== undefined) {
      const tp = usePipeline.getState().nodes.find((n) => n.id === nodeId)?.data.tryParams;
      const whenBranches =
        isController && whenScope === undefined ? whenMapOf(tp)[paramId] : undefined;
      mem.stash(memKey, {
        values: stored,
        ...(whenBranches === undefined ? {} : { whenBranches }),
      });
    }
    save(null);
    mem.setOpen(memKey, false);
    refocus("button");
  };

  const clearTune = () => {
    const mem = useTryMemory.getState();
    mem.forget(memKey);
    mem.setDraftChoices(memKey, []);
    save(null);
  };

  const active = stored !== undefined || isOpen;

  if (!active) {
    return (
      <div ref={root} data-try-editor={paramId} className="flex">
        <button
          type="button"
          aria-label={heading}
          onClick={startTune}
          className={cn(LINK, "-ml-1.5")}
        >
          <Plus aria-hidden size={14} />
          {label}
        </button>
      </div>
    );
  }

  const hasSelection =
    stored !== undefined || (draftChoices !== undefined && draftChoices.length > 0);
  const controlKind = controlOf(param);
  const isSegmented = controlKind === "segmented";
  const isStepper = isIntegerStepper(param);

  const toggleChoice = (choices: readonly TuneChoice[], choice: TuneChoice) => {
    const current: readonly TuneChoice[] = Array.isArray(stored)
      ? (stored as readonly TuneChoice[])
      : (draftChoices ?? []);
    const on = !current.includes(choice);
    const next = choices.filter((c) => (c === choice ? on : current.includes(c)));
    const mem = useTryMemory.getState();
    if (next.length >= 2) {
      mem.setDraftChoices(memKey, null);
      save(next);
    } else {
      mem.setDraftChoices(memKey, next);
      save(null);
    }
  };

  let body: ReactNode;
  if (param.type === "bool") {
    const choices: readonly boolean[] = [false, true];
    const ticked = Array.isArray(stored) ? (stored as readonly TuneChoice[]) : (draftChoices ?? []);
    body = (
      <div className="flex min-w-0 flex-col gap-1.5" data-tune-morph="bool">
        <div className="inline-flex w-fit max-w-full flex-nowrap items-center gap-0.5 rounded-[7px] bg-[#f3f4f6] p-[2px] dark:bg-[#111318]">
          {choices.map((choice) => {
            const on = ticked.includes(choice);
            return (
              <button
                key={String(choice)}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => {
                  toggleChoice(choices, choice);
                }}
                className={cn(
                  "inline-flex min-h-7 min-w-12 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[5px] border px-2.5 text-xs whitespace-nowrap transition-colors duration-(--dur-1) motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
                  FOCUS,
                  on
                    ? "border-primary/60 bg-selected text-foreground font-medium shadow-2xs"
                    : "text-muted-foreground hover:text-foreground hover:bg-surface/60 border-transparent",
                )}
              >
                {on && <Check aria-hidden size={12} className="text-primary shrink-0" />}
                {t(choice ? "inspector.on" : "inspector.off")}
              </button>
            );
          })}
        </div>
        {ticked.length < 2 && (
          <p role="status" className="text-muted-foreground text-xs">
            {t("inspector.try_two_prompt", { defaultValue: "Pick 2 or more values to tune" })}
          </p>
        )}
      </div>
    );
  } else if (isSegmented && (param.type === "enum" || param.type === "int")) {
    const choices = (segmentsOf(param) ?? []) as readonly TuneChoice[];
    const ticked = Array.isArray(stored) ? (stored as readonly TuneChoice[]) : (draftChoices ?? []);
    body = (
      <div className="flex min-w-0 flex-col gap-1.5" data-tune-morph="segmented">
        <div className="inline-flex w-fit max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-[7px] bg-[#f3f4f6] p-[2px] dark:bg-[#111318]">
          {choices.map((choice) => {
            const on = ticked.includes(choice);
            return (
              <button
                key={String(choice)}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => {
                  toggleChoice(choices, choice);
                }}
                className={cn(
                  "inline-flex min-h-7 min-w-8 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[5px] border px-2.5 text-xs whitespace-nowrap transition-colors duration-(--dur-1) motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
                  FOCUS,
                  on
                    ? "border-primary/60 bg-selected text-foreground font-medium shadow-2xs"
                    : "text-muted-foreground hover:text-foreground hover:bg-surface/60 border-transparent",
                )}
              >
                {on && <Check aria-hidden size={12} className="text-primary shrink-0" />}
                {optionText(param, choice, t)}
              </button>
            );
          })}
        </div>
        {ticked.length < 2 && (
          <p role="status" className="text-muted-foreground text-xs">
            {t("inspector.try_two_prompt", { defaultValue: "Pick 2 or more values to tune" })}
          </p>
        )}
      </div>
    );
  } else if (param.type === "enum") {
    const choices = param.choices as readonly TuneChoice[];
    const ticked = Array.isArray(stored) ? (stored as readonly TuneChoice[]) : (draftChoices ?? []);
    body = (
      <div className="flex min-w-0 flex-col gap-1.5" data-tune-morph="chips">
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {choices.map((choice) => {
            const on = ticked.includes(choice);
            return (
              <button
                key={String(choice)}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => {
                  toggleChoice(choices, choice);
                }}
                className={cn(
                  "inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-xs transition-colors duration-(--dur-1) motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
                  FOCUS,
                  on
                    ? "border-primary bg-selected text-foreground font-medium"
                    : "border-border bg-surface text-muted-foreground hover:text-foreground hover:bg-hover",
                )}
              >
                {on && <Check aria-hidden size={12} className="text-primary shrink-0" />}
                {optionText(param, choice, t)}
              </button>
            );
          })}
        </div>
        {ticked.length < 2 && (
          <p role="status" className="text-muted-foreground text-xs">
            {t("inspector.try_two_prompt", { defaultValue: "Pick 2 or more values to tune" })}
          </p>
        )}
      </div>
    );
  } else if (isNumber && isStepper) {
    body = (
      <StepperNumberTune
        memKey={memKey}
        param={param}
        stored={stored}
        draftChoices={draftChoices}
        allValues={allValues}
        facts={facts}
        unit={unitText(param, facts, t)}
        onSave={save}
      />
    );
  } else if (isNumber) {
    body = (
      <NumberTune
        param={param}
        stored={stored}
        allValues={allValues}
        facts={facts}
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
      className="bg-surface-2 flex min-w-0 flex-col gap-1.5 rounded-md px-2.5 py-2"
    >
      <div className="flex items-center justify-between gap-2">
        <span aria-hidden className="text-primary text-xs font-medium">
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
        <div className="ml-auto flex items-center gap-1">
          {hasSelection && (
            <button type="button" onClick={clearTune} className={LINK}>
              {t("inspector.try_clear", { defaultValue: "Clear" })}
            </button>
          )}
          <button type="button" onClick={stopTune} className={cn(LINK, "-mr-1.5")}>
            <X aria-hidden size={14} />
            {t("inspector.try_stop")}
          </button>
        </div>
      </div>
      {body}
    </div>
  );
}

/** Integer stepper morph: quick selectable integer chips + inline From / To / Step inputs. */
function StepperNumberTune({
  memKey,
  param,
  stored,
  draftChoices,
  allValues,
  facts,
  unit,
  onSave,
}: {
  memKey: string;
  param: NumberParam;
  stored: TryValues | undefined;
  draftChoices: readonly TuneChoice[] | undefined;
  allValues: ParamValues;
  facts: InputFacts;
  unit: string;
  onSave: (values: TryValues | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const chips = stepperChipsOf(param, facts);
  const storedRange = asRange(stored);
  const activeNums: readonly number[] =
    storedRange !== null
      ? numbersOf(storedRange, MAX_TRY_VALUES)
      : Array.isArray(stored)
        ? (stored as readonly number[])
        : (draftChoices ?? []).filter((v): v is number => typeof v === "number");

  const [draftRange, setDraftRange] = useState<{
    from: number | null;
    to: number | null;
    step: number | null;
    over: string;
  } | null>(null);
  const [refused, setRefused] = useState<{ error: TryError; over: string } | null>(null);

  const storedSig = formatTry(stored);
  const activeDraft = draftRange?.over === storedSig ? draftRange : null;
  const error = refused?.over === storedSig ? refused.error : null;

  const fromVal = activeDraft !== null ? activeDraft.from : (storedRange?.from ?? null);
  const toVal = activeDraft !== null ? activeDraft.to : (storedRange?.to ?? null);
  const stepVal =
    activeDraft !== null ? activeDraft.step : (storedRange?.step ?? (storedRange ? 1 : null));

  const toggleChip = (chip: number) => {
    setRefused(null);
    setDraftRange(null);
    const has = activeNums.includes(chip);
    const next = has
      ? activeNums.filter((n) => n !== chip)
      : [...activeNums, chip].sort((a, b) => a - b);
    const mem = useTryMemory.getState();
    if (next.length >= 2) {
      mem.setDraftChoices(memKey, null);
      onSave(next);
    } else {
      mem.setDraftChoices(memKey, next);
      onSave(null);
    }
  };

  const commitPart = (part: "from" | "to" | "step", value: number | null) => {
    const next = {
      from: part === "from" ? value : fromVal,
      to: part === "to" ? value : toVal,
      step: part === "step" ? value : (stepVal ?? 1),
    };
    setDraftRange({ ...next, over: storedSig });
    if (next.from === null || next.to === null) {
      setRefused(null);
      return;
    }
    const step = next.step ?? 1;
    const result = parseTry(formatTry({ from: next.from, to: next.to, step }), param, allValues);
    if ("error" in result) {
      setRefused({ error: result.error, over: storedSig });
      return;
    }
    setRefused(null);
    setDraftRange(null);
    useTryMemory.getState().setDraftChoices(memKey, null);
    if (result.values !== null) onSave(result.values);
  };

  const errorText = (wrong: TryError) =>
    wrong.reason === "order"
      ? t("inspector.try_order")
      : wrong.reason === "count"
        ? t("inspector.try_count", { max: MAX_TRY_VALUES })
        : fieldErrorText(wrong, param, t);

  return (
    <div className="flex min-w-0 flex-col gap-2" data-tune-morph="stepper">
      <div className="flex min-w-0 flex-wrap gap-1.5">
        {chips.map((chip) => {
          const on = activeNums.includes(chip);
          return (
            <button
              key={chip}
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => {
                toggleChip(chip);
              }}
              className={cn(
                "inline-flex h-7 min-w-8 cursor-pointer items-center justify-center gap-1 rounded-md border px-2 text-xs tabular-nums transition-colors duration-(--dur-1) motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
                FOCUS,
                on
                  ? "border-primary bg-selected text-foreground font-medium"
                  : "border-border bg-surface text-muted-foreground hover:text-foreground hover:bg-hover",
              )}
            >
              {on && <Check aria-hidden size={11} className="text-primary shrink-0" />}
              {formatNumber(chip)}
            </button>
          );
        })}
      </div>
      <div className="flex min-w-0 items-end gap-2">
        <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
          {(
            [
              ["from", fromVal],
              ["to", toVal],
              ["step", stepVal],
            ] as const
          ).map(([part, val]) => (
            <div key={part} className="min-w-0">
              <label htmlFor={`${id}-${part}`} className="text-muted-foreground text-xs">
                {t(`inspector.try_${part}`)}
              </label>
              <NumberField
                id={`${id}-${part}`}
                value={val}
                allowEmpty
                placeholder={part === "step" ? "1" : "—"}
                hasError={error !== null}
                onCommit={(next) => {
                  commitPart(part, next);
                }}
              />
            </div>
          ))}
        </div>
        {unit !== "" && (
          <span className="text-muted-foreground shrink-0 text-xs leading-8">{unit}</span>
        )}
      </div>
      {error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(error)}
        </p>
      )}
      {stored === undefined && error === null && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("inspector.try_two_prompt", { defaultValue: "Pick 2 or more values to tune" })}
        </p>
      )}
      {storedRange !== null && error === null && (
        <p className="text-muted-foreground text-xs tabular-nums">{triesText(storedRange, t)}</p>
      )}
    </div>
  );
}

/**
 * Continuous/bounded slider morph (dual-thumb `RangeSlider` + inline From/To/Step + Custom values
 * toggle) and exact/unbounded number morph (inline From/To/Step + Custom values toggle).
 */
function NumberTune({
  param,
  stored,
  allValues,
  facts,
  unit,
  onSave,
}: {
  param: NumberParam;
  stored: TryValues | undefined;
  allValues: ParamValues;
  facts: InputFacts;
  unit: string;
  onSave: (values: TryValues | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const track = isExactNumber(param) ? null : sliderTrack(param, facts);
  const isLog = track?.log === true;

  const storedRange = asRange(stored);
  const storedLog = isLog ? asLogProgression(stored) : null;
  const storedList: readonly number[] = Array.isArray(stored) ? (stored as readonly number[]) : [];

  // Default to range mode unless stored is a non-log discrete list; explicit user toggle overrides
  // until the stored value changes from outside.
  const [modeOverride, setModeOverride] = useState<{
    mode: "range" | "custom";
    over: string;
  } | null>(null);
  const [typed, setTyped] = useState("");
  const [draftRange, setDraftRange] = useState<{
    from: number | null;
    to: number | null;
    step: number | null;
    over: string;
  } | null>(null);
  const [refused, setRefused] = useState<{ error: TryError; over: string } | null>(null);
  const [shortened, setShortened] = useState<{ from: number; over: string } | null>(null);

  const storedSig = formatTry(stored);
  const inCustomMode =
    modeOverride?.over === storedSig
      ? modeOverride.mode === "custom"
      : stored !== undefined && storedRange === null && storedLog === null;
  const activeDraft = draftRange?.over === storedSig ? draftRange : null;
  const error = refused?.over === storedSig ? refused.error : null;

  const errorText = (wrong: TryError) =>
    wrong.reason === "order"
      ? t("inspector.try_order")
      : wrong.reason === "count"
        ? t("inspector.try_count", { max: MAX_TRY_VALUES })
        : fieldErrorText(wrong, param, t);

  const storeText = (text: string): boolean => {
    const result = parseTry(text, param, allValues);
    if ("error" in result) {
      setRefused({ error: result.error, over: storedSig });
      return false;
    }
    setRefused(null);
    setDraftRange(null);
    if (result.values !== null) onSave(result.values);
    return true;
  };

  // Current range values shown in inputs & RangeSlider.
  const rangeFrom =
    activeDraft !== null ? activeDraft.from : (storedRange?.from ?? storedLog?.from ?? null);
  const rangeTo =
    activeDraft !== null ? activeDraft.to : (storedRange?.to ?? storedLog?.to ?? null);
  const rangeStep =
    activeDraft !== null
      ? activeDraft.step
      : isLog && storedRange === null
        ? (storedLog?.factor ?? (stored !== undefined ? 10 : null))
        : (storedRange?.step ?? null);

  const defaultLinearStep = (tSpec: Track | null): number => {
    if (tSpec !== null && tSpec.log !== true) return tSpec.step;
    return param.type === "int" ? (param.odd_only === true ? 2 : 1) : 0.1;
  };

  const commitRange = (from: number | null, to: number | null, step: number | null) => {
    setDraftRange({ from, to, step, over: storedSig });
    if (from === null || to === null) {
      setRefused(null);
      return;
    }
    if (isLog && storedRange === null) {
      const factor = step ?? 10;
      if (!(from > 0 && to > from && factor > 1)) {
        setRefused({ error: { reason: "order" }, over: storedSig });
        return;
      }
      const list = logSpacedValues(from, to, factor);
      if (list.length < 2) {
        setRefused({ error: { reason: "count" }, over: storedSig });
        return;
      }
      storeText(list.join(", "));
      return;
    }
    const useStep = step ?? defaultLinearStep(track);
    storeText(formatTry({ from, to, step: useStep }));
  };

  const addCustom = () => {
    if (typed.trim() === "") return;
    const text = spelledRange(typed);
    const result = parseTry(text, param, allValues);
    const added = "values" in result ? asRange(result.values ?? undefined) : null;
    const more = added === null ? [text] : numbersOf(added, MAX_TRY_VALUES);
    if (added === null && text.includes("..") && "error" in result) {
      setRefused({ error: result.error, over: storedSig });
    } else if (storeText([...storedList, ...more].join(", "))) {
      setTyped("");
    }
  };

  const renderDualSlider = (tSpec: Track) => {
    // Discretise track into integer ticks for RangeSlider.
    const tickCount = Math.max(1, Math.round((tSpec.max - tSpec.min) / tSpec.step));
    const toTick = (val: number) =>
      Math.min(tickCount, Math.max(0, Math.round((tSpec.toTrack(val) - tSpec.min) / tSpec.step)));
    const fromTick = (tick: number) => tSpec.fromTrack(tSpec.min + tick * tSpec.step);

    const hasRange = rangeFrom !== null && rangeTo !== null && rangeTo >= rangeFrom;
    const fromTickVal = hasRange ? toTick(rangeFrom) : 0;
    const toTickVal = hasRange ? toTick(rangeTo) : tickCount;

    return (
      <div className={cn("flex min-w-0 flex-col", !hasRange && "opacity-75")}>
        <RangeSlider
          min={0}
          max={tickCount}
          from={fromTickVal}
          to={toTickVal}
          labels={{
            from: t("inspector.try_from"),
            to: t("inspector.try_to"),
          }}
          valueText={(tick) => `${plainNumber(fromTick(tick))} ${unit}`.trim()}
          onMove={(end, tick) => {
            const moved = fromTick(tick);
            const fallbackFrom = rangeFrom ?? tSpec.ends[0];
            const fallbackTo = rangeTo ?? tSpec.ends[1];
            const nextFrom = end === "from" ? moved : Math.min(fallbackFrom, moved);
            const nextTo = end === "to" ? moved : Math.max(fallbackTo, moved);
            if (isLog && storedRange === null) {
              const factor = rangeStep ?? 10;
              if (nextTo > nextFrom) {
                commitRange(nextFrom, nextTo, factor);
              }
            } else {
              const rawStep = rangeStep ?? defaultLinearStep(tSpec);
              const snappedFrom = snapNumber(param, nextFrom);
              const snappedTo = snapNumber(param, nextTo);
              if (snappedTo > snappedFrom) {
                commitRange(snappedFrom, snappedTo, rawStep);
              }
            }
          }}
        />
        <div
          aria-hidden
          className="text-muted-foreground pointer-events-none -mt-1.5 flex justify-between px-4 text-[11px] tabular-nums"
        >
          <span>{endText(tSpec.ends[0])}</span>
          <span>{endText(tSpec.ends[1])}</span>
        </div>
      </div>
    );
  };

  return (
    <div
      className="flex min-w-0 flex-col gap-1.5"
      data-tune-morph={track !== null ? "slider" : "number"}
    >
      {!inCustomMode ? (
        <>
          {track !== null && renderDualSlider(track)}
          <div className="flex min-w-0 items-end gap-2">
            <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
              {(
                [
                  ["from", rangeFrom, t("inspector.try_from")],
                  ["to", rangeTo, t("inspector.try_to")],
                  [
                    "step",
                    rangeStep,
                    isLog && storedRange === null
                      ? t("inspector.try_factor", { defaultValue: "Factor (×)" })
                      : t("inspector.try_step"),
                  ],
                ] as const
              ).map(([part, val, fieldLabel]) => (
                <div key={part} className="min-w-0">
                  <label htmlFor={`${id}-${part}`} className="text-muted-foreground text-xs">
                    {fieldLabel}
                  </label>
                  <NumberField
                    id={`${id}-${part}`}
                    value={val}
                    allowEmpty
                    placeholder={
                      part === "step"
                        ? isLog && storedRange === null
                          ? "10"
                          : plainNumber(defaultLinearStep(track))
                        : "—"
                    }
                    hasError={error !== null}
                    onCommit={(next) => {
                      commitRange(
                        part === "from" ? next : rangeFrom,
                        part === "to" ? next : rangeTo,
                        part === "step" ? next : rangeStep,
                      );
                    }}
                  />
                </div>
              ))}
            </div>
            {unit !== "" && (
              <span className="text-muted-foreground shrink-0 text-xs leading-8">{unit}</span>
            )}
          </div>
        </>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {storedList.map((value) => (
            <span
              key={value}
              className="bg-surface text-foreground inline-flex h-8 items-center rounded-md border pl-2 text-sm tabular-nums"
            >
              {formatNumber(value)}
              <button
                type="button"
                disabled={storedList.length <= 2}
                title={storedList.length <= 2 ? t("inspector.try_two") : undefined}
                aria-label={t("inspector.try_remove", { value: formatNumber(value) })}
                onClick={() => {
                  storeText(storedList.filter((v) => v !== value).join(", "));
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
            onBlur={addCustom}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") addCustom();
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
      {shortened !== null && shortened.over === storedSig && (
        <p role="status" className="text-muted-foreground text-xs tabular-nums">
          {t("inspector.try_shortened", {
            n: storedList.length,
            total: shortened.from,
            defaultValue:
              "Kept {{n, number}} of {{total, number}} values, with the first and the last.",
          })}
        </p>
      )}
      {stored === undefined && error === null && (
        <p role="status" className="text-muted-foreground text-xs">
          {inCustomMode
            ? t("inspector.try_two_prompt", { defaultValue: "Pick 2 or more values to tune" })
            : t("inspector.try_range_prompt", { defaultValue: "Set a range to tune" })}
        </p>
      )}
      {!inCustomMode && storedRange !== null && error === null && (
        <p className="text-muted-foreground text-xs tabular-nums">{triesText(storedRange, t)}</p>
      )}
      {!inCustomMode && storedLog !== null && error === null && (
        <p className="text-muted-foreground text-xs tabular-nums">
          {t("inspector.try_list", {
            values: storedList
              .slice(0, LISTED)
              .map((v) => formatNumber(v))
              .join(", "),
          })}
        </p>
      )}
      <button
        type="button"
        onClick={() => {
          setRefused(null);
          setDraftRange(null);
          if (!inCustomMode) {
            if (storedRange !== null) {
              const count = tryCount(storedRange);
              const singles = singlesOf(storedRange);
              const nextSig = formatTry(singles);
              setShortened(singles.length < count ? { from: count, over: nextSig } : null);
              setModeOverride({ mode: "custom", over: nextSig });
              onSave(singles);
              return;
            }
            setModeOverride({ mode: "custom", over: storedSig });
            return;
          }
          if (storedList.length >= 2 && !isLog) {
            const nextRange = rangeOver(storedList, param);
            const nextSig = formatTry(nextRange);
            if (storeText(nextSig)) {
              setModeOverride({ mode: "range", over: nextSig });
              return;
            }
          }
          setModeOverride({ mode: "range", over: storedSig });
        }}
        className={cn(LINK, "-ml-1.5 self-start")}
      >
        {inCustomMode
          ? t("inspector.try_range")
          : t("inspector.try_custom", { defaultValue: "Custom values" })}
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
