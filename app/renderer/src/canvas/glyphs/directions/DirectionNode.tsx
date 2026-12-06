// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/directions/DirectionNode.tsx — dev-only T4.06r prototype of the block
// node for the design directions (A, B, A+B). Not imported by the app; the chosen direction (A+B,
// Quan 2026-12-06) is built into BlockWidget in T4.06d. No class stripe (class = glyph tint); state by
// the ring around the symbol; the symbol of a computing block turns into Run or Stop on hover.
// English-only review tool: titles come from the block i18n keys, the rest is review text.
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import { PORT_SIZE, PortShape, type PortType } from "@/canvas/PortShape";
import { cn } from "@/ui/utils";

import { Glyph } from "../Glyph";
import { GLYPHS } from "../glyphs";
import { Icon } from "./icons";

/** Visual states of the prototype (DATA_MODEL §3 states + the "ready to run" look, no new API state). */
export type DirState =
  "idle" | "linked" | "ready" | "queued" | "running" | "done" | "warning" | "error";
export type DirZoom = "near" | "middle" | "far";

export interface DirPort {
  name: string;
  type: PortType;
  missing?: boolean;
}

export interface DirectionNodeProps {
  glyph: string;
  titleKey: string;
  /** Parameter summary: numbers set in tabular figures, words in the UI face (no mono costume). */
  summary: string;
  state: DirState;
  progress?: number;
  fitted?: boolean;
  selected?: boolean;
  inputs: readonly DirPort[];
  outputs: readonly DirPort[];
  zoom: DirZoom;
  /** Show the symbol's hover look without a pointer (screenshots). */
  hover?: boolean;
  style?: CSSProperties;
}

const STATE_LABEL: Record<DirState, string> = {
  idle: "Not connected",
  linked: "Connected, nothing to compute",
  ready: "Ready to run",
  queued: "Queued",
  running: "Running",
  done: "Done",
  warning: "Done · check this result",
  error: "Error",
};

/** Hover action of the symbol: Run, or Stop while running; none while queued, on error or idle. */
function action(state: DirState): "run" | "stop" | null {
  if (state === "running") return "stop";
  if (state === "ready" || state === "done" || state === "warning" || state === "linked")
    return "run";
  return null;
}

/**
 * The symbol in its state ring. One grey for idle, queued and running (`--state-ring`, darker than
 * the node border): ready = ring with a gap, queued = rotating dashes, running = arc on the ring.
 * Error = red ring + blocked sign over the symbol. A computing block's symbol is a button with a
 * hidden hit radius around it (directions.css `.dir-ring::after`).
 */
function StateRing(props: {
  glyph: string;
  size: number;
  state: DirState;
  computes: boolean;
  progress?: number;
  hover?: boolean;
}) {
  const box = props.size + 12;
  const r = box / 2 - 1;
  const len = 2 * Math.PI * r;
  const gap = len * 0.2;
  const { state } = props;
  const ringColor = state === "error" ? "var(--state-error)" : "var(--state-ring)";
  const dash =
    state === "ready"
      ? { strokeDasharray: `${String(len - gap)} ${String(gap)}`, strokeDashoffset: -gap / 2 }
      : state === "queued"
        ? { strokeDasharray: `${String(len / 16)} ${String(len / 16)}` }
        : {};
  const act = props.computes ? action(state) : null;
  const ringed = state !== "idle";
  const content = (
    <>
      {ringed && (
        <svg
          aria-hidden
          className={cn("absolute inset-0 -rotate-90", state === "queued" && "dir-spin")}
          viewBox={`0 0 ${String(box)} ${String(box)}`}
        >
          <circle
            cx={box / 2}
            cy={box / 2}
            r={r}
            fill="none"
            stroke={ringColor}
            strokeWidth={state === "error" ? 2 : 1.5}
            {...dash}
          />
          {state === "running" && (
            <circle
              cx={box / 2}
              cy={box / 2}
              r={r}
              fill="none"
              stroke="var(--primary)"
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={`${String(len * (props.progress ?? 0))} ${String(len)}`}
            />
          )}
        </svg>
      )}
      <span
        className={cn("relative grid place-items-center", act !== null && "dir-glyph")}
        style={{
          color: `var(--block-${GLYPHS[props.glyph]?.cls ?? "data"})`,
          opacity: state === "error" ? 0.35 : undefined,
        }}
      >
        <Glyph name={props.glyph} size={props.size} />
      </span>
      {state === "error" && (
        <svg
          aria-hidden
          className="absolute"
          width={props.size}
          height={props.size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--state-error)"
          strokeWidth={2}
          strokeLinecap="round"
        >
          <circle cx={12} cy={12} r={9} />
          <path d="M5.6 18.4 18.4 5.6" />
        </svg>
      )}
      {act !== null && (
        <span
          className="dir-action absolute grid place-items-center"
          style={{ color: "var(--text)" }}
        >
          <Icon name={act === "run" ? "play" : "stop"} size={Math.round(props.size * 0.75)} />
        </span>
      )}
    </>
  );
  const common = {
    className: "dir-ring relative grid shrink-0 place-items-center",
    style: { width: box, height: box },
    "data-hover": props.hover === true ? "" : undefined,
    title: STATE_LABEL[state],
  };
  return act !== null ? (
    <button
      type="button"
      aria-label={`${STATE_LABEL[state]}: ${act === "run" ? "run this block" : "stop this block"}`}
      {...common}
    >
      {content}
    </button>
  ) : (
    <span role="img" aria-label={STATE_LABEL[state]} {...common}>
      {content}
    </span>
  );
}

