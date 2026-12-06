// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/SkeletonCanvas.tsx — pipeline canvas: blocks from the library, typed
// connections (UI_GUIDE.md §6, §8), plus the two fixed walking-skeleton blocks Dataset → SNV.
// Navigation (T4.06e): minimap and zoom controls, §8 shortcuts, undo/redo of the drawn pipeline.
//
// shortcut: the skeleton blocks and the Run button stay fixed and unconnectable until T4.06b
// runs the drawn pipeline itself.
import "@xyflow/react/dist/style.css";

import {
  Background,
  Controls,
  type Dimensions,
  type Edge,
  type FinalConnectionState,
  MiniMap,
  type NodeChange,
  ReactFlow,
  type ReactFlowInstance,
  type XYPosition,
} from "@xyflow/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { BLOCK_DRAG_TYPE, LIBRARY_SEARCH_ID } from "@/library/dragType";
import { useBlocks } from "@/library/useBlocks";
import { endBatch, type PipelineNode, startBatch, usePipeline } from "@/state/pipeline";
import datasetGlyph from "@/ui/glyphs/dataset.svg";
import snvGlyph from "@/ui/glyphs/snv.svg";

import { BlockNode, type BlockNodeType, type RunState } from "./BlockNode";
import { refusal, refusalText, toConnection } from "./connection";
import { GLYPHS } from "./glyphs/glyphs";
import { LibraryNode } from "./LibraryNode";
import { useShortcuts } from "./shortcuts";
import { ShortcutSheet } from "./ShortcutSheet";
import { usePortTypes } from "./usePortTypes";

type CanvasNode = BlockNodeType | PipelineNode;

const NODE_TYPES = { block: BlockNode, library: LibraryNode };
const FIT = { padding: 0.4, maxZoom: 1.25 };
/** The fixed skeleton pipeline takes no part in selecting, deleting or connecting. */
const FIXED = { selectable: false, deletable: false };
const SKELETON_EDGES: Edge[] = [
  { id: "e-dataset-snv", source: "dataset", target: "snv", ...FIXED },
];
/** `Del` (UI_GUIDE.md §8) as well as React Flow's default `Backspace`. */
const DELETE_KEYS = ["Backspace", "Delete"];
/** How near (canvas px) a dragged connection snaps to a handle; React Flow's default is 20. */
const SNAP_RADIUS = 32;
const REFUSAL_MS = 5000;
/** Smaller than React Flow's 200 × 150: the canvas shares the window with the previews. */
const MINIMAP_SIZE = { width: 160, height: 100 };

/** Minimap blocks in their class hue at 40 % (TASKS.md T4.06e). */
function minimapColor(node: CanvasNode): string {
  const cls = node.type === "block" ? node.data.blockClass : GLYPHS[node.data.blockId]?.cls;
  return `color-mix(in oklab, var(--block-${cls ?? "data"}) 40%, transparent)`;
}

interface SkeletonCanvasProps {
  state: RunState;
  /** Spectra × points of the output, once a run is done. */
  shape?: { rows: number; cols: number };
}

