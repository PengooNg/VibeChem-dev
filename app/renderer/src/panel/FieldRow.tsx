// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/FieldRow.tsx — the row every setting has: its name, "Reset" and a short
// control (a number, a switch) on one line, a wide control below, and what is wrong with it.
import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { paramLabel, type UiParam, valueText } from "./paramUi";

export const FOCUS =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 outline-none";
export const FIELD = `bg-surface text-foreground h-8 rounded-md border px-2 text-sm ${FOCUS}`;
export const ICON_BUTTON =
  "text-muted-foreground hover:text-foreground hover:bg-surface-2 inline-flex size-8 shrink-0 " +
  `cursor-pointer items-center justify-center rounded-md disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`;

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
  const label = paramLabel(param, t);
  const tip = t(param.tooltip_key, { defaultValue: "" });
  const initial = valueText(param, param.default, {}, t);
  return (
    <div className="flex flex-col" data-param-id={param.param_id}>
      <div className="flex min-h-8 items-center gap-1">
        <label
          id={labelId}
          htmlFor={htmlFor}
          title={tip === "" ? undefined : tip}
          className="text-foreground min-w-0 flex-1 text-xs font-medium break-words"
        >
          {label}
        </label>
        <button
          type="button"
          aria-label={t("inspector.reset_field", { name: label })}
          title={
            initial === ""
              ? t("inspector.reset_default")
              : t("inspector.reset_to", { value: initial })
          }
          onClick={onReset}
          // Hidden, not removed: nothing moves when it appears.
          className={cn(ICON_BUTTON, isDefault && "invisible")}
        >
          <RotateCcw aria-hidden size={16} />
        </button>
        {aside}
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
