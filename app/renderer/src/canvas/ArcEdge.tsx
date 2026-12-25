// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/ArcEdge.tsx — a wire (plan_phase7.md §6.4): one solid 1.6 px line in one
// colour. Colours, hover and selection come from `index.css`; the click area is wider than the line
// and leaves out both ends, where the dots start new wires. While the pointer rests on a wire, and
// only then, a small label says what it carries.
import { type Edge, type EdgeProps, useStore, ViewportPortal } from "@xyflow/react";
import { useState } from "react";

import { wireHitPath, wirePath } from "./nodeGeometry";

/** Width of the click area on screen, px: a wire is as easy to hit in a small overview. */
const HIT_WIDTH = 14;
/** Clear space between the pointer's wire and its label, screen px. */
const LABEL_GAP = 10;

export interface WireData extends Record<string, unknown> {
  /** What the wires between the two blocks carry, one line each. */
  channels?: readonly string[];
  /** How far this wire's ends stand from the handles, canvas px: several share one end of a group. */
  fan?: readonly [source: number, target: number];
}

/** Never takes the pointer; the wire's accessible name says the same. */
function WireLabel({ x, y, lines }: { x: number; y: number; lines: readonly string[] }) {
  const zoom = useStore((s) => s.transform[2]);
  return (
    <ViewportPortal>
      <div
        aria-hidden
        data-testid="wire-label"
        className="bg-surface text-foreground shadow-float pointer-events-none absolute top-0 left-0 w-max max-w-80 origin-top-left rounded-lg border px-2.5 py-1 text-xs"
        style={{
          // Of one size at every zoom, centred above the middle of the wire.
          transform: `translate(${String(x)}px, ${String(y)}px) scale(${String(1 / zoom)}) translate(-50%, calc(-100% - ${String(LABEL_GAP)}px))`,
          zIndex: 1001, // React Flow raises a selected block to 1000
        }}
      >
        {lines.map((line) => (
          <p key={line} className="truncate">
            {line}
          </p>
        ))}
      </div>
    </ViewportPortal>
  );
}

export function ArcEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
}: EdgeProps<Edge<WireData>>) {
  const [hovered, setHovered] = useState(false);
  // Whole px, so that few steps of a zoom draw the wires again.
  const hitWidth = useStore((s) => Math.max(HIT_WIDTH, Math.round(HIT_WIDTH / s.transform[2])));
  const [fromY, toY] = [sourceY + (data?.fan?.[0] ?? 0), targetY + (data?.fan?.[1] ?? 0)];
  const ends = [sourceX, fromY, targetX, toY] as const;
  const lines = data?.channels ?? [];
  return (
    <>
      <path id={id} d={wirePath(...ends)} fill="none" className="react-flow__edge-path" />
      <path
        d={wireHitPath(...ends)}
        fill="none"
        stroke="transparent"
        strokeWidth={hitWidth}
        className="react-flow__edge-interaction"
        onMouseEnter={() => {
          setHovered(true);
        }}
        onMouseLeave={() => {
          setHovered(false);
        }}
      />
      {hovered && lines.length > 0 && (
        <WireLabel x={(sourceX + targetX) / 2} y={(fromY + toY) / 2} lines={lines} />
      )}
    </>
  );
}
