// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/NodeMarkers.tsx — the F-42 "Leakage-safe" badge under validation blocks.
// Other blocks carry nothing under the card (plan_phase7.md §6.2, DC-16). The check is drawn, not a
// font glyph (Quan, 2026-12-10).
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useProject } from "@/state/project";

interface NodeMarkersProps {
  /** A validation block with a `Results` output. */
  validates: boolean;
}

export function NodeMarkers({ validates }: NodeMarkersProps) {
  const { t } = useTranslation();
  const safe = useProject((s) => validates && s.checked?.leakageSafe === true);
  if (!safe) return null;
  return (
    <span
      title={t("canvas.leakage_safe_tip")}
      className="bg-surface text-muted-foreground border-state-done absolute top-full left-1/2 mt-2 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap"
    >
      {t("canvas.leakage_safe")}
      <Check aria-hidden size={12} strokeWidth={2.5} className="text-state-done shrink-0" />
    </span>
  );
}
