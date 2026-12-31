// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/connection.ts — may an edge be drawn, and if not, why (DATA_MODEL.md §4.4).
//
// The type rule is the engine's: equal types or a pair listed by `GET /port-types` (no pairs here).
// The graph rules the engine also checks on validate are checked here too, so the canvas can
// refuse at once; the reason uses the engine's error code, message key and params (§7).
import type { Connection, Edge, HandleType } from "@xyflow/react";
import type { TFunction } from "i18next";

import type { Schemas } from "@/api/client";
import { codedText } from "@/api/errorText";
import type { BlockSummary } from "@/library/useBlocks";

export type Compatibility = Schemas["Compatibility"];

export interface Refusal {
  code:
    | "PIPELINE_PORT_TYPE_MISMATCH"
    | "PIPELINE_INPUT_MULTIPLE_EDGES"
    | "PIPELINE_CYCLE"
    | "PIPELINE_PORT_UNKNOWN"
    | "BLOCK_INPUT_REQUIREMENT_MISSING";
  params: Record<string, string>;
}

interface CanvasNode {
  id: string;
  data: { blockId: string; params?: Readonly<Record<string, unknown>> };
}

type InputPort = BlockSummary["inputs"][number];
/** The range of a dataset that a port gives, as far as it is known. */
interface PortRange {
  rangeName?: string;
  /** Its lowest and highest axis value. */
  bounds?: readonly [string, string];
}
export type OutputPort = BlockSummary["outputs"][number] & PortRange;

/** What the ports need of `DatasetInfo`: the ranges a dataset was imported with. */
export type KnownDataset = Pick<Schemas["DatasetInfo"], "dataset_id"> &
  Partial<Pick<Schemas["DatasetInfo"], "outputs">>;

/** The port of a dataset that names no ranges: its first one (DATA_MODEL.md §4.3). */
const DATASET_PORT = "spectra";
const crisp = (value: number) => String(Number(value.toPrecision(6)));
/** The name of a range whose dataset is not known: `feature_1` was made from the automatic name. */
const nameOfId = (portId: string) => portId.replace(/^feature_(\d+)$/, "Feature $1");

/** `port` of the dataset `datasetId` with the name and the ends of its range. */
export function withRange(
  port: OutputPort,
  datasetId: unknown,
  datasets: readonly KnownDataset[] = [],
): OutputPort {
  const outputs = datasets.find((d) => d.dataset_id === datasetId)?.outputs ?? [];
  const range =
    outputs.find((o) => o.port_id === port.port_id) ??
    (port.port_id === DATASET_PORT ? outputs[0] : undefined);
  if (range === undefined) return port;
  const { name, axis } = range;
  return {
    ...port,
    // The engine calls the one range that the user did not name after its port.
    ...(name === DATASET_PORT ? {} : { rangeName: name }),
    bounds: [crisp(axis.min), crisp(axis.max)],
  };
}

/**
 * The output ports a block shows. A dataset with several named ranges lists them in `output_ports`
 * (DATA_MODEL.md §4.3); every other block, and a dataset with one range, has its declared ports.
 * With the project's `datasets`, the ports of a dataset know their range (`portLabel`).
 */
export function outputPorts(
  block: BlockSummary,
  params: CanvasNode["data"]["params"],
  datasets?: readonly KnownDataset[],
): readonly OutputPort[] {
  if (block.block_id !== "data.dataset") return block.outputs;
  const list = params?.["output_ports"];
  const ids = typeof list === "string" ? list.split(",").map((id) => id.trim()) : [];
  const named = [...new Set(ids)].filter((id) => /^[a-z][a-z0-9_]*$/.test(id));
  const ports: readonly OutputPort[] =
    named.length === 0
      ? block.outputs
      : named.map((port_id) => ({
          port_id,
          port_type: "Spectra" as const,
          rangeName: nameOfId(port_id),
        }));
  return ports.map((port) => withRange(port, params?.["dataset_id"], datasets));
}

/**
 * An unsupervised model into a validation block: nothing to validate it against (RISKS R131). The
 * same rule as the engine's `refuses_unsupervised_model`: the source learns from `Spectra` and
 * needs neither Y nor classes (PCA, k-means). A model passed on by a validation block, which has no
 * `Spectra` input to judge it by, was checked further upstream.
 */
