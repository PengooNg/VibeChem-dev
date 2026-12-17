// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/BlockWidget.tsx — the block node drawing at three zoom levels (UI_GUIDE.md §6, §6.1).
//
// Presentational: the canvas node (LibraryNode) puts its connectable handles on the port shapes
// through `portSlot`. Variant by zoom (Quan, 2026-12-05): near = Stripe, middle = Chip pill,
// far = Chip circle. A+B (Quan, 2026-12-06): no class edge (class = glyph tint), the ring around the
// symbol shows the run state (UI_GUIDE.md §2.3), ports sit half inside the node and shrink by the
// square root of the canvas zoom (§6.2).
import { Play, Square, TriangleAlert } from "lucide-react";
import { type CSSProperties, type ReactNode, useRef } from "react";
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

export interface RingRunControl {
  action: "run" | "stop";
  label: string;
  onTrigger: () => void;
}

export interface BlockWidgetProps {
  glyph: string;
  titleKey: string;
  /** One-line parameter summary, e.g. "w=15 · d=1" (numbers, not prose). */
  summary: string;
  state: RunState;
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
  /** Accessible name of the peek sparkline (`canvas.peek.*`); absent keeps it decorative. */
  sparklineLabel?: string;
  zoom: Zoom;
  /** Canvas scale the node is drawn at (ports scale by 1/√scale); defaults to the level's own (1 / 0.75 / 0.5). */
  scale?: number;
  /** Drawn over each port shape (the canvas's connection handle). */
  portSlot?: (port: WidgetPort, side: PortSide) => ReactNode;
  /** Run/Stop control on the state ring (TASKS.md T4.09b; >3 px press drags the node). */
  runControl?: RingRunControl;
}

/** Symbol size per zoom level; the ring box is 12 px larger (UI_GUIDE.md §6). */
const SYMBOL: Record<Zoom, number> = { near: 24, middle: 20, far: 30 };
/** Canvas scale a zoom level is drawn at when the caller gives none (UI_GUIDE.md §6.1). */
const LEVEL_SCALE: Record<Zoom, number> = { near: 1, middle: 0.75, far: 0.5 };

/** Dash pattern of the ring by state (§2.3): `stale` = ready to run, gap at 12 o'clock; queued = dashes. */
function ringDash(state: RunState, len: number): CSSProperties | undefined {
  if (state === "stale") {
    const gap = len * 0.2;
    return { strokeDasharray: `${String(len - gap)} ${String(gap)}`, strokeDashoffset: -gap / 2 };
  }
  if (state === "queued") return { strokeDasharray: `${String(len / 16)} ${String(len / 16)}` };
  return undefined;
}

/**
 * Symbol in the state ring (UI_GUIDE.md §2.3). One grey (`--state-ring`) for idle, ready, queued, the
 * running track and done; running adds a `--primary` progress arc; error replaces the ring with one
 * thin red blocked sign over the softened symbol. The ring is drawn on every block.
 */
const DRAG_THRESHOLD_PX = 3;

