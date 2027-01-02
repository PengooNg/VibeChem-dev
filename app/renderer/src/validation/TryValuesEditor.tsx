// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/validation/TryValuesEditor.tsx — morphing in-place Tune controls with:
//   - Empty/deselected default on first `+ Tune` (never pre-populates guessed values).
//   - Misclick state memory (`tryMemory.ts`): `× Stop tune` stashes the last non-empty config so
//     re-clicking `+ Tune` restores it immediately; explicit `Clear` resets to 0.
//   - Control-specific in-place morphs:
//       * Segmented (2–4), Boolean `[Off] [On]`, Dropdown (5+) → chips to tick
//       * Integer stepper → numbers to tick, and one box for another number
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
  validateParam,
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
  parseNumber,
  plainNumber,
  sliderTrack,
  snapNumber,
  type Track,
  unitText,
} from "@/panel/paramUi";
import { rangeOver, singlesOf, spelledRange } from "@/panel/tryHelpers";
import { type DraftRange, type TuneChoice, tryMemoryKey, useTryMemory } from "@/panel/tryMemory";
import { useUndoHold } from "@/panel/undoHold";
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
  autoFactor,
  autoStep,
  canTry,
  formatTry,
  logSpacedValues,
  MAX_TRY_VALUES,
  numbersOf,
  parseTry,
  powersOfTen,
  type TryError,
} from "./tryValues";

/** Up to how many values are written out one by one. */
const LISTED = 8;
const LINK = `text-muted-foreground hover:text-foreground hover:bg-hover relative inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-md px-1.5 text-xs after:absolute after:-inset-y-0.5 after:inset-x-0 ${FOCUS}`;

type Branches = Readonly<Record<string, Readonly<Record<string, TryValues>>>>;

const listOf = (values: unknown): readonly TuneChoice[] =>
  Array.isArray(values) ? (values as readonly TuneChoice[]) : [];

