// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/units.ts — axis labels and unit symbols of the spectra viewer (UI_GUIDE.md §0 C15).
import type { TFunction } from "i18next";

import type { SpectraPreview } from "@/api/client";

const SYMBOL: Record<string, string> = { nm: "nm", "cm-1": "cm⁻¹", um: "µm" };
const LABEL_KEY: Record<string, string> = {
  nm: "plots.axis_nm",
  "cm-1": "plots.axis_cm1",
  um: "plots.axis_um",
};

/** Symbol shown after a value (`cm⁻¹`); an unknown or index axis has none. */
export function unitSymbol(unit: string): string {
  return SYMBOL[unit] ?? "";
}

/**
 * Axis title naming quantity and unit (C15). A reversed axis says so in its title
 * (`"Wavenumber (cm⁻¹) (reversed)"`).
 */
export function axisLabel(unit: string, t: TFunction, inverted = false): string {
  const label = t(LABEL_KEY[unit] ?? "plots.axis_index");
  return inverted ? t("plots.axis_reversed", { axis: label }) : label;
}

/** IR wavenumber descends by convention (C15); every other axis ascends. */
export function defaultInvertX(unit: string): boolean {
  return unit === "cm-1";
}

const SIGNALS = new Set(["absorbance", "reflectance", "transmittance", "counts"]);

/** Y-axis title: the signal quantity (C15, R106 (8)); its units are relative, so none is named. */
export function signalLabel(signalUnit: string, t: TFunction): string {
  return t(SIGNALS.has(signalUnit) ? `plots.signal_${signalUnit}` : "plots.signal_arbitrary");
}

/** Four significant figures, no trailing zeros, so a read-out does not claim more than the data has. */
export function formatValue(value: number, digits = 4): string {
  return Number.isFinite(value) ? String(Number(value.toPrecision(digits))) : "–";
}

/** What the plot shows, for its text alternative (WCAG 1.1.1, R107 (b)). */
export function previewRange(preview: SpectraPreview): {
  count: number;
  xFrom: number;
  xTo: number;
  yMin: number;
  yMax: number;
} {
  const xFrom = preview.x[0] ?? Number.NaN;
  const xTo = preview.x[preview.x.length - 1] ?? Number.NaN;
  if (preview.mode === "density") {
    return { count: preview.nSpectra, xFrom, xTo, yMin: preview.yMin, yMax: preview.yMax };
  }
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const row of preview.y) {
    for (const v of row) {
      if (v < yMin) yMin = v;
      if (v > yMax) yMax = v;
    }
  }
  return preview.y.length === 0
    ? { count: 0, xFrom, xTo, yMin: Number.NaN, yMax: Number.NaN }
    : { count: preview.y.length, xFrom, xTo, yMin, yMax };
}
