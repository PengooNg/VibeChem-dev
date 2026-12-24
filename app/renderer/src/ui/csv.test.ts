// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { csvCell } from "./csv";

describe("csvCell", () => {
  it.each(["=1+1", "+A1", "-A1", "@SUM(A1)", "\tx", "=2", "-1.2.3", "-inf", "+ 5"])(
    "keeps %j from being read as a formula",
    (value) => {
      expect(csvCell(value)).toBe(`'${value}`);
    },
  );

  it.each(["-1.23", "+5", "-.5", "+2.", "-1e-05", "12", "text", "a=b", ""])(
    "leaves %j as it is",
    (value) => {
      expect(csvCell(value)).toBe(value);
    },
  );

  it("quotes after it neutralizes", () => {
    expect(csvCell("\rx")).toBe('"\'\rx"');
    expect(csvCell('=HYPERLINK("u","v")')).toBe('"\'=HYPERLINK(""u"",""v"")"');
  });
});
