// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/directions/DirectionNode.tsx — dev-only T4.06r prototype of the block
// node for the design directions (A, B, A+B). Not imported by the app; the chosen direction is built
// into BlockWidget in T4.06d. Shared by all directions: no class stripe (class = glyph tint), state by
// the ring + border, "ready to run" = grey ring with a gap (▶ on hover), stale is never red.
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
  /** Show the ring's hover look without a pointer (screenshots). */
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

/** Glyph in the state ring. `ready` is a button: one click runs the block (UI_GUIDE §8). */
function StateRing(props: {
  glyph: string;
  size: number;
  state: DirState;
  progress?: number;
  hover?: boolean;
}) {
  const box = props.size + 10;
  const r = box / 2 - 1;
  const len = 2 * Math.PI * r;
  const gap = len * 0.2;
  const { state } = props;
  const ringColor =
    state === "error"
      ? "var(--state-error)"
      : state === "done" || state === "warning"
        ? "var(--state-ring-done)"
        : "var(--state-ring)";
  const dash =
    state === "ready"
      ? { strokeDasharray: `${String(len - gap)} ${String(gap)}`, strokeDashoffset: -gap / 2 }
      : state === "queued"
        ? { strokeDasharray: "0.01 4", strokeLinecap: "round" as const }
        : {};
  const ringed = state !== "idle";
  const content = (
    <>
      {ringed && (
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
      {state === "ready" && (
        <svg
          aria-hidden
          className="dir-ring-play absolute left-1/2 -translate-x-1/2"
          style={{ top: -4 }}
          width={9}
          height={9}
          viewBox="0 0 10 10"
        >
          <path d="M3 1.5 L8.5 5 L3 8.5 Z" fill="var(--text)" />
        </svg>
      )}
      <span
        className="relative grid place-items-center"
        style={{ color: `var(--block-${GLYPHS[props.glyph]?.cls ?? "data"})` }}
      >
        <Glyph name={props.glyph} size={props.size} />
      </span>
    </>
  );
  const common = {
    className: "dir-ring relative grid shrink-0 place-items-center",
    style: { width: box, height: box },
    "data-hover": props.hover === true ? "" : undefined,
    title: STATE_LABEL[state],
  };
  return state === "ready" ? (
    <button type="button" aria-label={`${STATE_LABEL[state]}: run this block`} {...common}>
      {content}
    </button>
  ) : (
    <span role="img" aria-label={STATE_LABEL[state]} {...common}>
      {content}
    </span>
  );
}

/** Ports outside the node: input shapes end on the left border, output shapes start on the right. */
function Ports({ ports, side }: { ports: readonly DirPort[]; side: "in" | "out" }) {
  if (ports.length === 0) return null;
  const outside = "calc(100% + 1px)";
  return (
    <div
      className="absolute inset-y-0 flex flex-col justify-center gap-1.5"
      style={side === "in" ? { right: outside } : { left: outside }}
    >
      {ports.map((p) => (
        <span key={p.name} title={`${p.name} · ${p.type}`} className="flex">
          <PortShape type={p.type} missing={p.missing} />
        </span>
      ))}
    </div>
  );
}

/** Near zoom: one row per port; the shape sits just outside the border, the name inside. */
function PortRows(props: { inputs: readonly DirPort[]; outputs: readonly DirPort[] }) {
  const rows = Math.max(props.inputs.length, props.outputs.length);
  const shift = -(PORT_SIZE + 1 + 8); // past the 8 px padding and the 1 px border
  const cell = (p: DirPort | undefined, side: "in" | "out") =>
    p === undefined ? (
      <span />
    ) : (
      <span
        title={`${p.name} · ${p.type}`}
        className={cn("flex min-w-0 items-center gap-2", side === "out" && "flex-row-reverse")}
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

function border(state: DirState): string {
  if (state === "error") return "var(--state-error)";
  if (state === "done" || state === "warning") return "var(--state-ring-done)";
  return "var(--border)";
}

export function DirectionNode(props: DirectionNodeProps) {
  const { t } = useTranslation();
  const { zoom, state } = props;
  const frame: CSSProperties = {
    background: "var(--surface)",
    border: `1px solid ${border(state)}`,
    boxShadow: props.selected === true ? "0 0 0 2px var(--focus)" : undefined,
    ...props.style,
  };
  const ring = (size: number) => (
    <StateRing
      glyph={props.glyph}
      size={size}
      state={state}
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
    return (
      <div className="relative grid size-14 place-items-center rounded-full" style={frame}>
        {ring(26)}
        {warn}
        {edges}
      </div>
    );
  }
  if (zoom === "middle") {
    return (
      <div className="relative w-44" style={{ ...frame, borderRadius: "var(--radius-card)" }}>
        <div className="flex items-center gap-2 py-1 pr-3 pl-1.5">
          {ring(18)}
          <span className="min-w-0 truncate text-[13px] font-semibold">{t(props.titleKey)}</span>
        </div>
        {fit}
        {warn}
        {edges}
      </div>
    );
  }
  return (
    <div className="relative w-48" style={{ ...frame, borderRadius: "var(--radius-card)" }}>
      <div className="flex items-center gap-2.5 px-2" style={{ paddingBlock: "var(--node-pad)" }}>
        {ring(20)}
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
