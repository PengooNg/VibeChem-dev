// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/units.ts — axis labels and unit symbols of the spectra viewer (UI_GUIDE.md §0 C15).
import type { TFunction } from "i18next";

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

/** Axis title naming quantity and unit (C15). */
export function axisLabel(unit: string, t: TFunction): string {
  return t(LABEL_KEY[unit] ?? "plots.axis_index");
}

/** Four significant figures, no trailing zeros, so a read-out does not claim more than the data has. */
export function formatValue(value: number, digits = 4): string {
  return Number.isFinite(value) ? String(Number(value.toPrecision(digits))) : "–";
}
