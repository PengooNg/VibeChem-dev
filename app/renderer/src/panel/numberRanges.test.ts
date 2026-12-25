// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from "vitest";

import { limitOf, rangeOf, segmentsOf, withUnits } from "./numberRanges";
import type { NumberParam } from "./paramUi";

const num = (block: string, id: string, rest: Partial<NumberParam> = {}): NumberParam =>
  ({
    param_id: id,
    label_key: `blocks.${block}.params.${id}`,
    tooltip_key: "",
    advanced: false,
    type: "int",
    default: 1,
    min: 1,
    ...rest,
  }) as NumberParam;
const NIR = {
  unit: "nm",
  axis: [1100, 2500],
  step: 2,
  points: 700,
  samples: 60,
  groups: 12,
} as const;

describe("rangeOf", () => {
  it("means another thing by the same name in another block", () => {
    expect(rangeOf(num("preprocess.despike", "window"), {})).toMatchObject({ min: 1, max: 20 });
    expect(
      rangeOf(num("preprocess.savgol", "window", { min: 3, odd_only: true }), {}),
    ).toMatchObject({ min: 3, max: 99 });
    expect(rangeOf(num("select.vip", "threshold", { type: "float", min: 0 }), {})?.max).toBe(3);
  });

  it("takes a width on the axis from the data", () => {
    const width = num("preprocess.despike", "width", { type: "float", min: 0, default: 5 });
    expect(rangeOf(width, NIR)).toEqual({ min: 2, max: 40, step: 2 });
    expect(rangeOf(width, {})).toMatchObject({ max: 50 });
  });

  it("takes the height of a spike from the spectrum", () => {
    const prominence = num("preprocess.despike", "prominence", { type: "float", min: 0 });
    expect(rangeOf(prominence, { signal: 1.3 })).toEqual({ min: 0, max: 2, step: 0.02 });
  });

  it("offers no more than the data allow", () => {
    const lv = num("model.pls", "n_components");
    expect(rangeOf(lv, {})?.max).toBe(30);
    expect(rangeOf(lv, { samples: 15, points: 700 })?.max).toBe(14);
    expect(rangeOf(lv, { samples: 500, points: 8 })?.max).toBe(8);
    expect(rangeOf(num("validate.kfold", "k", { min: 2 }), { samples: 9 })?.max).toBe(9);
    expect(rangeOf(num("validate.group_kfold", "k", { min: 2 }), NIR)?.max).toBe(12);
    expect(rangeOf(num("split.random", "n_test"), NIR)?.max).toBe(30);
  });

  it("stays inside the bounds of the setting, and uses them where nothing else is known", () => {
    expect(
      rangeOf(num("model.simca", "alpha", { type: "float", min: 0.02, max: 0.1 }), {}),
    ).toEqual({ min: 0.02, max: 0.1, step: 0.01 });
    expect(rangeOf(num("x.y", "z", { min: 0, max: 10 }), {})).toEqual({ min: 0, max: 10 });
    expect(rangeOf(num("x.y", "z"), {})).toBeNull();
    expect(rangeOf(num("preprocess.shift_scale", "offset", { type: "float" }), NIR)).toBeNull();
  });
});

describe("limitOf", () => {
  it("knows what cannot be computed, and nothing without data", () => {
    expect(limitOf(num("model.pls", "n_components"), NIR)).toBe(59);
    expect(limitOf(num("validate.kfold", "k"), NIR)).toBe(60);
    expect(limitOf(num("select.ipls", "n_intervals"), NIR)).toBe(700);
    expect(limitOf(num("model.pls", "n_components"), {})).toBeNull();
    // Its groups can come from any column.
    expect(limitOf(num("validate.group_kfold", "k"), NIR)).toBeNull();
    expect(limitOf(num("preprocess.despike", "window"), NIR)).toBeNull();
  });
});

describe("withUnits", () => {
  const test = num("split.random", "n_test");
  it("counts test samples in groups while groups stay together", () => {
    const facts = withUnits(NIR, { group_aware: true });
    expect([rangeOf(test, facts)?.max, limitOf(test, facts)]).toEqual([6, 11]);
    const alone = withUnits(NIR, { group_aware: false });
    expect([rangeOf(test, alone)?.max, limitOf(test, alone)]).toEqual([30, 59]);
    // Data without groups: each sample is its own.
    expect(limitOf(test, withUnits({ samples: 60 }, { group_aware: true }))).toBe(59);
  });

  it("does not know how many groups a column has", () => {
    const facts = withUnits(NIR, { group_aware: true, group_by: "metadata" });
    expect([rangeOf(test, facts)?.max, limitOf(test, facts)]).toEqual([50, null]);
  });
});

describe("segmentsOf", () => {
  it("gives buttons to a polynomial degree", () => {
    expect(segmentsOf(num("preprocess.detrend", "degree"))).toEqual([1, 2, 3, 4, 5]);
    expect(segmentsOf(num("preprocess.emsc", "order", { min: 0 }))).toEqual([0, 1, 2, 3, 4]);
  });
});
