// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/pillLayout.test.ts — the pill tree, and how the neighbours of an
// open node make room (plan_phase7.md §6.3, §14.3).
import { describe, expect, it } from "vitest";

import { CARD_HEIGHT, CARD_WIDTH } from "../nodeGeometry";
import {
  applyPillKey,
  CLEARANCE,
  countVisiblePills,
  dragPill,
  duplicatePill,
  flattenPills,
  type LayoutNode,
  nestPill,
  OPEN_WIDTH,
  type Pill,
  PILL_HEIGHT,
  pillKeyAction,
  pillNodeSize,
  removePill,
  reorderPill,
  solvePillLayout,
  unnestPill,
} from "./pillLayout";

const node = (id: string, x: number, y: number, pills = 0): LayoutNode => ({ id, x, y, pills });
const NONE = { dx: 0, dy: 0 };

/** Seeded numbers in [0, 1) (mulberry32), so the random layouts are the same every time. */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** 100 nodes in 10 × 10 cells, jittered, all with pills. */
function hundredNodes(seed: number): LayoutNode[] {
  const random = seeded(seed);
  return Array.from({ length: 100 }, (_, i) =>
    node(
      `n${String(i)}`,
      (i % 10) * 180 + random() * 30,
      Math.floor(i / 10) * 105 + random() * 25,
      1 + Math.floor(random() * 6),
    ),
  );
}

/** Pairs of nodes that overlap where they are drawn. */
function drawnOverlaps(
  nodes: readonly LayoutNode[],
  open: ReadonlySet<string>,
  offsets: ReturnType<typeof solvePillLayout>,
) {
  const rects = nodes.map((n) => ({
    id: n.id,
    left: n.x + (offsets[n.id]?.dx ?? 0),
    top: n.y + (offsets[n.id]?.dy ?? 0),
    ...pillNodeSize(n.pills ?? 0, open.has(n.id)),
  }));
  const eps = 1e-6;
  return rects.flatMap((a, i) =>
    rects
      .slice(i + 1)
      .filter(
        (b) =>
          a.left + a.width > b.left + eps &&
          b.left + b.width > a.left + eps &&
          a.top + a.height > b.top + eps &&
          b.top + b.height > a.top + eps,
      )
      .map((b) => `${a.id}/${b.id}`),
  );
}

/**
 * Overlaps the solver is to blame for. Not its fault: the folded pills of a node that already
 * peeked over the one saved below it (the later one of the pair).
 */
function overlaps(
  nodes: readonly LayoutNode[],
  open: ReadonlySet<string>,
  offsets: ReturnType<typeof solvePillLayout>,
) {
  const saved = new Set(drawnOverlaps(nodes, new Set(), {}));
  return drawnOverlaps(nodes, open, offsets).filter(
    (pair) => !saved.has(pair) || open.has(pair.split("/")[0] ?? ""),
  );
}

