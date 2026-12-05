// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/SkeletonCanvas.tsx — walking-skeleton canvas: two fixed blocks, Dataset → SNV.
//
// Blocks from the library can be added (drop, click or Enter). The real editable pipeline canvas
// comes in T4.06; here nothing can be moved or connected.
import "@xyflow/react/dist/style.css";

import { Background, type Edge, ReactFlow, type ReactFlowInstance } from "@xyflow/react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { BLOCK_DRAG_TYPE } from "@/library/dragType";
import { useBlocks } from "@/library/useBlocks";
import datasetGlyph from "@/ui/glyphs/dataset.svg";
import snvGlyph from "@/ui/glyphs/snv.svg";

import { BlockNode, type BlockNodeType, type RunState } from "./BlockNode";
import { LibraryNode, type LibraryNodeType } from "./LibraryNode";
import { type PlacedBlock, placedNodes } from "./placedBlocks";

const NODE_TYPES = { block: BlockNode, library: LibraryNode };
const FIT = { padding: 0.4, maxZoom: 1.25 };
const EDGES: Edge[] = [{ id: "e-dataset-snv", source: "dataset", target: "snv" }];

interface SkeletonCanvasProps {
  state: RunState;
  /** Spectra × points of the output, once a run is done. */
  shape?: { rows: number; cols: number };
  placed: readonly PlacedBlock[];
  onPlace: (block: PlacedBlock) => void;
}

export function SkeletonCanvas({ state, shape, placed, onPlace }: SkeletonCanvasProps) {
  const { t } = useTranslation();
  const blocks = useBlocks().data ?? [];
  const flow = useRef<ReactFlowInstance<BlockNodeType | LibraryNodeType> | null>(null);
  // A block added without a drop point may land outside the view: bring everything into view.
  const unplaced = placed.filter((p) => p.position === undefined).length;
  useEffect(() => {
    if (unplaced === 0) return;
    const frame = requestAnimationFrame(() => void flow.current?.fitView(FIT));
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [unplaced]);
  const nodes: BlockNodeType[] = [
    {
      id: "dataset",
      type: "block",
      ariaLabel: t("blocks.data.dataset.title"),
      position: { x: 0, y: 0 },
      data: {
        titleKey: "blocks.data.dataset.title",
        summary: t("datasets.gasoline_nir"),
        blockClass: "data",
        glyph: datasetGlyph,
        state,
        input: false,
        output: true,
      },
    },
    {
      id: "snv",
      type: "block",
      ariaLabel: t("blocks.preprocess.snv.title"),
      position: { x: 260, y: 0 },
      data: {
        titleKey: "blocks.preprocess.snv.title",
        tipKey: "blocks.preprocess.snv.tip",
        summary: t("blocks.preprocess.snv.summary"),
        blockClass: "preprocess",
        glyph: snvGlyph,
        state,
        input: true,
        output: false,
        ...(state === "done" && shape !== undefined
          ? { dataHere: t("canvas.data_here", { rows: shape.rows, cols: shape.cols }) }
          : {}),
      },
    },
  ];
  return (
    <ReactFlow<BlockNodeType | LibraryNodeType>
      aria-label={t("canvas.label")}
      nodes={[...nodes, ...placedNodes(placed, blocks, (block) => t(block.title_key))]}
      edges={EDGES}
      nodeTypes={NODE_TYPES}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      fitView
      fitViewOptions={FIT}
      onInit={(instance) => {
        flow.current = instance;
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(BLOCK_DRAG_TYPE)) return;
        event.preventDefault(); // allows the drop
        event.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(event) => {
        const blockId = event.dataTransfer.getData(BLOCK_DRAG_TYPE);
        if (flow.current === null || !blocks.some((b) => b.block_id === blockId)) return;
        event.preventDefault();
        const point = { x: event.clientX, y: event.clientY };
        onPlace({ blockId, position: flow.current.screenToFlowPosition(point) });
      }}
    >
      <Background gap={16} size={1} color="var(--border)" />
    </ReactFlow>
  );
}
