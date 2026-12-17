// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/cite.test.ts
// @vitest-environment node
import { describe, expect, it } from "vitest";

import { citationBibtex, citationText } from "./cite";

describe("citationText", () => {
  it("matches the CITATION.cff title, author, repository and version", () => {
    expect(citationText("0.1.0", 2026)).toBe(
      "Nguyen, M. Q. (2026). VibeChem: an open-source visual workbench for predictive chemometrics of vibrational spectra (version 0.1.0) [Computer software]. https://github.com/PengooNg/VibeChem",
    );
  });

  it("uses the version and year it is given", () => {
    expect(citationText("1.2.3", 2030)).toContain("(version 1.2.3)");
    expect(citationText("1.2.3", 2030)).toContain("Nguyen, M. Q. (2030).");
  });
});

describe("citationBibtex", () => {
  it("is the software entry with the CITATION.cff fields", () => {
    expect(citationBibtex("0.1.0", 2026)).toBe(
      [
        "@software{nguyen_vibechem_2026,",
        "  author = {Nguyen, Minh Quan},",
        "  title = {VibeChem: an open-source visual workbench for predictive chemometrics of vibrational spectra},",
        "  year = {2026},",
        "  version = {0.1.0},",
        "  url = {https://github.com/PengooNg/VibeChem},",
        "  license = {GPL-3.0-or-later}",
        "}",
      ].join("\n"),
    );
  });

  it("has balanced braces", () => {
    const entry = citationBibtex("1.2.3", 2030);
    let depth = 0;
    for (const char of entry) {
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      expect(depth).toBeGreaterThanOrEqual(0);
    }
    expect(depth).toBe(0);
    expect(entry.startsWith("@software{nguyen_vibechem_2030,")).toBe(true);
    expect(entry.endsWith("}")).toBe(true);
  });
});
