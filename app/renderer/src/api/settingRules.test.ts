// SPDX-License-Identifier: GPL-3.0-or-later
// Every rule text the blocks send with a refused setting has a sentence for the user.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import i18next, { LANGUAGES } from "@/i18n";

import { describe, expect, it } from "vitest";

import { brokenRule } from "./settingRules";

const packages = resolve(import.meta.dirname, "../../../../packages");
const sources = ["core/src", "engine/src"].flatMap((root) =>
  readdirSync(resolve(packages, root), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".py"))
    .map((path) => readFileSync(resolve(packages, root, path), "utf8")),
);

/** Mistakes in a pipeline file that the app itself cannot make: the general text will do. */
const FILE_ONLY = new Set([
  "different snake_case port ids, not train or test",
  "every test has its own id",
  "a permutation test has no inner test",
  "only a fold test can be inside a test",
  "at most two levels",
]);

/** The rule texts in the Python sources; a value filled in at run time reads as 5. */
const rules = new Set(
  sources
    .flatMap((source) => [
      ...source.matchAll(/\bconstraint"?\s*(?::|=)\s*f?"([^"]+)"/g),
      ...source.matchAll(/\b_?(?:param_)?invalid\(\s*(?:[\w.]+|"\w+"),\s*f?"([^"]* [^"]*)"/g),
      ...source.matchAll(/\b_param_invalid\(f?"([^"]* [^"]*)"/g),
      ...source.matchAll(/\brefuse\("([^"]+)"/g),
      ...source.matchAll(/\brequire_finite\([^()"]*(?:"\w+", )?f?"([^"]* [^"]*)"/g),
    ])
    .map((match) => (match[1] ?? "").replace(/\{[^}]*\}/g, "5"))
    .filter((rule) => !FILE_ONLY.has(rule)),
);

describe("brokenRule", () => {
  it("knows every rule the blocks and the engine check", () => {
    expect(rules.size).toBeGreaterThan(45);
    expect([...rules].filter((constraint) => brokenRule({ constraint }) === null)).toEqual([]);
  });

  it("has a sentence for each of them in every language", () => {
    for (const constraint of rules) {
      const rule = brokenRule({ constraint });
      for (const lng of LANGUAGES) {
        const text = i18next.t(`errors.detail.rule.${rule?.key ?? ""}`, { lng, ...rule?.values });
        expect(text, constraint).not.toMatch(/errors\.|\{\{|\$t/);
      }
    }
  });

  it("speaks of the share, not of a number of samples, when a share is too small or large", () => {
    const constraint = "1 <= n_test <= 9";
    expect(brokenRule({ constraint, param_id: "n_test" })?.key).toBe("between");
    expect(brokenRule({ constraint, param_id: "test_fraction" })?.key).toBe("test_size");
    // three classes, five samples: no size of the test set can work
    expect(brokenRule({ constraint: "3 <= n_test <= 2", param_id: "n_test" })?.key).toBe("too_few");
  });

  it("knows what a setting without a rule text lacks", () => {
    expect(brokenRule({ param_id: "group_column" })?.key).toBe("column");
    expect(brokenRule({ param_id: "filter_values", value: "Lot 9" })).toEqual({
      key: "not_in_data",
      values: { value: "Lot 9" },
    });
    expect(brokenRule({ param_id: "filter_values" })?.key).toBe("none_left");
    expect(brokenRule({ param_id: "window", value: 101 })?.key).toBe("too_high");
    expect(brokenRule({ constraint: "at most 5000 combinations of methods" })?.key).toBe(
      "try_fewer",
    );
    expect(brokenRule({ param_id: "something" })).toBeNull();
  });
});
