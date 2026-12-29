// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/BarArt.tsx — the light behind the menu bar and the ribbon (UI_GUIDE.md §5;
// Quan, 2026-12-25): a white beam runs in the upper menu-bar band to a glass prism clear of the CPU
// and RAM row, and leaves it as a slow rainbow. Decoration only: it lies behind everything and takes
// no pointer events. The moving part and its speed are in `index.css` (`.prism-ray`), which also
// stops it for reduced motion.
import type { CSSProperties } from "react";

/** Direction of each colour behind the prism, degrees: red bends least, violet most, and still passes
    over the gear of the settings. */
const RAYS = [
  { color: "red", angle: -20 },
  { color: "orange", angle: -15.5 },
  { color: "yellow", angle: -11 },
  { color: "green", angle: -6.5 },
  { color: "cyan", angle: -2 },
  { color: "indigo", angle: 2.5 },
  { color: "violet", angle: 7 },
] as const;

export function PrismArt() {
  return (
    <div aria-hidden data-testid="prism-art" className="prism-art">
      <div className="prism-beam" />
      {RAYS.map(({ color, angle }, i) => (
        <div
          key={color}
          className="prism-ray"
          style={
            {
              "--ray": `var(--ray-${color})`,
              "--at": i,
              rotate: `${String(angle)}deg`,
            } as CSSProperties
          }
        />
      ))}
      <svg viewBox="0 0 44 38" className="prism-glass">
        <path d="M22 1.5L42.5 36.5H1.5Z" />
      </svg>
    </div>
  );
}
