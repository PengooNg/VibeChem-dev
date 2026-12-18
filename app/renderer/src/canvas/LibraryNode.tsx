// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/LibraryNode.tsx — a block of the pipeline: typed, connectable ports (UI_GUIDE.md §6, §8).
//
// Each port shape is its connection handle. While a connection is being drawn, the ports it
// may end on are outlined and the others dimmed (`canvas/connection.ts`).
import { useQuery } from "@tanstack/react-query";
import { Handle, type NodeProps, Position, useConnection, useStore } from "@xyflow/react";
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { decodePreview, getEngineConnection, requestArrow } from "@/api/client";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { formatSeconds } from "@/jobs/format";
import { useBlocks } from "@/library/useBlocks";
import { meanSd } from "@/plots/spectraStats";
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
import { extractPeekSparkline, PEEK_ARIA_KEYS } from "./peekSparkline";
import { PORT_SIZE } from "./PortShape";
import { usePortTypes } from "./usePortTypes";

/**
 * The handle covers the port shape exactly, so the shape stays the visible mark; its `after`
 * box widens the area that starts a connection (UI_GUIDE.md §6). Its insets come from the
 * `--port-hit-x` / `--port-hit-y` custom properties, which keep the screen hit area large enough
 * at every zoom (R106 S4 (12)).
 */
const HANDLE =
  "!absolute !inset-0 !size-full !min-h-0 !min-w-0 !transform-none !rounded-none !border-0 !bg-transparent after:absolute after:inset-x-[calc(var(--port-hit-x,7px)*-1)] after:inset-y-[calc(var(--port-hit-y,7px)*-1)] after:content-['']";

/**
 * `after` box insets of a port handle, in unscaled px (R106 S4 (12)). A port is drawn at √scale
 * on screen, so the insets grow as the zoom shrinks and the hit area never drops below 24 × 16 px
 * (stacked) or 24 × 24 px (alone); below 25 % zoom the 25 % size is kept.
 */
function portHitInsets(scale: number): { x: number; yAlone: number; yStacked: number } {
  const root = Math.sqrt(Math.max(scale, 0.25));
  return {
    x: Math.max(7, Math.ceil((24 / root - PORT_SIZE) / 2)),
    yAlone: Math.max(7, Math.ceil((24 / root - PORT_SIZE) / 2)),
    yStacked: Math.max(3, Math.ceil((16 / root - PORT_SIZE) / 2)),
  };
}

/** Canvas scale in 1 % steps: the port scale curve follows the zoom, but not every wheel pixel redraws. */
const roundScale = (scale: number) => Math.round(scale * 100) / 100;

/** Zoom level of a canvas scale: 100 % near, 75 % middle, 50 % and below far (switch at the midpoints). */
function zoomLevel(scale: number): Zoom {
  return scale >= 0.875 ? "near" : scale >= 0.625 ? "middle" : "far";
}

/** Tiny `Spectra` mean preview for a peek sparkline (T6.10b: `width=64`, `max_lines=16`). */
const PEEK_PREVIEW = "/api/v1/projects/{project_id}/results/{result_key}/preview" as const;

/**
 * Near zoom on a done node: reads the node's stored outputs for its peek sparkline and accessible
 * name (T6.10b). Mounted only then, so every other zoom level or state sends no query at all.
 */
function NodePeek({
  nodeId,
  children,
}: {
  nodeId: string;
  children: (
    sparkline: readonly number[] | undefined,
    sparklineLabel: string | undefined,
  ) => ReactNode;
}) {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const { list } = useNodeOutputs(nodeId);
  const summaryPeek = extractPeekSparkline(list);
  const spectraOut = list.find((output) => output.port_type === "Spectra");
  // A `Spectra` output has no summary curve: its mean preview completes the peek (error-safe).
  const mean = useQuery({
    queryKey: ["peek-mean", projectId, spectraOut?.result_key],
    enabled: projectId !== undefined && summaryPeek === null && spectraOut !== undefined,
    queryFn: async (): Promise<number[]> => {
      const preview = decodePreview(
        await requestArrow(await getEngineConnection(), "get", PEEK_PREVIEW, {
          path: { project_id: projectId ?? "", result_key: spectraOut?.result_key ?? "" },
          query: { view: "spectra", width: 64, max_lines: 16 },
        }),
      );
      return Array.from(preview.mode === "density" ? preview.mean : meanSd(preview.y).mean);
    },
  });
  const peek = summaryPeek ?? extractPeekSparkline(list, mean.data);
  return <>{children(peek?.values, peek == null ? undefined : t(PEEK_ARIA_KEYS[peek.kind]))}</>;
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
  const hit = portHitInsets(scale);
  const widget = (sparkline: readonly number[] | undefined, sparklineLabel: string | undefined) => (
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
      sparkline={sparkline}
      sparklineLabel={sparklineLabel}
      zoom={zoom}
      scale={scale}
      runControl={runControl}
      portSlot={(port, side) => {
        const stacked = (side === "in" ? inputs : outputs).length > 1;
        return (
          <Handle
            id={port.name}
            type={side === "in" ? "target" : "source"}
            position={side === "in" ? Position.Left : Position.Right}
            // Above and below: less where ports of one side are stacked, so areas do not overlap.
            style={
              {
                "--port-hit-x": `${String(hit.x)}px`,
                "--port-hit-y": `${String(stacked ? hit.yStacked : hit.yAlone)}px`,
              } as CSSProperties
            }
            className={cn(HANDLE, hint(port, side))}
          />
        );
      }}
    />
  );
  return (
    <div className="relative">
      {/* The peek sparkline reads stored outputs: only a done node at near zoom may query (T6.10b). */}
      {zoom === "near" && state === "done" ? (
        <NodePeek nodeId={id}>{widget}</NodePeek>
      ) : (
        widget(undefined, undefined)
      )}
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
