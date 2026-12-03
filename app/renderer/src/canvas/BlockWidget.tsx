// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/BlockWidget.tsx — the block node drawing at three zoom levels (UI_GUIDE.md §6, §6.1).
//
// Presentational only: T4.06 puts it inside an @xyflow/react node and adds the connectable
// handles. Three variants are proposals for Quan to pick from in T4.04g (contact sheet):
// "stripe" (the §6 anatomy, as BlockNode), "tile" (glyph-forward) and "chip" (compact pill).
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { Glyph } from "./glyphs/Glyph";
import { GLYPHS } from "./glyphs/glyphs";
import { PortShape, type PortType, type TransformShape } from "./PortShape";

/** Node states of DATA_MODEL.md §3 / UI_GUIDE.md §2.3. */
export type RunState = "idle" | "queued" | "running" | "done" | "stale" | "error";
/** Semantic zoom (UI_GUIDE.md §6.1): far = glyph + state · middle = + title · near = + summary, port names, sparkline. */
export type Zoom = "far" | "middle" | "near";
export type WidgetVariant = "stripe" | "tile" | "chip";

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
  /** Share of parallel tasks done while running, 0–1 (progress ring). */
  progress?: number;
  /** `fitted = true` block: corner notch (UI_GUIDE.md §6.1 fit marker). */
  fitted?: boolean;
  inputs: readonly WidgetPort[];
  outputs: readonly WidgetPort[];
  /** Mean output spectrum (or metric curve) for the near-zoom sparkline. */
  sparkline?: readonly number[];
  zoom: Zoom;
  variant: WidgetVariant;
  transformShape?: TransformShape;
}

const DOT: Record<RunState, string> = {
  idle: "bg-muted-foreground",
  queued: "border-[1.5px] border-muted-foreground",
  running: "bg-focus motion-safe:animate-pulse",
  done: "bg-state-done",
  stale: "bg-state-stale",
  error: "bg-state-error",
};

function StateDot({ state }: { state: RunState }) {
  const { t } = useTranslation();
  return (
    <span
      role="img"
      aria-label={t(`state.${state}`)}
      title={t(`state.${state}`)}
      className={cn("size-2 shrink-0 rounded-full", DOT[state])}
    />
  );
}

/** Glyph in its class tint; while running, a progress ring around it (UI_GUIDE.md §6.1). */
function GlyphMark(props: { name: string; size: number; state: RunState; progress?: number }) {
  const box = props.size + 8;
  const r = box / 2 - 1;
  const len = 2 * Math.PI * r;
  const ring = (dash?: string, opacity?: number) => (
    <circle
      cx={box / 2}
      cy={box / 2}
      r={r}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeOpacity={opacity}
      strokeDasharray={dash}
    />
  );
  return (
    <span
      className="relative grid shrink-0 place-items-center"
      style={{
        width: box,
        height: box,
        color: `var(--block-${GLYPHS[props.name]?.cls ?? "data"})`,
      }}
    >
      <Glyph name={props.name} size={props.size} />
      {props.state === "running" && (
        <svg
          aria-hidden
          className="text-focus absolute inset-0 -rotate-90"
          viewBox={`0 0 ${String(box)} ${String(box)}`}
        >
          {ring(undefined, 0.2)}
          {ring(`${String(len * (props.progress ?? 0))} ${String(len)}`)}
        </svg>
      )}
    </span>
  );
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

/** Port shapes centred on the left/right edge (far and middle zoom). */
function EdgePorts({
  ports,
  side,
  shape,
}: {
  ports: readonly WidgetPort[];
  side: "in" | "out";
  shape?: TransformShape;
}) {
  if (ports.length === 0) return null;
  return (
    <div
      className={cn(
        "absolute inset-y-0 flex flex-col justify-center gap-1.5",
        side === "in" ? "left-0 -translate-x-1/2" : "right-0 translate-x-1/2",
      )}
    >
      {ports.map((p) => (
        <span key={p.name} title={`${p.name} · ${p.type}`} className="flex">
          <PortShape type={p.type} missing={p.missing} transformShape={shape} />
        </span>
      ))}
    </div>
  );
}

/** Near zoom: one row per port, shape on the edge and its name inside (UI_GUIDE.md §6.1). */
function PortRows({
  inputs,
  outputs,
  shape,
}: {
  inputs: readonly WidgetPort[];
  outputs: readonly WidgetPort[];
  shape?: TransformShape;
}) {
  const rows = Math.max(inputs.length, outputs.length);
  const cell = (p: WidgetPort | undefined, side: "in" | "out") =>
    p === undefined ? (
      <span />
    ) : (
      <span
        title={`${p.name} · ${p.type}`}
        className={cn(
          "text-muted-foreground flex items-center gap-1.5 font-mono text-[11px]",
          side === "in" ? "-ml-[6px]" : "-mr-[6px] flex-row-reverse",
        )}
      >
        <PortShape type={p.type} missing={p.missing} transformShape={shape} />
        {p.name}
      </span>
    );
  return (
    <div className="flex flex-col gap-0.5 pb-1">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-4 items-center justify-between">
          {cell(inputs[i], "in")}
          {cell(outputs[i], "out")}
        </div>
      ))}
    </div>
  );
}

