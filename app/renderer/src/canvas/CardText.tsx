// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CardText.tsx — the name of a block under its glyph, and what the zoom of the
// canvas leaves out or adds (`cardLook.ts`). Used by the plain card and by the one with pills.
import type { ReactNode } from "react";

import type { Zoom } from "./cardLook";

export function CardText(props: { name: string; zoom: Zoom; summary?: ReactNode }) {
  const { name, zoom, summary } = props;
  if (zoom === "far") return <span className="sr-only">{name}</span>;
  if (zoom === "middle" || summary === undefined || summary === "") {
    return (
      <span className="line-clamp-2 max-w-full text-center text-[11px] leading-3 font-medium break-words">
        {name}
      </span>
    );
  }
  return (
    <>
      <span className="max-w-full truncate text-[11px] leading-3 font-medium">{name}</span>
      <span
        data-testid="node-summary"
        className="text-muted-foreground max-w-full truncate text-[10px] leading-3 tabular-nums empty:hidden"
      >
        {summary}
      </span>
    </>
  );
}
