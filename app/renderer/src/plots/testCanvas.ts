// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/testCanvas.ts — test support: lets the real uPlot charts run in jsdom, which has no
// canvas. Import it before any chart module: uPlot asks for `matchMedia` while it loads.
import { vi } from "vitest";

window.matchMedia ??= vi.fn(() => ({
  matches: false,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
})) as unknown as typeof window.matchMedia;

/** What the charts drew since the last `clear`. */
export const drawn = {
  /** Texts, such as tick labels. */
  texts: [] as string[],
  /** Opacity of each filled or stroked shape. */
  alphas: [] as number[],
  /** The font of each text, the colour of each filled shape, and the radius of each circle. */
  fonts: [] as string[],
  fills: [] as string[],
  strokes: [] as string[],
  radii: [] as number[],
  /** Corners drawn on the canvas itself, not in a path object. */
  corners: [] as [number, number][],
  /** Paths built, and the points in them. */
  paths: 0,
  points: 0,
  clear(): void {
    this.texts = [];
    this.alphas = [];
    this.fonts = [];
    this.fills = [];
    this.strokes = [];
    this.radii = [];
    this.corners = [];
    this.paths = 0;
    this.points = 0;
  },
};

class FakePath {
  constructor() {
    drawn.paths += 1;
  }
  moveTo(): void {
    drawn.points += 1;
  }
  lineTo(): void {
    drawn.points += 1;
  }
  rect(): void {}
  arc(): void {}
}

/** Give every canvas a drawing context that only records. */
export function installCanvas(): void {
  vi.stubGlobal("Path2D", FakePath);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const state: Record<string, unknown> = { globalAlpha: 1 };
  const shape = (): void => {
    drawn.alphas.push(Number(state["globalAlpha"]));
    if (state["strokeStyle"] !== undefined) drawn.strokes.push(String(state["strokeStyle"]));
  };
  const methods: Record<string, unknown> = {
    measureText: () => ({ width: 10 }),
    fillText: (text: string) => {
      drawn.texts.push(text);
      drawn.fonts.push(String(state["font"]));
    },
    arc: (_x: number, _y: number, radius: number) => drawn.radii.push(radius),
    lineTo: (x: number, y: number) => drawn.corners.push([x, y]),
    fill: () => {
      shape();
      drawn.fills.push(String(state["fillStyle"]));
    },
    fillRect: shape,
    stroke: shape,
  };
  const context = new Proxy(state, {
    get: (target, key: string) => methods[key] ?? target[key] ?? (() => undefined),
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
}
