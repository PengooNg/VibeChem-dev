// SPDX-License-Identifier: GPL-3.0-or-later
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import "@/i18n";
import { useAppPrefs } from "@/settings/appSettings";

import { ChartReadout } from "./ChartReadout";
import { reading } from "./readout";

afterEach(() => {
  cleanup();
  useAppPrefs.setState({ decimal_sign: "point" });
});

describe("reading", () => {
  it("puts the app's own units after the value and leaves other titles as they are", () => {
    expect(reading("Wavenumber (cm⁻¹) (reversed)", "1400")).toEqual([
      "Wavenumber",
      "1400\u2009cm⁻¹",
    ]);
    expect(reading("波数 (cm⁻¹)（逆順）", "1400")[0]).toBe("波数");
    expect(reading("PC 1 (45.2 %)", "0.3")).toEqual(["PC 1", "0.3"]);
    expect(reading("protein (dry)", "12.1")).toEqual(["protein (dry)", "12.1"]);
  });
});

describe("ChartReadout", () => {
  const box = () => document.querySelector<HTMLElement>("[data-readout]");

  it("keeps the same room with and without a point, so the chart does not move", () => {
    const { rerender } = render(<ChartReadout readout={null} values={4} />);
    const room = box()?.style.minHeight;
    expect(room).toBe("3lh");
    rerender(<ChartReadout readout={{ name: "s1", values: [["Y", "1.5"]] }} values={4} />);
    expect(box()?.style.minHeight).toBe(room);
  });

  it("follows the decimal sign of the settings, but never changes a sample name", () => {
    useAppPrefs.setState({ decimal_sign: "comma" });
    render(<ChartReadout readout={{ name: "s1.2", values: [["Y", "1.5"]] }} />);
    expect(box()?.textContent).toBe("s1.2Y 1,5");
  });
});
