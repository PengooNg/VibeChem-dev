// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/cardSummary.ts — the texts of the line under a block's name (`NodeSummary`).
import type { TFunction } from "i18next";

import { comparisonOf } from "@/drawer/compareModels";
import type { PipelineNode } from "@/state/pipeline";

/** The usual letters for settings whose name does not fit on a card. */
const SYMBOLS: Readonly<Partial<Record<string, string>>> = {
  window: "w",
  deriv: "d",
  polyorder: "p",
  n_components: "LV",
  k: "k",
  alpha: "α",
};
/** Which data a Dataset block holds is told by its name, not by ids. */
const NOT_SHOWN = new Set(["dataset_id", "output_ports"]);
const MOST = 3;
/** A longer value, such as a list of sample ids, says nothing on a card. */
const LONGEST = 12;

const short = (value: number) => String(Number(value.toPrecision(3)));

/** The settings the user chose, as far as they fit on one line; "" for none. */
export function settingsText({ blockId, params }: PipelineNode["data"], t: TFunction): string {
  const nameOf = (id: string) =>
    SYMBOLS[id] ?? t(`blocks.${blockId}.params.${id}`, { defaultValue: id });
  return Object.entries(params ?? {})
    .flatMap(([id, value]) => {
      if (NOT_SHOWN.has(id)) return [];
      const text =
        typeof value === "number"
          ? short(value)
          : typeof value === "string" && value !== ""
            ? t(`blocks.${blockId}.params.${id}.options.${value}`, { defaultValue: value })
            : "";
      return text === "" || text.length > LONGEST ? [] : [`${nameOf(id)}=${text}`];
    })
    .slice(0, MOST)
    .join(" · ");
}

/** The main error in a stored Results summary; "" when it has none. */
export function metricText(summary: object | undefined, t: TFunction): string {
  const models = comparisonOf(summary) ?? [];
  const best = models.find((m) => m.is_best) ?? models[0];
  const { metrics = {} } = (summary ?? {}) as { metrics?: Record<string, unknown> };
  const rows = [
    ["RMSECV", best?.rmsecv ?? metrics["rmsecv"]],
    ["RMSEP", best?.rmsep ?? metrics["rmsep"]],
    [
      t("canvas.pill.accuracy", { defaultValue: "accuracy" }),
      best?.accuracy ?? metrics["accuracy_cv"],
    ],
  ] as const;
  for (const [name, value] of rows) {
    if (typeof value === "number" && Number.isFinite(value)) return `${name} ${short(value)}`;
  }
  return "";
}
