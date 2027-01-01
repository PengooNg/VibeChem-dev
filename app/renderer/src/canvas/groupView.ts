// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/groupView.ts — what the canvas draws for groups and frames (T4.13b,
// DATA_MODEL.md §6.3, ADR-012). The saved pipeline stays flat; a collapsed group is drawn as one
// block whose outer ports come from the edges that cross its blocks, and the edges are redrawn onto it.
import type { Edge } from "@xyflow/react";

import type { Frame, Group, PipelineNode } from "@/state/pipeline";

import { CARD_HEIGHT, CARD_WIDTH } from "./nodeGeometry";

/** Fallback size of a block that is not measured yet, canvas px. */
const FALLBACK = { width: CARD_WIDTH, height: CARD_HEIGHT };
/** Space between a region's border and its blocks; the top one leaves room for the label. */
const PAD = { side: 20, top: 40, bottom: 20 };

export interface OuterPort {
  /** Handle id on the group block: `<node>:<port>`. */
  handle: string;
  node: string;
  port: string;
}
export interface GroupPorts {
  inputs: OuterPort[];
  outputs: OuterPort[];
}

export interface GroupData extends Record<string, unknown> {
  groupId: string;
  label: string;
  ports: GroupPorts;
  /** The blocks the group stands for. */
  members: string[];
}
export interface RegionData extends Record<string, unknown> {
  kind: "group" | "frame";
  id: string;
  label: string;
  color: string | null;
  members: string[];
}

export type ViewNode =
  | PipelineNode
  | {
      id: string;
      type: "collapsedGroup";
      position: { x: number; y: number };
      data: GroupData;
      selectable: false;
      selected?: boolean;
      draggable: false;
      deletable: false;
      measured?: { width: number; height: number };
    }
  | {
      id: string;
      type: "region";
      position: { x: number; y: number };
      data: RegionData;
      width: number;
      height: number;
      zIndex: number;
      selectable: false;
      selected?: boolean;
      draggable: false;
      deletable: false;
      focusable: false;
    };

const handleOf = (node: string, port: string) => `${node}:${port}`;

/** The outer ports of a group: the ends of edges that cross from outside to inside and back. */
export function outerPorts(group: Group, edges: readonly Edge[]): GroupPorts {
  const inside = new Set(group.node_ids);
  const seen = new Set<string>();
  const ports: GroupPorts = { inputs: [], outputs: [] };
  for (const e of edges) {
    const [from, to] = [inside.has(e.source), inside.has(e.target)];
    if (from === to) continue;
    const [node, port, list] = to
      ? [e.target, e.targetHandle ?? "", ports.inputs]
      : [e.source, e.sourceHandle ?? "", ports.outputs];
    const handle = handleOf(node, port);
    if (seen.has(`${to ? "i" : "o"}${handle}`)) continue;
    seen.add(`${to ? "i" : "o"}${handle}`);
    list.push({ handle, node, port });
  }
  return ports;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
const rectOf = (n: {
  position: { x: number; y: number };
  measured?: { width?: number; height?: number };
}): Rect => ({
  x: n.position.x,
  y: n.position.y,
  width: n.measured?.width ?? FALLBACK.width,
  height: n.measured?.height ?? FALLBACK.height,
});
function union(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x, y, width: right - x, height: bottom - y };
}

export interface View {
  nodes: ViewNode[];
  edges: Edge[];
}

/**
 * The nodes and edges to draw. `entered`: only that group's blocks. Otherwise collapsed groups are
 * one `collapsedGroup` node each (not React Flow's built-in `group` box), and frames and expanded
 * groups get a `region` node behind their blocks.
 * `sizes` holds the measured sizes of the group nodes (they are rebuilt on every render).
 */
export function groupView(
  nodes: readonly PipelineNode[],
  edges: readonly Edge[],
  groups: readonly Group[],
  frames: readonly Frame[],
  entered: string | null,
  sizes: Readonly<Record<string, { width: number; height: number }>> = {},
): View {
  const inside = groups.find((g) => g.group_id === entered);
  if (inside !== undefined) {
    const own = new Set(inside.node_ids);
    return {
      nodes: nodes.filter((n) => own.has(n.id)),
      edges: edges.filter((e) => own.has(e.source) && own.has(e.target)),
    };
  }

  const owner = new Map<string, string>(); // block → collapsed group drawn instead of it
  for (const g of groups) {
    if (g.collapsed === true) for (const id of g.node_ids) owner.set(id, g.group_id);
  }
  const shown: ViewNode[] = nodes.filter((n) => !owner.has(n.id));
  const rects = new Map<string, Rect>(nodes.map((n) => [n.id, rectOf(n)]));
  for (const g of groups) {
    if (g.collapsed !== true) continue;
    const box = union(g.node_ids.flatMap((id) => rects.get(id) ?? []));
    if (box === null) continue;
    const size = sizes[g.group_id] ?? { width: box.width, height: FALLBACK.height };
    rects.set(g.group_id, { x: box.x, y: box.y, ...size });
    shown.push({
      id: g.group_id,
      type: "collapsedGroup",
      position: { x: box.x, y: box.y },
      selectable: false,
      draggable: false,
      deletable: false,
      measured: sizes[g.group_id],
      data: {
        groupId: g.group_id,
        label: g.label,
        ports: outerPorts(g, edges),
        members: g.node_ids,
      },
    });
  }

  const regionFor = (
    kind: "group" | "frame",
    id: string,
    label: string,
    color: string | null,
    members: readonly string[],
  ): ViewNode[] => {
    const parts = new Set(members.map((m) => owner.get(m) ?? m));
    const box = union([...parts].flatMap((p) => rects.get(p) ?? []));
    if (box === null) return [];
    return [
      {
        id: `region:${id}`,
        type: "region",
        position: { x: box.x - PAD.side, y: box.y - PAD.top },
        width: box.width + 2 * PAD.side,
        height: box.height + PAD.top + PAD.bottom,
        zIndex: kind === "group" ? -2 : -1,
        selectable: false,
        draggable: false,
        deletable: false,
        focusable: false,
        data: { kind, id, label, color, members: [...members] },
      },
    ];
  };
  const regions: ViewNode[] = [
    ...groups.flatMap((g) =>
      g.collapsed === true ? [] : regionFor("group", g.group_id, g.label, null, g.node_ids),
    ),
    ...frames.flatMap((f) =>
      regionFor("frame", f.frame_id, f.label, f.color ?? null, f.node_ids ?? []),
    ),
  ];

  const out: Edge[] = [];
  for (const e of edges) {
    const [a, b] = [owner.get(e.source), owner.get(e.target)];
    if (a !== undefined && a === b) continue; // inside one collapsed group
    out.push({
      ...e,
      source: a ?? e.source,
      sourceHandle: a === undefined ? e.sourceHandle : handleOf(e.source, e.sourceHandle ?? ""),
      target: b ?? e.target,
      targetHandle: b === undefined ? e.targetHandle : handleOf(e.target, e.targetHandle ?? ""),
    });
  }
  return { nodes: [...regions, ...shown], edges: out };
}
