// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/pillLayout.ts — pills under a card: their tree, and how the other
// nodes make room while they are open (plan_phase7.md §6.3).
//
// The offsets are only drawn: never saved and never on the undo stack. They are worked out from the
// saved positions every time, so with nothing open every node is back exactly where it was.
import { CARD_HEIGHT, CARD_WIDTH } from "../nodeGeometry";

export const OPEN_WIDTH = 156;
export const PILL_HEIGHT = 28;
/** What a folded pill shows of itself under the card. */
export const PILL_PEEK = 6;
export const MAX_PILLS = 4;
/** Clear space kept around an open node; other neighbours stay as close as they are. */
export const CLEARANCE = 16;

// ---- Pill tree ----

export interface Pill {
  id: string;
  /** A test type of `validate.validation`, or "value" for the settings a step tries. */
  type: string;
  inner?: Pill;
}

/** The tests that make folds: only these go inside another test (`validation.py`, FOLD_TYPES). */
const FOLD_TYPES: ReadonlySet<string> = new Set([
  "kfold",
  "venetian",
  "contiguous",
  "loo",
  "repeated_kfold",
  "group_kfold",
  "monte_carlo",
  "from_column",
]);

export interface FlatPill<P extends Pill> {
  pill: P;
  level: 0 | 1;
}

/** The pills top to bottom, an inner one right after its parent. */
export function flattenPills<P extends Pill>(pills: readonly P[]): FlatPill<P>[] {
  return pills.flatMap((pill): FlatPill<P>[] =>
    pill.inner === undefined
      ? [{ pill, level: 0 }]
      : [
          { pill, level: 0 },
          { pill: pill.inner as P, level: 1 },
        ],
  );
}

/** How many of `total` pills show, how many "+N" stands for, and the rows both take. */
export function countVisiblePills(total: number): { shown: number; hidden: number; rows: number } {
  const shown = Math.min(total, MAX_PILLS);
  const hidden = total - shown;
  return { shown, hidden, rows: shown + (hidden > 0 ? 1 : 0) };
}

/** May folds go inside this top-level pill? */
export const takesInner = (pill: Pill) =>
  pill.inner === undefined && (pill.type === "test_set" || FOLD_TYPES.has(pill.type));

// The operations return `pills` itself when they do not apply, so `===` tells whether one did.

/** Moves a top-level pill `by` places, with the pill inside it. */
export function reorderPill<P extends Pill>(
  pills: readonly P[],
  id: string,
  by: number,
): readonly P[] {
  const from = pills.findIndex((p) => p.id === id);
  const to = Math.max(0, Math.min(pills.length - 1, from + by));
  const pill = pills[from];
  if (pill === undefined || to === from) return pills;
  const rest = pills.filter((p) => p !== pill);
  return [...rest.slice(0, to), pill, ...rest.slice(to)];
}

/** Puts a fold test inside another top-level test: by default the one above it. */
export function nestPill<P extends Pill>(
  pills: readonly P[],
  id: string,
  into?: string,
): readonly P[] {
  const from = pills.findIndex((p) => p.id === id);
  const pill = pills[from];
  const parent = into === undefined ? pills[from - 1] : pills.find((p) => p.id === into);
  if (pill === undefined || parent === undefined || parent === pill) return pills;
  if (!FOLD_TYPES.has(pill.type) || pill.inner !== undefined || !takesInner(parent)) return pills;
  return pills.filter((p) => p !== pill).map((p) => (p === parent ? { ...p, inner: pill } : p));
}

function withoutInner<P extends Pill>(pill: P): P {
  const copy = { ...pill };
  delete copy.inner;
  return copy;
}

/** Takes an inner pill out: it follows its parent. */
export function unnestPill<P extends Pill>(pills: readonly P[], id: string): readonly P[] {
  if (!pills.some((p) => p.inner?.id === id)) return pills;
  return pills.flatMap((p) => (p.inner?.id === id ? [withoutInner(p), p.inner as P] : [p]));
}

/** Removes a pill, with the one inside it. */
export function removePill<P extends Pill>(pills: readonly P[], id: string): readonly P[] {
  if (!flattenPills(pills).some(({ pill }) => pill.id === id)) return pills;
  return pills.filter((p) => p.id !== id).map((p) => (p.inner?.id === id ? withoutInner(p) : p));
}