function unsupervisedModel(
  source: BlockSummary,
  from: OutputPort,
  target: BlockSummary,
  to: InputPort,
): boolean {
  if (target.block_class !== "validate") return false;
  if (from.port_type !== "Model" || to.port_type !== "Model") return false;
  const spectra = source.inputs.filter((p) => p.port_type === "Spectra");
  return (
    spectra.length > 0 &&
    !spectra.some((p) => p.requires?.some((r) => r === "y" || r === "classes") === true)
  );
}

/** Why `c` may not be drawn, or `null` when it may. */
export function refusal(
  c: Connection,
  nodes: readonly CanvasNode[],
  edges: readonly Edge[],
  blocks: readonly BlockSummary[],
  compatibility: readonly Compatibility[],
): Refusal | null {
  const dataOf = (id: string) => nodes.find((n) => n.id === id)?.data;
  const [sourceData, targetData] = [dataOf(c.source), dataOf(c.target)];
  const source = blocks.find((b) => b.block_id === sourceData?.blockId);
  const target = blocks.find((b) => b.block_id === targetData?.blockId);
  const from =
    source && outputPorts(source, sourceData?.params).find((p) => p.port_id === c.sourceHandle);
  const to = target?.inputs.find((p) => p.port_id === c.targetHandle);
  if (source === undefined || target === undefined || from === undefined || to === undefined) {
    return { code: "PIPELINE_PORT_UNKNOWN", params: { direction: from ? "input" : "output" } };
  }
  const [fromType, toType] = [from.port_type, to.port_type];
  if (!typesMatch(fromType, toType, compatibility)) {
    return {
      code: "PIPELINE_PORT_TYPE_MISMATCH",
      params: {
        from_port: from.port_id,
        to_port: to.port_id,
        from_type: fromType,
        to_type: toType,
      },
    };
  }
  if (unsupervisedModel(source, from, target, to)) {
    return {
      code: "BLOCK_INPUT_REQUIREMENT_MISSING",
      params: { requirement: "predictive_model", port: to.port_id },
    };
  }
  // An input takes one wire; one that takes several still takes each output only once.
  const taken = edges.some(
    (e) =>
      e.target === c.target &&
      e.targetHandle === to.port_id &&
      (!to.multiple || (e.source === c.source && e.sourceHandle === from.port_id)),
  );
  if (taken) {
    return { code: "PIPELINE_INPUT_MULTIPLE_EDGES", params: { to_port: to.port_id } };
  }
  // A loop: the new edge's target already reaches its source.
  const seen = new Set<string>();
  const stack = [c.target];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (id === c.source) return { code: "PIPELINE_CYCLE", params: {} };
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of edges) if (e.source === id) stack.push(e.target);
  }
  return null;
}

/** The engine's type rule: equal types, or a pair listed by `GET /port-types`. */
export function typesMatch(
  fromType: string,
  toType: string,
  compatibility: readonly Compatibility[],
): boolean {
  return fromType === toType || compatibility.some((r) => r.from === fromType && r.to === toType);
}

/**
 * The first port of `block` a wire dragged from a `type` port may end on: an input when the wire
 * starts at an output (`from` = "source"), an output when it starts at an input; else `null`.
 */
export function matchingPort(
  block: BlockSummary,
  from: HandleType,
  type: string,
  compatibility: readonly Compatibility[],
): string | null {
  const port =
    from === "source"
      ? block.inputs.find((p) => typesMatch(type, p.port_type, compatibility))
      : block.outputs.find((p) => typesMatch(p.port_type, type, compatibility));
  return port?.port_id ?? null;
}

export interface PortPair {
  sourcePort: OutputPort;
  targetPort: InputPort;
  /** The dataset of the source, whose ranges name its ports (`withRange`). */
  datasetId?: string;
}

/**
 * Every wire that may be drawn from `sourceNode` to `targetNode`, best first: equal port types
 * before conversions, then required inputs before optional ones. With one pair the canvas connects
 * at once; with more it asks (`PortPickerPopover`). To move an existing wire to another port,
 * leave that wire out of `edges`.
 */
