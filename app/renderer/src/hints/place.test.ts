// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/place.test.ts — a hint covers neither its anchor nor another control, and
// stays inside the window (audit F19). jsdom has no layout, so each element gets its box here.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type Box, placeHint } from "./place";

const HINT = { width: 288, height: 56 };
const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});
function put(markup: string, at: Box, parent: Element = document.body): HTMLElement {
  parent.insertAdjacentHTML("beforeend", markup);
  const element = parent.lastElementChild as HTMLElement;
  element.getBoundingClientRect = () =>
    ({ ...at, width: at.right - at.left, height: at.bottom - at.top }) as DOMRect;
  return element;
}
const at = (place: { left: number; top: number }) =>
  box(place.left, place.top, HINT.width, HINT.height);
const meet = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const boxOf = (element: Element): Box => element.getBoundingClientRect();
function resize(width: number, height: number) {
  window.innerWidth = width;
  window.innerHeight = height;
}

let popup: HTMLElement;
let canvas: HTMLElement;
let open: HTMLElement;
/** The window of `compare_models.png`: top bar, tabs, canvas, its tools and the open drawer. */
beforeEach(() => {
  resize(1384, 835);
  open = put("<button>Open</button>", box(169, 38, 82, 32));
  put("<button>Save & Export</button>", box(289, 38, 138, 32));
  put('<div role="tab" tabindex="0">main</div>', box(248, 82, 176, 34));
  canvas = put('<div class="react-flow"></div>', box(240, 117, 1144, 718));
  put("<button>Zoom in</button>", box(257, 786, 32, 32));
  popup = put("<div></div>", box(0, 0, HINT.width, HINT.height));
});
afterEach(() => {
  document.body.replaceChildren();
  resize(1024, 768);
});
function place(anchor: Element, last?: { left: number; top: number }) {
  const found = placeHint(anchor, popup, HINT, last);
  if (found === null) throw new Error("no free place");
  return found;
}

function drawer() {
  const aside = put("<aside></aside>", box(908, 129, 464, 450));
  return {
    aside,
    popOut: put("<button>Pop out</button>", box(1299, 134, 32, 32), aside),
    compare: put("<button>Compare models</button>", box(1006, 184, 119, 32), aside),
  };
}

describe("placeHint", () => {
  it("puts the hint of the whole canvas on the canvas, not over the top bar", () => {
    const found = at(place(canvas));
    expect(found.top).toBeGreaterThanOrEqual(boxOf(canvas).top);
    expect(meet(found, boxOf(open))).toBe(false);
  });

  it("leaves the drawer it is about, so that Compare models stays free", () => {
    const { aside, popOut, compare } = drawer();
    const found = at(place(popOut));
    expect(meet(found, boxOf(compare))).toBe(false);
    expect(meet(found, boxOf(popOut))).toBe(false);
    expect(meet(found, boxOf(aside))).toBe(false);
  });

  it("stands right below its anchor when nothing is there, else on another side", () => {
    const node = put('<div class="react-flow__node"></div>', box(500, 400, 112, 58), canvas);
    expect(place(node)).toEqual({ left: 500, top: 466 });
    const below = put('<div class="react-flow__node"></div>', box(500, 480, 112, 58), canvas);
    const found = at(place(node));
    expect(meet(found, boxOf(node))).toBe(false);
    expect(meet(found, boxOf(below))).toBe(false);
  });

  it("does not cover what hangs outside a block, such as Leakage-safe", () => {
    const node = put('<div class="react-flow__node"></div>', box(500, 400, 112, 58), canvas);
    const badge = put('<span title="Why">Leakage-safe</span>', box(505, 462, 80, 14), node);
    expect(meet(at(place(node)), boxOf(badge))).toBe(false);
  });

  it("has no place when a panel fills the canvas", () => {
    put("<aside></aside>", boxOf(canvas));
    expect(placeHint(canvas, popup, HINT)).toBeNull();
  });

  it("stays inside the window at its edge, and after the window became smaller", () => {
    const node = put('<div class="react-flow__node"></div>', box(1260, 770, 112, 58), canvas);
    const inside = (b: Box) =>
      b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight;
    const wide = place(node);
    expect(inside(at(wide))).toBe(true);
    expect(meet(at(wide), boxOf(node))).toBe(false);
    resize(800, 600);
    expect(inside(at(place(canvas, wide)))).toBe(true);
  });

  it("stays where it is while that is free, and moves when a control opens there", () => {
    const first = place(canvas);
    const near = { left: first.left + 40, top: first.top + 40 };
    expect(place(canvas, near)).toEqual(near);
    const menu = put('<div role="menuitem">Rename</div>', box(near.left, near.top, 200, 32));
    expect(meet(at(place(canvas, near)), boxOf(menu))).toBe(false);
  });

  it("does not avoid what a scrolled list hides, nor a frame, nor itself", () => {
    const list = put('<div style="overflow-y: auto"></div>', box(240, 0, 1144, 20));
    put("<button>Scrolled away</button>", box(240, 117, 1144, 300), list);
    put('<div class="react-flow__node react-flow__node-region" tabindex="0"></div>', boxOf(canvas));
    put("<button>Dismiss hint</button>", boxOf(canvas), popup);
    expect(place(canvas).top).toBe(125);
  });
});