/**
 * Copies a top-level pill below itself, under new ids; a node has one test set at most, and tries a
 * setting once.
 */
export function duplicatePill<P extends Pill>(pills: readonly P[], id: string): readonly P[] {
  const pill = pills.find((p) => p.id === id);
  if (pill === undefined || pill.type === "test_set" || pill.type === "value") return pills;
  const taken = new Set(flattenPills(pills).map((f) => f.pill.id));
  const freshId = () => {
    let n = 1;
    while (taken.has(`t${String(n)}`)) n += 1;
    const fresh = `t${String(n)}`;
    taken.add(fresh);
    return fresh;
  };
  const copy = { ...pill, id: freshId() };
  if (pill.inner !== undefined) copy.inner = { ...pill.inner, id: freshId() };
  return pills.flatMap((p) => (p === pill ? [p, copy] : [p]));
}

export type PillKeyAction = "up" | "down" | "nest" | "unnest" | "remove" | "duplicate" | "open";

type PillKey = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

const ALT_KEYS: Partial<Record<string, PillKeyAction>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowRight: "nest",
  ArrowLeft: "unnest",
};
const PLAIN_KEYS: Partial<Record<string, PillKeyAction>> = {
  Delete: "remove",
  Enter: "open",
  " ": "open",
};

/** What a key does on a focused pill; `null` leaves it to the canvas. */
export function pillKeyAction(event: PillKey): PillKeyAction | null {
  if (event.shiftKey) return null;
  if (event.ctrlKey || event.metaKey) {
    return !event.altKey && event.key.toLowerCase() === "d" ? "duplicate" : null;
  }
  return (event.altKey ? ALT_KEYS : PLAIN_KEYS)[event.key] ?? null;
}

/** The pills after a key that edits them. */
export function applyPillKey<P extends Pill>(
  pills: readonly P[],
  id: string,
  action: Exclude<PillKeyAction, "open">,
): readonly P[] {
  switch (action) {
    case "up":
      return reorderPill(pills, id, -1);
    case "down":
      return reorderPill(pills, id, 1);
    case "nest":
      return nestPill(pills, id);
    case "unnest":
      return unnestPill(pills, id);
    case "remove":
      return removePill(pills, id);
    case "duplicate":
      return duplicatePill(pills, id);
  }
}

/** How far a pill is dragged sideways to go into the one above, or out, card px. */
const NEST_PX = 24;

/**
 * The pills while pill `id` is dragged by (dx, dy) card px from where it was: left takes it out, up
 * and down moves it past the pills whose middle it has passed, right puts it into the one above.
 */
export function dragPill<P extends Pill>(
  pills: readonly P[],
  id: string,
  dx: number,
  dy: number,
): readonly P[] {
  let now = dx <= -NEST_PX ? applyPillKey(pills, id, "unnest") : pills;
  const by = dy < 0 ? -1 : 1;
  for (let left = Math.abs(dy) / PILL_HEIGHT; ;) {
    const next = now[now.findIndex((p) => p.id === id) + by];
    if (next === undefined || !now.some((p) => p.id === id)) break;
    const rows = next.inner === undefined ? 1 : 2;
    if (left <= rows / 2) break;
    now = applyPillKey(now, id, by < 0 ? "up" : "down");
    left -= rows;
  }
  return dx >= NEST_PX ? applyPillKey(now, id, "nest") : now;
}

// ---- Neighbours make room ----

export interface LayoutNode {
  id: string;
  x: number;
  y: number;
  /** Size without pills; a card by default. */
  width?: number;
  height?: number;
  /** Number of pills, inner ones included. */
  pills?: number;
}

export interface Offset {
  dx: number;
  dy: number;
}

interface Box {
  id: string;
  open: boolean;
  /** Saved position and card size: they say which node is beside or below which. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Height while folded, peeking pills included. */
  folded: number;
  /** Size and position as drawn. */
  width: number;
  height: number;
  left: number;
  top: number;
}

/** Size of a node with `total` pills. */
export function pillNodeSize(
  total: number,
  open: boolean,
  width = CARD_WIDTH,
  height = CARD_HEIGHT,
): { width: number; height: number } {
  const { rows } = countVisiblePills(total);
  return open && rows > 0
    ? { width: Math.max(width, OPEN_WIDTH), height: height + rows * PILL_HEIGHT }
    : { width, height: height + rows * PILL_PEEK };
}

