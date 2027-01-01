// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/PortDots.tsx — the dots of one side of a block card, on its arc. A dot that
// gets another place glides there; the dots of free ports show on hover (`index.css`).
import type { XYPosition } from "@xyflow/react";

import { cn } from "@/ui/utils";

import type { PortSide, WidgetPort } from "./BlockWidget";
import { DOT_RADIUS } from "./nodeGeometry";

export function PortDots(props: {
  side: PortSide;
  dots: readonly { port: WidgetPort; at: XYPosition; label?: string; detail?: string }[];
}) {
  // Always in the same order: an element that is moved in the page would jump instead of glide.
  const dots = [...props.dots].sort((a, b) => (a.port.name < b.port.name ? -1 : 1));
  return dots.map(({ port, at, label, detail }) => {
    const color = port.accepts === true ? "var(--focus)" : "var(--text-muted)";
    const wired = port.connected === true;
    const tip = label !== undefined && detail !== undefined ? `${label}\n${detail}` : label;
    return (
      <g
        key={port.name}
        data-port-label={label}
        data-port-detail={detail}
        style={{ transform: `translate(${String(at.x)}px, ${String(at.y)}px)` }}
        className="transition-transform duration-(--dur-2) ease-(--ease-out) motion-reduce:transition-none"
      >
        {tip !== undefined && <title>{tip}</title>}
        <circle
          data-port={props.side}
          r={DOT_RADIUS}
          fill={wired ? color : "var(--surface)"}
          stroke={color}
          strokeWidth={wired ? 0 : 1.4}
          className={cn(!wired && port.accepts !== true && "free-dot")}
        />
      </g>
    );
  });
}
