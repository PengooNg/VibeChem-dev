// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/FieldRow.tsx — the row every setting has: its name, "Reset" and a short
// control (a number, a switch) on one line, a wide control below, what is wrong with it, and what it
// does behind a "?" that works by mouse, touch and keyboard.
import { CircleHelp, RotateCcw } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { paramLabel, type SchemaFact, schemaFacts, type UiParam, valueText } from "./paramUi";

export const FOCUS =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 outline-none";
export const FIELD = `bg-surface text-foreground h-8 rounded-md border px-2 text-sm ${FOCUS}`;
export const ICON_BUTTON =
  "text-muted-foreground hover:text-foreground hover:bg-surface-2 inline-flex size-8 shrink-0 " +
  `cursor-pointer items-center justify-center rounded-md disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;

/** Default, bounds, unit and rules of a setting on one line that wraps. */
export function SchemaFacts({ facts }: { facts: readonly SchemaFact[] }) {
  if (facts.length === 0) return null;
  return (
    <dl className="text-muted-foreground flex flex-wrap gap-x-3 text-xs leading-relaxed tabular-nums">
      {facts.map(({ id, name, text }) => (
        <div key={id} data-fact={id} className="flex min-w-0 gap-x-1">
          <dt className="shrink-0 font-medium">{name}:</dt>
          <dd className="min-w-0 break-words">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface FieldRowProps {
  param: UiParam;
  /** Id of the control the label belongs to; without one a click on the label does nothing. */
  htmlFor?: string;
  labelId?: string;
  /** The value is the default: there is nothing to reset. */
  isDefault: boolean;
  onReset: () => void;
  errors?: readonly string[];
  warnings?: readonly string[];
  /** A short control, on the line of the label. */
  aside?: ReactNode;
  /** A wide control, below the label. */
  children?: ReactNode;
}

export function FieldRow({
  param,
  htmlFor,
  labelId,
  isDefault,
  onReset,
  errors = [],
  warnings = [],
  aside,
  children,
}: FieldRowProps) {
  const { t } = useTranslation();
  const helpId = useId();
  const [helpOpen, setHelpOpen] = useState(false);
  const label = paramLabel(param, t);
  const tip = t(param.tooltip_key, { defaultValue: "" });
  const facts = schemaFacts(param, t);
  const help = t("inspector.help_about", { name: label, defaultValue: "About {{name}}" });
  const initial = valueText(param, param.default, {}, t);
  return (
    <div className="flex flex-col" data-param-id={param.param_id}>
      <div className="flex min-h-8 items-center gap-1">
        <label
          id={labelId}
          htmlFor={htmlFor}
          className="text-foreground min-w-0 flex-1 text-xs font-medium break-words"
        >
          {label}
        </label>
        {(tip !== "" || facts.length > 0) && (
          <button
            type="button"
            aria-label={help}
            title={help}
            aria-expanded={helpOpen}
            aria-controls={helpId}
            onClick={() => {
              setHelpOpen(!helpOpen);
            }}
            className={cn(ICON_BUTTON, helpOpen && "bg-surface-2 text-foreground")}
          >
            <CircleHelp aria-hidden size={16} />
          </button>
        )}
        <button
          type="button"
          aria-label={t("inspector.reset_field", { name: label })}
          title={
            initial === ""
              ? t("inspector.reset_default")
              : t("inspector.reset_to", { value: initial })
          }
          disabled={isDefault}
          onClick={onReset}
          // Hidden, not removed: nothing moves when it appears.
          className={cn(ICON_BUTTON, isDefault && "invisible")}
        >
          <RotateCcw aria-hidden size={16} />
        </button>
        {aside}
      </div>
      <div id={helpId} hidden={!helpOpen} className="text-muted-foreground pb-1.5 text-xs">
        {helpOpen && (
          <>
            {tip !== "" && <p className="leading-relaxed">{tip}</p>}
            <SchemaFacts facts={facts} />
          </>
        )}
      </div>
      {children}
      {errors.map((message) => (
        <p key={message} role="alert" className="text-state-error pt-1 text-xs">
          {message}
        </p>
      ))}
      {warnings.map((message) => (
        <p key={message} role="status" className="text-state-warning pt-1 text-xs">
          {message}
        </p>
      ))}
    </div>
  );
}
