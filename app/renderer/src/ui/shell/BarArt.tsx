// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/BarArt.tsx — the light beside the menus (UI_GUIDE.md §5; Quan, 2026-12-25):
// a thin beam fades in after the last menu, meets a glass prism at the right and leaves it as a
// rainbow, which draws out once at the start and once after every finished run, then rests. It is laid out in the free room of the menu row, so it cannot lie behind a word or a
// button at any width or language. Decoration only: it takes no pointer events. The moving part and
// its speed are in `index.css` (`.prism-ray`), which also stops it for reduced motion.
import { type CSSProperties, useState } from "react";

import { useRun } from "@/state/run";

/** Direction of each colour behind the prism, degrees: red bends least, violet most. The whole fan
    stays inside the 32 px menu row. */
const RAYS = [
  { color: "red", angle: -6.6 },
  { color: "orange", angle: -4.4 },
  { color: "yellow", angle: -2.2 },
  { color: "green", angle: 0 },
  { color: "cyan", angle: 2.2 },
  { color: "indigo", angle: 4.4 },
  { color: "violet", angle: 6.6 },
] as const;

/** How often a run has gone from running to done since the start. */
function useFinishedRuns(): number {
  const kind = useRun((s) => s.hud.kind);
  const [seen, setSeen] = useState({ kind, runs: 0 });
  if (seen.kind !== kind) {
    const finished = seen.kind === "running" && kind === "done";
    setSeen({ kind, runs: seen.runs + (finished ? 1 : 0) });
  }
  return seen.runs;
}

export function PrismArt() {
  const runs = useFinishedRuns();
  return (
    <div aria-hidden data-testid="prism-art" className="prism-art">
      <div className="prism-beam" />
      {RAYS.map(({ color, angle }, i) => (
        <div
          key={`${color} ${String(runs)}`} // a new element plays its animation again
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
