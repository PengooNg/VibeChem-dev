// SPDX-License-Identifier: GPL-3.0-or-later
// app/main/cite.ts — the citation text and BibTeX entry of CITATION.cff (TASKS.md T6.14b).
// The strings are English only: a citation is not UI text.
const TITLE =
  "VibeChem: an open-source visual workbench for predictive chemometrics of vibrational spectra";
const REPOSITORY = "https://github.com/PengooNg/VibeChem";
const LICENSE = "GPL-3.0-or-later";

export function citationText(version: string, year: number): string {
  return `Nguyen, M. Q. (${String(year)}). ${TITLE} (version ${version}) [Computer software]. ${REPOSITORY}`;
}

export function citationBibtex(version: string, year: number): string {
  return [
    `@software{nguyen_vibechem_${String(year)},`,
    "  author = {Nguyen, Minh Quan},",
    `  title = {${TITLE}},`,
    `  year = {${String(year)}},`,
    `  version = {${version}},`,
    `  url = {${REPOSITORY}},`,
    `  license = {${LICENSE}}`,
    "}",
  ].join("\n");
}
