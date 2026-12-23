// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/PlotButtons.tsx — the view buttons that every interactive plot shows.
import { Lock, LockOpen, MoveVertical, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

const BASE =
  "focus-visible:outline-focus inline-flex h-8 min-w-8 cursor-default items-center justify-center gap-1.5 rounded-md text-xs font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40";

/** Freezes zoom and pan while it is pressed. */
export function LockViewButton({ locked, onToggle }: { locked: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const Icon = locked ? Lock : LockOpen;
  return (
    <button
      type="button"
      aria-pressed={locked}
      onClick={onToggle}
      className={`${BASE} border px-2 ${
        locked ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:text-foreground"
      }`}
    >
      <Icon aria-hidden size={16} />
      {t("plots.view.lock", { defaultValue: "Lock view" })}
    </button>
  );
}

/** Fits the vertical scale to the visible part of the x axis. */
export function FitHeightButton({ locked, onClick }: { locked: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      disabled={locked}
      onClick={onClick}
      className={`${BASE} text-muted-foreground hover:text-foreground border px-2`}
    >
      <MoveVertical aria-hidden size={16} />
      {t("plots.view.fit_height", { defaultValue: "Fit height" })}
    </button>
  );
}

/** A square button with an icon only; `label` is its name and tooltip. */
export function PlotIconButton({
  label,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`${BASE} text-muted-foreground hover:text-foreground hover:bg-surface-2 w-8 shrink-0`}
    >
      {children}
    </button>
  );
}

export function ResetZoomButton({ locked, onClick }: { locked: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <PlotIconButton label={t("plots.viewer.reset_zoom")} disabled={locked} onClick={onClick}>
      <RotateCcw aria-hidden size={16} />
    </PlotIconButton>
  );
}