function GlyphMark(props: {
  name: string;
  size: number;
  state: RunState;
  progress?: number;
  runControl?: RingRunControl;
}) {
  const { t } = useTranslation();
  const { state, runControl } = props;
  const pressRef = useRef<{ x: number; y: number } | null>(null);
  const box = props.size + 12;
  const r = box / 2 - 1;
  const len = 2 * Math.PI * r;
  return (
    <span
      title={runControl === undefined ? t(`state.${state}`) : undefined}
      data-state={state}
      className="group/ring relative grid shrink-0 place-items-center"
      style={{
        width: box,
        height: box,
        color: `var(--block-${GLYPHS[props.name]?.cls ?? "data"})`,
      }}
    >
      {/* The state's name; the Run control is a sibling, never inside an img (R107 (c)). */}
      <span role="img" aria-label={t(`state.${state}`)} className="absolute inset-0" />
      {state !== "error" && (
        <svg
          aria-hidden
          className={cn("absolute inset-0 -rotate-90", state === "queued" && "ring-spin")}
          viewBox={`0 0 ${String(box)} ${String(box)}`}
        >
          <circle
            cx={box / 2}
            cy={box / 2}
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            className="text-state-ring"
            style={ringDash(state, len)}
          />
          {state === "running" && (
            <circle
              cx={box / 2}
              cy={box / 2}
              r={r}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={`${String(len * (props.progress ?? 0))} ${String(len)}`}
              className="text-primary"
            />
          )}
        </svg>
      )}
      <span
        className="relative"
        style={state === "error" ? { filter: "blur(0.6px)", opacity: 0.7 } : undefined}
      >
        <Glyph name={props.name} size={props.size} />
      </span>
      {state === "error" && (
        <svg
          aria-hidden
          className="absolute"
          width={box}
          height={box}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={0.875}
          strokeLinecap="round"
        >
          <circle cx={12} cy={12} r={10.5} className="text-state-error" />
          <path d="M4.58 19.42 19.42 4.58" className="text-state-error" />
        </svg>
      )}
      {runControl !== undefined && (
        <button
          type="button"
          data-testid="ring-run-control"
          aria-label={runControl.label}
          title={runControl.label}
          onPointerDown={(event) => {
            pressRef.current = { x: event.clientX, y: event.clientY };
          }}
          onClick={(event) => {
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
            runControl.onTrigger();
          }}
          className="bg-surface/90 text-foreground focus-visible:outline-focus absolute inset-0 grid min-h-8 min-w-8 cursor-default place-items-center rounded-full opacity-0 transition-opacity duration-(--dur-1) group-hover/ring:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none"
        >
          {runControl.action === "stop" ? (
            <Square aria-hidden size={13} strokeWidth={2} />
          ) : (
            <Play aria-hidden size={14} strokeWidth={2} className="translate-x-px" />
          )}
        </button>
      )}
    </span>
  );
}

/** Node border colour of a state (UI_GUIDE.md §2.3); selected = darker, one pixel bolder, same hue. */
function borderColor(state: RunState, selected: boolean, warned: boolean): string {
  if (state === "error") return "var(--state-error)";
  if (selected) return "var(--node-border-selected)";
  // "Check this result" looks like done: the mark carries the warning, never a red border.
  return state === "done" || (warned && state === "idle")
    ? "var(--node-border-done)"
    : "var(--node-border)";
}

function frameStyle(color: string, selected: boolean, bordered = true): CSSProperties {
  return {
    background: "var(--surface)",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: bordered ? color : "transparent",
    // A 0-blur ring is a second pixel of border without layout shift (not elevation, C4).
    boxShadow: selected && bordered ? `0 0 0 1px ${color}` : undefined,
  };
}

