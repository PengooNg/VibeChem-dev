// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/BlockWidget.tsx — the block node drawing at three zoom levels (UI_GUIDE.md §6, §6.1).
//
// Presentational: the canvas node (LibraryNode) puts its connectable handles on the port shapes
// through `portSlot`. Variant by zoom (Quan, 2026-12-05): near = Stripe, middle = Chip pill,
// far = Chip circle. The ring around the glyph shows the run state (UI_GUIDE.md §2.3).
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { Glyph } from "./glyphs/Glyph";
import { GLYPHS } from "./glyphs/glyphs";
import { PORT_SIZE, PortShape, type PortType } from "./PortShape";

/** Node states of DATA_MODEL.md §3 / UI_GUIDE.md §2.3. */
export type RunState = "idle" | "queued" | "running" | "done" | "stale" | "error";
/** Semantic zoom (UI_GUIDE.md §6.1): far = glyph + state · middle = + title · near = + summary, port names, sparkline. */
export type Zoom = "far" | "middle" | "near";
export type PortSide = "in" | "out";

export interface WidgetPort {
  name: string;
  type: PortType;
  /** Required input with no edge. */
  missing?: boolean;
}

export interface BlockWidgetProps {
  glyph: string;
  titleKey: string;
  /** One-line parameter summary, e.g. "w=15 · d=1" (numbers, not prose). */
  summary: string;
  state: RunState;
  /** The block has an edge or holds stored data: an idle block then shows the grey ring. */
  linked?: boolean;
  /** The run sent warnings to verify ("check this result", UI_GUIDE.md §2.3). */
  warning?: boolean;
  selected?: boolean;
  /** Share of parallel tasks done while running, 0–1 (progress arc on the ring). */
  progress?: number;
  /** `fitted = true` block: corner notch (UI_GUIDE.md §6.1 fit marker). */
  fitted?: boolean;
  inputs: readonly WidgetPort[];
  outputs: readonly WidgetPort[];
  /** Mean output spectrum (or metric curve) for the near-zoom sparkline. */
  sparkline?: readonly number[];
  zoom: Zoom;
  /** Drawn over each port shape (the canvas's connection handle). */
  portSlot?: (port: WidgetPort, side: PortSide) => ReactNode;
}

interface Ring {
  color: string;
  dash?: string;
  pulse?: boolean;
}

const GREY: Ring = { color: "text-state-ring" };

/** The ring of each state (UI_GUIDE.md §2.3). No ring is filled. */
const RING: Record<RunState, Ring> = {
  idle: GREY, // only on a linked or warned block
  queued: { ...GREY, pulse: true },
  running: GREY, // the track under the progress arc
  done: GREY, // told apart by the darker module border
  stale: { color: "text-state-error", dash: "3 2.5" },
  error: { color: "text-state-error" },
};

/** Glyph in its class tint inside the state ring; while running, a progress arc on the ring. */
function GlyphMark(props: {
  name: string;
  size: number;
  state: RunState;
  progress?: number;
  ringed: boolean;
}) {
  const { t } = useTranslation();
  const box = props.size + 8;
  const r = box / 2 - 1;
  const len = 2 * Math.PI * r;
  const ring = RING[props.state];
  return (
    <span
      role="img"
      aria-label={t(`state.${props.state}`)}
      title={t(`state.${props.state}`)}
      data-state={props.state}
      className="relative grid shrink-0 place-items-center"
      style={{
        width: box,
        height: box,
        color: `var(--block-${GLYPHS[props.name]?.cls ?? "data"})`,
      }}
    >
      {props.ringed && (
        <svg
          aria-hidden
          className="absolute inset-0 -rotate-90"
          viewBox={`0 0 ${String(box)} ${String(box)}`}
        >
          <circle
            cx={box / 2}
            cy={box / 2}
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeDasharray={ring.dash}
            className={cn(ring.color, ring.pulse === true && "motion-safe:animate-pulse")}
          />
          {props.state === "running" && (
            <circle
              cx={box / 2}
              cy={box / 2}
              r={r}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeDasharray={`${String(len * (props.progress ?? 0))} ${String(len)}`}
              className="text-focus"
            />
          )}
        </svg>
      )}
      <span className="relative">
        <Glyph name={props.name} size={props.size} />
      </span>
    </span>
  );
}