/** Port shapes drawn half inside the node: the shape's centre sits on the border line. */
const HALF = PORT_SIZE / 2;

/** Middle and far zoom: ports stacked on each side, centred on the border. */
function Ports({ ports, side }: { ports: readonly DirPort[]; side: "in" | "out" }) {
  if (ports.length === 0) return null;
  const pos = `calc(100% - ${String(HALF + 1)}px)`; // 1 px: absolute boxes start inside the border
  return (
    <div
      className="absolute inset-y-0 flex flex-col justify-center gap-1.5"
      style={side === "in" ? { right: pos } : { left: pos }}
    >
      {ports.map((p) => (
        <span key={p.name} title={`${p.name} · ${p.type}`} className="flex">
          <PortShape type={p.type} missing={p.missing} />
        </span>
      ))}
    </div>
  );
}

/** Near zoom: one row per port; the shape sits on the border, the name inside. */
function PortRows(props: { inputs: readonly DirPort[]; outputs: readonly DirPort[] }) {
  const rows = Math.max(props.inputs.length, props.outputs.length);
  const shift = -(8 + 1 + HALF); // back over the 8 px padding and the 1 px border, then half a shape
  const cell = (p: DirPort | undefined, side: "in" | "out") =>
    p === undefined ? (
      <span />
    ) : (
      <span
        title={`${p.name} · ${p.type}`}
        className={cn("flex min-w-0 items-center gap-1.5", side === "out" && "flex-row-reverse")}
        style={side === "in" ? { marginLeft: shift } : { marginRight: shift }}
      >
        <PortShape type={p.type} missing={p.missing} />
        <span className="text-muted-foreground truncate">{p.name}</span>
      </span>
    );
  return (
    <div
      className="px-2 py-1 text-[11px] leading-4"
      style={{ borderTop: "1px solid var(--border)", fontFamily: "var(--font-numbers)" }}
    >
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="flex items-center justify-between gap-2"
          style={{ height: "var(--node-row)" }}
        >
          {cell(props.inputs[i], "in")}
          {cell(props.outputs[i], "out")}
        </div>
      ))}
    </div>
  );
}

/** Node border by state; selected = darker and bolder in the same hue (no focus colour). */
function frame(state: DirState, selected: boolean): CSSProperties {
  const color =
    state === "error"
      ? "var(--state-error)"
      : state === "warning"
        ? "var(--node-border-warning)"
        : selected
          ? "var(--node-border-selected)"
          : state === "done"
            ? "var(--node-border-done)"
            : "var(--node-border)";
  return {
    background: "var(--surface)",
    border: `1px solid ${color}`,
    // 0-blur ring = a second pixel of border without moving the layout (not elevation, C4).
    boxShadow: selected ? `0 0 0 1px ${color}` : undefined,
  };
}

export function DirectionNode(props: DirectionNodeProps) {
  const { t } = useTranslation();
  const { zoom, state } = props;
  const selected = props.selected === true;
  const computes = !props.glyph.startsWith("data.");
  const ring = (size: number) => (
    <StateRing
      glyph={props.glyph}
      size={size}
      state={state}
      computes={computes}
      progress={props.progress}
      hover={props.hover}
    />
  );
  const warn = state === "warning" && (
    <span
      title="Check this result"
      role="img"
      aria-label="Check this result"
      className="absolute -top-2 -right-2 grid size-4 place-items-center rounded-full"
      style={{ background: "var(--surface)", color: "var(--state-warning)" }}
    >
      <Icon name="alert" size={14} />
    </span>
  );
  const fit = props.fitted === true && (
    <svg
      aria-label="Fitted on training rows (refitted per fold)"
      role="img"
      className="absolute top-0 right-0"
      width={8}
      height={8}
      viewBox="0 0 8 8"
    >
      <path d="M0 0 H8 V8 Z" fill="var(--text-muted)" />
    </svg>
  );
  const edges = (
    <>
      <Ports ports={props.inputs} side="in" />
      <Ports ports={props.outputs} side="out" />
    </>
  );

  if (zoom === "far") {
    // The ring is the node: the circle border shows only when selected (no border over the ring).
    const far: CSSProperties = selected
      ? frame(state, true)
      : { background: "var(--surface)", border: "1px solid transparent" };
    return (
      <div
        className="relative grid size-14 place-items-center rounded-full"
        style={{ ...far, ...props.style }}
      >
        {ring(30)}
        {warn}
        {edges}
      </div>
    );
  }
  const box = { ...frame(state, selected), borderRadius: "var(--radius-card)", ...props.style };
  if (zoom === "middle") {
    return (
      <div className="relative w-44" style={box}>
        <div className="flex items-center gap-2 py-1 pr-3 pl-1.5">
          {ring(20)}
          <span className="min-w-0 truncate text-[13px] font-semibold">{t(props.titleKey)}</span>
        </div>
        {fit}
        {warn}
        {edges}
      </div>
    );
  }
  return (
    <div className="relative w-48" style={box}>
      <div className="flex items-center gap-2.5 px-2" style={{ paddingBlock: "var(--node-pad)" }}>
        {ring(24)}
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
        <PortRows inputs={props.inputs} outputs={props.outputs} />
      )}
      {fit}
      {warn}
    </div>
  );
}
