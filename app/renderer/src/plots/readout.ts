// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/readout.ts — what a chart says about the point under the pointer: whose it is, then
// each value with its name. ChartReadout.tsx shows it, the same way in every chart.

import type { TFunction } from "i18next";

import { formatValue } from "./units";

/** The name of a quantity and its value, with the unit when there is one. */
export type Reading = readonly [name: string, value: string];

export interface ReadoutData {
  /** The sample, group or class. */
  name?: string;
  values: readonly Reading[];
}

/** An axis title with one of the app's own units; what follows the unit ("reversed") is not for a value. */
const WITH_UNIT = /^(.+?)\s*[(（](Δcm⁻¹|cm⁻¹|nm|µm|ppm|min|s|m\/z|°C|°|eV|%)[)）]/;

/** The share of the variance after the name of a component is not for a value either. */
const SHARE = /\s*[(（][\d.,]+\s*%[)）]$/;

/** `Wavenumber (cm⁻¹) (reversed)` and `1400` give `Wavenumber`, `1400 cm⁻¹`. */
export function reading(axisTitle: string, value: string): Reading {
  const [, name, unit] = WITH_UNIT.exec(axisTitle) ?? [];
  return name === undefined || unit === undefined
    ? [axisTitle.replace(SHARE, ""), value]
    : [name, `${value}\u2009${unit}`];
}

/** The same in one line, for a tooltip or a screen reader. */
export function readoutText({ name, values }: ReadoutData): string {
  return [...(name ? [name] : []), ...values.map((pair) => pair.join(" "))].join(", ");
}

const range = (from: string, to: string, t: TFunction): string =>
  t("plots.readout.range", { from, to });

/** Hotelling's T² and Q of a sample: how unusual it is for the model. */
export function distances(t2: number | undefined, q: number | undefined): Reading[] {
  const text = (value: number) => formatValue(value).replaceAll("-", "−");
  return [
    ...(t2 === undefined ? [] : [["T²", text(t2)] as const]),
    ...(q === undefined ? [] : [["Q", text(q)] as const]),
  ];
}

export function boxReadout(
  box: Record<"count" | "lower" | "q1" | "median" | "q3" | "upper", number> & {
    label: string;
    /** `undefined`: not known. */
    outliers: number | undefined;
  },
  text: (value: number) => string,
  t: TFunction,
): ReadoutData {
  return {
    name: box.label,
    values: [
      [t("plots.readout.median"), text(box.median)],
      [t("plots.readout.quartiles"), range(text(box.q1), text(box.q3), t)],
      [t("plots.readout.whiskers"), range(text(box.lower), text(box.upper), t)],
      [t("plots.readout.samples"), String(box.count)],
      ...(box.outliers ? [[t("plots.readout.outliers"), String(box.outliers)] as const] : []),
    ],
  };
}

/** The bar of a mean; without `count` it is a single value. `spread` says what the error bar stands for. */
export function barReadout(
  bar: {
    label: string;
    mean: number;
    sd: number;
    spread?: "sd" | "se" | "ci" | undefined;
    count: number | undefined;
  },
  text: (value: number) => string,
  t: TFunction,
): ReadoutData {
  const spreads = {
    sd: "SD",
    se: t("plots.readout.standard_error"),
    ci: t("plots.readout.confidence"),
  };
  return {
    name: bar.label,
    values: [
      [t(bar.count === undefined ? "plots.readout.value" : "plots.readout.mean"), text(bar.mean)],
      ...(bar.spread === undefined
        ? []
        : [[spreads[bar.spread], (bar.spread === "ci" ? "± " : "") + text(bar.sd)] as const]),
      ...(bar.count === undefined
        ? []
        : [[t("plots.readout.samples"), String(bar.count)] as const]),
    ],
  };
}

/** One bar of a histogram. */
export function binReadout(
  bin: { axis: string; from: string; to: string; count: number },
  t: TFunction,
): ReadoutData {
  return {
    values: [
      reading(bin.axis, range(bin.from, bin.to, t)),
      [t("plots.readout.samples"), String(bin.count)],
    ],
  };
}
