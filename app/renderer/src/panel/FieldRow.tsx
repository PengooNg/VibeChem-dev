// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/FieldRow.tsx — the row every setting has: its name, a short control (a
// number, a switch) on one line, a wide control below, what is wrong with it, and what it does: a "?"
// beside the name opens that in place, below the line of the name, so it covers nothing.
import { CircleHelp } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { paramLabel, type SchemaFact, schemaFacts, type UiParam } from "./paramUi";

export const FOCUS =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";
export const FIELD = `bg-surface text-foreground h-8 rounded-md border px-2 text-sm ${FOCUS}`;
export const ICON_BUTTON =
  "text-muted-foreground hover:text-foreground hover:bg-hover inline-flex size-8 shrink-0 " +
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
  /** Kept for callers; resetting is done once per panel, not per field. */
  isDefault?: boolean;
  /** Kept for callers; resetting is done once per panel, not per field. */
  onReset?: () => void;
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
  return (
    <div className="flex flex-col" data-param-id={param.param_id}>
      <div className="flex min-h-8 items-center gap-1">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <label
            id={labelId}
            htmlFor={htmlFor}
            className="text-foreground min-w-0 text-xs font-medium break-words"
          >
            {label}
          </label>
          {(tip !== "" || facts.length > 0) && (
            <button
              type="button"
              aria-label={help}
              title={help}
              aria-expanded={helpOpen}
              aria-controls={helpOpen ? helpId : undefined}
              onClick={() => {
                setHelpOpen(!helpOpen);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !helpOpen) return;
                event.preventDefault(); // this Esc is for the hint, not for the panel
                setHelpOpen(false);
              }}
              className={cn(ICON_BUTTON, helpOpen && "bg-hover text-foreground")}
            >
              <CircleHelp aria-hidden size={14} />
            </button>
          )}
        </div>
        {aside}
      </div>
      {helpOpen && (
        <div
          id={helpId}
          // Opens to its height, so what is below moves once and evenly.
          className="grid grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-(--dur-2) ease-(--ease-out) motion-reduce:transition-none in-data-[motion=reduced]:transition-none starting:grid-rows-[0fr] starting:opacity-0"
        >
          <div className="min-h-0 overflow-hidden">
            <div className="text-foreground bg-surface-2 mb-2 flex flex-col gap-1 rounded-md px-2.5 py-2 text-xs">
              {tip !== "" && <p className="m-0 leading-relaxed">{tip}</p>}
              <SchemaFacts facts={facts} />
            </div>
          </div>
        </div>
      )}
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
