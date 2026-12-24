// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/ArcEdge.tsx — a wire (plan_phase7.md §6.4): one solid 1.6 px line in one
// colour. Colours, hover and selection come from `index.css`; the click area is wider than the line
// and leaves out both ends, where the dots start new wires.
import type { EdgeProps } from "@xyflow/react";

import { wireHitPath, wirePath } from "./nodeGeometry";

const HIT_WIDTH = 14;

export function ArcEdge({ id, sourceX, sourceY, targetX, targetY }: EdgeProps) {
  const ends = [sourceX, sourceY, targetX, targetY] as const;
  return (
    <>
      <path id={id} d={wirePath(...ends)} fill="none" className="react-flow__edge-path" />
      <path
        d={wireHitPath(...ends)}
        fill="none"
        stroke="transparent"
        strokeWidth={HIT_WIDTH}
        className="react-flow__edge-interaction"
      />
    </>
  );
}