const isRightOf = (b: Box, a: Box) => b.x >= a.x + a.w;
const isBelow = (b: Box, a: Box) => b.y >= a.y + a.h;

/** `a` can push `b`: `b` is beside or below it, and not left of or above it as well. */
const canPush = (a: Box, b: Box) =>
  (isRightOf(b, a) || isBelow(b, a)) && !isRightOf(a, b) && !isBelow(a, b);

/**
 * The boxes with every pusher before what it pushes, so placing them once in this order is enough.
 * Cards of one size form no cycle; among mixed sizes the upper left box breaks one.
 */
function pushOrder(boxes: readonly Box[]): Box[] {
  const rank = (b: Box) => b.x / CARD_WIDTH + b.y / CARD_HEIGHT;
  const rest = [...boxes].sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1));
  const pushers = new Map(rest.map((b) => [b, rest.filter((a) => canPush(a, b)).length]));
  const order: Box[] = [];
  while (rest.length > 0) {
    const free = rest.findIndex((b) => pushers.get(b) === 0);
    for (const next of rest.splice(Math.max(0, free), 1)) {
      order.push(next);
      for (const b of rest) if (canPush(next, b)) pushers.set(b, (pushers.get(b) ?? 0) - 1);
    }
  }
  return order;
}

/** Space two sides keep, `space` apart in the saved layout; with none there, the clear space. */
const kept = (space: number) => (space < 0 ? CLEARANCE : Math.min(CLEARANCE, space));

/** Moves `b` off the placed box `p` by exactly what is missing; `false` if nothing is. */
function moveOff(b: Box, p: Box): boolean {
  const [beside, below] = [isRightOf(b, p), isBelow(b, p)];
  const [leftOf, above] = [isRightOf(p, b), isBelow(p, b)];
  // Cards the user put on top of each other stay that way.
  if (!beside && !below && !leftOf && !above) return false;
  const [x1, x2] = [b.x - p.x - p.w, p.x - b.x - b.w];
  const [y1, y2] = [b.y - p.y - p.folded, p.y - b.y - b.folded];
  // Folded pills that peek over a node saved close below keep doing so, by as much.
  const peeks = Math.max(x1, x2, y1, y2) < 0;
  const keptBelow = (space: number, isApart: boolean) => (peeks && isApart ? space : kept(space));
  const right = p.left + p.width + (p.open ? CLEARANCE : kept(x1)) - b.left;
  const down = p.top + p.height + (p.open ? CLEARANCE : keptBelow(y1, below)) - b.top;
  if (right <= 0 || down <= 0) return false;
  if (b.left + b.width + kept(x2) <= p.left) return false;
  if (b.top + b.height + keptBelow(y2, above) <= p.top) return false;
  if (beside && (!below || right <= down)) b.left += right;
  else b.top += down;
  return true;
}

/**
 * How far each node is drawn from its saved position while the nodes in `open` show their pills.
 * Nodes below an open one move down and nodes beside it aside, pushing their own neighbours.
 *
 * `still` is the node being opened, with its offset until now: it stays there whatever happens.
 */
export function solvePillLayout(
  nodes: readonly LayoutNode[],
  open: ReadonlySet<string>,
  still?: Offset & { id: string },
): Record<string, Offset> {
  const boxes = nodes.map((node): Box => {
    const { id, x, y, width: w = CARD_WIDTH, height: h = CARD_HEIGHT, pills = 0 } = node;
    const isOpen = pills > 0 && open.has(id);
    const folded = pillNodeSize(pills, false, w, h).height;
    return {
      id,
      open: isOpen,
      x,
      y,
      w,
      h,
      folded,
      ...pillNodeSize(pills, isOpen, w, h),
      left: x,
      top: y,
    };
  });
  if (boxes.some((b) => b.open)) {
    const placed: Box[] = [];
    const fixed = boxes.find((b) => b.open && b.id === still?.id);
    if (fixed !== undefined && still !== undefined) {
      fixed.left += still.dx;
      fixed.top += still.dy;
      placed.push(fixed);
    }
    for (const box of pushOrder(boxes)) {
      if (box === fixed) continue;
      // Every move goes right or down and clears one placed box for good, so this ends.
      while (placed.some((p) => moveOff(box, p)));
      placed.push(box);
    }
  }
  return Object.fromEntries(boxes.map((b) => [b.id, { dx: b.left - b.x, dy: b.top - b.y }]));
}
