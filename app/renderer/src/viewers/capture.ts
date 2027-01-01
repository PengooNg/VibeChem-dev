// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/capture.ts — a plot as a picture for the clipboard: its canvases and SVG, and
// the HTML round them (axis labels, legend), cut to what is there. It is made for a page of paper, so it
// is light in Night too, like the files of the figure composer. Parts with `data-copy-skip` and controls
// stay out.
import { flushThemeRedraws } from "@/plots/palette";

/** Pixels per CSS pixel: text and lines stay sharp in a document. */
const SCALE = 2;
const MARGIN = 8;
const SKIP = "[data-copy-skip], button, input, select, summary, .sr-only, .u-over, .u-under";
/** What the style sheets of the page give to SVG, which its text alone does not say. */
const SVG_STYLE = [
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "vector-effect",
  "font-family",
  "font-size",
  "font-weight",
  "text-anchor",
];

type Box = Pick<DOMRect, "left" | "top" | "width" | "height">;
type Draw = (ctx: CanvasRenderingContext2D) => void | Promise<void>;
interface Part {
  box: Box;
  draw: Draw;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve(img);
    };
    img.onerror = () => {
      reject(new Error("image load failed"));
    };
    img.src = src;
  });
}

/** An SVG as it is on screen now, without the style sheets of the page. */
function svgSource(svg: SVGSVGElement, { width, height }: Box): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const copies = [clone, ...clone.querySelectorAll<SVGElement>("*")];
  [svg, ...svg.querySelectorAll<SVGElement>("*")].forEach((node, i) => {
    const style = getComputedStyle(node);
    for (const name of SVG_STYLE) {
      const value = style.getPropertyValue(name);
      if (value !== "") copies[i]?.style.setProperty(name, value);
    }
  });
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
}

