// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/FieldRow.tsx — the row every setting has: its name, a short control (a
// number, a switch, a short list) on one line, a wide control below, what is wrong with it, and what it
// does: a "?" beside the name shows that in a tip over the page, so nothing below it moves.
import * as Popover from "@radix-ui/react-popover";
import { CircleHelp } from "lucide-react";
import { type PointerEvent, type ReactNode, use, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { paramLabel, type SchemaFact, schemaFacts, type UiParam } from "./paramUi";
import { RowTryContext } from "./rowTry";

export const FOCUS =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";
export const FIELD = `bg-surface text-foreground h-8 rounded-md border px-2 text-xs ${FOCUS}`;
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

/** UI_GUIDE.md §0 C8: open after the pointer has rested, and leave time to reach the tip. */
const HELP_OPEN_MS = 400;
const HELP_CLOSE_MS = 150;

/**
 * The "?" and its tip. The pointer opens it after a rest, the keyboard at once, and a click turns it on
 * and off (a finger cannot rest). Radix closes it on Esc, before the panel hears that key, and on a
 * press or a focus elsewhere.
 */
function HelpTip({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The focus comes from a press, whose click decides. */
  const pressed = useRef(false);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  const show = (next: boolean) => {
    clearTimeout(timer.current);
    setOpen(next);
  };
  const later = (event: PointerEvent, next: boolean, wait: number) => {
    if (event.pointerType === "touch") return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setOpen(next);
    }, wait);
  };
  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Popover.Trigger
        aria-label={name}
        aria-haspopup={undefined}
        aria-describedby={open ? id : undefined}
        onPointerEnter={(event) => {
          later(event, true, HELP_OPEN_MS);
        }}
        onPointerLeave={(event) => {
          later(event, false, HELP_CLOSE_MS);
        }}
        onPointerDown={() => {
          pressed.current = true;
        }}
        onFocus={() => {
          if (!pressed.current) show(true);
        }}
        onBlur={() => {
          pressed.current = false;
          show(false);
        }}
        onClick={() => {
          pressed.current = false;
        }}
        className={cn(ICON_BUTTON, open && "bg-hover text-foreground")}
      >
        <CircleHelp aria-hidden size={14} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          role="tooltip"
          side="top"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          // The focus stays where the user works.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
          }}
          onPointerEnter={(event) => {
            later(event, true, 0);
          }}
          onPointerLeave={(event) => {
            later(event, false, HELP_CLOSE_MS);
          }}
          className="popover-pop bg-surface text-foreground shadow-float z-(--z-tooltip) w-max max-w-[min(20rem,var(--radix-popover-content-available-width))] rounded-md border px-2.5 py-2 text-xs"
        >
          <div id={id} className="flex flex-col gap-1">
            {children}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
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
  const tries = use(RowTryContext);
  const morphed = tries?.morphed === true;
  const previewing = morphed ? null : (tries?.previewing ?? null);
  const dim =
    previewing !== null &&
    "opacity-70 transition-opacity duration-(--dur-1) focus-within:opacity-100 hover:opacity-100 motion-reduce:transition-none";
  const label = paramLabel(param, t);
  const tip = t(param.tooltip_key, { defaultValue: "" });
  const facts = schemaFacts(param, t);
  const help = t("inspector.help_about", { name: label, defaultValue: "About {{name}}" });
  return (
    // One wrapping line: the name keeps 8rem, and a control that does not fit beside it goes below.
    <div
      className="flex flex-wrap items-center gap-x-1.5"
      data-param-id={param.param_id}
      data-morphed={morphed || undefined}
    >
      <div className="contents">
        <div className="-order-2 flex min-h-8 min-w-0 flex-[1_1_8rem] items-center gap-1">
          <label
            id={labelId}
            htmlFor={morphed ? undefined : htmlFor}
            className="text-foreground min-w-0 text-sm font-medium break-words"
          >
            {label}
          </label>
          {(tip !== "" || facts.length > 0) && (
            <HelpTip name={help}>
              {tip !== "" && <p className="m-0 leading-relaxed">{tip}</p>}
              <SchemaFacts facts={facts} />
            </HelpTip>
          )}
        </div>
        {!morphed && (aside !== undefined || previewing !== null) && (
          <div className="ml-auto flex max-w-full min-w-0 items-center gap-1">
            {previewing !== null && (
              <span className="text-muted-foreground text-xs">{previewing}</span>
            )}
            <div
              data-previewing={previewing !== null || undefined}
              // A value that a click turns into a box (NumberControls.tsx) is as large as the name.
              className={cn("flex min-w-0 items-center gap-1", dim)}
            >
              {aside}
            </div>
          </div>
        )}
      </div>
      {!morphed && children !== undefined && (
        <div className={cn("min-w-0 basis-full", dim)}>{children}</div>
      )}
      {errors.map((message) => (
        <p key={message} role="alert" className="text-state-error basis-full pt-1 text-xs">
          {message}
        </p>
      ))}
      {warnings.map((message) => (
        <p key={message} role="status" className="text-state-warning basis-full pt-1 text-xs">
          {message}
        </p>
      ))}
      {/* Last for the keyboard, drawn beside the name; open, it has a line of its own (index.css). */}
      {tries !== null && <div className="try-slot min-w-0">{tries.editor}</div>}
    </div>
  );
}
