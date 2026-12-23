// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/LibraryNode.tsx — a block of the pipeline on the canvas: its card, its
// connectable ports and which of the four states it is in (plan_phase7.md §6.2, §6.4).
//
// Every port keeps its own React Flow handle, on the arc at its dot, so saved edges stay as they
// are. While a wire is being drawn, the ports it may end on take over the arc (`connection.ts`).
import {
  type Edge,
  Handle,
  type NodeProps,
  Position,
  useConnection,
  useStore,
  useUpdateNodeInternals,
} from "@xyflow/react";
import type { TFunction } from "i18next";
import { type CSSProperties, useEffect } from "react";
import { useTranslation } from "react-i18next";

import type { Schemas } from "@/api/client";
import { issueText, nodeErrorText } from "@/api/errorText";
import { isEmptyDatasetId } from "@/data/importData";
import { formatSeconds } from "@/jobs/format";
import { type BlockSummary, useBlocks } from "@/library/useBlocks";
import { cancelActiveRun, startRun, useExecution } from "@/state/execution";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

import {
  BlockWidget,
  type PortPlace,
  type PortSide,
  type RingRunControl,
  type WidgetPort,
} from "./BlockWidget";
import { portLabel, refusal, toConnection } from "./connection";
import { type ArcSide, DOT_RADIUS, orderConnectedPorts } from "./nodeGeometry";
import { NodeMarkers } from "./NodeMarkers";
import { usePortTypes } from "./usePortTypes";

type Issue = Schemas["Issue"];

/** The handle is the dot itself; its `after` box, placed by the `--hit-*` properties, is the zone. */
const HANDLE =
  "!min-h-0 !min-w-0 !rounded-full !border-0 !bg-transparent after:absolute after:top-(--hit-top) after:left-(--hit-left) after:h-(--hit-height) after:w-(--hit-width) after:content-['']";

function handleStyle({ x, y, hit }: PortPlace): CSSProperties {
  const px = (value: number) => `${String(value)}px`;
  return {
    left: px(x),
    right: "auto",
    top: px(y),
    width: 2 * DOT_RADIUS,
    height: 2 * DOT_RADIUS,
    transform: "translate(-50%, -50%)",
    // Without a zone the dot lets a wire through to the port that takes it.
    pointerEvents: hit === null ? "none" : undefined,
    // From the card's corner to the dot's own corner.
    "--hit-left": px((hit?.left ?? x) - x + DOT_RADIUS),
    "--hit-top": px((hit?.top ?? y) - y + DOT_RADIUS),
    "--hit-width": px(hit?.width ?? 0),
    "--hit-height": px(hit?.height ?? 0),
  } as CSSProperties;
}

/** Canvas scale in 1 % steps: grab zones follow the zoom, but not every wheel pixel redraws. */
const roundScale = (scale: number) => Math.round(scale * 100) / 100;

/** A dataset block without a real dataset id (including the template placeholder `"dataset"`). */
const lacksData = (node: PipelineNode) =>
  node.data.blockId === "data.dataset" && isEmptyDatasetId(node.data.params?.["dataset_id"]);

/**
 * The output ports a block shows. A dataset with several named ranges lists them in `output_ports`
 * (DATA_MODEL.md §4.3); every other block, and a dataset with one range, has its declared ports.
 */
function outputPorts(block: BlockSummary, params: PipelineNode["data"]["params"]) {
  const list = params?.["output_ports"];
  if (block.block_id !== "data.dataset" || typeof list !== "string") return block.outputs;
  const ids = list.split(",").map((id) => id.trim());
  const named = [...new Set(ids)].filter((id) => /^[a-z][a-z0-9_]*$/.test(id));
  return named.length === 0
    ? block.outputs
    : named.map((port_id) => ({ port_id, port_type: "Spectra" as const }));
}

/** Required inputs without a wire, from the canvas itself, so they show and clear at once. */
const missingInputs = (id: string, block: BlockSummary | undefined, edges: readonly Edge[]) =>
  (block?.inputs ?? []).filter(
    (p) => p.required && !edges.some((e) => e.target === id && e.targetHandle === p.port_id),
  );

/** The engine's errors on a block; its missing-input ones lag behind `missingInputs`. */
const engineErrors = (id: string, issues: readonly Issue[]) =>
  issues.filter(
    (i) =>
      i.node_id === id && i.severity === "error" && i.code !== "PIPELINE_REQUIRED_INPUT_MISSING",
  );

/**
 * The locked block upstream that holds `id` up, or `null`: the nearest one that cannot run, else
 * one whose last run failed. Only that block shows the lock (§6.4, root cause only).
 */
