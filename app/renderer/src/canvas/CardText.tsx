// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CardText.tsx — the full name of a block under its glyph, at every zoom. It
// wraps inside the card; only a name the user gave can be too long for three lines. The settings are
// outside the card (`BlockWidget`, `PillNodeShell`).
export function CardText({ name }: { name: string }) {
  return (
    <span className="line-clamp-3 max-w-full text-center text-xs leading-[15px] font-medium [overflow-wrap:anywhere] text-balance">
      {name}
    </span>
  );
}
