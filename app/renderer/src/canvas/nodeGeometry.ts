// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/nodeGeometry.ts — shapes of the block card, its two arcs, the dots on
// them and the wires between them (plan_phase7.md §6.2). Plain maths in card px: the card's
// top-left corner is (0, 0).
import type { Edge, XYPosition } from "@xyflow/react";

export const CARD_WIDTH = 112;
export const CARD_HEIGHT = 58;
export const CARD_RADIUS = 15;
/** Clear space between the card and an arc. */
export const ARC_GAP = 6;
export const DOT_RADIUS = 3.9;
/** Distance along the arc between neighbouring dots. */
export const DOT_STEP = 14;
/** Width of an arc's grab zone on screen (U01), as far as `ARC_HIT_MAX` allows. */
const ARC_HIT = 24;
/**
 * Widest grab zone, canvas px: tidied blocks stand 80 px apart (`ranksep` of autoLayout.ts), so the
 * zones of two neighbours leave the wire between them free, whatever the zoom.
 */
const ARC_HIT_MAX = 38;
/** Height of a port's grab zone on screen, as far as its neighbours allow. */
const PORT_HIT = 16;
/** How far that zone reaches over the card; the rest lies outside, so the card stays draggable. */
const HIT_INSET = 6;
/** How far a zone may reach above or below the card: half the space between rows (autoLayout.ts). */
const HIT_REACH = 24;
/** Dots stay this close to the arc's middle, in arc lengths: u is inside [0.12, 0.88]. */
const SLOT_REACH = 0.38;
/** Part of each wire end that is not clickable: the dot there starts a new wire. */
const WIRE_END = 14;

export type ArcSide = "left" | "right";
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const n = (value: number) => String(Math.round(value * 1000) / 1000);

/** The card's outline from 12 o'clock, clockwise: a dash along it is a progress ring. */
export function outlinePath(w = CARD_WIDTH, h = CARD_HEIGHT, r = CARD_RADIUS): string {
  const corner = (x: number, y: number) => `A ${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}`;
  return [
    `M ${n(w / 2)} 0 H ${n(w - r)}`,
    corner(w, r),
    `V ${n(h - r)}`,
    corner(w - r, h),
    `H ${n(r)}`,
    corner(0, h - r),
    `V ${n(r)}`,
    corner(r, 0),
    "Z",
  ].join(" ");
}

/** One arc: an eighth turn around each corner of its side, joined by the straight part. */
export function arcPath(
  side: ArcSide,
  w = CARD_WIDTH,
  h = CARD_HEIGHT,
  r = CARD_RADIUS,
  gap = ARC_GAP,
): string {
  const [a, b] = [arcPoint(side, 0, w, h, r, gap), arcPoint(side, 1, w, h, r, gap)];
  const x = side === "left" ? -gap : w + gap;
  const turn = `A ${n(r + gap)} ${n(r + gap)} 0 0 ${side === "left" ? "0" : "1"}`;
  return `M ${n(a.x)} ${n(a.y)} ${turn} ${n(x)} ${n(r)} V ${n(h - r)} ${turn} ${n(b.x)} ${n(b.y)}`;
}

const arcLength = (h: number, r: number, gap: number) => ((r + gap) * Math.PI) / 2 + h - 2 * r;

/** The point at share `u` of the arc's length from its top; `u = 0.5` is the exact middle. */
export function arcPoint(
  side: ArcSide,
  u: number,
  w = CARD_WIDTH,
  h = CARD_HEIGHT,
  r = CARD_RADIUS,
  gap = ARC_GAP,
): XYPosition {
  const outer = r + gap;
  // Signed distance from the middle: the lower half mirrors the upper one.
  const d = (u - 0.5) * arcLength(h, r, gap);
  const straight = h / 2 - r;
  const angle = Math.max(0, Math.abs(d) - straight) / outer;
  const x = r - outer * Math.cos(angle);
  const dy = angle === 0 ? d : Math.sign(d) * (straight + outer * Math.sin(angle));
  return { x: side === "left" ? x : w - x, y: h / 2 + dy };
}

/** Dot positions for offsets counted in steps from the middle; steps shrink until all fit. */
function spread(offsets: readonly number[], h: number): number[] {
  const reach = Math.max(0, ...offsets.map(Math.abs));
  const step = Math.min(
    DOT_STEP / arcLength(h, CARD_RADIUS, ARC_GAP),
    reach === 0 ? Infinity : SLOT_REACH / reach,
  );
  return offsets.map((o) => 0.5 + o * step);
}

/** Offsets of `count` dots around the middle, in steps. */
const centred = (count: number) => Array.from({ length: count }, (_, i) => i - (count - 1) / 2);

/** Where `count` dots sit on an arc: one in the exact middle, more 14 px apart around it. */
export function slotPositions(count: number, h = CARD_HEIGHT): number[] {
  return spread(centred(count), h);
}

/**
 * Positions of a side's ports, the `wired` ones first: these stay centred as `slotPositions`, and
 * the `free` ones, whose dots are hidden, take the next places below and above in turn.
 */
export function portSlots(wired: number, free: number, h = CARD_HEIGHT): number[] {
  if (wired === 0) return slotPositions(free, h);
  const beside = Array.from(
    { length: free },
    (_, i) => (i % 2 === 0 ? 1 : -1) * ((wired - 1) / 2 + 1 + Math.floor(i / 2)),
  );
  return spread([...centred(wired), ...beside], h);
}

