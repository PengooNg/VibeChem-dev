// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/BlockWidget.tsx — the block card (plan_phase7.md §6.2, §6.4; UI_GUIDE.md §1.3).
//
// Presentational: a 112 × 58 px card with the glyph and the title, one arc on each side that has
// ports, a dot on it per wired port, and one of four states: the running outline, or one corner
// badge (Locked, Wait for Run, Warning). A finished block has no mark, one that never ran a paler
// glyph. The canvas node (LibraryNode) puts its React Flow handles on the ports through `portSlot`.
// The size never changes with the zoom, so wires stay where they are; what the card says does.
import * as Tooltip from "@radix-ui/react-tooltip";
import type { XYPosition } from "@xyflow/react";
import type { TFunction } from "i18next";
import { Lock, Play, Square, TriangleAlert } from "lucide-react";
import { type ComponentProps, Fragment, type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { DIM, glyphSize, PALE, type Zoom } from "./cardLook";
import { CardText } from "./CardText";
import { portHoverDetail, portLabel } from "./connection";
import { Glyph } from "./glyphs/Glyph";
import { GLYPHS } from "./glyphs/glyphs";
import {
  arcPath,
  arcPoint,
  type ArcSide,
  CARD_HEIGHT,
  CARD_WIDTH,
  hitZones,
  outlinePath,
  portSlots,
  type Rect,
} from "./nodeGeometry";
import { PortDots } from "./PortDots";
import type { PortType } from "./PortShape";
import { truncateMiddle } from "./truncateMiddle";

/** Long dataset filenames with extensions are shortened in the middle; plain block titles stay whole. */
const CARD_NAME_MAX = 38;

/** Node states of DATA_MODEL.md §3. */
export type RunState = "idle" | "queued" | "running" | "done" | "stale" | "error";
export type PortSide = "in" | "out";

export interface WidgetPort {
  name: string;
  type: PortType;
  /** Required input with no edge. */
  missing?: boolean;
  /** A wire ends here: the dot shows. Wired ports are drawn in the order given, top to bottom. */
  connected?: boolean;
  /** While a wire is being drawn: may it end here? */
  accepts?: boolean;
}

/** Where a port sits, in card px. */
export interface PortPlace extends XYPosition {
  /** The area that starts or takes a wire; `null` while another port takes this one's share. */
  hit: Rect | null;
}

export interface RingRunControl {
  action: "run" | "stop";
  label: string;
  onTrigger: () => void;
}

export interface BlockWidgetProps {
  /** Block id for semantic port labels and hover details (defaults to `glyph`). */
  blockId?: string;
  glyph: string;
  titleKey: string;
  /** Custom name from Block → Rename block, shown on the card instead of the block's name. */
  label?: string;
  /** i18n key of the short name shown on the card; absent or unknown uses titleKey. */
  shortTitleKey?: string;
  state: RunState;
  /** Auto-runs only dim the glyph; manual runs draw the outline. */
  lane?: "manual" | "auto";
  /** Share of parallel tasks done while running, 0–1; without it the outline sweeps. */
  progress?: number;
  /** The block holds a result, or its data; by default every state but `idle` does (F-08). */
  hasResult?: boolean;
  /** A locked block upstream holds this one up: the text that says which. */
  waitingFor?: string;
  /** Why the block cannot run and what to do, one text per reason. */
  locked?: readonly string[];
  /** The block waits for Run: its badge runs it. */
  wait?: Pick<RingRunControl, "label" | "onTrigger">;
  /** The run or the check sent warnings to verify; texts say which. */
  warning?: boolean | readonly string[];
  selected?: boolean;
  /** Learns from training rows: said in the card's tooltip. */
  fitted?: boolean;
  inputs: readonly WidgetPort[];
  outputs: readonly WidgetPort[];
  /** Canvas scale the card is drawn at: grab zones and the badge grow as it shrinks. */
  scale?: number;
  /** How much the card shows (`cardLook.ts`). */
  zoom?: Zoom;
  /** One line under the name, shown when zoomed in. */
  summary?: ReactNode;
  /** Drawn at each port (the canvas's connection handle). */
  portSlot?: (port: WidgetPort, side: PortSide, place: PortPlace) => ReactNode;
  /** Run or Stop on the glyph (TASKS.md T4.09b; a >3 px press drags the node). */
  runControl?: RingRunControl;
  /** Not drawn since the Phase 7 card; the dev contact sheet still passes it. */
  sparkline?: readonly number[];
}

const DRAG_THRESHOLD_PX = 3;
const TIP_DELAY_MS = 400;
/** Canvas scale of a contact sheet zoom level. */
const LEVEL_SCALE: Record<Zoom, number> = { near: 1, middle: 0.75, far: 0.5 };

/** A button on a draggable node: a press that moved more than 3 px was a drag, not a click. */
function PressButton({ onPress, ...rest }: ComponentProps<"button"> & { onPress: () => void }) {
  const pressRef = useRef<XYPosition | null>(null);
  return (
    <button
      type="button"
      {...rest}
      onPointerDown={(event) => {
        pressRef.current = { x: event.clientX, y: event.clientY };
        rest.onPointerDown?.(event);
      }}
      onClick={(event) => {
        rest.onClick?.(event);
        const down = pressRef.current;
        pressRef.current = null;
        if (
          event.detail > 1 ||
          (down !== null &&
            Math.hypot(event.clientX - down.x, event.clientY - down.y) > DRAG_THRESHOLD_PX)
        ) {
          return;
        }
        event.stopPropagation();
        onPress();
      }}
    />
  );
}

/** The glyph in its class colour; hovering it turns it into Run or Stop (§6.5). */
function GlyphMark(props: {
  name: string;
  state: RunState;
  opacity: number;
  size: number;
  waitingFor?: string;
  runControl?: RingRunControl;
  t: TFunction;
}) {
  const { state, runControl, t } = props;
  return (
    <span
      data-state={state}
      className="group/glyph relative -my-1 grid size-8 shrink-0 place-items-center"
      style={{ color: `var(--block-${GLYPHS[props.name]?.cls ?? "data"})` }}
    >
      {/* The state's name; the Run control is a sibling, never inside an img (R107 (c)). */}
      <span
        role="img"
        aria-label={props.waitingFor ?? t(`state.${state}`)}
        className="absolute inset-0"
      />
      <span
        data-testid="node-glyph"
        className={cn(
          "transition-opacity duration-(--dur-3) ease-(--ease-out) motion-reduce:transition-none",
          runControl !== undefined &&
            "group-hover/glyph:invisible group-has-[:focus-visible]/glyph:invisible",
        )}
        style={{ opacity: props.opacity }}
      >
        <Glyph name={props.name} size={props.size} />
      </span>
      {runControl !== undefined && (
        <PressButton
          data-testid="ring-run-control"
          aria-label={runControl.label}
          title={runControl.label}
          onPress={runControl.onTrigger}
          className="text-foreground focus-visible:outline-focus absolute inset-0 grid cursor-pointer place-items-center rounded-full opacity-0 transition-opacity duration-(--dur-1) group-hover/glyph:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 motion-reduce:transition-none"
        >
          {runControl.action === "stop" ? (
            <Square aria-hidden size={16} strokeWidth={2} />
          ) : (
            <Play aria-hidden size={18} strokeWidth={2} className="translate-x-px" />
          )}
        </PressButton>
      )}
    </span>
  );
}

const BADGES = {
  locked: {
    Icon: Lock,
    look: "border-state-error text-state-error",
    bold: "border-state-error bg-state-error text-surface",
  },
  wait: {
    Icon: Play,
    look: "border-focus text-focus",
    bold: "border-focus bg-focus text-surface",
  },
  warning: {
    Icon: TriangleAlert,
    look: "border-state-warning text-state-warning",
    bold: "border-state-warning bg-state-warning text-surface",
  },
} as const;

/** The 20 px badge on the card's upper right corner; its tooltip says why and what to do. */
function CornerBadge(props: {
  kind: keyof typeof BADGES;
  lines: readonly string[];
  scale: number;
  /** Filled, for a card drawn too small to read. */
  bold: boolean;
  /** A wire is being drawn: let it drop on the card underneath. */
  passive: boolean;
  onPress?: () => void;
}) {
  const { Icon, look, bold } = BADGES[props.kind];
  const shared = {
    "data-badge": props.kind,
    "aria-label": props.lines.join(" "),
    style: { transform: `scale(${String(Math.max(1, 1 / Math.sqrt(props.scale)))})` },
    className: cn(
      "bg-surface focus-visible:outline-focus absolute -top-2 -right-2 grid size-5 place-items-center rounded-full border-[1.5px] after:absolute after:top-1/2 after:left-1/2 after:size-8 after:-translate-x-1/2 after:-translate-y-1/2 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2",
      props.bold ? bold : look,
      props.onPress === undefined ? "cursor-help" : "cursor-pointer",
      props.passive && "pointer-events-none",
    ),
    children: (
      <Icon
        aria-hidden
        size={11}
        strokeWidth={2.25}
        className={props.kind === "wait" ? "translate-x-px" : undefined}
      />
    ),
  };
  return (
    <Tooltip.Provider delayDuration={TIP_DELAY_MS}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          {props.onPress === undefined ? (
            <button type="button" {...shared} />
          ) : (
            <PressButton {...shared} onPress={props.onPress} />
          )}
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            sideOffset={8}
            collisionPadding={8}
            className="bg-surface text-foreground shadow-float z-(--z-tooltip) max-w-[280px] rounded-lg border px-3 py-2 text-xs break-words"
          >
            {props.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

/** A manual run: the outline fills clockwise from 12 o'clock; queued shows only its pale track. */
function RunOutline({ running, progress }: { running: boolean; progress?: number }) {
  const line = { d: outlinePath(), fill: "none", strokeWidth: 3, pathLength: 100 };
  return (
    <g data-run-outline>
      <path {...line} stroke="var(--state-ring)" opacity={0.5} />
      {running && (
        <path
          {...line}
          data-run-progress
          stroke="var(--focus)"
          {...(progress === undefined
            ? { strokeDasharray: "25 75", className: "run-sweep" }
            : {
                strokeDasharray: "100 100",
                strokeDashoffset: 100 * (1 - Math.min(1, Math.max(0, progress))),
                className: "run-fill",
              })}
        />
      )}
    </g>
  );
}

const ARC_LOOK = {
  free: { strokeWidth: 1.4, strokeDasharray: "4 5", opacity: 0.6, stroke: "var(--text-muted)" },
  connected: { strokeWidth: 2, opacity: 1, stroke: "var(--text-muted)" },
  target: { strokeWidth: 3.2, opacity: 1, stroke: "var(--focus)" },
  refused: { strokeWidth: 1.4, strokeDasharray: "4 5", opacity: 0.25, stroke: "var(--text-muted)" },
} as const;

function arcState(ports: readonly WidgetPort[]): keyof typeof ARC_LOOK {
  if (ports.some((p) => p.accepts === true)) return "target";
  if (ports.some((p) => p.accepts === false)) return "refused";
  return ports.some((p) => p.connected === true) ? "connected" : "free";
}

interface PlacedPort {
  port: WidgetPort;
  place: PortPlace;
}

/**
 * The ports of a side on its arc, wired ones centred. They share the arc as grab zones; while a
 * wire is being drawn only the ports it may end on do, and a single one takes the card too.
 */
function placePorts(
  ports: readonly WidgetPort[],
  side: ArcSide,
  scale: number,
  onlyMatch: boolean,
): PlacedPort[] {
  const wired = ports.filter((p) => p.connected === true);
  const free = ports.filter((p) => p.connected !== true);
  const slots = portSlots(wired.length, free.length);
  const spots = [...wired, ...free].map((port, i) => ({
    port,
    at: arcPoint(side, slots[i] ?? 0.5),
  }));
  const wiring = ports.some((p) => p.accepts === true);
  const open = spots.filter(({ port }) => !wiring || port.accepts === true);
  const zones = hitZones(
    side,
    open.map(({ at }) => at.y),
    scale,
  );
  return spots.map((spot) => {
    const zone = zones[open.indexOf(spot)];
    if (zone === undefined) return { port: spot.port, place: { ...spot.at, hit: null } };
    const right = onlyMatch && side === "left" ? CARD_WIDTH : zone.left + zone.width;
    const left = onlyMatch && side === "right" ? 0 : zone.left;
    return { port: spot.port, place: { ...spot.at, hit: { ...zone, left, width: right - left } } };
  });
}

/** The arc of a side and its dots; the dots of free ports show on hover (`index.css`). */
function Arc({
  side,
  placed,
  blockId,
  t,
}: {
  side: ArcSide;
  placed: readonly PlacedPort[];
  blockId: string;
  t: TFunction;
}) {
  if (placed.length === 0) return null;
  const state = arcState(placed.map((p) => p.port));
  const siblings = placed.map(({ port }) => ({ port_id: port.name, port_type: port.type }));
  return (
    <>
      <path
        data-arc={side}
        data-arc-state={state}
        d={arcPath(side)}
        fill="none"
        className="card-arc"
        {...ARC_LOOK[state]}
      />
      <PortDots
        side={side === "left" ? "in" : "out"}
        dots={placed.map(({ port, place }, i) => {
          const named = siblings[i] ?? { port_id: port.name, port_type: port.type };
          return {
            port,
            at: place,
            label: portLabel(named, siblings, t, blockId),
            detail: portHoverDetail(named, blockId, t),
          };
        })}
      />
    </>
  );
}

export function BlockWidget(props: BlockWidgetProps) {
  const { t, i18n } = useTranslation();
  const { state, waitingFor, lane = "manual", zoom = "middle" } = props;
  const scale = props.scale ?? (props.zoom === undefined ? 1 : LEVEL_SCALE[props.zoom]);
  const selected = props.selected === true;
  const busy = state === "running" || state === "queued";
  const ports = [...props.inputs, ...props.outputs];
  const onlyMatch = ports.filter((p) => p.accepts === true).length === 1;
  const left = placePorts(props.inputs, "left", scale, onlyMatch);
  const right = placePorts(props.outputs, "right", scale, onlyMatch);

  const dim = waitingFor !== undefined || (busy && lane === "auto");
  const opacity = dim ? DIM : (props.hasResult ?? state !== "idle") ? 1 : PALE;
  const title = t(props.titleKey);
  const shortTitle =
    props.shortTitleKey !== undefined && i18n.exists(props.shortTitleKey)
      ? t(props.shortTitleKey)
      : undefined;
  const displayTitle = props.label ?? shortTitle ?? title;
  const shown = truncateMiddle(displayTitle, CARD_NAME_MAX);
  // Not what the card says already.
  const notes = [
    ...[title, props.label].filter((name) => zoom === "far" || name !== shown),
    waitingFor,
    props.fitted === true ? t("canvas.fitted") : undefined,
  ];

  // One badge at most: Locked, else Wait for Run, else Warning; none while running (§6.4).
  const locked = props.locked ?? (state === "error" ? [t("state.error")] : []);
  const warnings = Array.isArray(props.warning) ? (props.warning as readonly string[]) : [];
  const warned = props.warning === true || warnings.length > 0;
  const badge = busy
    ? null
    : locked.length > 0
      ? { kind: "locked" as const, lines: locked }
      : props.wait !== undefined
        ? { kind: "wait" as const, lines: [props.wait.label], onPress: props.wait.onTrigger }
        : warned
          ? { kind: "warning" as const, lines: [t("canvas.check_result"), ...warnings] }
          : null;

  const blockId = props.blockId ?? props.glyph;
  const hasSummary = zoom !== "far" && props.summary !== undefined && props.summary !== "";

  const slot = (side: PortSide) =>
    (side === "in" ? left : right).map(({ port, place }) => (
      <Fragment key={port.name}>{props.portSlot?.(port, side, place)}</Fragment>
    ));
  return (
    <div
      data-testid="block-widget"
      title={notes.filter((note) => note !== undefined).join("\n") || undefined}
      className="block-card group/card relative"
      style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}
    >
      <div className="bg-surface absolute inset-0 flex flex-col items-center justify-center gap-0.5 rounded-[15px] px-2 py-1">
        <GlyphMark
          name={props.glyph}
          state={state}
          opacity={opacity}
          size={glyphSize(zoom)}
          waitingFor={waitingFor}
          runControl={props.runControl}
          t={t}
        />
        <CardText name={shown} zoom={zoom} />
      </div>
      <svg
        aria-hidden
        width={CARD_WIDTH}
        height={CARD_HEIGHT}
        className="pointer-events-none absolute inset-0 overflow-visible"
      >
        <path
          data-card-border
          d={outlinePath()}
          fill="none"
          strokeWidth={selected ? 2 : 1.2}
          className={cn(
            "transition-[stroke] duration-(--dur-1) motion-reduce:transition-none",
            selected
              ? "stroke-node-border-selected"
              : "stroke-node-border group-hover/card:stroke-muted-foreground",
          )}
        />
        {busy && lane === "manual" && (
          <RunOutline running={state === "running"} progress={props.progress} />
        )}
        <Arc side="left" placed={left} blockId={blockId} t={t} />
        <Arc side="right" placed={right} blockId={blockId} t={t} />
      </svg>
      {slot("in")}
      {slot("out")}
      {badge !== null && (
        <CornerBadge
          {...badge}
          scale={scale}
          bold={zoom === "far"}
          passive={ports.some((p) => p.accepts !== undefined)}
        />
      )}
      {hasSummary && (
        <span
          data-testid="node-summary"
          data-summary-position="below"
          className="text-muted-foreground pointer-events-none absolute top-full left-1/2 mt-1.5 -translate-x-1/2 text-[10.5px] leading-tight whitespace-nowrap tabular-nums empty:hidden"
        >
          {props.summary}
        </span>
      )}
    </div>
  );
}
