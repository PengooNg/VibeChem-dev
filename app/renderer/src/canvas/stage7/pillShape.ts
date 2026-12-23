// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/pillShape.ts — the one outline around a card and its pills, for any
// moment between folded (t = 0) and open (t = 1). Ported from `shape()` of the prototype Quan
// approved (docs/research/app-prototype.html, plan_phase7.md §6.3). Plain maths in card px.
import { CARD_HEIGHT, CARD_RADIUS, CARD_WIDTH } from "../nodeGeometry";
import { OPEN_WIDTH, PILL_HEIGHT, PILL_PEEK } from "./pillLayout";

/** The pills are this much narrower than the card on each side. */
export const PILL_INSET = 5;
const PILL_RADIUS = 8;

const n = (value: number) => String(Math.round(value * 100) / 100);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
type Point = [number, number];
const at = ([x, y]: Point) => `${n(x)} ${n(y)}`;

export const shellWidth = (t: number) => lerp(CARD_WIDTH, OPEN_WIDTH, t);
export const rowsHeight = (rows: number, t: number) => rows * lerp(PILL_PEEK, PILL_HEIGHT, t);

/** The step from the card, or a pill, to the pill below it, on one side. */
function step(level: number, side: "left" | "right", t: number) {
  const width = shellWidth(t);
  // Distance `d` inwards from an edge that is itself `inset` inside the card.
  const x = (inset: number, d: number) => (side === "right" ? width - inset - d : inset + d);
  const inset = level === 0 ? 0 : PILL_INSET;
  const radius = level === 0 ? CARD_RADIUS : PILL_RADIUS;
  const y = CARD_HEIGHT + rowsHeight(level, t);
  const d = PILL_INSET - inset;
  const dy = radius - Math.sqrt(radius * radius - (radius - d) * (radius - d));
  const jointY = lerp(y - dy, y, t);
  const joint: Point = [x(inset, lerp(d, d + PILL_RADIUS, t)), jointY];
  return {
    top: [x(inset, 0), Math.max(y - radius, 0)] as Point,
    c1: [x(inset, 0), lerp(y - radius * 0.55, y - radius * 0.28, t)] as Point,
    c2: [
      lerp(x(inset, Math.max(0, d - 2)), x(inset, radius * 0.35), t),
      lerp(jointY - 2, y, t),
    ] as Point,
    joint,
    l1: [x(PILL_INSET, PILL_RADIUS * 0.45 * t), jointY] as Point,
    l2: [x(PILL_INSET, 0), jointY + PILL_RADIUS * 0.45 * t] as Point,
    bottom: [x(PILL_INSET, 0), jointY + lerp(0.01, PILL_RADIUS, t)] as Point,
  };
}

/** Closed path around the card and `rows` pills, clockwise from 12 o'clock like `outlinePath`. */
export function shellOutline(rows: number, t: number): string {
  const width = shellWidth(t);
  const r = CARD_RADIUS;
  const inset = rows === 0 ? 0 : PILL_INSET;
  const end = rows === 0 ? r : PILL_RADIUS;
  const height = CARD_HEIGHT + rowsHeight(rows, t);
  const levels = Array.from({ length: rows }, (_, i) => i);
  const down = levels.map((level) => {
    const s = step(level, "right", t);
    return `V ${n(s.top[1])} C ${at(s.c1)} ${at(s.c2)} ${at(s.joint)} C ${at(s.l1)} ${at(s.l2)} ${at(s.bottom)}`;
  });
  const up = levels.reverse().map((level) => {
    const s = step(level, "left", t);
    return `V ${n(s.bottom[1])} C ${at(s.l2)} ${at(s.l1)} ${at(s.joint)} C ${at(s.c2)} ${at(s.c1)} ${at(s.top)}`;
  });
  return [
    `M ${n(width / 2)} 0 H ${n(width - r)} Q ${n(width)} 0 ${n(width)} ${n(r)}`,
    ...down,
    `V ${n(height - end)} Q ${n(width - inset)} ${n(height)} ${n(width - inset - end)} ${n(height)}`,
    `H ${n(inset + end)} Q ${n(inset)} ${n(height)} ${n(inset)} ${n(height - end)}`,
    ...up,
    `V ${n(r)} Q 0 0 ${n(r)} 0 Z`,
  ].join(" ");
}

/** The lines between the card and the pills; drawn dashed when open. */
export function shellSeams(rows: number, t: number): string {
  const width = shellWidth(t);
  return Array.from({ length: rows }, (_, level) => {
    const [left, right] = [step(level, "left", t), step(level, "right", t)];
    const inset = level === 0 ? 0 : PILL_INSET;
    const k = inset + (level === 0 ? CARD_RADIUS : PILL_RADIUS) + 4 * t;
    const y = CARD_HEIGHT + rowsHeight(level, t);
    const [lx, rx] = [left.joint[0], right.joint[0]];
    const bendL = lerp(lx + (k - lx) * 0.4, k - 4, t);
    const bendR = lerp(rx + (width - k - rx) * 0.4, width - k + 4, t);
    return `M ${at(left.joint)} Q ${n(bendL)} ${n(y)} ${n(k)} ${n(y)} H ${n(width - k)} Q ${n(bendR)} ${n(y)} ${at(right.joint)}`;
  }).join(" ");
}
