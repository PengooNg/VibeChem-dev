// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/groupBlocks.test.ts
import { describe, expect, it } from "vitest";

import { groupBlocks, type LibraryItem } from "./groupBlocks";

const item = (blockId: string, blockClass: string, title: string, tip = ""): LibraryItem => ({
  blockId,
  blockClass,
  title,
  tip,
  classLabel: blockClass.toUpperCase(),
});
const ITEMS = [
  item("model.pls", "model", "PLS regression", "Predicts a value"),
  item("preprocess.snv", "preprocess", "SNV", "Removes scatter"),
  item("odd.thing", "odd", "Thing"),
  item("preprocess.detrend", "preprocess", "Detrend"),
  item("data.dataset", "data", "Dataset"),
];

const shape = (query: string) =>
  groupBlocks(ITEMS, query).map((g) => [g.blockClass, g.items.map((i) => i.blockId)]);

describe("groupBlocks", () => {
  it("groups by class in workflow order, unknown classes last, titles sorted", () => {
    expect(shape("")).toEqual([
      ["data", ["data.dataset"]],
      ["preprocess", ["preprocess.detrend", "preprocess.snv"]],
      ["model", ["model.pls"]],
      ["odd", ["odd.thing"]],
    ]);
  });

  it("searches title, tooltip, class label and block id, ignoring case and width", () => {
    expect(shape("  scatter ")).toEqual([["preprocess", ["preprocess.snv"]]]);
    expect(shape("ＰＬＳ")).toEqual([["model", ["model.pls"]]]);
    expect(shape("model.")).toEqual([["model", ["model.pls"]]]);
    expect(shape("PREPROCESS")).toHaveLength(1);
    expect(shape("zzz")).toEqual([]);
  });

  it("matches Vietnamese text typed in decomposed form", () => {
    const vi = [item("data.dataset", "data", "Bộ dữ liệu")];
    expect(groupBlocks(vi, "dữ liệu".normalize("NFD"))).toHaveLength(1);
  });
});
