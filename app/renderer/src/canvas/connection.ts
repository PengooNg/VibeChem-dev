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
/** The name of a range whose dataset is not known: `series_1` was made from the automatic name. */
const nameOfId = (portId: string) =>
  portId.replace(/^(series|feature)_(\d+)$/, (_, kind: string, n: string) =>
    kind === "series" ? `Series ${n}` : `Feature ${n}`,
  );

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
  /** Block ids of the two ends, for node-specific semantic port labels and hover details. */
  sourceBlockId?: string;
  targetBlockId?: string;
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
    (blockOf(targetNode)?.inputs ?? []).map((targetPort) => ({
      sourcePort,
      targetPort,
      sourceBlockId: sourceNode.data.blockId,
      targetBlockId: targetNode.data.blockId,
      ...of,
    })),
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

/** Scientific role of a `Spectra`-typed port on a given block (wire compatibility stays `"Spectra"`). */
export type SpectraRole =
  | "spectra"
  | "numeric_features"
  | "features_target"
  | "features_class"
  | "grouped_samples"
  | "samples"
  | "test_samples";

/** Blocks whose `Spectra` ports require ordered numeric variables along a shared axis. */
const ORDERED_AXIS_BLOCKS = new Set([
  "preprocess.baseline",
  "preprocess.savgol",
  "preprocess.smooth",
  "preprocess.detrend",
  "preprocess.despike",
  "preprocess.snv",
  "preprocess.msc",
  "preprocess.emsc",
  "preprocess.convert",
  "preprocess.cut",
  "data.interpolate",
  "explore.integrate",
  "explore.snr",
  "plot.spectra",
  "plot.spectral_map",
]);

/** Supervised regression and Y-guided variable-selection / split blocks. */
const FEATURES_TARGET_BLOCKS = new Set([
  "model.pls",
  "model.pcr",
  "model.mlr",
  "model.ridge",
  "model.lasso",
  "model.elastic_net",
  "select.vip",
  "select.cars",
  "select.ipls",
  "select.jackknife",
  "select.selectivity_ratio",
  "select.spa",
  "split.spxy",
]);

/** Supervised classification blocks. */
const FEATURES_CLASS_BLOCKS = new Set([
  "model.plsda",
  "model.lda",
  "model.qda",
  "model.knn",
  "model.simca",
  "model.pca_lda",
]);

/** Group-aware splitting / CV blocks. */
const GROUPED_SAMPLE_BLOCKS = new Set([
  "validate.group_kfold",
  "split.by_group",
  "stats.anova",
  "stats.group_tests",
  "stats.rank_tests",
  "stats.ttest",
]);

/** General sample / CV fold blocks. */
const SAMPLE_BLOCKS = new Set([
  "split.random",
  "split.kennard_stone",
  "split.duplex",
  "split.by_column",
  "validate.kfold",
  "validate.loo",
  "validate.repeated_kfold",
  "validate.contiguous_blocks",
  "validate.venetian_blinds",
  "validate.monte_carlo",
  "validate.validation_folds",
]);

/** General numeric feature blocks (unsupervised / tabular X, no ordered axis required). */
const NUMERIC_FEATURE_BLOCKS = new Set([
  "preprocess.scale",
  "preprocess.autoscale",
  "preprocess.mean_centre",
  "preprocess.pareto",
  "preprocess.range_scale",
  "preprocess.shift_scale",
  "preprocess.normalise",
  "preprocess.normalise_reference",
  "preprocess.pca_denoise",
  "explore.pca",
  "explore.kmeans",
  "explore.hierarchical",
  "explore.correlation",
  "data.impute",
  "data.average",
  "data.select",
]);

/** Semantic role for a block's `Spectra`-typed ports, or `undefined` when unspecific (e.g. Dataset). */
export function spectraRoleOf(blockId: string | undefined): SpectraRole | undefined {
  if (blockId === undefined || blockId === "") return undefined;
  if (ORDERED_AXIS_BLOCKS.has(blockId)) return "spectra";
  if (FEATURES_TARGET_BLOCKS.has(blockId)) return "features_target";
  if (FEATURES_CLASS_BLOCKS.has(blockId)) return "features_class";
  if (GROUPED_SAMPLE_BLOCKS.has(blockId)) return "grouped_samples";
  if (SAMPLE_BLOCKS.has(blockId)) return "samples";
  if (NUMERIC_FEATURE_BLOCKS.has(blockId)) return "numeric_features";
  if (blockId === "validate.test_set") return "test_samples";
  if (blockId.startsWith("plot.")) return "numeric_features";
  return undefined;
}

