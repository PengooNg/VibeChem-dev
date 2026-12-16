// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";

import i18next from "@/i18n";

import {
  axisLabel,
  defaultInvertX,
  formatValue,
  previewRange,
  signalLabel,
  unitSymbol,
} from "./units";

describe("units", () => {
  it("names the unit symbols of the axis units", () => {
    expect([unitSymbol("nm"), unitSymbol("cm-1"), unitSymbol("um"), unitSymbol("index")]).toEqual([
      "nm",
      "cm⁻¹",
      "µm",
      "",
    ]);
  });

  it("says so in the axis title when the axis is reversed (C15)", () => {
    const t = i18next.t.bind(i18next);
    expect(axisLabel("cm-1", t)).toBe("Wavenumber (cm⁻¹)");
    expect(axisLabel("cm-1", t, true)).toBe("Wavenumber (cm⁻¹) (reversed)");
    expect(axisLabel("nm", t, true)).toBe("Wavelength (nm) (reversed)");
  });

  it("reverses x for cm⁻¹ only", () => {
    expect([defaultInvertX("cm-1"), defaultInvertX("nm"), defaultInvertX("um")]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("keeps four significant figures and drops trailing zeros", () => {
    expect(formatValue(0.123456)).toBe("0.1235");
    expect(formatValue(1100)).toBe("1100");
    expect(formatValue(1234.567, 5)).toBe("1234.6");
    expect(formatValue(Number.NaN)).toBe("–");
  });

  it("names the y quantity from the signal unit (C15)", () => {
    const t = i18next.t.bind(i18next);
    expect(signalLabel("absorbance", t)).toBe("Absorbance");
    expect(signalLabel("", t)).toBe("Intensity (a.u.)");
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
