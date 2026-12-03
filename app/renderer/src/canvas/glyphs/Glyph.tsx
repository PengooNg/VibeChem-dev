// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/Glyph.tsx — draws one block glyph as inline SVG in `currentColor`.
import { GLYPHS } from "./glyphs";

interface GlyphProps {
  name: string;
  /** Rendered size in px (the path grid is always 24 × 24). */
  size?: number;
  /** Stroke width in grid units (UI_GUIDE.md §4.1: 1.5). */
  stroke?: number;
  className?: string;
}

/** Decorative: the block title or a tooltip carries the accessible name (UI_GUIDE.md §4.1). */
export function Glyph({ name, size = 24, stroke = 1.5, className }: GlyphProps) {
  const glyph = GLYPHS[name];
  if (glyph === undefined) throw new Error(`Unknown glyph "${name}"`);
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {glyph.d.map((d) => (
        <path key={d} d={d} />
      ))}
      {glyph.dots?.map(([cx, cy, r = 1.25]) => (
        <circle
          key={`${String(cx)},${String(cy)}`}
          cx={cx}
          cy={cy}
          r={r}
          fill="currentColor"
          stroke="none"
        />
      ))}
    </svg>
  );
}