const ROLE_TEXT: Readonly<
  Record<
    SpectraRole,
    { labelKey: string; labelDefault: string; detailKey: string; detailDefault: string }
  >
> = {
  spectra: {
    labelKey: "canvas.carries.role.spectra",
    labelDefault: "Spectra",
    detailKey: "canvas.carries.detail.spectra",
    detailDefault:
      "Numeric variables in order along one axis, such as wavelength, wavenumber or time",
  },
  numeric_features: {
    labelKey: "canvas.carries.role.numeric_features",
    labelDefault: "Numeric features",
    detailKey: "canvas.carries.detail.numeric_features",
    detailDefault: "Numeric feature columns (X)",
  },
  features_target: {
    labelKey: "canvas.carries.role.features_target",
    labelDefault: "Features & target",
    detailKey: "canvas.carries.detail.features_target",
    detailDefault: "Numeric features (X) with a numeric target (Y)",
  },
  features_class: {
    labelKey: "canvas.carries.role.features_class",
    labelDefault: "Features & class",
    detailKey: "canvas.carries.detail.features_class",
    detailDefault: "Numeric features (X) with class labels",
  },
  grouped_samples: {
    labelKey: "canvas.carries.role.grouped_samples",
    labelDefault: "Grouped samples",
    detailKey: "canvas.carries.detail.grouped_samples",
    detailDefault: "Samples with a group or replicate column",
  },
  samples: {
    labelKey: "canvas.carries.role.samples",
    labelDefault: "Samples",
    detailKey: "canvas.carries.detail.samples",
    detailDefault: "Sample rows for splitting or cross-validation",
  },
  test_samples: {
    labelKey: "canvas.carries.test",
    labelDefault: "Test samples",
    detailKey: "canvas.carries.detail.test_samples",
    detailDefault: "Samples the model has not seen",
  },
};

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

/** Parts of the samples: they are what their name says, whatever the block takes in. */
const PART_PORTS = new Set(["train", "test", "selected"]);
const roleOfPort = (port: NamedPort, blockId: string | undefined) =>
  port.port_type === "Spectra" && !PART_PORTS.has(port.port_id)
    ? spectraRoleOf(blockId)
    : undefined;

/**
 * What a port carries ("Spectra", "Numeric features", "Predictions", "Model"), for its dot,
 * wire tooltip, Edit links dialog, and the port picker. The port of a dataset is its range:
 * "Feature 1 [900, 1700]". Where two other `siblings` (the ports of its side) carry the same,
 * the port's own name tells them apart.
 */
export function portLabel(
  port: NamedPort,
  siblings: readonly NamedPort[],
  t: TFunction,
  blockId?: string,
): string {
  const { rangeName, bounds } = port;
  if (rangeName !== undefined || bounds !== undefined) {
    const name = rangeName ?? t("import.column_role.features");
    return bounds === undefined ? name : `${name} [${bounds.join(", ")}]`;
  }
  const words = wordsFor(port);
  const role = words === TYPE_WORDS.Spectra ? roleOfPort(port, blockId) : undefined;
  const label =
    role === undefined
      ? t(words)
      : t(ROLE_TEXT[role].labelKey, { defaultValue: ROLE_TEXT[role].labelDefault });
  if (siblings.filter((p) => wordsFor(p) === words).length < 2) return label;
  // Only a dataset gives the same spectra on several ports: its ranges, here without their dataset.
  return words === TYPE_WORDS.Spectra ? nameOfId(port.port_id) : `${label} (${port.port_id})`;
}

/** What the type of a port is called, reflecting `blockId`'s semantic `Spectra` role when known. */
export function typeLabel(port: NamedPort, t: TFunction, blockId?: string): string {
  const role = roleOfPort(port, blockId);
  return role === undefined
    ? t(TYPE_WORDS[port.port_type])
    : t(ROLE_TEXT[role].labelKey, { defaultValue: ROLE_TEXT[role].labelDefault });
}

/** Scientific requirement / hover subtitle for a port on `blockId`, or `undefined` when none. */
export function portHoverDetail(
  port: NamedPort,
  blockId: string | undefined,
  t: TFunction,
): string | undefined {
  const role = roleOfPort(port, blockId);
  if (role === undefined) return undefined;
  return t(ROLE_TEXT[role].detailKey, { defaultValue: ROLE_TEXT[role].detailDefault });
}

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
