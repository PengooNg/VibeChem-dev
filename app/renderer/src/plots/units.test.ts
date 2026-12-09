// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { formatValue, unitSymbol } from "./units";

describe("units", () => {
  it("names the unit symbols of the axis units", () => {
    expect([unitSymbol("nm"), unitSymbol("cm-1"), unitSymbol("um"), unitSymbol("index")]).toEqual([
      "nm",
      "cm⁻¹",
      "µm",
      "",
    ]);
  });

  it("keeps four significant figures and drops trailing zeros", () => {
    expect(formatValue(0.123456)).toBe("0.1235");
    expect(formatValue(1100)).toBe("1100");
    expect(formatValue(1234.567, 5)).toBe("1234.6");
    expect(formatValue(Number.NaN)).toBe("–");
  });
});
