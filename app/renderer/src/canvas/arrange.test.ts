// SPDX-License-Identifier: GPL-3.0-or-later
// Align and distribute of the selection bar (UI_GUIDE.md §8).
import { describe, expect, it } from "vitest";

import { arrange, type Placed } from "./arrange";

const at = (id: string, x: number, y: number, width = 100, height = 50): Placed => ({
  id,
  position: { x, y },
  width,
  height,
});

describe("arrange", () => {
  it("aligns left and top edges to the outermost block", () => {
    const nodes = [at("a", 40, 10), at("b", 10, 90)];
    expect(arrange(nodes, "align-left")).toEqual({ a: { x: 10, y: 10 }, b: { x: 10, y: 90 } });
    expect(arrange(nodes, "align-top")).toEqual({ a: { x: 40, y: 10 }, b: { x: 10, y: 10 } });
  });

  it("distributes with equal gaps, outermost blocks fixed, sizes respected", () => {
    // Span 0..400; widths 100 + 50 + 100 = 250 → two gaps of 75.
    const nodes = [at("c", 300, 0), at("a", 0, 0), at("b", 120, 0, 50)];
    expect(arrange(nodes, "distribute-h")).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 175, y: 0 },
      c: { x: 300, y: 0 },
    });
    const column = [at("a", 0, 0), at("b", 0, 70), at("c", 0, 200)];
    expect(arrange(column, "distribute-v")["b"]).toEqual({ x: 0, y: 100 });
  });

  it("leaves two blocks where they are when distributing", () => {
    expect(arrange([at("a", 0, 0), at("b", 300, 0)], "distribute-h")).toEqual({});
  });
});
