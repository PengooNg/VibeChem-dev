// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";

import i18next from "@/i18n";

import {
  axisLabel,
  columnFormatter,
  defaultInvertX,
  formatColumn,
  formatValue,
  INTEGER_STEPS,
  previewRange,
  signalLabel,
  tickLabels,
  unitSymbol,
} from "./units";

/** Every axis unit, its symbol and its axis title. */
const UNITS = [
  ["index", "", "Index"],
  ["cm-1", "cm⁻¹", "Wavenumber (cm⁻¹)"],
  ["ppm", "ppm", "Chemical shift (ppm)"],
  ["raman_cm-1", "Δcm⁻¹", "Raman shift (Δcm⁻¹)"],
  ["nm", "nm", "Wavelength (nm)"],
  ["um", "µm", "Wavelength (µm)"],
  ["min", "min", "Time (min)"],
  ["s", "s", "Time (s)"],
  ["mz", "m/z", "m/z"],
  ["2theta", "2θ (°)", "2θ (°)"],
  ["degC", "°C", "Temperature (°C)"],
  ["eV", "eV", "Energy (eV)"],
] as const;

describe("units", () => {
  it("names the unit symbols of the axis units", () => {
    expect(UNITS.map(([unit]) => unitSymbol(unit))).toEqual(UNITS.map(([, symbol]) => symbol));
    for (const unknown of ["", "parsec", "constructor"]) expect(unitSymbol(unknown)).toBe("");
  });

  it("names the quantity of every axis unit in its title", () => {
    const t = i18next.t.bind(i18next);
    expect(UNITS.map(([unit]) => axisLabel(unit, t))).toEqual(UNITS.map(([, , title]) => title));
    expect(axisLabel("parsec", t)).toBe("Index");
    expect(axisLabel("ppm", t, true)).toBe("Chemical shift (ppm) (reversed)");
  });

  it("says so in the axis title when the axis is reversed (C15)", () => {
    const t = i18next.t.bind(i18next);
    expect(axisLabel("cm-1", t)).toBe("Wavenumber (cm⁻¹)");
    expect(axisLabel("cm-1", t, true)).toBe("Wavenumber (cm⁻¹) (reversed)");
    expect(axisLabel("nm", t, true)).toBe("Wavelength (nm) (reversed)");
  });

  it("reverses x for infrared wavenumbers and NMR shifts only", () => {
    expect(UNITS.map(([unit]) => unit).filter(defaultInvertX)).toEqual(["cm-1", "ppm"]);
  });

  it("keeps four significant figures and drops trailing zeros", () => {
    expect(formatValue(0.123456)).toBe("0.1235");
    expect(formatValue(1100)).toBe("1100");
    expect(formatValue(1234.567, 5)).toBe("1234.6");
    expect(formatValue(Number.NaN)).toBe("–");
  });

  it("keeps the trailing zeros of a column (U08)", () => {
    expect(formatColumn([1.2, 1.5, 2])).toEqual(["1.20", "1.50", "2.00"]);
    expect(formatColumn([0.5, 12.26, -3])).toEqual(["0.5", "12.3", "-3.0"]);
    expect(formatColumn([1, 2, 30])).toEqual(["1", "2", "30"]);
    expect(formatColumn([1.25, Number.NaN, 0])).toEqual(["1.25", "–", "0.00"]);
    expect(formatColumn([])).toEqual([]);
  });

  it("never shows a small value of a column as zero, and keeps tiny columns readable", () => {
    expect(formatColumn([1.5, 0.00123])).toEqual(["1.50", "0.00123"]);
    expect(formatColumn([1.2e-7, 3e-8])).toEqual(["1.20e-7", "3.00e-8"]);
    // One formatter serves values that are read one at a time.
    expect(columnFormatter([1.234, 2], 4)(1.5)).toBe("1.500");
  });

  it("labels ticks with the decimals of their step, and counts in whole steps (F-15)", () => {
    expect(tickLabels([0.2, 0.25, 0.3], 0.05)).toEqual(["0.20", "0.25", "0.30"]);
    expect(tickLabels([-1, 0, 1], 0.5)).toEqual(["−1.0", "0.0", "1.0"]);
    expect(tickLabels([1000, 1500], 500)).toEqual(["1,000", "1,500"]);
    expect(INTEGER_STEPS.every(Number.isInteger)).toBe(true);
    expect(INTEGER_STEPS.slice(0, 5)).toEqual([1, 2, 5, 10, 20]);
  });

  it("names the y quantity from the signal unit (C15)", () => {
    const t = i18next.t.bind(i18next);
    expect(signalLabel("absorbance", t)).toBe("Absorbance");
    expect(signalLabel("", t)).toBe("Value (a.u.)");
  });

  it("summarises what a lines or density preview shows", () => {
    const x = Float32Array.from([1100, 1500, 2500]);
    expect(
      previewRange({
        mode: "lines",
        x,
        y: [Float32Array.from([0.5, 0.2, 0.9]), Float32Array.from([0.1, 0.4, 0.3])],
      }),
    ).toEqual({
      count: 2,
      xFrom: 1100,
      xTo: 2500,
      yMin: Float32Array.from([0.1])[0],
      yMax: Float32Array.from([0.9])[0],
    });
    const density = {
      mode: "density" as const,
      x,
      mean: x,
      sdLo: x,
      sdHi: x,
      counts: new Uint16Array(),
      bins: 1,
      yMin: -1,
      yMax: 2,
      nSpectra: 5000,
    };
    expect(previewRange(density)).toEqual({
      count: 5000,
      xFrom: 1100,
      xTo: 2500,
      yMin: -1,
      yMax: 2,
    });
  });
});
