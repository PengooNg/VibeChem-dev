// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/ArcEdge.tsx — a wire (plan_phase7.md §6.4): one solid 1.6 px line in one
// colour. Colours, hover and selection come from `index.css`; the click area is wider than the line
// and leaves out both ends, where the dots start new wires. While the pointer rests on a wire, or it
// has the focus or is the one selected, a small label says what it carries; a click on that opens
// "Edit links".
import { type Edge, type EdgeProps, useStore, ViewportPortal } from "@xyflow/react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { wireHitPath, wirePath } from "./nodeGeometry";

/** Width of the click area on screen, px: a wire is as easy to hit in a small overview. */
const HIT_WIDTH = 14;
/** Clear space between the pointer's wire and its label, screen px. */
const LABEL_GAP = 10;
/** Time to move the pointer from the wire over that space to the label, ms. */
const LEAVE_MS = 200;

export interface WireData extends Record<string, unknown> {
  /** What the wires between the two blocks carry, one line each. */
  channels?: readonly string[];
  /** Optional node-specific scientific requirement details shown beneath the channels. */
  channelDetails?: readonly string[];
  /** How far this wire's ends stand from the handles, canvas px: several share one end of a group. */
  fan?: readonly [source: number, target: number];
  /** Open "Edit links" for the wire; without it the label only says something. */
  onEdit?: (edgeId: string) => void;
}

/** The wire's accessible name says the same, and Enter on the wire does the same. */
function WireLabel(props: {
  x: number;
  y: number;
  lines: readonly string[];
  details: readonly string[];
  onHover: (over: boolean) => void;
  onPress: (() => void) | undefined;
}) {
  const { x, y, lines, details, onPress } = props;
  const { t } = useTranslation();
  const zoom = useStore((s) => s.transform[2]);
  return (
    <ViewportPortal>
      <button
        type="button"
        tabIndex={-1}
        disabled={onPress === undefined}
        data-testid="wire-label"
        title={
          onPress === undefined ? undefined : t("menu.edit_links", { defaultValue: "Edit links…" })
        }
        onMouseEnter={() => {
          props.onHover(true);
        }}
        onMouseLeave={() => {
          props.onHover(false);
        }}
        onClick={onPress}
        className={cn(
          "nodrag nopan bg-surface text-foreground shadow-float absolute top-0 left-0 w-max max-w-80 origin-top-left rounded-lg border px-2.5 py-1 text-left text-xs",
          onPress === undefined
            ? "pointer-events-none"
            : "hover:bg-hover pointer-events-auto cursor-pointer",
        )}
        style={{
          // Of one size at every zoom, centred above the middle of the wire.
          transform: `translate(${String(x)}px, ${String(y)}px) scale(${String(1 / zoom)}) translate(-50%, calc(-100% - ${String(LABEL_GAP)}px))`,
          zIndex: 1001, // React Flow raises a selected block to 1000
        }}
      >
        {lines.map((line) => (
          <span key={line} className="block truncate">
            {line}
          </span>
        ))}
        {details.map((detail) => (
          <span
            key={detail}
            data-testid="wire-detail"
            className="text-muted-foreground mt-0.5 block text-[11px] leading-snug whitespace-normal"
          >
            {detail}
          </span>
        ))}
      </button>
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
  selected,
}: EdgeProps<Edge<WireData>>) {
  const [hovered, setHovered] = useState(false);
  const leaving = useRef<number | undefined>(undefined);
  const onEdit = data?.onEdit;
  const hover = (over: boolean) => {
    window.clearTimeout(leaving.current);
    if (over || onEdit === undefined) setHovered(over);
    else {
      leaving.current = window.setTimeout(() => {
        setHovered(false);
      }, LEAVE_MS);
    }
  };
  // React Flow gives the focus to the element round this one.
  const line = useRef<SVGPathElement>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const wire = line.current?.closest(".react-flow__edge");
    const onFocus = () => {
      setFocused(true);
    };
    const onBlur = () => {
      setFocused(false);
    };
    wire?.addEventListener("focus", onFocus);
    wire?.addEventListener("blur", onBlur);
    return () => {
      window.clearTimeout(leaving.current);
      wire?.removeEventListener("focus", onFocus);
      wire?.removeEventListener("blur", onBlur);
    };
  }, []);
  // A selection box takes many wires at once: their labels would cover the canvas.
  const isTheOne = useStore(
    (s) => selected === true && s.edges.filter((e) => e.selected === true).length === 1,
  );
  // Whole px, so that few steps of a zoom draw the wires again.
  const hitWidth = useStore((s) => Math.max(HIT_WIDTH, Math.round(HIT_WIDTH / s.transform[2])));
  const [fromY, toY] = [sourceY + (data?.fan?.[0] ?? 0), targetY + (data?.fan?.[1] ?? 0)];
  const ends = [sourceX, fromY, targetX, toY] as const;
  const lines = data?.channels ?? [];
  const details = data?.channelDetails ?? [];
  return (
    <>
      <path
        ref={line}
        id={id}
        d={wirePath(...ends)}
        fill="none"
        className="react-flow__edge-path"
      />
      <path
        d={wireHitPath(...ends)}
        fill="none"
        stroke="transparent"
        strokeWidth={hitWidth}
        className="react-flow__edge-interaction"
        onMouseEnter={() => {
          hover(true);
        }}
        onMouseLeave={() => {
          hover(false);
        }}
      />
      {(hovered || focused || isTheOne) && lines.length > 0 && (
        <WireLabel
          x={(sourceX + targetX) / 2}
          y={(fromY + toY) / 2}
          lines={lines}
          details={details}
          onHover={hover}
          onPress={
            onEdit === undefined
              ? undefined
              : () => {
                  onEdit(id);
                }
          }
        />
      )}
    </>
  );
}
