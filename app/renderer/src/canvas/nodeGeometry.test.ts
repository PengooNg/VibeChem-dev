// SPDX-License-Identifier: GPL-3.0-or-later
// Card, arc, slot and wire geometry of the block node (plan_phase7.md §6.2).
import { describe, expect, it } from "vitest";

import {
  ARC_GAP,
  arcPath,
  arcPoint,
  CARD_HEIGHT,
  CARD_WIDTH,
  DOT_RADIUS,
  DOT_STEP,
  hitZones,
  orderConnectedPorts,
  outlinePath,
  portSlots,
  slotPositions,
  wireHitPath,
  wirePath,
} from "./nodeGeometry";

/** Every number of a path, in order. */
const numbers = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("card outline", () => {
  it("starts at 12 o'clock and runs clockwise, closed", () => {
    const d = outlinePath(136, 68, 15);
    expect(d).toBe(
      "M 68 0 H 121 A 15 15 0 0 1 136 15 V 53 A 15 15 0 0 1 121 68 H 15 A 15 15 0 0 1 0 53 V 15 A 15 15 0 0 1 15 0 Z",
    );
    expect(outlinePath()).toBe(d);
  });
});

describe("arc", () => {
  it("is one unbroken line 6 px outside the card's side", () => {
    for (const side of ["left", "right"] as const) {
      const d = arcPath(side);
      expect(d.match(/M/g)).toHaveLength(1);
      expect(d).toContain(
        side === "left" ? `${String(-ARC_GAP)} 15` : `${String(CARD_WIDTH + ARC_GAP)} 15`,
      );
    }
  });

  it("starts and ends where arcPoint says", () => {
    const d = numbers(arcPath("left"));
    const [start, end] = [arcPoint("left", 0), arcPoint("left", 1)];
    expect(d[0]).toBeCloseTo(start.x, 2);
    expect(d[1]).toBeCloseTo(start.y, 2);
    expect(d.at(-2)).toBeCloseTo(end.x, 2);
    expect(d.at(-1)).toBeCloseTo(end.y, 2);
  });

  it("has its exact vertical centre at u = 0.5 and mirrors left to right", () => {
    expect(arcPoint("left", 0.5)).toEqual({ x: -ARC_GAP, y: CARD_HEIGHT / 2 });
    expect(arcPoint("right", 0.5)).toEqual({ x: CARD_WIDTH + ARC_GAP, y: CARD_HEIGHT / 2 });
    for (const u of [0, 0.13, 0.4, 0.9]) {
      const [l, r, below] = [arcPoint("left", u), arcPoint("right", u), arcPoint("left", 1 - u)];
      expect(l.x + r.x).toBeCloseTo(CARD_WIDTH);
      expect(l.y + below.y).toBeCloseTo(CARD_HEIGHT);
      // Every point keeps the gap to the card's outline (corner centres at 15 px).
      const corner = Math.min(Math.max(l.y, 15), CARD_HEIGHT - 15);
      expect(Math.hypot(15 - l.x, corner - l.y)).toBeCloseTo(15 + ARC_GAP);
    }
  });
});

describe("slots", () => {
  const ys = (us: number[]) => us.map((u) => arcPoint("left", u).y);

  it("puts one wire at the exact centre", () => {
    expect(slotPositions(0)).toEqual([]);
    expect(slotPositions(1)).toEqual([0.5]);
  });

  it("spaces several wires 14 px apart around the centre", () => {
    const [a = 0, b = 0] = ys(slotPositions(2));
    expect(b - a).toBeCloseTo(DOT_STEP);
    expect((a + b) / 2).toBeCloseTo(CARD_HEIGHT / 2);
    expect(slotPositions(3)[1]).toBeCloseTo(0.5);
  });

  it("stays inside [0.12, 0.88], evenly, when many wires do not fit", () => {
    for (const n of [4, 6, 9]) {
      const us = slotPositions(n);
      expect(us[0]).toBeGreaterThanOrEqual(0.12 - 1e-9);
      expect(us.at(-1)).toBeLessThanOrEqual(0.88 + 1e-9);
      const steps = us.slice(1).map((u, i) => u - (us[i] ?? 0));
      for (const s of steps) expect(s).toBeCloseTo(steps[0] ?? 0);
    }
  });

  it("keeps wired dots centred and parks free ports beside them, none overlapping", () => {
    expect(portSlots(1, 0)).toEqual([0.5]);
    expect(portSlots(0, 2)).toEqual(slotPositions(2));
    const mixed = portSlots(1, 2);
    expect(mixed[0]).toBe(0.5);
    const sorted = ys(mixed).sort((p, q) => p - q);
    for (let i = 1; i < sorted.length; i++) {
      expect((sorted[i] ?? 0) - (sorted[i - 1] ?? 0)).toBeGreaterThan(2 * DOT_RADIUS);
    }
  });
});