function heldUpBy(
  id: string,
  edges: readonly Edge[],
  cannotRun: (id: string) => boolean,
  failed: (id: string) => boolean,
): string | null {
  const seen = new Set([id]);
  const visit = (at: string): string | null => {
    for (const e of edges) {
      if (e.target !== at || seen.has(e.source)) continue;
      seen.add(e.source);
      if (cannotRun(e.source)) return e.source;
      const root = visit(e.source);
      if (root !== null) return root;
      if (failed(e.source)) return e.source;
    }
    return null;
  };
  return visit(id);
}

/** What to connect: data, or the thing the port takes. */
function connectText(port: BlockSummary["inputs"][number], block: BlockSummary, t: TFunction) {
  return port.port_type === "Spectra"
    ? t("canvas.lock.connect_data", { defaultValue: "Connect data" })
    : t("canvas.lock.connect_port", {
        what: portLabel(port, block.inputs, t),
        defaultValue: "Connect: {{what}}",
      });
}

/** Wired ports of one side, top to bottom, as one string: a drag redraws only if the order changes. */
const useWiredPorts = (id: string, side: ArcSide) =>
  usePipeline((s) => orderConnectedPorts(s.edges, s.nodes, id, side).join("\n"))
    .split("\n")
    .filter((port) => port !== "");