export function compatiblePorts(
  sourceNode: CanvasNode,
  targetNode: CanvasNode,
  blocks: readonly BlockSummary[],
  edges: readonly Edge[],
  compatibility: readonly Compatibility[],
): PortPair[] {
  const blockOf = (node: CanvasNode) => blocks.find((b) => b.block_id === node.data.blockId);
  const nodes = [sourceNode, targetNode];
  const source = blockOf(sourceNode);
  const outputs = source === undefined ? [] : outputPorts(source, sourceNode.data.params);
  const id = sourceNode.data.params?.["dataset_id"];
  const of = source?.block_id === "data.dataset" && typeof id === "string" ? { datasetId: id } : {};
  const pairs = outputs.flatMap((sourcePort) =>
    (blockOf(targetNode)?.inputs ?? []).map((targetPort) => ({ sourcePort, targetPort, ...of })),
  );
  const rank = ({ sourcePort, targetPort }: PortPair) =>
    (sourcePort.port_type === targetPort.port_type ? 0 : 2) + (targetPort.required ? 0 : 1);
  return pairs
    .filter(({ sourcePort, targetPort }) => {
      const wire = {
        source: sourceNode.id,
        sourceHandle: sourcePort.port_id,
        target: targetNode.id,
        targetHandle: targetPort.port_id,
      };
      return refusal(wire, nodes, edges, blocks, compatibility) === null;
    })
    .sort((a, b) => rank(a) - rank(b));
}

/** A port as it is named: `Figure` may be newer than the generated API types. */
interface NamedPort extends PortRange {
  port_id: string;
  port_type: OutputPort["port_type"] | "Figure";
}

/** The words for what a port type carries. */
const TYPE_WORDS: Readonly<Record<NamedPort["port_type"], string>> = {
  Spectra: "canvas.carries.spectra",
  Table: "canvas.carries.table",
  Model: "canvas.carries.model",
  Transform: "canvas.carries.transform",
  Folds: "canvas.carries.folds",
  Results: "canvas.carries.results",
  ImageCube: "canvas.carries.image_cube",
  // `Figure` is named by its port-type key (`GET /port-types` `description_key`).
  Figure: "ports.figure",
};
/** Ports whose id says more than their type: `canvas.carries.<port_id>`. */
const NAMED_PORTS = new Set(
  "reference target_axis train test selected y y_transform predictions scores clusters correlation dendrogram features summary".split(
    " ",
  ),
);
const wordsFor = (port: NamedPort) =>
  NAMED_PORTS.has(port.port_id) ? `canvas.carries.${port.port_id}` : TYPE_WORDS[port.port_type];

/**
 * What a port carries ("Predictions", "Model"), for its dot and the port picker. The port of a
 * dataset is its range: "Feature 1 [900, 1700]". Where two other `siblings` (the ports of its side)
 * carry the same, the port's own name tells them apart.
 */
export function portLabel(port: NamedPort, siblings: readonly NamedPort[], t: TFunction): string {
  const { rangeName, bounds } = port;
  if (rangeName !== undefined || bounds !== undefined) {
    const name = rangeName ?? t("import.column_role.features");
    return bounds === undefined ? name : `${name} [${bounds.join(", ")}]`;
  }
  const words = wordsFor(port);
  const label = t(words);
  if (siblings.filter((p) => wordsFor(p) === words).length < 2) return label;
  // Only a dataset gives the same spectra on several ports: its ranges, here without their dataset.
  return words === TYPE_WORDS.Spectra ? nameOfId(port.port_id) : `${label} (${port.port_id})`;
}

/** What the type of a port is called, whatever the port itself is called. */
export const typeLabel = (port: NamedPort, t: TFunction): string => t(TYPE_WORDS[port.port_type]);

interface End {
  nodeId: string;
  id?: string | null;
  type: HandleType;
}

/** The edge between two handle ends, output first; `null` for two outputs or two inputs. */
export function toConnection(a: End, b: End): Connection | null {
  if (a.type === b.type) return null;
  const [out, inp] = a.type === "source" ? [a, b] : [b, a];
  return {
    source: out.nodeId,
    sourceHandle: out.id ?? null,
    target: inp.nodeId,
    targetHandle: inp.id ?? null,
  };
}

/** User-visible reason: the engine's message for the code (`vibechem_core.errors.message_key`). */
export function refusalText(r: Refusal, t: TFunction): string {
  const [area = "", ...name] = r.code.toLowerCase().split("_");
  return codedText(`errors.${area}.${name.join("_")}`, r.params, t);
}