describe("hit zones", () => {
  it.each([0.65, 0.75, 1, 2])("are at least 24 screen px wide at zoom %s", (scale) => {
    for (const side of ["left", "right"] as const) {
      const [zone] = hitZones(side, [29], scale);
      expect((zone?.width ?? 0) * scale).toBeGreaterThanOrEqual(24);
    }
  });

  it.each([0.25, 0.5, 1])("never reach half-way to the next block at zoom %s", (scale) => {
    const [out] = hitZones("right", [29], scale);
    const [into] = hitZones("left", [29], scale);
    const gap = 80; // `ranksep` of autoLayout.ts
    const end = (out?.left ?? 0) + (out?.width ?? 0);
    const start = CARD_WIDTH + gap + (into?.left ?? 0);
    expect(end).toBeLessThan(start);
  });

  it("cover the whole arc without gaps or overlaps, and little of the card", () => {
    expect(hitZones("left", [41, 27], 1)).toEqual([
      { left: -18, top: 34, width: 24, height: 34 },
      { left: -18, top: 0, width: 24, height: 34 },
    ]);
    expect(hitZones("right", [34], 0.5)).toEqual([
      { left: CARD_WIDTH - 6, top: 0, width: 38, height: CARD_HEIGHT },
    ]);
  });

  it("are 16 px high on screen for the outer of several ports in a small window (R149 (e))", () => {
    for (const scale of [0.36, 0.5, 0.74]) {
      for (const count of [2, 3]) {
        const ys = slotPositions(count).map((u) => arcPoint("left", u).y);
        const zones = hitZones("left", ys, scale);
        const [first, last] = [zones[0], zones.at(-1)];
        if (first === undefined || last === undefined) throw new Error("no zones");
        expect(first.height * scale).toBeGreaterThanOrEqual(15.99);
        expect(last.height * scale).toBeGreaterThanOrEqual(15.99);
      }
    }
    // Never past half the 48 px between two rows, where the zone of the next block begins.
    const [top, bottom] = hitZones("left", [22, 36], 0.1);
    expect(top?.top).toBe(-24);
    expect((bottom?.top ?? 0) + (bottom?.height ?? 0)).toBe(CARD_HEIGHT + 24);
  });

  it("are 16 px high on screen for a middle port too, as far as its neighbours' dots allow", () => {
    const ys = slotPositions(3).map((u) => arcPoint("left", u).y);
    const middle = (scale: number) => hitZones("left", ys, scale)[1];
    expect((middle(1)?.height ?? 0) * 1).toBeCloseTo(16);
    for (const scale of [0.25, 0.36, 0.5, 0.74]) {
      const zones = hitZones("left", ys, scale);
      expect(middle(scale)?.height).toBeGreaterThan(DOT_STEP); // more than half-way to each side
      // Still one after the other, without gaps or overlaps, and clear of the dots beside it.
      expect(zones.map((z) => z.top).slice(1)).toEqual(
        zones.slice(0, -1).map((z) => expect.closeTo(z.top + z.height) as number),
      );
      expect(middle(scale)?.top).toBeGreaterThanOrEqual((ys[0] ?? 0) + DOT_RADIUS - 1e-9);
    }
  });

  it.each([0.25, 0.5, 1])(
    "keeps each dot centre inside only its own zone for 2 and 3 ports at zoom %s (B1)",
    (scale) => {
      for (const count of [2, 3]) {
        const ys = slotPositions(count).map((u) => arcPoint("right", u).y);
        const zones = hitZones("right", ys, scale);
        for (let i = 0; i < ys.length; i += 1) {
          const y = ys[i] ?? 0;
          const hits = zones
            .map((z, idx) => (y >= z.top && y <= z.top + z.height ? idx : -1))
            .filter((idx) => idx >= 0);
          expect(hits).toEqual([i]);
        }
      }
    },
  );
});

describe("wires", () => {
  it("are one cubic Bézier that leaves and arrives level", () => {
    expect(wirePath(0, 10, 200, 90)).toBe("M 0 10 C 100 10, 100 90, 200 90");
    // Backwards wires still leave to the right and arrive from the left.
    const [, , c1x = 0, c1y, c2x = 0, c2y] = numbers(wirePath(100, 0, 40, 60));
    expect(c1x).toBeGreaterThan(100);
    expect(c2x).toBeLessThan(40);
    expect([c1y, c2y]).toEqual([0, 60]);
  });

  it("keep their click area off both ends, so the dots stay grabbable", () => {
    const d = numbers(wireHitPath(0, 10, 200, 90));
    expect(d[0]).toBeGreaterThan(10);
    expect(d.at(-2)).toBeLessThan(190);
  });
});

describe("orderConnectedPorts", () => {
  const nodes = [
    { id: "low", position: { x: 0, y: 300 } },
    { id: "high", position: { x: 0, y: 0 } },
    { id: "mid", position: { x: 0, y: 150 } },
    { id: "me", position: { x: 300, y: 100 } },
  ];
  const edge = (source: string, targetHandle: string, target = "me") => ({
    source,
    sourceHandle: "out",
    target,
    targetHandle,
  });

  it("orders the wired ports of a side by the height of the blocks they come from", () => {
    const edges = [edge("low", "a"), edge("high", "b"), edge("mid", "c"), edge("high", "z", "mid")];
    expect(orderConnectedPorts(edges, nodes, "me", "left")).toEqual(["b", "c", "a"]);
    expect(orderConnectedPorts(edges, nodes, "me", "right")).toEqual([]);
    expect(orderConnectedPorts(edges, nodes, "high", "right")).toEqual(["out"]);
  });

  it("uses the mean height of a port with several wires", () => {
    const edges = [edge("low", "a"), edge("high", "a"), edge("mid", "b"), edge("high", "c")];
    expect(orderConnectedPorts(edges, nodes, "me", "left")).toEqual(["c", "a", "b"]);
  });

  it("does not depend on the order the wires were drawn in", () => {
    const edges = [edge("low", "b"), edge("low", "a")];
    expect(orderConnectedPorts(edges, nodes, "me", "left")).toEqual(["a", "b"]);
    expect(orderConnectedPorts(edges.reverse(), nodes, "me", "left")).toEqual(["a", "b"]);
  });
});
