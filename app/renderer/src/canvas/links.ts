// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/links.ts — the wires between two blocks as pairs of ports, for the "Edit
// links" window (EditLinksDialog.tsx): what is wired, what may be, and writing a new set back.
import type { Edge } from "@xyflow/react";

import type { BlockSummary } from "@/library/useBlocks";
import { endBatch, type PipelineNode, startBatch, usePipeline } from "@/state/pipeline";

import { type Compatibility, compatiblePorts, type Refusal, refusal } from "./connection";

/** One wire between the two blocks: an output of the first and an input of the second. */
export interface Link {
  sourceHandle: string;
  targetHandle: string;
}
/** The two blocks. */
export interface Ends {
  source: string;
  target: string;
}

export const sameLink = (a: Link, b: Link): boolean =>
  a.sourceHandle === b.sourceHandle && a.targetHandle === b.targetHandle;

const linkOf = (e: Edge): Link => ({
  sourceHandle: e.sourceHandle ?? "",
  targetHandle: e.targetHandle ?? "",
});
const isBetween =
  ({ source, target }: Ends) =>
  (e: Edge): boolean =>
    e.source === source && e.target === target;

/** The wires drawn between the two blocks, each pair of ports once. */
export function linksBetween(edges: readonly Edge[], ends: Ends): Link[] {
  return edges
    .filter(isBetween(ends))
    .map(linkOf)
    .filter((link, i, all) => all.findIndex((other) => sameLink(link, other)) === i);
}

interface Pipeline {
  nodes: readonly PipelineNode[];
  edges: readonly Edge[];
}

/**
 * Why two ports may not be wired, whatever else is wired between these two blocks: a pair that takes
 * the place of another one of them is allowed, one that needs an input fed by a third block is not.
 */
export function linkRefusal(
  link: Link,
  ends: Ends,
  { nodes, edges }: Pipeline,
  blocks: readonly BlockSummary[],
  compatibility: readonly Compatibility[],
): Refusal | null {
  const others = edges.filter((e) => !isBetween(ends)(e));
  return refusal({ ...ends, ...link }, nodes, others, blocks, compatibility);
}

/** The one pair that a wire dropped on the block would take: the best fit, if any. */
export function defaultLinks(
  ends: Ends,
  { nodes, edges }: Pipeline,
  blocks: readonly BlockSummary[],
  compatibility: readonly Compatibility[],
): Link[] {
  const [source, target] = [ends.source, ends.target].map((id) => nodes.find((n) => n.id === id));
  if (source === undefined || target === undefined) return [];
  const others = edges.filter((e) => !isBetween(ends)(e));
  return compatiblePorts(source, target, blocks, others, compatibility)
    .slice(0, 1)
    .map(({ sourcePort, targetPort }) => ({
      sourceHandle: sourcePort.port_id,
      targetHandle: targetPort.port_id,
    }));
}

/** `links` without `link` if it is there, else with it; an input that takes one wire (`!multiple`) changes over. */
export function toggleLink(links: readonly Link[], link: Link, multiple: boolean): Link[] {
  if (links.some((other) => sameLink(other, link))) {
    return links.filter((other) => !sameLink(other, link));
  }
  const free = multiple ? links : links.filter((other) => other.targetHandle !== link.targetHandle);
  return [...free, link];
}

/**
 * Make `links` the wires between the two blocks, as one undo entry. A wire that only goes to another
 * port keeps its place among the others: a block that takes several goes by their order.
 */
export function saveLinks(ends: Ends, links: readonly Link[]): void {
  const { edges } = usePipeline.getState();
  const before = linksBetween(edges, ends);
  const added = links.filter((link) => !before.some((other) => sameLink(link, other)));
  if (added.length === 0 && links.length === before.length) return;
  const next = edges.flatMap((e): Edge[] => {
    if (!isBetween(ends)(e)) return [e];
    const old = linkOf(e);
    if (links.some((link) => sameLink(link, old))) return [e];
    const sameInput = added.findIndex((link) => link.targetHandle === old.targetHandle);
    const at =
      sameInput >= 0
        ? sameInput
        : added.findIndex((link) => link.sourceHandle === old.sourceHandle);
    const [moved] = at < 0 ? [] : added.splice(at, 1);
    return moved === undefined ? [] : [{ ...e, ...moved }];
  });
  startBatch();
  usePipeline.setState({ edges: next });
  for (const link of added) usePipeline.getState().connect({ ...ends, ...link });
  endBatch();
}
