// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/chartView.ts — how the pointer changes the view of a uPlot chart, shared by the
// spectra, scatter and exploration charts: drag to zoom, wheel zoom, middle-button or Space+drag to pan,
// double click to reset, Shift+drag to select, and a lock that freezes the view.
import type uPlot from "uplot";

/** The visible x and y range. */
export interface ChartView {
  x: [number, number];
  y: [number, number];
}

function scaleRange(plot: uPlot, key: "x" | "y"): [number, number] | null {
  const { min, max } = plot.scales[key] ?? {};
  return typeof min === "number" && typeof max === "number" ? [min, max] : null;
}

export function readView(plot: uPlot): ChartView | null {
  const x = scaleRange(plot, "x");
  const y = scaleRange(plot, "y");
  return x === null || y === null ? null : { x, y };
}

/** Show `view` and paint at once. */
export function applyView(plot: uPlot, { x, y }: ChartView): void {
  plot.batch(() => {
    plot.setScale("x", { min: x[0], max: x[1] });
    plot.setScale("y", { min: y[0], max: y[1] });
  });
}

/** What every chart offers to the component around it. A locked chart ignores all but `setLocked`. */
export interface ViewHandle {
  setLocked: (locked: boolean) => void;
  /** Back to the whole data. */
  reset: () => void;
  /** Show this x range; the vertical scale stays. */
  setRange: (min: number, max: number) => void;
  /** Fit the vertical scale to the data in the visible x range. */
  fitHeight: () => void;
}

/** The ranges on screen and where the plot area lies in the chart, in CSS pixels. */
export interface PlotArea {
  min: number;
  max: number;
  /** The y range. */
  y?: [number, number];
  left: number;
  width: number;
}

/** A `draw` hook that reports the plot area each time it changed. */
export function reportArea(onArea: ((area: PlotArea) => void) | undefined): (plot: uPlot) => void {
  let last = "";
  return (plot) => {
    const x = scaleRange(plot, "x");
    if (onArea === undefined || x === null) return;
    const ratio = window.devicePixelRatio || 1;
    const y = scaleRange(plot, "y");
    const area: PlotArea = {
      min: x[0],
      max: x[1],
      ...(y === null ? {} : { y }),
      left: plot.bbox.left / ratio,
      width: plot.bbox.width / ratio,
    };
    const key = Object.values(area).join();
    if (key === last) return;
    last = key;
    onArea(area);
  };
}

interface PointerOptions {
  /** The axes the wheel zooms. */
  wheel: "x" | "xy";
  locked?: boolean | undefined;
  onReset: () => void;
  /** Shift+drag draws a box; it reports the box in data values. It works on a locked chart too. */
  onBrush?: ((box: ChartView) => void) | undefined;
}

export interface PointerControls {
  cursor: uPlot.Cursor;
  /** `ready` hook. */
  ready: (plot: uPlot) => void;
  /** `setSelect` hook. */
  setSelect: (plot: uPlot) => void;
  isLocked: () => boolean;
  setLocked: (locked: boolean) => void;
}

/** Shorter drags zoom one axis only. */
const ONE_AXIS_PX = 30;

/** Space held down on the page (except in a text field or button) enables drag-to-pan. */
let spaceHeld = false;
let spaceTracking = false;
function trackSpace(): void {
  if (spaceTracking || typeof window === "undefined") return;
  spaceTracking = true;
  const editable = (target: EventTarget | null): boolean =>
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName));
  const onKey = (event: KeyboardEvent): void => {
    if (event.code !== "Space" && event.key !== " ") return;
    if (editable(event.target)) return;
    if (event.type === "keydown") {
      spaceHeld = true;
      // A chart with the focus keeps the page still while the key drags its view.
      if (document.activeElement instanceof Element && document.activeElement !== document.body) {
        event.preventDefault();
      }
    } else if (event.type === "keyup") {
      spaceHeld = false;
    }
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  window.addEventListener("blur", () => {
    spaceHeld = false;
  });
}