/** Exclamation mark of "check this result", at the node's top right, clear of the fit notch. */
const WARNING_AT: Record<Zoom, string> = {
  far: "-top-1.5 -right-1.5",
  middle: "-top-1.5 right-0.5",
  near: "-top-2.5 -right-2.5",
};

/** Node border of a state (UI_GUIDE.md §2.3). `alarm` takes the whole border, class edge side too. */
interface Border {
  color: string;
  alarm?: "solid" | "dashed";
}

const PLAIN: Border = { color: "var(--border)" };
const BORDER: Record<RunState, Border> = {
  idle: PLAIN,
  queued: PLAIN,
  running: PLAIN,
  done: { color: "var(--state-ring-done)" },
  stale: { color: "var(--state-error)", alarm: "dashed" },
  error: { color: "var(--state-error)", alarm: "solid" },
};

/**
 * Node border and class edge as one shape (UI_GUIDE.md §6.2): a uniform 1 px border that takes the
 * class tint on the left and fades into the state's border colour, and the tint continued inwards
 * as an inset shadow, so both follow the node's corner radius.
 */
function frameStyle(tint: string, { color, alarm }: Border, selected: boolean): CSSProperties {
  const surface = "linear-gradient(var(--surface), var(--surface)) padding-box";
  const fade = `linear-gradient(to right, ${tint} 4px, var(--node-border) 24px) border-box`;
  return {
    "--node-border": color,
    borderWidth: 1,
    borderStyle: alarm ?? "solid",
    borderColor: alarm === undefined ? "transparent" : "var(--node-border)",
    background: alarm === undefined ? `${surface}, ${fade}` : "var(--surface)",
    boxShadow: [`inset 3px 0 0 ${tint}`, ...(selected ? ["0 0 0 2px var(--focus)"] : [])].join(
      ", ",
    ),
  } as CSSProperties;
}

function Sparkline({ values }: { values: readonly number[] }) {
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo || 1;
  const step = 100 / Math.max(values.length - 1, 1);
  const points = values.map(
    (v, i) => `${(i * step).toFixed(1)},${(22 - ((v - lo) / span) * 20).toFixed(1)}`,
  );
  return (
    <svg
      aria-hidden
      className="text-muted-foreground h-6 w-full"
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
    >
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.2}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

type Slot = BlockWidgetProps["portSlot"];

function Port({ port, side, slot }: { port: WidgetPort; side: PortSide; slot: Slot }) {
  return (
    <span title={`${port.name} · ${port.type}`} data-port={side} className="relative flex shrink-0">
      <PortShape type={port.type} missing={port.missing} />
      {slot?.(port, side)}
    </span>
  );
}

/**
 * Port shapes stacked on one side, wholly outside the node (Quan, 2026-12-05): an input's right
 * edge touches the left border, an output's left edge the right border.
 */
function EdgePorts(props: { ports: readonly WidgetPort[]; side: PortSide; slot: Slot }) {
  if (props.ports.length === 0) return null;
  const outside = "calc(100% + 1px)"; // absolute boxes start inside the 1 px border
  const style: CSSProperties = props.side === "in" ? { right: outside } : { left: outside };
  return (
    <div className="absolute inset-y-0 flex flex-col justify-center gap-1.5" style={style}>
      {props.ports.map((p) => (
        <Port key={p.name} port={p} side={props.side} slot={props.slot} />
      ))}
    </div>
  );
}

/** Near zoom: one row per port, its shape just outside the 1 px border and its name inside. */
function PortRows(props: {
  inputs: readonly WidgetPort[];
  outputs: readonly WidgetPort[];
  slot: Slot;
}) {
  const rows = Math.max(props.inputs.length, props.outputs.length);
  const shift = -(PORT_SIZE + 1); // the rows start inside the 1 px border
  const cell = (p: WidgetPort | undefined, side: PortSide) =>
    p === undefined ? (
      <span />
    ) : (
      <span
        className={cn(
          "text-muted-foreground flex min-w-0 items-center gap-2 font-mono text-[11px]",
          side === "out" && "flex-row-reverse",
        )}
        style={side === "in" ? { marginLeft: shift } : { marginRight: shift }}
      >
        <Port port={p} side={side} slot={props.slot} />
        <span className="truncate">{p.name}</span>
      </span>
    );
  return (
    <div className="flex flex-col gap-0.5 pb-1">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-4 items-center justify-between gap-2">
          {cell(props.inputs[i], "in")}
          {cell(props.outputs[i], "out")}
        </div>
      ))}
    </div>
  );
}