function Sparkline({ values, label }: { values: readonly number[]; label?: string }) {
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo || 1;
  const step = 100 / Math.max(values.length - 1, 1);
  const points = values.map(
    (v, i) => `${(i * step).toFixed(1)},${(22 - ((v - lo) / span) * 20).toFixed(1)}`,
  );
  return (
    <svg
      {...(label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
      className="h-6 w-full"
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
    >
      {/* One `--border` hairline as the base line; the curve is `currentColor` (`--block-<cls>`). */}
      <line
        x1="0"
        y1="22.5"
        x2="100"
        y2="22.5"
        stroke="var(--border)"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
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

/** One port shape, counter-scaled around its own centre so it never drifts (§6.2 port scale curve). */
function Port(props: { port: WidgetPort; side: PortSide; slot: Slot; k: number }) {
  const { port } = props;
  return (
    <span
      title={`${port.name} · ${port.type}`}
      data-port={props.side}
      className="relative flex shrink-0"
      style={{ transform: props.k === 1 ? undefined : `scale(${String(props.k)})` }}
    >
      <PortShape type={port.type} missing={port.missing} />
      {props.slot?.(port, props.side)}
    </span>
  );
}

/**
 * Middle and far zoom: port centres on the border line, at (i + ½) / n of the node height whatever
 * the drawn port size, so ports never drift along or off the edge (§6.2).
 */
function EdgePorts(props: { ports: readonly WidgetPort[]; side: PortSide; slot: Slot; k: number }) {
  const n = props.ports.length;
  return props.ports.map((p, i) => (
    <span
      key={p.name}
      className="absolute"
      style={{
        top: `${String(((i + 0.5) / n) * 100)}%`,
        [props.side === "in" ? "left" : "right"]: -0.5, // centre of the 1 px border
        transform: `translate(${props.side === "in" ? "-50%" : "50%"}, -50%)`,
      }}
    >
      <Port port={p} side={props.side} slot={props.slot} k={props.k} />
    </span>
  ));
}

/** Near zoom: one row per port, the shape's centre on the border line and its name inside. */
function PortRows(props: {
  inputs: readonly WidgetPort[];
  outputs: readonly WidgetPort[];
  slot: Slot;
  k: number;
}) {
  const rows = Math.max(props.inputs.length, props.outputs.length);
  const shift = -(8 + 0.5 + PORT_SIZE / 2); // back over the 8 px padding to the border's centre line
  const cell = (p: WidgetPort | undefined, side: PortSide) =>
    p === undefined ? (
      <span />
    ) : (
      <span
        className={cn("flex min-w-0 items-center gap-1.5", side === "out" && "flex-row-reverse")}
        style={side === "in" ? { marginLeft: shift } : { marginRight: shift }}
      >
        <Port port={p} side={side} slot={props.slot} k={props.k} />
        <span className="text-muted-foreground truncate">{p.name}</span>
      </span>
    );
  return (
    <div className="border-t px-2 py-1 font-mono text-[11px] leading-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-5 items-center justify-between gap-2">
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
  const selected = props.selected === true;
  const warned = props.warning === true;
  const color = borderColor(state, selected, warned);
  const k = 1 / Math.sqrt(props.scale ?? LEVEL_SCALE[zoom]);
  const mark = (
    <GlyphMark
      name={glyph}
      size={SYMBOL[zoom]}
      state={state}
      progress={props.progress}
      runControl={props.runControl}
    />
  );
  const warningMark = warned && (
    <span
      role="img"
      aria-label={t("canvas.check_result")}
      title={t("canvas.check_result")}
      className="bg-surface text-state-warning absolute -top-2 -right-2 grid size-4 place-items-center rounded-full"
    >
      <TriangleAlert aria-hidden size={14} />
    </span>
  );
  const fitMark = props.fitted === true && (
    <svg
      role="img"
      aria-label={t("canvas.fitted")}
      className="text-muted-foreground absolute top-px right-px"
      width={8}
      height={8}
      viewBox="0 0 8 8"
    >
      <title>{t("canvas.fitted")}</title>
      <path d="M0 0H8V8Z" fill="currentColor" />
    </svg>
  );
  const edges = (
    <>
      <EdgePorts ports={props.inputs} side="in" slot={props.portSlot} k={k} />
      <EdgePorts ports={props.outputs} side="out" slot={props.portSlot} k={k} />
    </>
  );

  if (zoom === "far") {
    // The ring is the node: the circle border shows only when selected, so it never overlaps the ring.
    return (
      <div
        data-testid="block-widget"
        className="relative grid size-14 place-items-center rounded-full"
        style={frameStyle(color, selected, selected || state === "error")}
      >
        {mark}
        {warningMark}
        {edges}
      </div>
    );
  }
  const box = { ...frameStyle(color, selected), borderRadius: "var(--radius-card)" };
  if (zoom === "middle") {
    return (
      <div data-testid="block-widget" className="relative w-44" style={box}>
        <div className="flex items-center gap-3 py-1 pr-3 pl-3">
          {mark}
          <span className="block min-w-0 truncate text-[13px] font-semibold">
            {t(props.titleKey)}
          </span>
        </div>
        {fitMark}
        {warningMark}
        {edges}
      </div>
    );
  }

  // Stripe (near): the UI_GUIDE.md §6 anatomy — symbol in its state ring · title · summary · named ports.
  return (
    <div data-testid="block-widget" className="relative w-48" style={box}>
      <div className="flex items-center gap-2.5 px-2 py-2">
        {mark}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] leading-5 font-semibold">
            {t(props.titleKey)}
          </span>
          <span className="text-muted-foreground block truncate text-xs leading-4 tabular-nums">
            {props.summary}
          </span>
        </span>
      </div>
      {(props.inputs.length > 0 || props.outputs.length > 0) && (
        <PortRows inputs={props.inputs} outputs={props.outputs} slot={props.portSlot} k={k} />
      )}
      {props.sparkline !== undefined && props.sparkline.length > 1 && (
        <div
          className="px-3 pb-2"
          style={{ color: `var(--block-${GLYPHS[glyph]?.cls ?? "data"})` }}
        >
          <Sparkline values={props.sparkline} label={props.sparklineLabel} />
        </div>
      )}
      {fitMark}
      {warningMark}
    </div>
  );
}