export function SkeletonCanvas({ state, shape }: SkeletonCanvasProps) {
  const { t } = useTranslation();
  const blocks = useBlocks().data;
  const portTypes = usePortTypes();
  const { nodes, edges, unplaced, add, onNodesChange, onEdgesChange, connect } = usePipeline();
  const flow = useRef<ReactFlowInstance<CanvasNode> | null>(null);
  const [refused, setRefused] = useState<{ text: string; at: XYPosition } | null>(null);
  // Measured sizes of the fixed skeleton nodes (React Flow draws edges only between measured nodes).
  const [sizes, setSizes] = useState<Record<string, Dimensions>>({});
  const [sheet, setSheet] = useState(false);
  const history = usePipeline.temporal.getState();

  useShortcuts({
    // A key press during a drag first closes the drag's entry.
    undo: () => {
      endBatch();
      history.undo();
    },
    redo: () => {
      endBatch();
      history.redo();
    },
    fit: () => void flow.current?.fitView(FIT),
    "fit-selection": () => {
      const selected = flow.current?.getNodes().filter((n) => n.selected) ?? [];
      void flow.current?.fitView(selected.length === 0 ? FIT : { ...FIT, nodes: selected });
    },
    search: () => document.getElementById(LIBRARY_SEARCH_ID)?.focus(),
    sheet: () => {
      setSheet((open) => !open);
    },
  });

  // A block added without a drop point may land outside the view: bring everything into view.
  useEffect(() => {
    if (unplaced === 0) return;
    const frame = requestAnimationFrame(() => void flow.current?.fitView(FIT));
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [unplaced]);
  useEffect(() => {
    if (refused === null) return;
    const timer = setTimeout(() => {
      setRefused(null);
    }, REFUSAL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [refused]);

  const skeleton: BlockNodeType[] = [
    {
      id: "dataset",
      type: "block",
      ...FIXED,
      measured: sizes["dataset"],
      ariaLabel: t("blocks.data.dataset.title"),
      position: { x: 0, y: 0 },
      draggable: false,
      connectable: false,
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
      ...FIXED,
      measured: sizes["snv"],
      ariaLabel: t("blocks.preprocess.snv.title"),
      position: { x: 260, y: 0 },
      draggable: false,
      connectable: false,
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
  const labelled = useMemo(
    () =>
      nodes.map((n) => {
        const block = blocks?.find((b) => b.block_id === n.data.blockId);
        return block === undefined ? n : { ...n, ariaLabel: t(block.title_key) };
      }),
    [nodes, blocks, t],
  );
  // Until the block list and the port types are loaded nothing may connect (unknown port).
  const why = (c: Parameters<typeof refusal>[0]) =>
    refusal(c, nodes, edges, blocks ?? [], portTypes.data?.compatibility ?? []);

  const onConnectEnd = (_: unknown, end: FinalConnectionState) => {
    if (end.isValid !== false || end.fromHandle === null || end.toHandle === null) return;
    const c = toConnection(end.fromHandle, end.toHandle);
    const reason = c === null ? null : why(c);
    if (reason !== null && end.pointer !== null) {
      setRefused({ text: refusalText(reason, t), at: end.pointer });
    }
  };

  return (
    <ReactFlow<CanvasNode>
      aria-label={t("canvas.label")}
      nodes={[...skeleton, ...labelled]}
      edges={[...SKELETON_EDGES, ...edges]}
      nodeTypes={NODE_TYPES}
      onNodesChange={(changes) => {
        // Only the drawn pipeline's nodes are in the store; the skeleton ones are fixed.
        const mine = changes.filter((c) => "id" in c && nodes.some((n) => n.id === c.id));
        onNodesChange(mine as NodeChange<PipelineNode>[]);
        for (const c of changes) {
          if (c.type === "dimensions" && c.dimensions !== undefined && !mine.includes(c)) {
            const { id, dimensions } = c;
            setSizes((all) => ({ ...all, [id]: dimensions }));
          }
        }
      }}
      onEdgesChange={onEdgesChange}
      // A drag, or a block deleted with its edges, is one undo entry (UI_GUIDE.md §8).
      onNodeDragStart={startBatch}
      onNodeDragStop={endBatch}
      onSelectionDragStart={startBatch}
      onSelectionDragStop={endBatch}
      onBeforeDelete={({ nodes: gone, edges: cut }) => {
        if (gone.length + cut.length > 0) startBatch();
        return Promise.resolve(true);
      }}
      onDelete={endBatch}
      deleteKeyCode={DELETE_KEYS}
      zoomOnDoubleClick={false}
      ariaLabelConfig={{
        "controls.ariaLabel": t("canvas.controls"),
        "controls.zoomIn.ariaLabel": t("canvas.zoom_in"),
        "controls.zoomOut.ariaLabel": t("canvas.zoom_out"),
        "controls.fitView.ariaLabel": t("canvas.fit_view"),
        "minimap.ariaLabel": t("canvas.minimap"),
      }}
      connectionRadius={SNAP_RADIUS}
      nodesConnectable={portTypes.data !== undefined}
      isValidConnection={(c) =>
        why({
          ...c,
          sourceHandle: c.sourceHandle ?? null,
          targetHandle: c.targetHandle ?? null,
        }) === null
      }
      onConnectStart={() => {
        setRefused(null);
      }}
      onConnect={connect}
      onConnectEnd={onConnectEnd}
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
        if (flow.current === null || !(blocks ?? []).some((b) => b.block_id === blockId)) return;
        event.preventDefault();
        const point = { x: event.clientX, y: event.clientY };
        add(blockId, flow.current.screenToFlowPosition(point));
      }}
    >
      <Background gap={16} size={1} color="var(--border)" />
      <MiniMap
        position="bottom-right"
        nodeColor={minimapColor}
        nodeBorderRadius={2}
        pannable
        zoomable
        style={MINIMAP_SIZE}
      />
      <Controls position="bottom-right" showInteractive={false} fitViewOptions={FIT} />
      {sheet && (
        <ShortcutSheet
          onClose={() => {
            setSheet(false);
          }}
        />
      )}
      {portTypes.error !== null && (
        <p
          role="alert"
          className="bg-surface text-state-error absolute top-2 left-2 z-(--z-overlay) rounded-md border px-2 py-1 text-xs"
        >
          {errorText(portTypes.error, t)}
        </p>
      )}
      {refused !== null && (
        <p
          role="alert"
          className="bg-surface text-foreground border-state-error pointer-events-none absolute z-(--z-overlay) max-w-72 rounded-md border px-2 py-1 text-xs shadow-float"
          style={{ left: refused.at.x + 12, top: refused.at.y + 12 }}
        >
          {refused.text}
        </p>
      )}
    </ReactFlow>
  );
}