export function BlockWidget(props: BlockWidgetProps) {
  const { t } = useTranslation();
  const { glyph, zoom, state } = props;
  const tint = `var(--block-${GLYPHS[glyph]?.cls ?? "data"})`;
  // A warned block looks like a linked one: grey ring and normal border, plus the mark.
  const warned = props.warning === true;
  const border = warned && state === "done" ? PLAIN : BORDER[state];
  const style = frameStyle(tint, border, props.selected === true);
  const mark = (size: number) => (
    <GlyphMark
      name={glyph}
      size={size}
      state={state}
      progress={props.progress}
      ringed={state !== "idle" || props.linked === true || warned}
    />
  );
  const warningMark = warned && (
    <span
      role="img"
      aria-label={t("canvas.check_result")}
      title={t("canvas.check_result")}
      className={cn(
        "bg-state-stale text-surface absolute grid size-3.5 place-items-center rounded-full text-[10px] leading-none font-bold",
        WARNING_AT[zoom],
      )}
    >
      !
    </span>
  );
  const fitMark = (place: string) =>
    props.fitted === true && (
      <span
        role="img"
        aria-label={t("canvas.fitted")}
        title={t("canvas.fitted")}
        className={cn(
          "border-t-muted-foreground absolute border-t-[7px] border-l-[7px] border-l-transparent",
          place,
        )}
      />
    );

  if (zoom !== "near") {
    // Chip: middle = pill with the title, far = 56 px circle.
    const edges = (
      <>
        <EdgePorts ports={props.inputs} side="in" slot={props.portSlot} />
        <EdgePorts ports={props.outputs} side="out" slot={props.portSlot} />
      </>
    );
    if (zoom === "far") {
      return (
        <div
          data-testid="block-widget"
          className="relative grid size-14 place-items-center rounded-full"
          style={style}
        >
          {mark(28)}
          {fitMark("top-2 right-2")}
          {warningMark}
          {edges}
        </div>
      );
    }
    return (
      <div data-testid="block-widget" className="relative w-44 rounded-full" style={style}>
        <div className="flex items-center gap-1.5 py-1 pr-6 pl-2">
          {mark(18)}
          <span className="block min-w-0 truncate text-[13px] font-semibold">
            {t(props.titleKey)}
          </span>
        </div>
        {fitMark("top-1 right-4")}
        {warningMark}
        {edges}
      </div>
    );
  }

  // Stripe (near): the UI_GUIDE.md §6 anatomy — class stripe · glyph in the state ring · title ·
  // summary · named ports.
  return (
    <div data-testid="block-widget" className="relative w-44 rounded-lg" style={style}>
      <div className="flex items-center gap-2 py-2 pr-4 pl-4">
        {mark(20)}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">{t(props.titleKey)}</span>
          <span className="text-muted-foreground block truncate font-mono text-xs">
            {props.summary}
          </span>
        </span>
      </div>
      {fitMark("top-1 right-1")}
      {warningMark}
      <PortRows inputs={props.inputs} outputs={props.outputs} slot={props.portSlot} />
      {props.sparkline !== undefined && props.sparkline.length > 1 && (
        <div className="px-3 pb-2">
          <Sparkline values={props.sparkline} />
        </div>
      )}
    </div>
  );
}