/** The parts of `root` in their order, read at once: the page can change while images load. */
function partsOf(root: HTMLElement): Part[] {
  const parts: Part[] = [];

  const addCanvas = (source: HTMLCanvasElement) => {
    if (source.width === 0 || source.height === 0) return;
    const seen = source.getBoundingClientRect();
    const box =
      seen.width > 0 ? seen : { left: 0, top: 0, width: source.width, height: source.height };
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    copy.getContext("2d")?.drawImage(source, 0, 0);
    parts.push({
      box,
      draw: (ctx) => {
        ctx.drawImage(copy, box.left, box.top, box.width, box.height);
      },
    });
  };
  const addImage = (source: string, box: Box) => {
    if (box.width === 0 || box.height === 0) return;
    parts.push({
      box,
      draw: async (ctx) => {
        ctx.drawImage(await loadImage(source), box.left, box.top, box.width, box.height);
      },
    });
  };
  /** The fill of a colour sample or a colour bar, and lines such as the axes of an SVG plot. */
  const addBox = (element: Element, style: CSSStyleDeclaration) => {
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const fill = style.backgroundColor;
    const stops = style.backgroundImage.startsWith("linear-gradient(to right")
      ? (style.backgroundImage.match(/rgba?\([^)]*\)|#[0-9a-f]+/gi) ?? [])
      : [];
    const sides = (["Top", "Right", "Bottom", "Left"] as const).map((side) => ({
      side,
      width: Number.parseFloat(style[`border${side}Width`]) || 0,
      colour: style[`border${side}Color`],
    }));
    if (stops.length < 2 && /^(transparent|rgba\(.*, 0\)|)$/.test(fill)) {
      if (sides.every(({ width }) => width === 0)) return;
    }
    parts.push({
      box,
      draw: (ctx) => {
        const { left, top, width, height } = box;
        ctx.fillStyle = fill;
        if (stops.length > 1) {
          const ramp = ctx.createLinearGradient(left, 0, left + width, 0);
          stops.forEach((colour, i) => {
            ramp.addColorStop(i / (stops.length - 1), colour);
          });
          ctx.fillStyle = ramp;
        }
        ctx.fillRect(left, top, width, height);
        for (const { side, width: line, colour } of sides) {
          if (line === 0) continue;
          ctx.fillStyle = colour;
          if (side === "Top" || side === "Bottom") {
            ctx.fillRect(left, side === "Top" ? top : top + height - line, width, line);
          } else {
            ctx.fillRect(side === "Left" ? left : left + width - line, top, line, height);
          }
        }
      },
    });
  };
  const addText = (node: Text, style: CSSStyleDeclaration) => {
    const clip =
      style.overflowX === "hidden" ? node.parentElement?.getBoundingClientRect() : undefined;
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const { color } = style;
    // Word by word: a long label wraps.
    for (const word of node.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      // jsdom lays nothing out.
      const box = range.getBoundingClientRect?.();
      if (box === undefined || box.width === 0) continue;
      if (clip !== undefined && box.left >= clip.right) continue;
      parts.push({
        box: clip === undefined ? box : { ...clip.toJSON(), top: box.top, height: box.height },
        draw: (ctx) => {
          ctx.save();
          if (clip !== undefined) {
            ctx.beginPath();
            ctx.rect(clip.left, clip.top, clip.width, clip.height);
            ctx.clip();
          }
          ctx.font = font;
          ctx.fillStyle = color;
          ctx.textBaseline = "alphabetic";
          const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText(
            word[0],
          );
          ctx.fillText(word[0], box.left, box.top + (box.height + up - down) / 2);
          ctx.restore();
        },
      });
    }
  };

  const walk = (element: Element) => {
    if (element !== root && element.matches(SKIP)) return;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return;
    if (element instanceof HTMLCanvasElement) {
      addCanvas(element);
      return;
    }
    if (element !== root) addBox(element, style);
    if (element instanceof SVGSVGElement) {
      const box = element.getBoundingClientRect();
      addImage(svgSource(element, box), box);
      return;
    }
    if (element instanceof HTMLImageElement) {
      addImage(element.src, element.getBoundingClientRect());
      return;
    }
    for (const child of element.childNodes) {
      if (child instanceof Element) walk(child);
      else if (child instanceof Text) addText(child, style);
    }
  };
  walk(root);
  return parts;
}

/** The plot in `root` as a PNG data URL on solid white paper, or `null` when there is nothing to draw. */
export async function captureElementPng(root: HTMLElement): Promise<string | null> {
  const { dataset } = document.documentElement;
  const theme = dataset["theme"];
  const night = theme === "moonlight";
  let parts: Part[];
  let paper: string;
  // Day and back again between two frames, so nobody sees it.
  if (night) {
    dataset["theme"] = "daylight";
    flushThemeRedraws();
  }
  try {
    paper = getComputedStyle(document.documentElement).getPropertyValue("--surface").trim();
    parts = partsOf(root);
  } finally {
    if (night) {
      dataset["theme"] = theme;
      flushThemeRedraws();
    }
  }
  if (parts.length === 0) return null;

  const left = Math.min(...parts.map(({ box }) => box.left)) - MARGIN;
  const top = Math.min(...parts.map(({ box }) => box.top)) - MARGIN;
  const width = Math.max(...parts.map(({ box }) => box.left + box.width)) + MARGIN - left;
  const height = Math.max(...parts.map(({ box }) => box.top + box.height)) + MARGIN - top;
  const out = document.createElement("canvas");
  out.width = Math.ceil(width * SCALE);
  out.height = Math.ceil(height * SCALE);
  const ctx = out.getContext("2d");
  if (ctx === null) return null;
  ctx.scale(SCALE, SCALE);
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = paper === "" ? "#ffffff" : paper;
  ctx.fillRect(0, 0, width, height);
  ctx.translate(-left, -top);
  try {
    for (const { draw } of parts) await draw(ctx);
  } catch (error) {
    console.error("[copy] plot not drawn", error);
    return null;
  }
  return out.toDataURL("image/png");
}
