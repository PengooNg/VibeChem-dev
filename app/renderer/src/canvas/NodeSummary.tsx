// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/NodeSummary.tsx — the main error of a validation under its name on the canvas
// ("RMSECV 0.21"). Drawn only while zoomed in, for a block with results: only then the engine is asked.
import { useTranslation } from "react-i18next";

import { useNodeOutputs } from "@/inspector/useNodeOutputs";

import { metricText } from "./cardSummary";

/** `fallback`: what to show until the results are read, or when they hold no such error. */
export function NodeSummary({ id, fallback }: { id: string; fallback: string }) {
  const { t } = useTranslation();
  const { list } = useNodeOutputs(id);
  return metricText(list.find((o) => o.port_type === "Results")?.summary, t) || fallback;
}