export function BlockWidget(props: BlockWidgetProps) {
  const { t } = useTranslation();
  const { glyph, zoom, variant, state } = props;
  const tint = `var(--block-${GLYPHS[glyph]?.cls ?? "data"})`;
  const far = zoom === "far";
  const near = zoom === "near";
  const frame = cn(
    "bg-surface relative border",
    state === "error" ? "border-state-error" : "border-border",
    state === "stale" && "border-dashed",
  );
  const mark = (size: number) => (
    <GlyphMark name={glyph} size={size} state={state} progress={props.progress} />
  );
  const text = (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[13px] font-semibold">{t(props.titleKey)}</span>
      {near && (
        <span className="text-muted-foreground block truncate font-mono text-xs">
          {props.summary}
        </span>
      )}
    </span>
  );
  const extras: ReactNode = (
    <>
      {props.fitted === true && (
        <span
          role="img"
          aria-label={t("canvas.fitted")}
          title={t("canvas.fitted")}
          className="border-t-muted-foreground absolute top-1 right-1 border-t-[7px] border-l-[7px] border-l-transparent"
        />
      )}
      {near ? (
        <div>
          <PortRows inputs={props.inputs} outputs={props.outputs} shape={props.transformShape} />
          {props.sparkline !== undefined && props.sparkline.length > 1 && (
            <div className="px-3 pb-2">
              <Sparkline values={props.sparkline} />
            </div>
          )}
        </div>
      ) : (
        <>
          <EdgePorts ports={props.inputs} side="in" shape={props.transformShape} />
          <EdgePorts ports={props.outputs} side="out" shape={props.transformShape} />
        </>
      )}
    </>
  );
  const corner = (
    <span className="absolute top-2 right-2.5">
      <StateDot state={state} />
    </span>
  );

  if (variant === "chip") {
    const edge = { borderLeft: `3px solid ${tint}` };
    if (far) {
      return (
        <div
          data-testid="block-widget"
          className={cn(frame, "grid size-14 place-items-center rounded-full")}
          style={edge}
        >
          {mark(28)}
          <span className="absolute top-0.5 right-0.5">
            <StateDot state={state} />
          </span>
          {extras}
        </div>
      );
    }
    return (
      <div
        data-testid="block-widget"
        className={cn(frame, "w-44", near ? "rounded-2xl" : "rounded-full")}
        style={edge}
      >
        <div className="flex items-center gap-1.5 py-1 pr-3 pl-2">
          {mark(18)}
          {text}
          <StateDot state={state} />
        </div>
        {extras}
      </div>
    );
  }

  if (variant === "tile") {
    return (
      <div data-testid="block-widget" className={cn(frame, "w-44 rounded-lg")}>
        <span
          aria-hidden
          className="absolute inset-x-0 top-0 h-[3px] rounded-t-lg"
          style={{ background: tint }}
        />
        <div className={cn("flex items-center gap-2 px-3 pt-3 pb-2", far && "justify-center")}>
          <span className="rounded-md border-[1.5px] p-0.5" style={{ borderColor: tint }}>
            {mark(far ? 36 : 22)}
          </span>
          {!far && text}
          {!far && <StateDot state={state} />}
        </div>
        {far && corner}
        {extras}
      </div>
    );
  }

  // "stripe": the UI_GUIDE.md §6 anatomy (class stripe · glyph · title · summary · state dot · ports).
  return (
    <div data-testid="block-widget" className={cn(frame, "w-44 rounded-lg")}>
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-[3px] rounded-l-lg"
        style={{ background: tint }}
      />
      <div className={cn("flex items-center gap-2 py-2 pr-3 pl-4", far && "justify-center")}>
        {mark(far ? 36 : 20)}
        {!far && text}
        {!far && <StateDot state={state} />}
      </div>
      {far && corner}
      {extras}
    </div>
  );
}
