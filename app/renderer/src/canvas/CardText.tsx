// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CardText.tsx — the full readable name of a block under its glyph,
// wrapping cleanly with zero truncation (`cardLook.ts`). Compact parameter summaries render
// outside the card (`BlockWidget` / `PillNodeShell`).
import type { Zoom } from "./cardLook";

export function CardText(props: { name: string; zoom: Zoom }) {
  const { name, zoom } = props;
  if (zoom === "far") return <span className="sr-only">{name}</span>;
  return (
    <span className="max-w-full text-center text-[11px] leading-[13px] font-medium [overflow-wrap:anywhere] text-balance">
      {name}
    </span>
  );
}
