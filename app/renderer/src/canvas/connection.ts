// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/connection.ts — may an edge be drawn, and if not, why (DATA_MODEL.md §4.4).
//
// The type rule is the engine's: equal types or a pair listed by `GET /port-types` (no pairs here).
// The two graph rules the engine also checks on validate are checked here too, so the canvas can
// refuse at once; the reason uses the engine's error code, message key and params (§7).
import type { Connection, Edge, HandleType } from "@xyflow/react";
import type { TFunction } from "i18next";

import type { Schemas } from "@/api/client";
import type { BlockSummary } from "@/library/useBlocks";

export type Compatibility = Schemas["Compatibility"];

export interface Refusal {
  code:
    | "PIPELINE_PORT_TYPE_MISMATCH"
    | "PIPELINE_INPUT_MULTIPLE_EDGES"
    | "PIPELINE_CYCLE"
    | "PIPELINE_PORT_UNKNOWN";
  params: Record<string, string>;
}

interface CanvasNode {
  id: string;
  data: { blockId: string };
}

/** Why `c` may not be drawn, or `null` when it may. */
export function refusal(
  c: Connection,
  nodes: readonly CanvasNode[],
  edges: readonly Edge[],
  blocks: readonly BlockSummary[],
  compatibility: readonly Compatibility[],
): Refusal | null {
  const block = (id: string) => {
    const blockId = nodes.find((n) => n.id === id)?.data.blockId;
    return blocks.find((b) => b.block_id === blockId);
  };
  const from = block(c.source)?.outputs.find((p) => p.port_id === c.sourceHandle);
  const to = block(c.target)?.inputs.find((p) => p.port_id === c.targetHandle);
  if (from === undefined || to === undefined) {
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
  if (!to.multiple && edges.some((e) => e.target === c.target && e.targetHandle === to.port_id)) {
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

/** User-visible reason: the engine's message key for the code (`vibechem_core.errors.message_key`). */
export function refusalText(r: Refusal, t: TFunction): string {
  const [area = "", ...name] = r.code.toLowerCase().split("_");
  return t(`errors.${area}.${name.join("_")}`, r.params);
}
