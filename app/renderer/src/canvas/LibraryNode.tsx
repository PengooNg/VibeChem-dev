// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/LibraryNode.tsx — a block of the pipeline: typed, connectable ports (UI_GUIDE.md §6, §8).
//
// Each port shape is its connection handle. While a connection is being drawn, the ports it
// may end on are outlined and the others dimmed (`canvas/connection.ts`).
import { Handle, type NodeProps, Position, useConnection, useStore } from "@xyflow/react";
import { useTranslation } from "react-i18next";

import { formatSeconds } from "@/jobs/format";
import { useBlocks } from "@/library/useBlocks";
import { cancelActiveRun, startRun } from "@/state/execution";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { cn } from "@/ui/utils";

import {
  BlockWidget,
  type PortSide,
  type RingRunControl,
  type WidgetPort,
  type Zoom,
} from "./BlockWidget";
import { refusal, toConnection } from "./connection";
import { NodeMarkers } from "./NodeMarkers";
import { usePortTypes } from "./usePortTypes";

/**
 * The handle covers the port shape exactly, so the shape stays the visible mark; its `after`
 * box widens the area that starts a connection (UI_GUIDE.md §6).
 */
const HANDLE =
  "!absolute !inset-0 !size-full !min-h-0 !min-w-0 !transform-none !rounded-none !border-0 !bg-transparent after:absolute after:-inset-x-[7px] after:content-['']";
/** Above and below: less where ports of one side are stacked, so their areas do not overlap. */
const HIT_Y = { alone: "after:-inset-y-[7px]", stacked: "after:-inset-y-[3px]" };

/** Canvas scale in 1 % steps: the port scale curve follows the zoom, but not every wheel pixel redraws. */
const roundScale = (scale: number) => Math.round(scale * 100) / 100;

/** Zoom level of a canvas scale: 100 % near, 75 % middle, 50 % and below far (switch at the midpoints). */
function zoomLevel(scale: number): Zoom {
  return scale >= 0.875 ? "near" : scale >= 0.625 ? "middle" : "far";
}

export function LibraryNode({ id, data, selected }: NodeProps<PipelineNode>) {
  const { t } = useTranslation();
  const blocks = useBlocks().data;
  const compatibility = usePortTypes().data?.compatibility;
  const edges = usePipeline((s) => s.edges);
  const run = useRun((s) => s.nodes[id]);
  const project = useProject((s) => s.project);
  // `validate` lists nodes whose results are out of date; a live run state wins.
  const listedStale = useProject((s) => s.checked?.staleNodes.includes(id) === true);
  const estS = useProject((s) => s.checked?.estS?.[id] ?? null);
  const scale = useStore((s) => roundScale(s.transform[2]));
  const zoom = zoomLevel(scale);
  const from = useConnection((c) =>
    c.inProgress ? { nodeId: c.fromNode.id, id: c.fromHandle.id, type: c.fromHandle.type } : null,
  );
  const block = blocks?.find((b) => b.block_id === data.blockId);
  if (blocks === undefined || block === undefined) return null; // the block list is still loading

  const hint = (port: WidgetPort, side: PortSide) => {
    const end = { nodeId: id, id: port.name, type: side === "in" ? "target" : "source" } as const;
    const connection = from === null ? null : toConnection(from, end);
    if (connection === null || compatibility === undefined) return undefined;
    // Read, not subscribed: a subscription would redraw every node on every drag frame.
    const { nodes } = usePipeline.getState();
    return refusal(connection, nodes, edges, blocks, compatibility) === null
      ? "!outline-2 !outline-offset-1 !outline-focus"
      : "!bg-surface/70";
  };
  const connected = (port: string) => edges.some((e) => e.target === id && e.targetHandle === port);
  const inputs: WidgetPort[] = block.inputs.map((p) => ({
    name: p.port_id,
    type: p.port_type,
    missing: p.required && !connected(p.port_id),
  }));
  const outputs: WidgetPort[] = block.outputs.map((p) => ({ name: p.port_id, type: p.port_type }));
  const live = run?.state ?? "idle";
  const state = listedStale && live !== "queued" && live !== "running" ? "stale" : live;
  const blockName = data.label ?? t(block.title_key);
  let runControl: RingRunControl | undefined;
  if (project !== null && block.block_id !== "data.dataset") {
    if (state === "running" || state === "queued") {
      runControl = {
        action: "stop",
        label: t("canvas.stop_block", { name: blockName }),
        onTrigger: () => {
          void cancelActiveRun();
        },
      };
    } else {
      runControl = {
        action: "run",
        label:
          estS !== null
            ? t("canvas.run_block_est", { name: blockName, est: formatSeconds(estS) })
            : t("canvas.run_block", { name: blockName }),
        onTrigger: () => {
          void startRun({ targets: [id], lane: "manual" });
        },
      };
    }
  }
  return (
    <div className="relative">
      <BlockWidget
        glyph={block.block_id}
        titleKey={block.title_key}
        summary=""
        state={state}
        progress={run?.progress}
        warning={run?.warning}
        selected={selected}
        fitted={block.fitted}
        inputs={inputs}
        outputs={outputs}
        zoom={zoom}
        scale={scale}
        runControl={runControl}
        portSlot={(port, side) => (
          <Handle
            id={port.name}
            type={side === "in" ? "target" : "source"}
            position={side === "in" ? Position.Left : Position.Right}
            className={cn(
              HANDLE,
              HIT_Y[(side === "in" ? inputs : outputs).length > 1 ? "stacked" : "alone"],
              hint(port, side),
            )}
          />
        )}
      />
      <NodeMarkers
        id={id}
        state={state}
        validates={
          block.block_class === "validate" && block.outputs.some((p) => p.port_type === "Results")
        }
      />
    </div>
  );
}
