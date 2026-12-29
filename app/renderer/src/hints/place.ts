// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/place.ts — where a hint stands (plan_phase7.md §3.4): on the free canvas as
// near to its anchor as it can, over no control and no panel.
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface Place {
  left: number;
  top: number;
}
interface Size {
  width: number;
  height: number;
}

/** Space to the anchor and to the window's edges, in px. */
const GAP = 8;
/** Space to the other controls, in px. */
const PAD = 4;
const CANVAS = ".react-flow";
// The frames of a region and of a group are drawn behind their blocks: they are free canvas.
const CONTROLS = [
  "a[href], button, input, select, textarea, summary, label",
  '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]',
  '[tabindex]:not([tabindex="-1"], .react-flow__node, .react-flow__edge)',
  ".react-flow__node:not(.react-flow__node-region, .react-flow__node-execGroup)",
  // What hangs outside a block, such as "Leakage-safe".
  ".react-flow__node [title]",
].join(", ");
const TAKEN = `${CONTROLS}, aside, [role="dialog"], [role="toolbar"], [data-layer="float"], .react-flow__minimap`;

const EVERYWHERE: Box = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };

const common = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
});
const area = (box: Box) => Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
const grown = (box: Box, by: number): Box => ({
  left: box.left - by,
  top: box.top - by,
  right: box.right + by,
  bottom: box.bottom + by,
});
const boxAt = ({ left, top }: Place, { width, height }: Size): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});
/** The space between two boxes; 0 when they meet. */
const distance = (a: Box, b: Box) =>
  Math.hypot(
    Math.max(0, a.left - b.right, b.left - a.right),
    Math.max(0, a.top - b.bottom, b.top - a.bottom),
  );

/** The boxes of the elements that can be seen, without what a scrolled parent hides. */
function visibleBoxes(selector: string, popup: Element): Box[] {
  const clips = new Map<Element, Box>();
  const clipOf = (element: Element | null): Box => {
    if (element === null || element === document.body) return EVERYWHERE;
    let clip = clips.get(element);
    if (clip === undefined) {
      clip = clipOf(element.parentElement);
      const { overflowX, overflowY } = getComputedStyle(element);
      if (/auto|scroll|hidden|clip/.test(overflowX + overflowY)) {
        clip = common(clip, element.getBoundingClientRect());
      }
      clips.set(element, clip);
    }
    return clip;
  };
  const boxes: Box[] = [];
  for (const element of document.querySelectorAll(selector)) {
    if (popup.contains(element) || element.querySelector(CANVAS) !== null) continue;
    // jsdom has no `checkVisibility`.
    if (
      typeof element.checkVisibility === "function" &&
      !element.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    ) {
      continue;
    }
    const box = common(clipOf(element.parentElement), element.getBoundingClientRect());
    if (area(box) > 0) boxes.push(box);
  }
  return boxes;
}

/**
 * The place for a hint of this size: `last` while that is still free, else the free place nearest
 * to the anchor; null when every place covers something. The hint of the whole canvas stands at the
 * canvas's top centre.
 */
export function placeHint(anchor: Element, popup: Element, size: Size, last?: Place): Place | null {
  const { width, height } = size;
  const at = anchor.getBoundingClientRect();
  const page: Box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const canvas = document.querySelector(CANVAS)?.getBoundingClientRect();
  const free = grown(canvas === undefined ? page : common(page, canvas), -GAP);
  /** Where its left top corner may be. */
  const room: Box = { ...free, right: free.right - width, bottom: free.bottom - height };
  const taken = visibleBoxes(TAKEN, popup).map((box) => grown(box, PAD));
  /** What the hint stands beside, and the place it takes when nothing is in the way. */
  let target: Box = at;
  let ideal: Place = { left: at.left, top: at.bottom + GAP };
  if (anchor.matches(CANVAS)) {
    ideal = { left: (at.left + at.right - width) / 2, top: at.top + GAP };
    target = boxAt(ideal, size);
  } else taken.push(grown(at, GAP));

  const meets = (box: Box) => (other: Box) => area(common(box, other)) > 0;
  const isInside = ({ left, top }: Place) =>
    left >= room.left && left <= room.right && top >= room.top && top <= room.bottom;

  if (last !== undefined && isInside(last) && !taken.some(meets(boxAt(last, size)))) return last;

  // The nearest free place touches something on each axis, so only those lines need a look, each
  // with only what stands in its row: a canvas can hold hundreds of blocks.
  const tops = new Set([ideal.top, at.top, at.bottom - height, room.top, room.bottom]);
  for (const box of taken) tops.add(box.bottom).add(box.top - height);
  let best: Place | null = null;
  let bestAway = Infinity;
  for (const top of tops) {
    if (top < room.top || top > room.bottom) continue;
    const row = taken.filter(meets({ ...free, top, bottom: top + height }));
    const lefts = new Set([ideal.left, at.left, at.right - width, room.left, room.right]);
    for (const box of row) lefts.add(box.right).add(box.left - width);
    for (const left of lefts) {
      const place = { left, top };
      const box = boxAt(place, size);
      // Of two places as near as each other, the one nearer to the ideal place wins.
      const away = distance(target, box) + Math.hypot(left - ideal.left, top - ideal.top) / 10_000;
      if (away < bestAway && isInside(place) && !row.some(meets(box))) {
        best = place;
        bestAway = away;
      }
    }
  }
  return best;
}