export function pointerControls(options: PointerOptions): PointerControls {
  let locked = options.locked === true;
  let brushing = false;
  let panning: { plot: uPlot; startX: number; startY: number; view: ChartView } | null = null;
  const onPanMove = (event: MouseEvent): void => {
    const state = panning;
    if (state === null) return;
    event.preventDefault();
    const { plot, view } = state;
    const dx = plot.posToVal(event.clientX - state.startX, "x") - plot.posToVal(0, "x");
    const dy = plot.posToVal(event.clientY - state.startY, "y") - plot.posToVal(0, "y");
    applyView(plot, {
      x: [view.x[0] - dx, view.x[1] - dx],
      y: [view.y[0] - dy, view.y[1] - dy],
    });
  };
  const stopPan = (): void => {
    if (panning === null) return;
    panning = null;
    window.removeEventListener("mousemove", onPanMove);
    window.removeEventListener("mouseup", stopPan);
    window.removeEventListener("blur", stopPan);
    document.body.style.cursor = "";
  };
  const startPan = (plot: uPlot, event: MouseEvent): void => {
    const view = readView(plot);
    if (view === null) return;
    stopPan();
    panning = { plot, startX: event.clientX, startY: event.clientY, view };
    window.addEventListener("mousemove", onPanMove);
    window.addEventListener("mouseup", stopPan);
    window.addEventListener("blur", stopPan);
    document.body.style.cursor = "grabbing";
  };
  return {
    cursor: {
      points: { show: false },
      drag: { x: true, y: true, uni: ONE_AXIS_PX, setScale: true },
      bind: {
        mousedown: (plot, target, handle) => (event) => {
          if (event.target !== target) return null;
          const wantsPan = event.button === 1 || (event.button === 0 && spaceHeld);
          if (wantsPan) {
            event.preventDefault();
            if (!locked) startPan(plot, event);
            return null;
          }
          if (event.button !== 0) return null;
          brushing = event.shiftKey && options.onBrush !== undefined;
          if (locked && !brushing) return null;
          const { drag } = plot.cursor;
          if (drag !== undefined) {
            drag.setScale = !brushing;
            drag.uni = brushing ? 0 : ONE_AXIS_PX;
          }
          handle(event);
          return null;
        },
        dblclick: () => (event) => {
          if (!locked && event.button === 0) options.onReset();
          return null;
        },
      },
    },
    ready: (plot) => {
      trackSpace();
      // Middle-button drag pans in every browser; do not start the browser's own autoscroll.
      plot.over.addEventListener("auxclick", (event) => {
        event.preventDefault();
      });
      plot.over.addEventListener(
        "wheel",
        (event) => {
          // A locked chart leaves the wheel to the page.
          const view = locked ? null : readView(plot);
          if (view === null) return;
          event.preventDefault();
          const factor = event.deltaY < 0 ? 0.8 : 1.25;
          const zoom = (key: "x" | "y", at: number): void => {
            const [min, max] = view[key];
            plot.setScale(key, { min: at - (at - min) * factor, max: at + (max - at) * factor });
          };
          const atX = plot.posToVal(event.offsetX, "x");
          const atY = plot.posToVal(event.offsetY, "y");
          plot.batch(() => {
            zoom("x", atX);
            if (options.wheel === "xy") zoom("y", atY);
          });
        },
        { passive: false },
      );
    },
    setSelect: (plot) => {
      if (!brushing) return;
      brushing = false;
      const { left, top, width, height } = plot.select;
      plot.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
      const span = (key: "x" | "y", from: number, to: number): [number, number] => {
        const ends = [plot.posToVal(from, key), plot.posToVal(to, key)];
        return [Math.min(...ends), Math.max(...ends)];
      };
      options.onBrush?.({ x: span("x", left, left + width), y: span("y", top, top + height) });
    },
    isLocked: () => locked,
    setLocked: (next) => {
      locked = next;
      if (locked) stopPan();
    },
  };
}
