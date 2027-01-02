// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/units.ts — axis labels and unit symbols of the spectra viewer (UI_GUIDE.md §0 C15).
import type { TFunction } from "i18next";

import type { SpectraPreview } from "@/api/client";
import { useAppPrefs } from "@/settings/appSettings";

interface Axis {
  symbol: string;
  labelKey: string;
  /** EN title until the key is in the string files. */
  label: string;
  /** Drawn from high to low, as the field prints it. */
  inverted?: true;
}

const INDEX: Axis = { symbol: "", labelKey: "plots.axis_index", label: "Index" };
/** Every `axis_unit` a dataset can have. */
const AXES: ReadonlyMap<string, Axis> = new Map<string, Axis>([
  ["index", INDEX],
  ["nm", { symbol: "nm", labelKey: "plots.axis_nm", label: "Wavelength (nm)" }],
  ["um", { symbol: "µm", labelKey: "plots.axis_um", label: "Wavelength (µm)" }],
  [
    "cm-1",
    { symbol: "cm⁻¹", labelKey: "plots.axis_cm1", label: "Wavenumber (cm⁻¹)", inverted: true },
  ],
  [
    "raman_cm-1",
    { symbol: "Δcm⁻¹", labelKey: "plots.axis_raman_cm1", label: "Raman shift (Δcm⁻¹)" },
  ],
  [
    "ppm",
    { symbol: "ppm", labelKey: "plots.axis_ppm", label: "Chemical shift (ppm)", inverted: true },
  ],
  ["min", { symbol: "min", labelKey: "plots.axis_min", label: "Time (min)" }],
  ["s", { symbol: "s", labelKey: "plots.axis_s", label: "Time (s)" }],
  ["mz", { symbol: "m/z", labelKey: "plots.axis_mz", label: "m/z" }],
  ["2theta", { symbol: "2θ (°)", labelKey: "plots.axis_2theta", label: "2θ (°)" }],
  ["degC", { symbol: "°C", labelKey: "plots.axis_degc", label: "Temperature (°C)" }],
  ["eV", { symbol: "eV", labelKey: "plots.axis_ev", label: "Energy (eV)" }],
]);
const axisOf = (unit: string): Axis => AXES.get(unit) ?? INDEX;

/** Symbol shown after a value (`cm⁻¹`); an unknown or index axis has none. */
export function unitSymbol(unit: string): string {
  return axisOf(unit).symbol;
}

/**
 * Axis title naming quantity and unit (C15). A reversed axis says so in its title
 * (`"Wavenumber (cm⁻¹) (reversed)"`).
 */
export function axisLabel(unit: string, t: TFunction, inverted = false): string {
  const axis = axisOf(unit);
  const label = t(axis.labelKey, { defaultValue: axis.label });
  return inverted ? t("plots.axis_reversed", { axis: label }) : label;
}

/** IR wavenumber and NMR chemical shift descend by convention (C15); every other axis ascends. */
export function defaultInvertX(unit: string): boolean {
  return axisOf(unit).inverted === true;
}

/** An axis title: the quantity, with its unit when one is known. */
export const withUnit = (name: string, unit: string | null | undefined): string =>
  unit == null || unit === "" ? name : `${name} (${unit})`;

const SIGNALS = new Set(["absorbance", "reflectance", "transmittance", "counts"]);

/** Y-axis title: the signal quantity (C15, R106 (8)); its units are relative, so none is named. */
export function signalLabel(signalUnit: string, t: TFunction): string {
  return t(SIGNALS.has(signalUnit) ? `plots.signal_${signalUnit}` : "plots.signal_arbitrary");
}

/** A number drawn on a chart as the user reads it: their decimal sign and a real minus. */
export function local(text: string): string {
  const signed = text.replaceAll("-", "−");
  return useAppPrefs.getState().decimal_sign === "comma" ? withComma(signed) : signed;
}

/** `text` with a decimal comma, and points between the thousands. */
export const withComma = (text: string): string =>
  text.replace(/[.,]/g, (mark) => (mark === "." ? "," : "."));

/** Four significant figures, no trailing zeros, so a read-out does not claim more than the data has. */
export function formatValue(value: number, digits = 4): string {
  return Number.isFinite(value) ? String(Number(value.toPrecision(digits))) : "–";
}

/**
 * A formatter for numbers that are compared with each other (one column, one series): all get the
 * decimals the largest one needs for `digits` significant figures, so trailing zeros stay
 * (`1.20`, `1.50`, `2.00`). A column of whole numbers stays whole; pass `keepWhole = false` when
 * `values` is only a sample of the column, such as its range.
 */
export function columnFormatter(
  values: ArrayLike<number>,
  digits = 3,
  keepWhole = true,
): (value: number | undefined) => string {
  let largest = 0;
  let whole = keepWhole;
  for (let i = 0; i < values.length; i++) {
    const value = values[i] ?? Number.NaN;
    if (!Number.isFinite(value)) continue;
    largest = Math.max(largest, Math.abs(value));
    whole &&= Number.isInteger(value);
  }
  const scientific = largest > 0 && (largest < 1e-4 || largest >= 1e15);
  const decimals =
    whole || largest === 0 ? 0 : Math.max(0, digits - 1 - Math.floor(Math.log10(largest)));
  return (value) => {
    if (value === undefined || !Number.isFinite(value)) return "–";
    if (scientific) return value.toExponential(digits - 1);
    const text = value.toFixed(decimals);
    // Next to much larger numbers a small one would read as zero: it keeps its own figures.
    return value !== 0 && Number(text) === 0 ? formatValue(value, digits) : text;
  };
}

/** Every value of a column as text, with the same decimals (see `columnFormatter`). */
export function formatColumn(values: ArrayLike<number>, digits = 3): string[] {
  const text = columnFormatter(values, digits);
  return Array.from(values, (value) => text(value));
}

/** Tick steps of an axis that counts (folds, latent variables, groups): never a fraction. */
export const INTEGER_STEPS: number[] = Array.from({ length: 7 }, (_, power) =>
  [1, 2, 5].map((step) => step * 10 ** power),
).flat();

/** Tick labels that all show the decimals of the tick step (`0.20`, `0.25`, `0.30`). */
export function tickLabels(ticks: readonly number[], step: number): string[] {
  const [mantissa = "", exponent = "0"] = step.toExponential().split("e");
  const decimals = Math.max(0, (mantissa.split(".")[1]?.length ?? 0) - Number(exponent));
  if (decimals > 8) return formatColumn(ticks).map(local);
  const options = { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  return ticks.map((tick) => local(tick.toLocaleString("en-US", options)));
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
