// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/NodeMarkers.tsx — the F-42 "Leakage-safe" badge under validation blocks.
// Other blocks carry nothing under the card (plan_phase7.md §6.2, DC-16). The check is drawn, not a
// font glyph (Quan, 2026-12-10).
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useProject } from "@/state/project";

import { cn } from "@/ui/utils";

interface NodeMarkersProps {
  /** A validation block with a `Results` output. */
  validates: boolean;
  /** Suppress the badge while the block itself is locked (missing input / error). */
  locked?: boolean;
  /** A compact parameter/metric summary occupies the first line below the card. */
  lower?: boolean;
}

export function NodeMarkers({ validates, locked = false, lower = false }: NodeMarkersProps) {
  const { t } = useTranslation();
  const safe = useProject((s) => validates && !locked && s.checked?.leakageSafe === true);
  if (!safe) return null;
  return (
    <span
      title={t("canvas.leakage_safe_tip")}
      className={cn(
        "bg-surface text-muted-foreground border-state-done absolute top-full left-1/2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap",
        lower ? "mt-7" : "mt-2",
      )}
    >
      {t("canvas.leakage_safe")}
      <Check aria-hidden size={12} strokeWidth={2.5} className="text-state-done shrink-0" />
    </span>
  );
}
