// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/reportExport.test.ts — report options, presets validation and citation extraction.
import { afterEach, describe, expect, it, vi } from "vitest";

import "@/i18n";

import {
  extractCitationsFromHtml,
  readReportPresets,
  type ReportChoices,
  type ReportPresetChoices,
  reportOptions,
  writeReportPresets,
} from "./reportExport";

const PRESET_CHOICES: ReportPresetChoices = {
  scope: "pipeline",
  form: "full",
  type: "html",
  language: "en",
  number_format: "sigfigs",
  precision: 4,
  decimal_sign: ".",
  include_canvas_image: false,
  include_settings: true,
  include_warnings: true,
  include_tables: true,
  include_plots: true,
  include_versions: true,
  include_seed: true,
  include_bibliography: true,
  bib_format: "bibtex",
};

const BASE: ReportChoices = {
  ...PRESET_CHOICES,
  nodeIds: ["nd_1"],
};

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("reportOptions", () => {
  it("includes bibliography and citation format fields alongside scope and formatting", () => {
    const opts = reportOptions({ ...BASE, include_bibliography: true, bib_format: "ris" });
    expect(opts).toMatchObject({
      scope: "pipeline",
      form: "full",
      include_bibliography: true,
      bib_format: "ris",
      number_format: "sigfigs",
      precision: 4,
      decimal_sign: ".",
    });
    expect(opts).not.toHaveProperty("nodeIds");
  });

  it("clamps precision according to number_format", () => {
    expect(reportOptions({ ...BASE, number_format: "sigfigs", precision: 0 })["precision"]).toBe(1);
    expect(reportOptions({ ...BASE, number_format: "decimals", precision: 0 })["precision"]).toBe(
      0,
    );
    expect(reportOptions({ ...BASE, precision: 99 })["precision"]).toBe(15);
  });
});

describe("report presets validation", () => {
  it("round-trips valid presets with bibliography settings and drops malformed ones", () => {
    expect(
      writeReportPresets([{ name: "Paper", choices: { ...PRESET_CHOICES, bib_format: "ris" } }]),
    ).toBe(true);
    expect(readReportPresets()).toEqual([
      { name: "Paper", choices: { ...PRESET_CHOICES, bib_format: "ris" } },
    ]);

    localStorage.setItem(
      "vibechem.reportPresets",
      JSON.stringify([
        { name: "BadBib", choices: { ...PRESET_CHOICES, bib_format: "endnote" } },
        { name: "MissingBib", choices: { ...PRESET_CHOICES, include_bibliography: "yes" } },
        { name: "Good", choices: PRESET_CHOICES },
      ]),
    );
    expect(readReportPresets().map((preset) => preset.name)).toEqual(["Good"]);
  });
});

describe("extractCitationsFromHtml", () => {
  it("extracts and unescapes the BibTeX or RIS block inside #bibliography", () => {
    const bibHtml = `<!DOCTYPE html><html><body>
      <section id="bibliography">
        <h2>References</h2>
        <ol><li>Savitzky &amp; Golay (1964)</li></ol>
        <h3>References as BibTeX</h3>
        <pre>@article{savitzky1964,
  author = {Savitzky, A. &amp; Golay, M. J. E.},
  year = {1964}
}</pre>
      </section>
    </body></html>`;
    expect(extractCitationsFromHtml(bibHtml)).toBe(
      "@article{savitzky1964,\n  author = {Savitzky, A. & Golay, M. J. E.},\n  year = {1964}\n}",
    );

    const risHtml = `<section id="bibliography"><pre>TY  - JOUR\nAU  - Savitzky, A.\nER  -</pre></section>`;
    expect(extractCitationsFromHtml(risHtml)).toBe("TY  - JOUR\nAU  - Savitzky, A.\nER  -");
  });

  it("returns null when there is no bibliography citation block", () => {
    expect(extractCitationsFromHtml("")).toBeNull();
    expect(extractCitationsFromHtml("<p>hello</p>")).toBeNull();
    expect(
      extractCitationsFromHtml("<section id='other'><pre>plain log</pre></section>"),
    ).toBeNull();
  });
});