/** The values to tick, `null` for a number with a range. */
function choicesOf(param: ParamSpec): readonly TuneChoice[] | null {
  if (param.type === "bool") return [false, true];
  if (param.type === "enum") return param.choices as readonly TuneChoice[];
  if (controlOf(param) !== "segmented") return null;
  return segmentsOf(param) as readonly TuneChoice[] | null;
}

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
  /** For a setting that decides which others there are, such as a method: the value in use, the
   * settings that belong to it, and how many combinations the ticked ones make together. */
  branch?: { value: unknown; params: readonly string[]; count: number };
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
  branch,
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
    const own = whenMapOf(tp)[whenScope.parentParamId]?.[whenKey(whenScope.parentValue)];
    return own?.[paramId] ?? (tp?.[paramId] as TryValues | undefined);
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
    if (values !== null && branch === undefined) {
      useTryMemory.getState().stash(memKey, { values });
    }
    onChanged?.();
  };

  const triedNow = () =>
    usePipeline.getState().nodes.find((n) => n.id === nodeId)?.data.tryParams ?? {};

  /** What each method tries: as the block has it, and for an unticked one as it last was. */
  const branchesNow = (): Branches => {
    const ticked = new Set(listOf(triedNow()[paramId]).map(whenKey));
    const last = Object.entries(useTryMemory.getState().memory[memKey]?.whenBranches ?? {});
    return {
      ...Object.fromEntries(last.filter(([key]) => !ticked.has(key))),
      ...whenMapOf(triedNow())[paramId],
    };
  };

  /** Ticks these values of a method, each with what it tries, in one undo step. */
  const saveChoices = (
    next: readonly TuneChoice[],
    whenBranches: Branches,
    moved: readonly string[] = [],
  ) => {
    const mem = useTryMemory.getState();
    const values = next.length === 0 ? null : next;
    mem.setDraftChoices(memKey, values === null ? [] : null);
    const keep = new Set(next.map(whenKey));
    startBatch(); // a batch inside another one would close it
    for (const id of moved) usePipeline.getState().setTryParam(nodeId, id, null);
    save(values);
    usePipeline
      .getState()
      .setWhenBranches(
        nodeId,
        paramId,
        Object.fromEntries(Object.entries(whenBranches).filter(([key]) => keep.has(key))),
      );
    endBatch();
    mem.stash(memKey, { values: values ?? mem.memory[memKey]?.values ?? [], whenBranches });
  };

  const startTune = () => {
    const mem = useTryMemory.getState();
    const stashed = mem.memory[memKey];
    mem.setOpen(memKey, true);
    if (branch !== undefined) {
      // What the method in use already tries moves to its card; it is not tried out of sight.
      const flat = Object.entries(triedNow()).filter(([id]) => branch.params.includes(id));
      const now = { ...stashed?.whenBranches };
      if (flat.length > 0)
        now[whenKey(branch.value)] = Object.fromEntries(flat) as Branches[string];
      saveChoices(
        listOf(stashed?.values),
        now,
        flat.map(([id]) => id),
      );
    } else if (draftChoices === undefined) {
      // Nothing is chosen at first: guessed values would be tried unnoticed.
      if (stashed === undefined) mem.setDraftChoices(memKey, []);
      else save(stashed.values);
    }
    refocus('input, button[role="checkbox"], [role="slider"]');
  };

  const stopTune = () => {
    const mem = useTryMemory.getState();
    if (branch !== undefined) {
      const whenBranches = branchesNow();
      const back = whenBranches[whenKey(branch.value)] ?? {};
      startBatch();
      save(null);
      for (const [id, values] of Object.entries(back)) {
        usePipeline.getState().setTryParam(nodeId, id, values);
      }
      endBatch();
      mem.stash(memKey, {
        values: stored ?? mem.memory[memKey]?.values ?? [],
        whenBranches,
      });
    } else {
      if (stored !== undefined) {
        mem.stash(memKey, { values: stored });
        mem.setDraftChoices(memKey, null);
      }
      save(null);
    }
    mem.setOpen(memKey, false);
    refocus("button");
  };

  const clearTune = () => {
    const mem = useTryMemory.getState();
    mem.forget(memKey);
    mem.setDraftChoices(memKey, []);
    mem.setDraftRange(memKey, null);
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
  const isStepper = isIntegerStepper(param);

  const toggleChoice = (choices: readonly TuneChoice[], choice: TuneChoice) => {
    const current: readonly TuneChoice[] = Array.isArray(stored)
      ? (stored as readonly TuneChoice[])
      : (draftChoices ?? []);
    const on = !current.includes(choice);
    const next = choices.filter((c) => (c === choice ? on : current.includes(c)));
    if (branch !== undefined) {
      saveChoices(next, branchesNow());
      return;
    }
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
  const choices = choicesOf(param);
  if (choices !== null) {
    const ticked = stored === undefined ? (draftChoices ?? []) : listOf(stored);
    const bar = param.type === "bool" || controlOf(param) === "segmented";
    body = (
      <div
        className="flex min-w-0 flex-col gap-1.5"
        data-tune-morph={param.type === "bool" ? "bool" : bar ? "segmented" : "chips"}
      >
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {choices.map((choice) => (
            <Tick
              key={String(choice)}
              on={ticked.includes(choice)}
              onToggle={() => {
                toggleChoice(choices, choice);
              }}
            >
              {param.type === "bool"
                ? t(choice === true ? "inspector.on" : "inspector.off")
                : optionText(param, choice, t)}
            </Tick>
          ))}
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
        onSave={save}
      />
    );
  } else if (isNumber) {
    body = (
      <NumberTune
        memKey={memKey}
        param={param}
        stored={stored}
        draftChoices={draftChoices}
        allValues={allValues}
        facts={facts}
        unit={unitText(param, facts, t)}
        isFree={isFree}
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
      className={cn(
        "flex min-w-0 flex-col gap-1.5",
        // The card of a method is frame enough; `!`: index.css draws the frame of the others.
        whenScope === undefined ? "bg-surface-2 rounded-md px-2.5 py-2" : "border-0!",
      )}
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
              : branch !== undefined
                ? t("panel.macro.candidates", { count: branch.count })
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

/** A choice that can be ticked beside others. */
function Tick({
  on,
  onToggle,
  children,
}: {
  on: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onToggle}
      className={cn(
        "relative inline-flex min-h-7 min-w-8 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md border px-2.5 text-xs whitespace-nowrap tabular-nums after:absolute after:-inset-y-0.5 after:inset-x-0",
        "transition-colors duration-(--dur-1) motion-reduce:transition-none in-data-[motion=reduced]:transition-none",
        FOCUS,
        on
          ? "border-primary bg-selected text-foreground font-medium"
          : "text-muted-foreground hover:text-foreground border-border bg-surface hover:bg-hover",
      )}
    >
      {on && <Check aria-hidden size={12} className="text-primary shrink-0" />}
      {children}
    </button>
  );
}

/** A stepper becomes a row of numbers to tick, and one box for a number that is not among them. */
function StepperNumberTune({
  memKey,
  param,
  stored,
  draftChoices,
  allValues,
  facts,
  onSave,
}: {
  memKey: string;
  param: NumberParam;
  stored: TryValues | undefined;
  draftChoices: readonly TuneChoice[] | undefined;
  allValues: ParamValues;
  facts: InputFacts;
  onSave: (values: TryValues | null) => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<TryError | null>(null);
  const storedRange = asRange(stored);
  const ticked = (
    storedRange === null
      ? stored === undefined
        ? (draftChoices ?? [])
        : listOf(stored)
      : numbersOf(storedRange, MAX_TRY_VALUES)
  ).filter((v): v is number => typeof v === "number");
  const chips = [...new Set([...stepperChipsOf(param, facts), ...ticked])].sort((a, b) => a - b);

  const keep = (next: readonly number[]) => {
    setError(null);
    const enough = next.length >= 2;
    useTryMemory.getState().setDraftChoices(memKey, enough ? null : next);
    onSave(enough ? [...next].sort((a, b) => a - b) : null);
  };
  const add = (value: number) => {
    const wrong = validateParam(param, value, { ...allValues, [param.param_id]: value });
    if (wrong !== null) setError(wrong);
    else if (!ticked.includes(value)) keep([...ticked, value]);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-tune-morph="stepper">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {chips.map((chip) => {
          const on = ticked.includes(chip);
          return (
            <Tick
              key={chip}
              on={on}
              onToggle={() => {
                keep(on ? ticked.filter((n) => n !== chip) : [...ticked, chip]);
              }}
            >
              {formatNumber(chip)}
            </Tick>
          );
        })}
        <NumberField
          value={null}
          allowEmpty
          aria-label={t("inspector.try_add")}
          placeholder={t("inspector.try_add")}
          hasError={error !== null}
          className="w-28"
          onCommit={(next) => {
            if (next !== null) add(next);
          }}
        />
      </div>
      {error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {fieldErrorText(error, param, t)}
        </p>
      )}
      {ticked.length < 2 && error === null && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("inspector.try_two_prompt", { defaultValue: "Pick 2 or more values to tune" })}
        </p>
      )}
    </div>
  );
}

/**
 * Continuous/bounded slider morph (dual-thumb `RangeSlider` + inline From/To/Step + Custom values
 * toggle) and exact/unbounded number morph (inline From/To/Step + Custom values toggle).
 */
function NumberTune({
  memKey,
  param,
  stored,
  draftChoices,
  allValues,
  facts,
  unit,
  isFree,
  onSave,
}: {
  memKey: string;
  param: NumberParam;
  stored: TryValues | undefined;
  /** A single value that waits for another one to be compared with. */
  draftChoices: readonly TuneChoice[] | undefined;
  allValues: ParamValues;
  facts: InputFacts;
  unit: string;
  /** More values cost nothing, so a range goes through all of them. */
  isFree: boolean;
  onSave: (values: TryValues | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const undo = useUndoHold();
  const track = isExactNumber(param) ? null : sliderTrack(param, facts);
  const isLog = track?.log === true;

  const storedRange = asRange(stored);
  const byFactor = isLog && storedRange === null;
  const storedLog = isLog ? asLogProgression(stored) : null;
  const storedList = (stored === undefined ? (draftChoices ?? []) : listOf(stored)).filter(
    (v): v is number => typeof v === "number",
  );

  // Default to range mode unless stored is a non-log discrete list; explicit user toggle overrides
  // until the stored value changes from outside.
  const [modeOverride, setModeOverride] = useState<{
    mode: "range" | "custom";
    over: string;
  } | null>(null);
  const [typed, setTyped] = useState("");
  const draftRange = useTryMemory((s) => s.draftRanges[memKey]);
  const setDraftRange = (range: DraftRange | null) => {
    useTryMemory.getState().setDraftRange(memKey, range);
  };
  const [refused, setRefused] = useState<{ error: TryError; over: string } | null>(null);
  const [shortened, setShortened] = useState<{ from: number; over: string } | null>(null);

  const storedSig = formatTry(stored);
  const inCustomMode =
    modeOverride?.over === storedSig
      ? modeOverride.mode === "custom"
      : storedList.length > 0 && storedLog === null;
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
    useTryMemory.getState().setDraftChoices(memKey, null);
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
      : byFactor
        ? (storedLog?.factor ?? (stored !== undefined ? 10 : null))
        : (storedRange?.step ?? null);

  const smallest =
    track !== null && !isLog ? track.step : param.type === "int" ? (param.odd_only ? 2 : 1) : 0.1;
  const stepFor = (from: number, to: number) =>
    byFactor ? autoFactor(from, to) : isFree ? smallest : autoStep(from, to, smallest);
  /** The step somebody typed; one that was worked out follows the ends of the range. */
  const typedStep =
    rangeStep === null ||
    (rangeFrom !== null && rangeTo !== null && rangeStep === stepFor(rangeFrom, rangeTo))
      ? null
      : rangeStep;

  const commitRange = (from: number | null, to: number | null, step: number | null) => {
    setDraftRange({ from, to, step, over: storedSig });
    if (from === null || to === null) {
      setRefused(null);
      return;
    }
    if (byFactor) {
      const factor = step ?? stepFor(from, to);
      if (!(from > 0 && to > from && factor > 1)) {
        setRefused({ error: { reason: "order" }, over: storedSig });
        return;
      }
      const list = logSpacedValues(from, to, factor);
      if (list.length < 2) {
        setRefused({ error: { reason: "count" }, over: storedSig });
        return;
      }
      // The values need not reach "To": the ends stay where they were put, else the slider jumps.
      if (storeText(list.join(", "))) {
        setDraftRange({ from, to, step: factor, over: formatTry(list) });
      }
      return;
    }
    storeText(formatTry({ from, to, step: step ?? stepFor(from, to) }));
  };

  const addCustom = () => {
    if (typed.trim() === "") return;
    const text = spelledRange(typed);
    const result = parseTry(text, param, allValues);
    const added = "values" in result ? asRange(result.values ?? undefined) : null;
    const more = added === null ? [text] : numbersOf(added, MAX_TRY_VALUES);
    const first = stored === undefined && storedList.length === 0 ? parseNumber(text) : null;
    if (added === null && text.includes("..") && "error" in result) {
      setRefused({ error: result.error, over: storedSig });
    } else if (first !== null) {
      // The first of several: kept until there is another one to compare it with.
      const wrong = validateParam(param, first, { ...allValues, [param.param_id]: first });
      if (wrong !== null) {
        setRefused({ error: wrong, over: storedSig });
        return;
      }
      useTryMemory.getState().setDraftChoices(memKey, [first]);
      setTyped("");
    } else if (storeText([...storedList, ...more].join(", "))) {
      setTyped("");
    }
  };

  const renderDualSlider = (tSpec: Track) => {
    // A range by factors stops at the powers of ten: 100 to 1e6, not 63 to 1.3e6. Others can be typed.
    const powers = byFactor ? powersOfTen(...tSpec.ends) : [];
    const tickCount =
      powers.length > 0
        ? powers.length - 1
        : Math.max(1, Math.round((tSpec.max - tSpec.min) / tSpec.step));
    const toTick = (val: number) =>
      powers.length > 0
        ? powers.reduce(
            (near, stop, i) =>
              Math.abs(Math.log10(stop / val)) < Math.abs(Math.log10((powers[near] ?? stop) / val))
                ? i
                : near,
            0,
          )
        : Math.min(
            tickCount,
            Math.max(0, Math.round((tSpec.toTrack(val) - tSpec.min) / tSpec.step)),
          );
    const fromTick = (tick: number) =>
      powers[tick] ?? tSpec.fromTrack(tSpec.min + tick * tSpec.step);

    const hasRange = rangeFrom !== null && rangeTo !== null && rangeTo >= rangeFrom;
    const fromTickVal = hasRange ? toTick(rangeFrom) : 0;
    const toTickVal = hasRange ? toTick(rangeTo) : tickCount;

    return (
      <div className="flex min-w-0 flex-col">
        <RangeSlider
          unset={!hasRange}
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
            const [low, high] = byFactor
              ? [nextFrom, nextTo]
              : [snapNumber(param, nextFrom), snapNumber(param, nextTo)];
            if (high <= low) return;
            undo.begin();
            commitRange(low, high, typedStep);
          }}
          onMoveEnd={undo.end}
        />
        <div
          aria-hidden
          className="text-muted-foreground pointer-events-none -mt-1.5 flex justify-between px-4 text-xs tabular-nums"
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
                    byFactor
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
                    placeholder={part === "step" ? plainNumber(byFactor ? 10 : smallest) : "—"}
                    hasError={error !== null}
                    onCommit={(next) => {
                      commitRange(
                        part === "from" ? next : rangeFrom,
                        part === "to" ? next : rangeTo,
                        part === "step" ? next : typedStep,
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
                disabled={storedList.length === 2}
                title={storedList.length === 2 ? t("inspector.try_two") : undefined}
                aria-label={t("inspector.try_remove", { value: formatNumber(value) })}
                onClick={() => {
                  if (storedList.length === 1) {
                    useTryMemory.getState().setDraftChoices(memKey, []);
                    return;
                  }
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
        <p className="text-muted-foreground text-xs tabular-nums">
          {listText(numbersOf(storedRange, MAX_TRY_VALUES), t)}
        </p>
      )}
      {!inCustomMode && storedLog !== null && error === null && (
        <p className="text-muted-foreground text-xs tabular-nums">{listText(storedList, t)}</p>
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

/** "Tries 3, 5, 7, 9", or for many values how many and between which. Numbers as the boxes show them. */
function listText(values: readonly number[], t: ReturnType<typeof useTranslation>["t"]): string {
  const text = (value = 0) => formatNumber(value).replace(/\d.*/, plainNumber(Math.abs(value)));
  return values.length <= LISTED
    ? t("inspector.try_list", { values: values.map(text).join(", ") })
    : t("inspector.try_many", {
        n: values.length,
        first: text(values[0]),
        last: text(values.at(-1)),
      });
}
