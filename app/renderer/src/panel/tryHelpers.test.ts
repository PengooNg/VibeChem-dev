// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/tryHelpers.test.ts — the values a setting starts to try, and ranges that keep
// their ends.
import { describe, expect, it } from "vitest";

import type { NumberParam, ParamSpec } from "@/inspector/schema";
import { tryCount } from "@/state/pipeline";
import { numbersOf, type TryRange } from "@/validation/tryValues";

import { MAX_SINGLE, rangeOver, singlesOf, spelledRange, startTry, untried } from "./tryHelpers";

const param = (param_id: string, rest: object) =>
  ({
    param_id,
    label_key: `x.${param_id}`,
    tooltip_key: "",
    advanced: false,
    ...rest,
  }) as unknown as ParamSpec;
const INT = param("n", { type: "int", default: 5 }) as NumberParam;
const ODD = param("window", { type: "int", default: 5, odd_only: true }) as NumberParam;
const FLOAT = param("alpha", { type: "float", default: 1 }) as NumberParam;
const last = (range: TryRange) => numbersOf(range, tryCount(range)).at(-1);

describe("rangeOver", () => {
  it.each([
    [ODD, [5, 37, 7, 9], { from: 5, to: 37, step: 2 }],
    [INT, [5, 15, 25], { from: 5, to: 25, step: 10 }],
    [FLOAT, [0.1, 0.25, 0.3], { from: 0.1, to: 0.3, step: 0.05 }],
    // Too many steps to go through all of them: about as many values, both ends kept.
    [INT, [1, 2, 100], { from: 1, to: 100, step: 33 }],
    [FLOAT, [1e4, 1e5, 1e6, 1e7, 1e8], { from: 1e4, to: 1e8, step: 24_997_500 }],
  ])("%#: goes from the smallest to the largest value", (of, list, range) => {
    expect(rangeOver(list, of)).toEqual(range);
  });

  it("always ends at the largest value, on numbers the setting takes", () => {
    for (let to = 9; to < 200; to += 2) {
      const range = rangeOver([3, 7, to], ODD);
      expect(last(range)).toBe(to);
      expect(range.step % 2).toBe(0);
    }
  });
});

it("makes single values of a range, with both ends of a long one", () => {
  expect(singlesOf({ from: 5, to: 9, step: 2 })).toEqual([5, 7, 9]);
  const many = singlesOf({ from: 1, to: 1000, step: 1 });
  expect([many.length, many[0], many.at(-1)]).toEqual([MAX_SINGLE, 1, 1000]);
  expect(new Set(many).size).toBe(MAX_SINGLE);
});

it("reads a range in words", () => {
  expect(spelledRange("5 to 25 step 10")).toBe("5..25 step 10");
  expect(spelledRange("0.1 to 1e3")).toBe("0.1..1e3");
  expect(spelledRange("5, 7")).toBe("5, 7");
  expect(spelledRange("5 to x")).toBe("5 to x");
});

it("starts with values to compare, and offers what is shown and not tried", () => {
  const mode = param("mode", { type: "enum", default: "b", choices: ["a", "b", "c"] });
  const flag = param("flag", { type: "bool", default: false });
  const hidden = param("order", {
    type: "int",
    default: 1,
    visible_if: { param_id: "mode", values: ["c"] },
  });
  const values = { mode: "b", flag: false, order: 1, n: 5 };
  expect(startTry(mode, values, {})).toEqual(["a", "b"]);
  expect(startTry(flag, values, {})).toEqual([true, false]);
  expect(startTry(INT, values, {})).toMatchObject({ from: 5 });
  const names = (tried?: object) =>
    untried([mode, flag, hidden, INT], values, tried as never).map((p) => p.param_id);
  expect(names()).toEqual(["mode", "flag", "n"]);
  expect(names({ flag: [true, false], n: [1, 2] })).toEqual(["mode"]);
});