describe("solvePillLayout", () => {
  it("moves nothing while no node is open", () => {
    const nodes = [node("a", 0, 0, 3), node("b", 0, 60), node("c", 10, 20)]; // even overlapping ones
    expect(solvePillLayout(nodes, new Set())).toEqual({ a: NONE, b: NONE, c: NONE });
  });

  it("moves a node below down and a node beside aside by exactly what is missing", () => {
    const nodes = [node("a", 0, 0, 2), node("below", 0, 80), node("beside", 150, 0)];
    expect(solvePillLayout(nodes, new Set(["a"]))).toEqual({
      a: NONE,
      below: { dx: 0, dy: CARD_HEIGHT + 2 * PILL_HEIGHT + CLEARANCE - 80 },
      beside: { dx: OPEN_WIDTH + CLEARANCE - 150, dy: 0 },
    });
  });

  it("leaves nodes alone that have room already, or sit left of or above the open one", () => {
    const nodes = [
      node("a", 500, 500, 1),
      node("left", 363, 500),
      node("above", 500, 430),
      node("far", 500 + OPEN_WIDTH + CLEARANCE, 500),
      node("under", 500, 620),
    ];
    expect(solvePillLayout(nodes, new Set(["a"]))).toEqual({
      a: NONE,
      left: NONE,
      above: NONE,
      far: NONE,
      under: NONE,
    });
  });

  it("pushes on to the neighbours of neighbours, which keep the space they had", () => {
    const nodes = [node("a", 0, 0, 1), node("b", 0, 70), node("c", 0, 138), node("d", 0, 400)];
    const offsets = solvePillLayout(nodes, new Set(["a"]));
    const missing = CARD_HEIGHT + PILL_HEIGHT + CLEARANCE - 70;
    expect(offsets["b"]).toEqual({ dx: 0, dy: missing });
    expect(offsets["c"]).toEqual({ dx: 0, dy: missing }); // 10 px below b, before and after
    expect(offsets["d"]).toEqual(NONE);
  });

  it("puts every node back when the pills close, whatever was open before", () => {
    const nodes = hundredNodes(1);
    const opened = solvePillLayout(nodes, new Set(["n0", "n11"]));
    expect(Object.values(opened).some((o) => o.dx !== 0 || o.dy !== 0)).toBe(true);
    const one = solvePillLayout(nodes, new Set(["n11"]));
    expect(solvePillLayout(nodes, new Set(["n11"]), { id: "n0", ...NONE })).toEqual(one);
    for (const offset of Object.values(solvePillLayout(nodes, new Set()))) {
      expect(offset).toEqual(NONE);
    }
  });

  it("gives the same answer for the nodes in any order", () => {
    const nodes = hundredNodes(2);
    const open = new Set(["n5", "n33", "n47"]);
    expect(solvePillLayout([...nodes].reverse(), open)).toEqual(solvePillLayout(nodes, open));
  });

  it("does not move a node when it opens, even next to open ones", () => {
    const nodes = hundredNodes(3);
    const open = new Set<string>();
    let offsets = solvePillLayout(nodes, open);
    for (const id of ["n0", "n1", "n10", "n12", "n2", "n21", "n11"]) {
      const before = offsets[id] ?? NONE;
      open.add(id);
      offsets = solvePillLayout(nodes, open, { id, ...before });
      expect(offsets[id]).toEqual(before);
      expect(overlaps(nodes, open, offsets)).toEqual([]);
    }
  });

  it("holds the node being opened still where a lower-left one would have to give way", () => {
    // `tall` reaches beside `low`; opening `low` makes it wider than the gap between them.
    const nodes = [node("tall", 150, 0, 4), node("low", 0, 80, 1)];
    const offsets = solvePillLayout(nodes, new Set(["tall", "low"]), { id: "low", ...NONE });
    expect(offsets).toEqual({
      low: NONE,
      tall: { dx: OPEN_WIDTH + CLEARANCE - 150, dy: 0 },
    });
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])("never leaves two nodes overlapping (layout %i)", (seed) => {
    const nodes = hundredNodes(seed);
    const random = seeded(seed + 100);
    const open = new Set(nodes.filter(() => random() < seed / 8).map((n) => n.id));
    expect(overlaps(nodes, open, solvePillLayout(nodes, open))).toEqual([]);
  });

  it("keeps folded pills that peek over a node, but adds no such overlap", () => {
    const peeking = [node("open", 0, 0, 1), node("a", 0, 80, 4), node("b", 0, 155)];
    const pushed = CARD_HEIGHT + PILL_HEIGHT + CLEARANCE - 80;
    expect(solvePillLayout(peeking, new Set(["open"]))).toEqual({
      open: NONE,
      a: { dx: 0, dy: pushed },
      b: { dx: 0, dy: pushed },
    });
    // `side` is pushed over `low`, which was beside the folded pills of `side`, not under them.
    const diagonal = [node("open", 0, 0, 1), node("side", 150, 0, 4), node("low", 300, 80)];
    const offsets = solvePillLayout(diagonal, new Set(["open"]));
    expect(offsets["side"]).toEqual({ dx: OPEN_WIDTH + CLEARANCE - 150, dy: 0 });
    expect(overlaps(diagonal, new Set(["open"]), offsets)).toEqual([]);
  });

  it("copes with cards of other sizes", () => {
    const nodes: LayoutNode[] = [
      node("a", 400, 0, 2),
      { id: "wide", x: 100, y: 70, width: 420, height: 160 },
      node("under", 110, 240),
    ];
    const offsets = solvePillLayout(nodes, new Set(["a"]));
    const missing = CARD_HEIGHT + 2 * PILL_HEIGHT + CLEARANCE - 70;
    expect(offsets).toEqual({
      a: NONE,
      wide: { dx: 0, dy: missing },
      under: { dx: 0, dy: missing },
    });
  });

  it.each([
    ["one node", 1],
    ["ten nodes", 10],
    ["every node", 100],
  ])("takes under 8 ms for 100 nodes with %s open (§14.3)", (_name, count) => {
    const nodes = hundredNodes(4);
    const open = new Set(nodes.slice(0, count).map((n) => n.id));
    const times = Array.from({ length: 60 }, () => {
      const start = performance.now();
      solvePillLayout(nodes, open);
      return performance.now() - start;
    });
    // The median: one run in between may be hit by the garbage collector or another process.
    const median = times.sort((a, b) => a - b)[30] ?? Infinity;
    expect(median).toBeLessThan(8);
  });
});