export function LibraryNode({ id, data, selected }: NodeProps<PipelineNode>) {
  const { t } = useTranslation();
  const blocks = useBlocks().data;
  const compatibility = usePortTypes().data?.compatibility;
  const edges = usePipeline((s) => s.edges);
  const run = useRun((s) => s.nodes[id]);
  const project = useProject((s) => s.project);
  const checked = useProject((s) => s.checked);
  const autoRun = useExecution((s) => s.autoRun);
  const manual = useExecution((s) => s.manualRunId !== null);
  const scale = useStore((s) => roundScale(s.transform[2]));
  const from = useConnection((c) =>
    c.inProgress ? { nodeId: c.fromNode.id, id: c.fromHandle.id, type: c.fromHandle.type } : null,
  );
  const wiredIn = useWiredPorts(id, "left");
  const wiredOut = useWiredPorts(id, "right");
  // `validate` lists nodes whose results are out of date; a live run state wins.
  const isStale = (nodeId: string) => checked?.staleNodes.includes(nodeId) === true;
  const issues = checked?.issues ?? [];
  const failedNodes = useRun((s) =>
    Object.keys(s.nodes)
      .filter((nodeId) => s.nodes[nodeId]?.state === "error")
      .join("\n"),
  ).split("\n");
  const blockerId = usePipeline((s) => {
    const cannotRun = (nodeId: string) => {
      const node = s.nodes.find((n) => n.id === nodeId);
      if (node === undefined) return false;
      const block = blocks?.find((b) => b.block_id === node.data.blockId);
      return (
        lacksData(node) ||
        missingInputs(nodeId, block, s.edges).length > 0 ||
        engineErrors(nodeId, issues).length > 0
      );
    };
    const failed = (nodeId: string) => failedNodes.includes(nodeId) && !isStale(nodeId);
    return heldUpBy(id, s.edges, cannotRun, failed);
  });
  const blockerData = usePipeline((s) => s.nodes.find((n) => n.id === blockerId)?.data);
  const block = blocks?.find((b) => b.block_id === data.blockId);

  const outputs = block === undefined ? [] : outputPorts(block, data.params);

  // React Flow measures handles once: tell it when dots move along an arc, come or go.
  const updateNodeInternals = useUpdateNodeInternals();
  const ports = outputs.map((p) => p.port_id).join();
  const layout = `${wiredIn.join()}|${wiredOut.join()}|${String(block !== undefined)}|${ports}`;
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, layout, updateNodeInternals]);

  if (blocks === undefined || block === undefined) return null; // the block list is still loading

  const nameOf = (of: PipelineNode["data"]) =>
    of.label ?? t(blocks.find((b) => b.block_id === of.blockId)?.title_key ?? of.blockId);

  /** May the wire being drawn end on this port? `undefined` without one, or on its own side. */
  const accepts = (port: string, type: "source" | "target"): boolean | undefined => {
    const wire = from === null ? null : toConnection(from, { nodeId: id, id: port, type });
    if (wire === null || compatibility === undefined) return undefined;
    // Read, not subscribed: a subscription would redraw every node on every drag frame.
    const { nodes } = usePipeline.getState();
    // Only a wire's source can be a dataset, so its own ports may stand in for the declared ones.
    const params = nodes.find((n) => n.id === wire.source)?.data.params;
    const withPorts = blocks.map((b) =>
      b.block_id === "data.dataset" ? { ...b, outputs: outputPorts(b, params) } : b,
    );
    return refusal(wire, nodes, edges, withPorts, compatibility) === null;
  };
  const widgetPorts = (
    list: readonly BlockSummary["outputs"][number][],
    type: "source" | "target",
    wired: readonly string[],
  ): WidgetPort[] => {
    const rank = (port: string) => (wired.includes(port) ? wired.indexOf(port) : wired.length);
    return [...list]
      .sort((a, b) => rank(a.port_id) - rank(b.port_id))
      .map((p) => ({
        name: p.port_id,
        type: p.port_type,
        connected: wired.includes(p.port_id),
        accepts: accepts(p.port_id, type),
      }));
  };

  const live = run?.state ?? "idle";
  const busy = live === "queued" || live === "running";
  const state = isStale(id) && !busy ? "stale" : live;
  const isData = block.block_id === "data.dataset";
  const noData = lacksData({ data } as PipelineNode);

  // Locked: what this block itself lacks. A failed run counts unless a block upstream is locked.
  const lacks = [
    ...(noData
      ? [t("canvas.lock.choose_dataset", { defaultValue: "Import or choose a dataset" })]
      : []),
    ...missingInputs(id, block, edges).map((p) => connectText(p, block, t)),
    ...engineErrors(id, issues).map((i) => issueText(i, block.block_id, t)),
  ];
  const locked =
    lacks.length === 0 && state === "error" && blockerId === null
      ? [nodeErrorText(run?.error, t)]
      : lacks;
  const waitingFor =
    lacks.length === 0 && blockerData !== undefined
      ? t("canvas.waiting_for", {
          name: nameOf(blockerData),
          defaultValue: "Waiting for {{name}}",
        })
      : undefined;
  const runnable = project !== null && !isData && lacks.length === 0 && waitingFor === undefined;

  const name = nameOf(data);
  const runHere = () => {
    void startRun({ targets: [id], lane: "manual" });
  };
  let runControl: RingRunControl | undefined;
  if (project !== null && !isData && busy) {
    runControl = {
      action: "stop",
      label: t("canvas.stop_block", { name }),
      onTrigger: () => {
        void cancelActiveRun();
      },
    };
  } else if (runnable) {
    const estS = checked?.estS?.[id] ?? null;
    runControl = {
      action: "run",
      label:
        estS !== null
          ? t("canvas.run_block_est", { name, est: formatSeconds(estS) })
          : t("canvas.run_block", { name }),
      onTrigger: runHere,
    };
  }
  // Auto-run takes light blocks unless pinned; a manual run already under way takes no second one.
  const auto = autoRun && (data.autoRun ?? block.cost === "light");
  const waits = runnable && !auto && !manual && (state === "idle" || state === "stale");

  const warnings = issues
    .filter((i) => i.node_id === id && i.severity === "warning")
    .map((i) => issueText(i, block.block_id, t));

  const handle = (port: WidgetPort, side: PortSide, place: PortPlace) => {
    const siblings = side === "in" ? block.inputs : outputs;
    return (
      <Handle
        id={port.name}
        type={side === "in" ? "target" : "source"}
        position={side === "in" ? Position.Left : Position.Right}
        title={portLabel({ port_id: port.name, port_type: port.type }, siblings, t)}
        style={handleStyle(place)}
        className={HANDLE}
      />
    );
  };
  return (
    <div className="relative">
      <BlockWidget
        glyph={block.block_id}
        titleKey={block.title_key}
        state={state}
        lane={manual ? "manual" : "auto"}
        progress={run?.progress}
        hasResult={isData ? !noData : run?.stored === true || state === "done"}
        waitingFor={waitingFor}
        locked={locked}
        wait={
          waits
            ? {
                label: t("canvas.waits_for_run", {
                  name,
                  defaultValue: "{{name}} waits for Run. Click to run it.",
                }),
                onTrigger: runHere,
              }
            : undefined
        }
        warning={warnings.length > 0 ? warnings : run?.warning}
        selected={selected}
        fitted={block.fitted}
        inputs={widgetPorts(block.inputs, "target", wiredIn)}
        outputs={widgetPorts(outputs, "source", wiredOut)}
        scale={scale}
        runControl={runControl}
        portSlot={handle}
      />
      <NodeMarkers
        validates={
          block.block_class === "validate" && block.outputs.some((p) => p.port_type === "Results")
        }
        locked={locked.length > 0}
      />
    </div>
  );
}
