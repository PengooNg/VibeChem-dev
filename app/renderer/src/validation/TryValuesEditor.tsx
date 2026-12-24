// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/validation/TryValuesEditor.tsx — "Try several" under one setting of a block: the
// values a Validation block compares (plan_phase7.md §6.7). A list or a range for a number, one
// checkbox for each choice.
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { type ParamSpec, type ParamValues, sameValue } from "@/inspector/schema";
import { optionText, paramLabel } from "@/panel/paramUi";
import { OptionCheck } from "@/plots/PlotOptions";
import { tryCount, type TryValues, usePipeline } from "@/state/pipeline";

import { canTry, formatTry, parseTry, TRY_EXAMPLE, type TryError } from "./tryValues";

type Choice = string | number | boolean;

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

export function TryValuesEditor({
  nodeId,
  param,
  allValues,
  label,
  onChanged,
}: TryValuesEditorProps) {
  const { t } = useTranslation();
  const id = useId();
  const paramId = param.param_id;
  const stored = usePipeline(
    (s) => s.nodes.find((n) => n.id === nodeId)?.data.tryParams?.[paramId],
  ) as TryValues | undefined;
  /** Text that is not stored: still typed, or refused. */
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<TryError | null>(null);
  /** One ticked choice is nothing to compare, so it waits here for a second one. */
  const [waiting, setWaiting] = useState<readonly Choice[]>([]);
  if (!canTry(param)) return null;

  const save = (values: TryValues | null) => {
    if (sameValue(values ?? undefined, stored)) return;
    usePipeline.getState().setTryParam(nodeId, paramId, values);
    onChanged?.();
  };
  const heading = `${label}: ${paramLabel(param, t)}`;
  const count = stored !== undefined && (
    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
      {t("canvas.exec_group.options", { count: tryCount(stored) })}
    </span>
  );

  if (param.type === "enum" || param.type === "bool") {
    const choices: readonly Choice[] =
      param.type === "bool" ? [true, false] : (param.choices as readonly Choice[]);
    const ticked = Array.isArray(stored) ? (stored as readonly Choice[]) : waiting;
    return (
      <div role="group" aria-label={heading} className="flex min-w-0 flex-col">
        <div className="flex items-center justify-between gap-2">
          <span aria-hidden className="text-muted-foreground text-xs">
            {label}
          </span>
          {count}
        </div>
        <div className="flex min-w-0 flex-wrap gap-x-4">
          {choices.map((choice) => (
            <OptionCheck
              key={String(choice)}
              label={
                param.type === "bool"
                  ? t(choice === true ? "inspector.bool_on" : "inspector.bool_off")
                  : optionText(param, choice, t)
              }
              checked={ticked.includes(choice)}
              onChange={(on) => {
                const next = choices.filter((c) => (c === choice ? on : ticked.includes(c)));
                setWaiting(next.length === 1 ? next : []);
                save(next.length > 1 ? next : null);
              }}
            />
          ))}
        </div>
      </div>
    );
  }

  const commit = () => {
    if (draft === null) return;
    const result = parseTry(draft, param, allValues);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setDraft(null);
    setError(null);
    save(result.values);
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-muted-foreground text-xs">
          {label}
        </label>
        {count}
      </div>
      <input
        id={id}
        type="text"
        aria-label={heading}
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : `${id}-error`}
        placeholder={TRY_EXAMPLE}
        maxLength={2000}
        value={draft ?? formatTry(stored)}
        onChange={(event) => {
          setDraft(event.target.value);
          setError(null);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") commit();
          if (event.key === "Escape" && draft !== null) {
            event.preventDefault(); // the panel stays open
            setDraft(null);
            setError(null);
          }
        }}
        className="bg-surface text-foreground focus-visible:outline-focus aria-invalid:border-state-error h-8 w-full min-w-0 rounded-md border px-2 font-mono text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      {error !== null && (
        <p id={`${id}-error`} role="alert" className="text-state-error text-xs">
          {t(`errors.block.param_invalid_reason.${error.reason}`, {
            constraint: error.constraint,
            defaultValue: t("errors.block.param_invalid", { reason: error.reason }),
          })}
        </p>
      )}
    </div>
  );
}
