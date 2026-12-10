// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ParamField.tsx — one DATA_MODEL.md §5 parameter control:
// keeps invalid raw text in the field, formats numbers per UI_GUIDE §0 C3, shows per-field
// help, "Reset to default", and blocking errors vs non-blocking warnings from `validate`.
import type { TFunction } from "i18next";
import { HelpCircle, Plus, RotateCcw, Trash2 } from "lucide-react";
import { type RefObject, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import {
  formatNumber,
  formatRange,
  type Issue,
  type ParamSpec,
  type ParamValidationError,
  type ParamValues,
  sameValue,
  validateParam,
} from "./schema";

const INPUT =
  "bg-surface text-foreground h-8 w-full cursor-text rounded-md border px-2 text-sm " +
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";

const ICON_BTN =
  "text-muted-foreground hover:text-foreground hover:bg-surface-2 inline-flex size-8 shrink-0 " +
  "cursor-default items-center justify-center rounded-md transition-colors duration-(--dur-1) " +
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 " +
  "disabled:cursor-not-allowed disabled:opacity-40";

function humanize(paramId: string): string {
  const spaced = paramId.replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** An enum value's text: `<label_key>.options.<value>` (DATA_MODEL.md §5.1), else the raw value. */
function optionText(param: ParamSpec, choice: unknown, t: TFunction): string {
  const raw = String(choice);
  return t(`${param.label_key}.options.${raw}`, { defaultValue: raw });
}

function formatDefault(param: ParamSpec, t: TFunction): string {
  if (param.type === "enum") return optionText(param, param.default, t);
  if (typeof param.default === "number") {
    return formatNumber(param.default, "unit" in param ? param.unit : null);
  }
  if (typeof param.default === "boolean") return String(param.default);
  if (typeof param.default === "string") return param.default === "" ? "—" : param.default;
  return JSON.stringify(param.default);
}

function parseNumeric(raw: string, integer: boolean): { ok: true; value: number } | { ok: false } {
  const trimmed = raw.trim().replace(/\u2212/g, "-");
  if (trimmed === "") return { ok: false };
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { ok: false };
  if (integer && !Number.isInteger(n)) return { ok: false };
  return { ok: true, value: n };
}

export interface ParamFieldProps {
  param: ParamSpec;
  value: unknown;
  allValues: ParamValues;
  engineErrors: readonly Issue[];
  engineWarnings: readonly Issue[];
  onChange: (value: unknown) => void;
  onReset: () => void;
  firstInputRef?: RefObject<HTMLElement | null>;
}

export function ParamField({
  param,
  value,
  allValues,
  engineErrors,
  engineWarnings,
  onChange,
  onReset,
  firstInputRef,
}: ParamFieldProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const [helpOpen, setHelpOpen] = useState(false);

  // Local raw drafts keep invalid user input in the field without silently correcting it.
  const [numericDraft, setNumericDraft] = useState<string | null>(null);
  const [jsonDraft, setJsonDraft] = useState<string | null>(null);
  const [rangeDrafts, setRangeDrafts] = useState<Record<string, string>>({});

  const label = t(param.label_key, { defaultValue: humanize(param.param_id) });
  const tip = t(param.tooltip_key, { defaultValue: "" });
  const unit = "unit" in param ? (param.unit ?? null) : null;
  const rangeText = formatRange(param);
  const isDefault =
    numericDraft === null &&
    jsonDraft === null &&
    Object.keys(rangeDrafts).length === 0 &&
    sameValue(value, param.default);

  // Client-side validation catches malformed drafts immediately; engine `validate` issues join it.
  let localError: ParamValidationError | null;
  if (numericDraft !== null) {
    localError = { code: "BLOCK_PARAM_INVALID", paramId: param.param_id, reason: "type" };
  } else if (jsonDraft !== null) {
    localError = { code: "BLOCK_PARAM_INVALID", paramId: param.param_id, reason: "type" };
  } else if (Object.keys(rangeDrafts).length > 0) {
    localError = { code: "BLOCK_PARAM_INVALID", paramId: param.param_id, reason: "type" };
  } else {
    localError = validateParam(param, value, allValues);
  }

  const formatReason = (reason: string, constraint?: string): string =>
    t(`errors.block.param_invalid_reason.${reason}`, {
      constraint: constraint ?? "",
      defaultValue: t("errors.block.param_invalid", { reason }),
    });

  const errorMessages: string[] = [];
  const seenReasons = new Set<string>();
  for (const issue of engineErrors) {
    const reason = typeof issue.params["reason"] === "string" ? issue.params["reason"] : "";
    const constraint =
      typeof issue.params["constraint"] === "string" ? issue.params["constraint"] : undefined;
    if (reason !== "") seenReasons.add(reason);
    const text =
      issue.code === "BLOCK_PARAM_INVALID" && reason !== ""
        ? formatReason(reason, constraint)
        : t(issue.message_key, { ...issue.params, defaultValue: issue.code });
    errorMessages.push(text);
  }
  if (localError !== null && !seenReasons.has(localError.reason)) {
    errorMessages.push(formatReason(localError.reason, localError.constraint));
  }

  const warningMessages = engineWarnings.map((issue) =>
    t(issue.message_key, { ...issue.params, defaultValue: issue.code }),
  );
  const hasError = errorMessages.length > 0;

  const handleReset = () => {
    setNumericDraft(null);
    setJsonDraft(null);
    setRangeDrafts({});
    onReset();
  };

  const renderControl = () => {
    switch (param.type) {
      case "int":
      case "float": {
        const display =
          numericDraft !== null
            ? numericDraft
            : typeof value === "number" && Number.isFinite(value)
              ? String(value)
              : "";
        return (
          <div className="flex items-center gap-1.5">
            <input
              id={fieldId}
              ref={firstInputRef as RefObject<HTMLInputElement | null> | undefined}
              type="text"
              inputMode={param.type === "int" ? "numeric" : "decimal"}
              aria-invalid={hasError}
              value={display}
              onChange={(event) => {
                const raw = event.target.value;
                const parsed = parseNumeric(raw, param.type === "int");
                if (parsed.ok) {
                  setNumericDraft(null);
                  onChange(parsed.value);
                } else {
                  setNumericDraft(raw);
                }
              }}
              className={cn(INPUT, "font-mono tabular-nums", hasError && "border-state-error")}
            />
            {unit !== null && (
              <span className="text-muted-foreground shrink-0 text-xs whitespace-nowrap tabular-nums">
                {"\u2009"}
                {unit}
              </span>
            )}
          </div>
        );
      }
      case "bool":
        return (
          <label className="inline-flex min-h-8 cursor-default items-center gap-2 select-none">
            <input
              id={fieldId}
              ref={firstInputRef as RefObject<HTMLInputElement | null> | undefined}
              type="checkbox"
              checked={value === true}
              aria-invalid={hasError}
              onChange={(event) => {
                onChange(event.target.checked);
              }}
              className="accent-primary focus-visible:outline-focus size-4 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
            />
            <span className="text-muted-foreground text-xs">
              {value === true ? t("inspector.bool_on") : t("inspector.bool_off")}
            </span>
          </label>
        );
      case "enum": {
        const idx = param.choices.findIndex(
          (c) => typeof c === typeof value && Object.is(c, value),
        );
        return (
          <select
            id={fieldId}
            ref={firstInputRef as RefObject<HTMLSelectElement | null> | undefined}
            aria-invalid={hasError}
            value={idx >= 0 ? String(idx) : ""}
            onChange={(event) => {
              const choice = param.choices[Number(event.target.value)];
              if (choice !== undefined) onChange(choice);
            }}
            className={cn(
              "bg-surface text-foreground focus-visible:outline-focus h-8 w-full cursor-default rounded-md border px-2 text-sm tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2",
              hasError && "border-state-error",
            )}
          >
            {param.choices.map((choice, i) => (
              <option key={String(choice)} value={String(i)}>
                {optionText(param, choice, t)}
              </option>
            ))}
          </select>
        );
      }
      case "string":
        return (
          <input
            id={fieldId}
            ref={firstInputRef as RefObject<HTMLInputElement | null> | undefined}
            type="text"
            aria-invalid={hasError}
            value={typeof value === "string" ? value : ""}
            onChange={(event) => {
              onChange(event.target.value);
            }}
            className={cn(INPUT, hasError && "border-state-error")}
          />
        );
      case "wavelength_ranges": {
        const pairs = Array.isArray(value) ? (value as [number, number][]) : [];
        return (
          <div className="flex flex-col gap-1.5">
            {pairs.map((pair, index) => (
              <div key={index} className="flex items-center gap-1.5">
                {([0, 1] as const).map((slot) => {
                  const key = `${String(index)}:${String(slot)}`;
                  const raw = rangeDrafts[key];
                  const shown = raw ?? (typeof pair[slot] === "number" ? String(pair[slot]) : "");
                  return (
                    <input
                      key={slot}
                      id={index === 0 && slot === 0 ? fieldId : undefined}
                      ref={
                        index === 0 && slot === 0
                          ? (firstInputRef as RefObject<HTMLInputElement | null> | undefined)
                          : undefined
                      }
                      type="text"
                      inputMode="decimal"
                      aria-label={slot === 0 ? t("inspector.range_from") : t("inspector.range_to")}
                      aria-invalid={hasError}
                      value={shown}
                      onChange={(event) => {
                        const text = event.target.value;
                        const parsed = parseNumeric(text, false);
                        if (parsed.ok) {
                          setRangeDrafts((prev) =>
                            Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)),
                          );
                          const next = pairs.map((p, i) =>
                            i === index
                              ? ([
                                  slot === 0 ? parsed.value : p[0],
                                  slot === 1 ? parsed.value : p[1],
                                ] as [number, number])
                              : p,
                          );
                          onChange(next);
                        } else {
                          setRangeDrafts((prev) => ({ ...prev, [key]: text }));
                        }
                      }}
                      className={cn(
                        INPUT,
                        "font-mono tabular-nums",
                        hasError && "border-state-error",
                      )}
                    />
                  );
                })}
                <button
                  type="button"
                  disabled={pairs.length <= 1}
                  aria-label={t("inspector.range_remove")}
                  onClick={() => {
                    setRangeDrafts({});
                    onChange(pairs.filter((_, i) => i !== index));
                  }}
                  className={ICON_BTN}
                >
                  <Trash2 aria-hidden size={14} />
                </button>
              </div>
            ))}
            <Button
              onClick={() => {
                const last = pairs[pairs.length - 1] ?? [900, 1700];
                onChange([...pairs, [last[0], last[1]]]);
              }}
              className="self-start text-xs"
            >
              <Plus aria-hidden size={14} />
              {t("inspector.range_add")}
            </Button>
          </div>
        );
      }
      case "search_space":
      case "block_ref": {
        const display = jsonDraft ?? JSON.stringify(value, null, 2);
        return (
          <textarea
            id={fieldId}
            ref={firstInputRef as RefObject<HTMLTextAreaElement | null> | undefined}
            rows={4}
            aria-invalid={hasError}
            value={display}
            onChange={(event) => {
              const raw = event.target.value;
              try {
                const parsed: unknown = JSON.parse(raw);
                setJsonDraft(null);
                onChange(parsed);
              } catch {
                setJsonDraft(raw);
              }
            }}
            className={cn(
              "bg-surface text-foreground focus-visible:outline-focus w-full cursor-text rounded-md border p-2 font-mono text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2",
              hasError && "border-state-error",
            )}
          />
        );
      }
    }
  };

  return (
    <div className="flex flex-col gap-1" data-param-id={param.param_id}>
      <div className="flex items-center justify-between gap-1">
        <label htmlFor={fieldId} className="text-foreground truncate text-xs font-medium">
          {label}
        </label>
        <div className="flex items-center">
          <button
            type="button"
            aria-label={t("inspector.param_help", { name: label })}
            aria-expanded={helpOpen}
            onClick={() => {
              setHelpOpen((open) => !open);
            }}
            className={ICON_BTN}
          >
            <HelpCircle aria-hidden size={14} />
          </button>
          <button
            type="button"
            aria-label={t("inspector.reset_field", { name: label })}
            title={t("inspector.reset_default")}
            disabled={isDefault}
            onClick={handleReset}
            className={ICON_BTN}
          >
            <RotateCcw aria-hidden size={14} />
          </button>
        </div>
      </div>

      {renderControl()}

      {helpOpen && (
        <div className="bg-surface-2 text-muted-foreground rounded-sm border p-2 text-xs leading-relaxed">
          {tip !== "" && <p className="text-foreground mb-1">{tip}</p>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 tabular-nums">
            <dt className="font-medium">{t("inspector.help_default")}</dt>
            <dd className="font-mono">{formatDefault(param, t)}</dd>
            {rangeText !== null && (
              <>
                <dt className="font-medium">{t("inspector.help_range")}</dt>
                <dd className="font-mono">{rangeText}</dd>
              </>
            )}
            {unit !== null && (
              <>
                <dt className="font-medium">{t("inspector.help_unit")}</dt>
                <dd className="font-mono">{unit}</dd>
              </>
            )}
            {"odd_only" in param && param.odd_only === true && (
              <>
                <dt className="font-medium">{t("inspector.help_rule")}</dt>
                <dd>{t("errors.block.param_invalid_reason.not_odd")}</dd>
              </>
            )}
            {"constraint" in param && param.constraint != null && (
              <>
                <dt className="font-medium">{t("inspector.help_rule")}</dt>
                <dd className="font-mono">{param.constraint}</dd>
              </>
            )}
          </dl>
        </div>
      )}

      {errorMessages.map((msg, i) => (
        <p key={i} role="alert" className="text-state-error text-xs">
          {msg}
        </p>
      ))}
      {warningMessages.map((msg, i) => (
        <p key={i} role="status" className="text-state-warning text-xs">
          {msg}
        </p>
      ))}
    </div>
  );
}
