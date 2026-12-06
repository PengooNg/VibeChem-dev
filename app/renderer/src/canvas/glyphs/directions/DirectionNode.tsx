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
import { type DirZoom, LEVEL_SCALE, portScale } from "./directions";
import { Icon } from "./icons";

export type { DirZoom } from "./directions";

/** Visual states of the prototype (DATA_MODEL §3 states + the "ready to run" look, no new API state). */
export type DirState =
  "idle" | "linked" | "ready" | "queued" | "running" | "done" | "warning" | "error";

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
  /** Canvas zoom the node is drawn at (CSS zoom of its layer); default LEVEL_SCALE[zoom]. */
  scale?: number;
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
 * The symbol in its state ring. One grey for idle, ready, queued, running track and done
 * (`--state-ring`, darker than the node border, ≥ 3:1): ready = ring with a gap, queued = rotating
 * dashes, running = arc on the ring. Error = no state ring: one red blocked sign (circle and slash),
 * a little larger than the symbol, over the slightly blurred symbol, which stays recognisable. A computing
 * block's symbol is a button with a hidden hit radius around it (directions.css `.dir-ring::after`).
 */
function StateRing(props: {
  glyph: string;
  size: number;
  state: DirState;
  computes: boolean;
  progress?: number;
  hover?: boolean;
  /** Canvas zoom of the node; the hidden hit area grows to stay >= 32 screen px tall. */
  scale: number;
  /** Far zoom: the ports sit next to the ring, so the hit area grows up and down only. */
  far: boolean;
}) {
  const box = props.size + 12;
  const hitY = Math.max(6, Math.ceil((32 / props.scale - box) / 2));
  const hitVars = {
    "--dir-hit-y": `-${String(hitY)}px`,
    "--dir-hit-x": props.far ? "0px" : "-6px",
  } as CSSProperties;
  const r = box / 2 - 1;
  const len = 2 * Math.PI * r;
  const gap = len * 0.2;
  const { state } = props;
  const dash =
    state === "ready"
      ? { strokeDasharray: `${String(len - gap)} ${String(gap)}`, strokeDashoffset: -gap / 2 }
      : state === "queued"
        ? { strokeDasharray: `${String(len / 16)} ${String(len / 16)}` }
        : {};
  const act = props.computes ? action(state) : null;
  // Always a ring (also on an unconnected block); on error the blocked sign takes its place.
  const ringed = state !== "error";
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
            stroke="var(--state-ring)"
            strokeWidth={1.5}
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
          // Error: soften the symbol behind the blocked sign, never hide it.
          ...(state === "error" ? { filter: "blur(0.6px)", opacity: 0.7 } : {}),
        }}
      >
        <Glyph name={props.glyph} size={props.size} />
      </span>
      {state === "error" && (
        <svg
          aria-hidden
          className="absolute"
          width={box}
          height={box}
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--state-error)"
          strokeWidth={0.875}
          strokeLinecap="round"
        >
          <circle cx={12} cy={12} r={10.5} />
          <path d="M4.58 19.42 19.42 4.58" />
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
    style: { width: box, height: box, ...hitVars },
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

/** One port shape, counter-scaled around its centre (slower shrink, no drift). */
function Port({ port, side, k }: { port: DirPort; side: "in" | "out"; k: number }) {
  return (
    <span
      data-dir-port={side}
      title={`${port.name} · ${port.type}`}
      className="flex shrink-0"
      style={{ transform: k === 1 ? undefined : `scale(${String(k)})` }}
    >
      <PortShape type={port.type} missing={port.missing} />
    </span>
  );
}

/**
 * Middle and far zoom: port centres on the border line (x) at fixed fractions of the node height
 * (y = (i + ½) / n), independent of the port's drawn size, so the layout ratios hold at every zoom.
 */
function Ports(props: { ports: readonly DirPort[]; side: "in" | "out"; k: number }) {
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
      <Port port={p} side={props.side} k={props.k} />
    </span>
  ));
}

/** Near zoom: one row per port; the shape's centre sits on the border line, the name inside. */
function PortRows(props: { inputs: readonly DirPort[]; outputs: readonly DirPort[]; k: number }) {
  const rows = Math.max(props.inputs.length, props.outputs.length);
  const shift = -(8 + 0.5 + PORT_SIZE / 2); // back over the padding to the border's centre line
  const cell = (p: DirPort | undefined, side: "in" | "out") =>
    p === undefined ? (
      <span />
    ) : (
      <span
        className={cn("flex min-w-0 items-center gap-1.5", side === "out" && "flex-row-reverse")}
        style={side === "in" ? { marginLeft: shift } : { marginRight: shift }}
      >
        <Port port={p} side={side} k={props.k} />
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
      : selected
        ? "var(--node-border-selected)"
        : state === "done" || state === "warning" // "check this result": done border + "!" mark only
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
  const scale = props.scale ?? LEVEL_SCALE[zoom];
  const k = portScale(scale);
  const ring = (size: number) => (
    <StateRing
      glyph={props.glyph}
      size={size}
      state={state}
      computes={computes}
      progress={props.progress}
      hover={props.hover}
      scale={scale}
      far={zoom === "far"}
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
      <Ports ports={props.inputs} side="in" k={k} />
      <Ports ports={props.outputs} side="out" k={k} />
    </>
  );

  if (zoom === "far") {
    // The ring is the node: the circle border shows only when selected (no border over the ring).
    const far: CSSProperties = selected
      ? frame(state, true)
      : { background: "var(--surface)", border: "1px solid transparent" };
    return (
      <div
        data-dir-node="far"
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
      <div data-dir-node="middle" className="relative w-44" style={box}>
        <div className="flex items-center gap-3 py-1 pr-3 pl-3">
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
    <div data-dir-node="near" className="relative w-48" style={box}>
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
        <PortRows inputs={props.inputs} outputs={props.outputs} k={k} />
      )}
      {fit}
      {warn}
    </div>
  );
}