/**
 * The grab zone of each port of a side, for port heights `ys`: together they cover the whole arc
 * and never overlap. They are 24 px wide and 16 px high on screen while there is room: neither
 * reaches into the next block, nor over the dot of the next port.
 */
export function hitZones(side: ArcSide, ys: readonly number[], scale: number): Rect[] {
  const clamped = Math.min(1, Math.max(scale, 0.25));
  const width = Math.min(ARC_HIT / clamped, ARC_HIT_MAX);
  const minHeight = PORT_HIT / clamped;
  const sorted = [...ys].sort((a, b) => a - b);
  // Neighbours meet half-way, so stacked ports never steal each other's dot at low zoom.
  const borders = sorted.slice(1).map((y, i) => ((sorted[i] ?? y) + y) / 2);
  if (sorted.length > 2) {
    // A port between two others cannot grow outwards: the outer ones, which can, give way to it, up
    // to their own dot and as long as they keep their height.
    const giveWay = (half: number, outer: number, inner: number) => {
      const kept = minHeight - HIT_REACH;
      return Math.min(
        half,
        Math.max(outer + DOT_RADIUS, inner - minHeight / 2, kept <= half ? kept : -HIT_REACH),
      );
    };
    const last = borders.length - 1;
    const [first = 0, second = 0] = sorted;
    const [beforeLast = 0, bottom = 0] = sorted.slice(-2);
    borders[0] = giveWay(borders[0] ?? 0, first, second);
    borders[last] =
      CARD_HEIGHT -
      giveWay(CARD_HEIGHT - (borders[last] ?? 0), CARD_HEIGHT - bottom, CARD_HEIGHT - beforeLast);
  }
  return ys.map((y) => {
    const i = sorted.indexOf(y);
    const [above, below] = [borders[i - 1], borders[i]];
    // The outer edges reach out as far as the space between two rows of blocks allows.
    const inner = { top: above ?? y, bottom: below ?? y };
    const one = sorted.length === 1 ? 2 : 1; // a lone port grows to both sides alike
    const top =
      above === undefined
        ? Math.min(0, Math.max(-HIT_REACH, inner.bottom - minHeight / one))
        : inner.top;
    const bottom =
      below === undefined
        ? Math.max(CARD_HEIGHT, Math.min(CARD_HEIGHT + HIT_REACH, inner.top + minHeight / one))
        : inner.bottom;
    return {
      left: side === "left" ? HIT_INSET - width : CARD_WIDTH - HIT_INSET,
      top,
      width,
      height: bottom - top,
    };
  });
}

/** How far a wire's bend reaches; at least 24 px, so backward wires stay readable. */
const bend = (x1: number, x2: number) => Math.max(24, Math.abs(x2 - x1) / 2);

/** A wire from an output at (x1, y1) to an input at (x2, y2). */
export function wirePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = bend(x1, x2);
  return `M ${n(x1)} ${n(y1)} C ${n(x1 + dx)} ${n(y1)}, ${n(x2 - dx)} ${n(y2)}, ${n(x2)} ${n(y2)}`;
}

/** The clickable middle part of that wire: it leaves out about 14 px at both ends. */
export function wireHitPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = bend(x1, x2);
  const from = Math.min(0.25, WIRE_END / (3 * dx));
  const to = 1 - from;
  const mix = (u: number, v: number, s: number) => u + (v - u) * s;
  // The part [from, to] of a cubic Bézier is again one; its points are the curve's polar form.
  const at = (p: readonly [number, number, number, number], a: number, b: number, c: number) => {
    const [q0, q1, q2] = [mix(p[0], p[1], a), mix(p[1], p[2], a), mix(p[2], p[3], a)];
    return mix(mix(q0, q1, b), mix(q1, q2, b), c);
  };
  const point = (a: number, b: number, c: number) =>
    `${n(at([x1, x1 + dx, x2 - dx, x2], a, b, c))} ${n(at([y1, y1, y2, y2], a, b, c))}`;
  return `M ${point(from, from, from)} C ${point(from, from, to)}, ${point(from, to, to)}, ${point(to, to, to)}`;
}

/**
 * The wired ports on one side of block `nodeId`, top to bottom, ordered by the height of the blocks
 * at the other end (their mean for a port with several wires), so its wires do not cross.
 */
export function orderConnectedPorts(
  edges: readonly Pick<Edge, "source" | "sourceHandle" | "target" | "targetHandle">[],
  nodes: readonly { id: string; position: XYPosition }[],
  nodeId: string,
  side: ArcSide,
): string[] {
  const heights = new Map<string, number[]>();
  for (const e of edges) {
    const [own, port, peer] =
      side === "left" ? [e.target, e.targetHandle, e.source] : [e.source, e.sourceHandle, e.target];
    if (own !== nodeId || port == null) continue;
    const y = nodes.find((node) => node.id === peer)?.position.y ?? 0;
    heights.set(port, [...(heights.get(port) ?? []), y]);
  }
  const mean = (ys: readonly number[]) => ys.reduce((a, b) => a + b, 0) / ys.length;
  // Equal heights, such as two wires from one block, go by name: the dots must not swap places
  // when a wire is drawn again.
  return [...heights]
    .sort(([p, a], [q, b]) => mean(a) - mean(b) || (p < q ? -1 : 1))
    .map(([port]) => port);
}