describe("pillNodeSize", () => {
  it("is a card, a card with peeking pills, or the open node", () => {
    expect(pillNodeSize(0, true)).toEqual({ width: CARD_WIDTH, height: CARD_HEIGHT });
    expect(pillNodeSize(3, false)).toEqual({ width: CARD_WIDTH, height: CARD_HEIGHT + 18 });
    expect(pillNodeSize(3, true)).toEqual({ width: OPEN_WIDTH, height: CARD_HEIGHT + 28 * 3 });
    expect(pillNodeSize(9, true)).toEqual({ width: OPEN_WIDTH, height: CARD_HEIGHT + 28 * 5 }); // 4 and "+5"
  });
});

describe("pill tree", () => {
  const inner: Pill = { id: "in", type: "kfold" };
  const pills: readonly Pill[] = [
    { id: "a", type: "kfold", inner },
    { id: "b", type: "venetian" },
    { id: "test", type: "test_set" },
    { id: "perm", type: "permutation" },
  ];
  const ids = (list: readonly Pill[]) =>
    flattenPills(list).map(({ pill, level }) => `${level === 1 ? ">" : ""}${pill.id}`);

  it("counts the pills that show, and the rest as one more row", () => {
    expect(countVisiblePills(0)).toEqual({ shown: 0, hidden: 0, rows: 0 });
    expect(countVisiblePills(4)).toEqual({ shown: 4, hidden: 0, rows: 4 });
    expect(countVisiblePills(7)).toEqual({ shown: 4, hidden: 3, rows: 5 });
  });

  it("moves a pill with the one inside it", () => {
    expect(ids(reorderPill(pills, "a", 1))).toEqual(["b", "a", ">in", "test", "perm"]);
    expect(ids(reorderPill(pills, "perm", -9))).toEqual(["perm", "a", ">in", "b", "test"]);
    expect(reorderPill(pills, "a", -1)).toBe(pills);
    expect(reorderPill(pills, "in", 1)).toBe(pills);
  });

  it("nests folds in the test above, or in the one named", () => {
    const [, b, test, perm] = pills as [Pill, Pill, Pill, Pill];
    expect(ids(nestPill([test, b, perm], "b"))).toEqual(["test", ">b", "perm"]);
    expect(ids(nestPill([b, perm, test], "b", "test"))).toEqual(["perm", "test", ">b"]);
  });

  it.each([
    ["a test set into anything", "test", "b"],
    ["a permutation test into anything", "perm", "b"],
    ["anything into a permutation test", "b", "perm"],
    ["a second pill into the same test", "b", "a"],
    ["a third level", "a", "b"],
    ["anything into an inner pill", "b", "in"],
    ["a pill into itself", "b", "b"],
  ])("never nests %s", (_name, id, into) => {
    expect(nestPill(pills, id, into)).toBe(pills);
  });

  it("takes an inner pill out, below its parent", () => {
    const out = unnestPill(pills, "in");
    expect(ids(out)).toEqual(["a", "in", "b", "test", "perm"]);
    expect(out[0]).not.toHaveProperty("inner");
    expect(unnestPill(pills, "b")).toBe(pills);
  });

  it("removes a pill with its inner one, or only the inner one", () => {
    expect(ids(removePill(pills, "a"))).toEqual(["b", "test", "perm"]);
    expect(ids(removePill(pills, "in"))).toEqual(["a", "b", "test", "perm"]);
    expect(removePill(pills, "gone")).toBe(pills);
  });

  it("copies a pill under new ids, but never the test set", () => {
    const copied = duplicatePill([...pills, { id: "t1", type: "loo" }], "a");
    expect(ids(copied)).toEqual(["a", ">in", "t2", ">t3", "b", "test", "perm", "t1"]);
    expect(duplicatePill(pills, "test")).toBe(pills);
    expect(applyPillKey(pills, "b", "duplicate")).toHaveLength(5);
    // A setting is tried once.
    const values: readonly Pill[] = [{ id: "window", type: "value" }];
    expect(duplicatePill(values, "window")).toBe(values);
  });

  it("drags a pill as the keys move it", () => {
    const row = PILL_HEIGHT;
    // Past a pill once its middle is passed; one with another inside is two rows high.
    expect(dragPill(pills, "b", 0, 0.5 * row)).toBe(pills);
    expect(ids(dragPill(pills, "b", 0, 0.6 * row))).toEqual(["a", ">in", "test", "b", "perm"]);
    expect(dragPill(pills, "b", 0, -row)).toBe(pills);
    expect(ids(dragPill(pills, "b", 0, -1.1 * row))).toEqual(["b", "a", ">in", "test", "perm"]);
    expect(ids(dragPill(pills, "a", 0, 9 * row))).toEqual(["b", "test", "perm", "a", ">in"]);
    // Sideways: 24 px in or out, together with up and down.
    expect(dragPill(pills, "in", -23, 0)).toBe(pills);
    expect(ids(dragPill(pills, "in", -24, 0))).toEqual(["a", "in", "b", "test", "perm"]);
    expect(ids(dragPill(pills, "in", -24, row))).toEqual(["a", "b", "in", "test", "perm"]);
    expect(ids(dragPill(pills, "b", 24, row))).toEqual(["a", ">in", "test", ">b", "perm"]);
    expect(dragPill(pills, "perm", 24, 0)).toBe(pills);
    expect(dragPill(pills, "in", 0, 3 * row)).toBe(pills); // it stays inside its test
  });

  it("maps the keys, and leaves the others to the canvas", () => {
    const key = (name: string, more: object = {}) =>
      pillKeyAction({
        key: name,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        ...more,
      });
    const alt = { altKey: true };
    expect([
      key("ArrowUp", alt),
      key("ArrowDown", alt),
      key("ArrowRight", alt),
      key("ArrowLeft", alt),
      key("Delete"),
      key("Enter"),
      key(" "),
    ]).toEqual(["up", "down", "nest", "unnest", "remove", "open", "open"]);
    expect([key("d", { ctrlKey: true }), key("D", { metaKey: true })]).toEqual([
      "duplicate",
      "duplicate",
    ]);
    expect([
      key("ArrowUp"),
      key("Delete", { ctrlKey: true }),
      key("x"),
      key("d"),
      key("d", { ctrlKey: true, altKey: true }),
    ]).toEqual([null, null, null, null, null]);
  });

  it("applies the keys", () => {
    expect(ids(applyPillKey(pills, "b", "up"))).toEqual(["b", "a", ">in", "test", "perm"]);
    expect(ids(applyPillKey(pills, "b", "down"))).toEqual(["a", ">in", "test", "b", "perm"]);
    expect(ids(applyPillKey(pills, "in", "unnest"))).toEqual(["a", "in", "b", "test", "perm"]);
    expect(ids(applyPillKey(pills, "a", "remove"))).toEqual(["b", "test", "perm"]);
    expect(applyPillKey(pills, "b", "nest")).toBe(pills);
  });
});
