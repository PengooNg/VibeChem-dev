// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/GroupNode.tsx — a collapsed group drawn as one block (T4.13b; ADR-012).
// Its ports are the ends of the wires that cross the group (`groupView.outerPorts`); they only
// carry the existing wires (a new wire is drawn after expanding the group). Double-click enters.
import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import { ChevronsUpDown, Layers, Play } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useBlocks } from "@/library/useBlocks";
import { useCanvasView } from "@/state/canvasView";
import { startRun, useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { cn } from "@/ui/utils";

import { outputPorts, portLabel } from "./connection";
import type { GroupData, OuterPort } from "./groupView";
import { PortShape, type PortType } from "./PortShape";

export type GroupNodeType = Node<GroupData, "group">;

/** What needs a look; a group that is done or never ran has no dot. */
const STATE_DOT = {
  stale: "bg-state-warning",
  running: "bg-focus",
  error: "bg-state-error",
} as const;

type Aggregate = keyof typeof STATE_DOT | null;

/** One state for the whole group: the worst or busiest of its blocks. */
function aggregate(states: readonly (string | undefined)[]): Aggregate {
  if (states.includes("error")) return "error";
  if (states.includes("running") || states.includes("queued")) return "running";
  return states.includes("stale") ? "stale" : null;
}

const CHIP_BUTTON =
  "nodrag nopan text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 shrink-0 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60";

export function GroupNode({ data }: NodeProps<GroupNodeType>) {
  const { t } = useTranslation();
  const blocks = useBlocks().data;
  const nodes = usePipeline((s) => s.nodes);
  const setGroup = usePipeline((s) => s.setGroup);
  const runs = useRun((s) => s.nodes);
  const project = useProject((s) => s.project);
  const running = useExecution((s) => s.manualRunId !== null);
  const selected = useCanvasView((s) => s.region?.id === data.groupId);
  const select = useCanvasView((s) => s.select);
  const state = aggregate(data.members.map((id) => runs[id]?.state));
  const typeOf = (p: OuterPort, side: "inputs" | "outputs"): PortType => {
    const inner = nodes.find((n) => n.id === p.node)?.data;
    const block = blocks?.find((b) => b.block_id === inner?.blockId);
    if (block === undefined) return "Spectra";
    const port = (side === "inputs" ? block.inputs : outputPorts(block, inner?.params)).find(
      (q) => q.port_id === p.port,
    );
    return (port?.port_type ?? "Spectra") as PortType;
  };
  const runLabel = t("region.run_group", { name: data.label });
  const ports = (list: readonly OuterPort[], side: "inputs" | "outputs") =>
    list.map((p, i) => (
      <Handle
        key={p.handle}
        id={p.handle}
        type={side === "inputs" ? "target" : "source"}
        position={side === "inputs" ? Position.Left : Position.Right}
        isConnectable={false}
        title={portLabel({ port_id: p.port, port_type: typeOf(p, side) }, [], t)}
        style={{ top: `${String(((i + 1) * 100) / (list.length + 1))}%` }}
        className="!flex !size-2.5 !min-h-0 !min-w-0 !items-center !justify-center !rounded-none !border-0 !bg-transparent"
      >
        <PortShape type={typeOf(p, side)} />
      </Handle>
    ));
  return (
    <div
      role="group"
      aria-label={data.label}
      onClick={() => {
        select({ kind: "group", id: data.groupId });
      }}
      className={cn(
        "bg-surface border-node-border relative flex w-44 items-center gap-2 rounded-lg border-2 px-3 py-2",
        state === "error" && "border-state-error",
        selected && "outline-focus outline-2 outline-offset-2",
      )}
      style={{
        minHeight: 24 + 20 * Math.max(data.ports.inputs.length, data.ports.outputs.length, 2),
      }}
    >
      <Layers aria-hidden size={20} className="text-muted-foreground shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold">{data.label}</span>
        <span className="text-muted-foreground block truncate text-xs tabular-nums">
          {t("region.blocks", { count: data.members.length })}
        </span>
      </span>
      {/* Its room is kept, so that the name does not move when the state changes. */}
      <span className="size-2 shrink-0">
        {state !== null && (
          <span
            role="img"
            aria-label={t(`state.${state}`)}
            title={t(`state.${state}`)}
            className={cn("block size-2 rounded-full", STATE_DOT[state])}
          />
        )}
      </span>
      <span className="flex shrink-0 flex-col">
        <button
          type="button"
          aria-label={runLabel}
          title={runLabel}
          disabled={project === null || running}
          onClick={(event) => {
            event.stopPropagation();
            void startRun({ targets: data.members, lane: "manual" });
          }}
          className={CHIP_BUTTON}
        >
          <Play aria-hidden size={14} strokeWidth={1.75} className="translate-x-px" />
        </button>
        <button
          type="button"
          aria-label={t("region.expand", { name: data.label })}
          title={t("region.expand", { name: data.label })}
          onClick={(event) => {
            event.stopPropagation();
            setGroup(data.groupId, { collapsed: false });
          }}
          className={CHIP_BUTTON}
        >
          <ChevronsUpDown aria-hidden size={14} strokeWidth={1.75} />
        </button>
      </span>
      {ports(data.ports.inputs, "inputs")}
      {ports(data.ports.outputs, "outputs")}
    </div>
  );
}
