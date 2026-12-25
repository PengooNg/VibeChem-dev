// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/i18n/errorCatalog.test.ts — every error and warning code of DATA_MODEL.md §7
// has a text the user can act on (plan_phase7.md §12.6). Key parity across languages is
// `check:i18n`'s job, so only EN is read here.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { errorMessageProblems } from "../../../main/diagnostics";
import en from "./en/common.json";

const doc = readFileSync(
  resolve(import.meta.dirname, "../../../../docs/DATA_MODEL.md"),
  "utf8",
).replaceAll("\r\n", "\n");
const catalogue = doc.slice(doc.indexOf("## 7. Error codes catalogue"), doc.indexOf("\n## 8. "));

/** Where the renderer looks a code up: `vibechem_core.errors.message_key`; imports have their own. */
function keysOf(code: string, where: string): string[] {
  const [area = "", ...rest] = code.toLowerCase().split("_");
  const name = `${area}.${rest.join("_")}`;
  const warning = area === "import" ? `import.warnings.${code}` : `warnings.${name}`;
  const keys = where.includes("warning") ? [warning] : [];
  if (!where.trim().startsWith("warning")) keys.push(`errors.${name}`);
  return keys;
}

const keys = [...catalogue.matchAll(/^\| `([A-Z][A-Z0-9_]+)` \| ([^|]+) \|/gm)].flatMap((row) =>
  keysOf(row[1] ?? "", row[2] ?? ""),
);

const textAt = (key: string): unknown =>
  key
    .split(".")
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en);

/** Texts that name the fix with another verb, or only report what was done. */
const OWN_WORDING = new Set([
  "errors.pipeline.port_type_mismatch",
  "errors.pipeline.required_input_missing",
  "errors.block.param_invalid",
  "errors.block.input_axis_mismatch",
  "errors.dataset.values_not_finite",
  "errors.model.signal_unit_mismatch",
  "warnings.block.selection_insignificant_kept",
  "warnings.data.missing_values_removed",
  "import.warnings.IMPORT_FILE_INVALID",
  "import.warnings.IMPORT_DUPLICATE_SAMPLE_IDS",
  "import.warnings.IMPORT_FILE_INVALID",
  "import.warnings.IMPORT_NON_NUMERIC_VALUES",
]);

describe("the error code catalogue", () => {
  it("is read from DATA_MODEL.md", () => {
    expect(keys.length).toBeGreaterThan(90);
    expect(keys).toContain("errors.block.selection_empty");
    expect(keys).toContain("warnings.block.selection_empty");
    expect(keys).toContain("import.warnings.IMPORT_AXIS_MISMATCH");
  });

  it("has a text for every code", () => {
    expect(keys.filter((key) => typeof textAt(key) !== "string")).toEqual([]);
  });

  it("says in plain words what to do", () => {
    const unclear = keys
      .filter((key) => !OWN_WORDING.has(key))
      .map((key) => [key, errorMessageProblems(String(textAt(key)))] as const)
      .filter(([, problems]) => problems.length > 0);
    expect(unclear).toEqual([]);
  });

  it("names every input requirement in words", () => {
    // `requirement` of BLOCK_INPUT_REQUIREMENT_MISSING, as raised in core and engine.
    const requirements = [
      "y",
      "classes",
      "groups",
      "spatial",
      "data",
      "single_input",
      "spectral_model",
      "predictions",
      "regression_predictions",
      "predictive_model",
      "validated_n_components",
      "y_column",
      "y_scaling_transform",
      "y_scaled_by_transform",
    ];
    expect(
      requirements.filter((r) => typeof textAt(`errors.block.requirement.${r}`) !== "string"),
    ).toEqual([]);
  });
});
