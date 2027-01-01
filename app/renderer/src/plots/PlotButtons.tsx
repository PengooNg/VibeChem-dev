// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/PlotButtons.tsx — the view buttons that every interactive plot shows.
import { Lock, LockOpen, MoveVertical, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";
import { useHoldRepeat } from "@/ui/useHoldRepeat";

/** Opens and closes one chart; the open one is marked by its border and surface. */
export function ChartToggle({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`focus-visible:outline-focus inline-flex min-h-8 cursor-default items-center rounded-md border px-2.5 text-xs font-medium active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 ${
        pressed ? "border-primary bg-selected" : "bg-surface hover:bg-hover"
      }`}
    >
      {children}
    </button>
  );
}

/** A square button with an icon only; `label` is its name and tooltip. */
function PlotIconButton({
  label,
  pressed,
  disabled = false,
  onClick,
  children,
  ...rest
}: {
  label: string;
  /** For a button that stays on. */
  pressed?: boolean;
  disabled?: boolean;
  onClick?: ComponentProps<"button">["onClick"];
  children: ReactNode;
} & Omit<
  ComponentProps<"button">,
  "aria-label" | "aria-pressed" | "title" | "children" | "onClick"
>) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`focus-visible:outline-focus inline-flex size-8 shrink-0 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40 ${
        pressed === true
          ? "bg-selected text-foreground"
          : "text-muted-foreground hover:text-foreground hover:bg-hover"
      }`}
      {...rest}
    >
      {children}
    </button>
  );
}

/** The view buttons over every interactive chart, always in this order; a chart leaves out what it has not. */
export function ViewButtons({
  locked,
  onLock,
  onZoom,
  onFitHeight,
  onReset,
}: {
  /** Zoom and pan are frozen. */
  locked: boolean;
  onLock: () => void;
  /** Factor of the visible range. */
  onZoom?: (factor: number) => void;
  /** Fits the vertical scale to the visible part of the x axis. */
  onFitHeight?: () => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const LockIcon = locked ? Lock : LockOpen;
  const zoomInHold = useHoldRepeat({
    onStep: () => {
      onZoom?.(0.7);
    },
    disabled: locked || onZoom === undefined,
  });
  const zoomOutHold = useHoldRepeat({
    onStep: () => {
      onZoom?.(1.4);
    },
    disabled: locked || onZoom === undefined,
  });
  return (
    <div className="flex shrink-0">
      {onZoom !== undefined && (
        <>
          <PlotIconButton label={t("plots.viewer.zoom_in")} disabled={locked} {...zoomInHold}>
            <ZoomIn aria-hidden size={16} />
          </PlotIconButton>
          <PlotIconButton label={t("plots.viewer.zoom_out")} disabled={locked} {...zoomOutHold}>
            <ZoomOut aria-hidden size={16} />
          </PlotIconButton>
        </>
      )}
      {onFitHeight !== undefined && (
        <PlotIconButton
          label={t("plots.view.fit_height", { defaultValue: "Fit height" })}
          disabled={locked}
          onClick={onFitHeight}
        >
          <MoveVertical aria-hidden size={16} />
        </PlotIconButton>
      )}
      <PlotIconButton label={t("plots.viewer.reset_zoom")} disabled={locked} onClick={onReset}>
        <RotateCcw aria-hidden size={16} />
      </PlotIconButton>
      <PlotIconButton
        label={t("plots.view.lock", { defaultValue: "Lock view" })}
        pressed={locked}
        onClick={onLock}
      >
        <LockIcon aria-hidden size={16} />
      </PlotIconButton>
    </div>
  );
}

/** Under a chart whose points can be selected: how to select, or how many are and a way back. */
export function SelectionBar({
  count,
  onClear,
  hint,
}: {
  count: number;
  onClear: () => void;
  hint: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="text-muted-foreground flex min-h-8 flex-wrap items-center gap-2 text-xs">
      {count === 0 ? (
        <p>{hint}</p>
      ) : (
        <>
          <span className="text-foreground tabular-nums">
            {t("plots.viewer.selected_count", { count })}
          </span>
          <Button className="px-2 text-xs" onClick={onClear}>
            {t("plots.viewer.clear_selection")}
          </Button>
        </>
      )}
    </div>
  );
}
