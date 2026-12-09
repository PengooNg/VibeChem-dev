// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/SkeletonCanvas.tsx — pipeline canvas: blocks from the library, typed
// connections (UI_GUIDE.md §6, §8), plus the two fixed walking-skeleton blocks Dataset → SNV.
// Navigation (T4.06e): minimap and zoom controls, §8 shortcuts, undo/redo of the drawn pipeline.
// Insert (T4.06f): quick insert from a dropped wire or a double-click, and the `Ctrl/⌘+K` palette,
// both through `BlockPicker`; right-click menus (`CanvasMenu`) and the selection bar.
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
  type HandleType,
  MiniMap,
  type NodeChange,
  ReactFlow,
  type ReactFlowInstance,
  type XYPosition,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { useLearn } from "@/learn/state";
import { BLOCK_DRAG_TYPE, LIBRARY_SEARCH_ID } from "@/library/dragType";
import { useBlocks } from "@/library/useBlocks";
import {
  frameSelection,
  groupable,
  groupSelection,
  selectedTargets,
  ungroupSelection,
  useCanvasView,
} from "@/state/canvasView";
import { startRun, useExecution } from "@/state/execution";
import { endBatch, type PipelineNode, startBatch, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { keepView, newTab, step, useTabs } from "@/state/tabs";
import { Button } from "@/ui/Button";
import datasetGlyph from "@/ui/glyphs/dataset.svg";
import snvGlyph from "@/ui/glyphs/snv.svg";

import { arrange } from "./arrange";
import { BlockNode, type BlockNodeType, type RunState } from "./BlockNode";
import { BlockPicker, type PaletteCommand } from "./BlockPicker";
import { CanvasMenu } from "./CanvasMenu";
import { matchingPort, refusal, refusalText, toConnection } from "./connection";
import { GLYPHS } from "./glyphs/glyphs";
import { GroupNode } from "./GroupNode";
import { groupView, type ViewNode } from "./groupView";
import { LibraryNode } from "./LibraryNode";
import { RegionNode } from "./RegionNode";
import { SelectionBar } from "./SelectionBar";
import { ignoredKey, useShortcuts } from "./shortcuts";
import { ShortcutSheet } from "./ShortcutSheet";
import { usePortTypes } from "./usePortTypes";

type CanvasNode = BlockNodeType | ViewNode;

const NODE_TYPES = {
  block: BlockNode,
  library: LibraryNode,
  group: GroupNode,
  region: RegionNode,
};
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

/** The picker's box (`w-72`, `max-h-80`) and its margin to the canvas edge, px. */
const PICKER = { width: 288, height: 320, margin: 8 };

/** Quick insert: where it opened (canvas box px) and the wire it continues, if any. */
interface Insert {
  at: XYPosition;
  from?: { nodeId: string; handle: string; side: HandleType; type: string };
}

/** Keep a picker opened at `at` inside the canvas box `size`. */
function inside(at: XYPosition, size: { width: number; height: number }): XYPosition {
  const fit = (v: number, room: number, span: number) =>
    Math.max(PICKER.margin, Math.min(v, room - span - PICKER.margin));
  return { x: fit(at.x, size.width, PICKER.width), y: fit(at.y, size.height, PICKER.height) };
}

/** Minimap blocks in their class hue at 40 % (TASKS.md T4.06e). */
function minimapColor(node: CanvasNode): string {
  if (node.type === "group" || node.type === "region") return "transparent";
  const cls = node.type === "block" ? node.data.blockClass : GLYPHS[node.data.blockId]?.cls;
  return `color-mix(in oklab, var(--block-${cls ?? "data"}) 40%, transparent)`;
}

interface SkeletonCanvasProps {
  state: RunState;
  /** Spectra × points of the output, once a run is done. */
  shape?: { rows: number; cols: number };
  /** The top bar's Run, offered by the palette. */
  onRun: () => void;
  /** Focus the first field of the Inspector dock (double-click on a block, T4.07). */
  onInspect?: () => void;
}

export function SkeletonCanvas({ state, shape, onRun, onInspect }: SkeletonCanvasProps) {
  const { t } = useTranslation();
  const blocks = useBlocks().data;
  const portTypes = usePortTypes();
  const {
    nodes,
    edges,
    groups,
    frames,
    unplaced,
    add,
    duplicate,
    place,
    onNodesChange,
    onEdgesChange,
    connect,
    setAutoRun,
  } = usePipeline();
  const project = useProject((s) => s.project);
  const focusNodeRequest = useExecution((s) => s.focusNodeRequest);
  const { entered, region } = useCanvasView();
  const inGroup = groups.some((g) => g.group_id === entered) ? entered : null;
  const chosen = nodes.filter((n) => n.selected === true);
  /** A menu on a selected block acts on the whole selection, else on that block alone. */
  const actsOn = (id: string) => (chosen.some((n) => n.id === id) ? chosen.map((n) => n.id) : [id]);
  // Through React Flow, so a delete takes its edges along and is one undo entry (`onBeforeDelete`).
  const remove = (ids: readonly string[]) =>
    void flow.current?.deleteElements({ nodes: ids.map((id) => ({ id })) });
  const flow = useRef<ReactFlowInstance<CanvasNode> | null>(null);
  const onInit = (instance: ReactFlowInstance<CanvasNode>) => {
    flow.current = instance;
  };
  const pane = useRef<HTMLDivElement>(null);
  const [insert, setInsert] = useState<Insert | null>(null);
  const [palette, setPalette] = useState(false);
  const closeInsert = useCallback(() => {
    setInsert(null);
  }, []);
  const closePalette = useCallback(() => {
    setPalette(false);
  }, []);
  const [refused, setRefused] = useState<{ text: string; at: XYPosition } | null>(null);
  // Measured sizes of the fixed skeleton nodes (React Flow draws edges only between measured nodes).
  const [sizes, setSizes] = useState<Record<string, Dimensions>>({});
  const groupLabel = (n: number) => t("region.default_group", { n });
  const frameLabel = (n: number) => t("region.default_frame", { n });
  const [sheet, setSheet] = useState(false);
  const history = usePipeline.temporal.getState();
  const compatibility = portTypes.data?.compatibility ?? [];
  const fitAll = () => void flow.current?.fitView(FIT);
  const fitSelection = () => {
    const selected = flow.current?.getNodes().filter((n) => n.selected) ?? [];
    void flow.current?.fitView(selected.length === 0 ? FIT : { ...FIT, nodes: selected });
  };
  /** Open quick insert at a point given in window px. */
  const openInsert = (client: XYPosition, from?: Insert["from"]) => {
    const box = pane.current?.getBoundingClientRect();
    if (box === undefined) return;
    setPalette(false);
    setInsert({ at: inside({ x: client.x - box.left, y: client.y - box.top }, box), from });
  };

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
    fit: fitAll,
    "fit-selection": fitSelection,
    search: () => document.getElementById(LIBRARY_SEARCH_ID)?.focus(),
    sheet: () => {
      setSheet((open) => !open);
    },
    palette: () => {
      setInsert(null);
      setPalette(true);
    },
    "select-all": () => {
      onNodesChange(nodes.map((n) => ({ type: "select", id: n.id, selected: true })));
    },
    duplicate: () => {
      duplicate(chosen.map((n) => n.id));
    },
    group: () => {
      groupSelection(groupLabel);
    },
    ungroup: ungroupSelection,
    "new-tab": () => void newTab(),
    "next-tab": () => void step(1),
    "prev-tab": () => void step(-1),
    "run-all": () => {
      if (project !== null && nodes.length > 0) void startRun({ targets: [], lane: "manual" });
      else onRun();
    },
    "run-selected": () => {
      const targets = selectedTargets(nodes, groups, frames, region);
      if (project !== null && targets.length > 0) {
        void startRun({ targets: [...targets], lane: "manual" });
      }
    },
  });

  // Centre on a node when the Run HUD progress pill is clicked (TASKS.md T4.09b).
  useEffect(() => {
    if (focusNodeRequest === null) return;
    const target = flow.current?.getNodes().find((n) => n.id === focusNodeRequest.nodeId);
    if (target === undefined) return;
    const zoom = Math.max(flow.current?.getZoom() ?? 1, 0.9);
    void flow.current?.setCenter(target.position.x + 96, target.position.y + 40, {
      zoom,
      duration: 200,
    });
  }, [focusNodeRequest]);

  // Showing another tab: its own viewport, else fit its blocks (after they are measured).
  const active = useTabs((s) => s.active);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const view = useTabs.getState().views[active ?? ""];
      if (view === undefined) void flow.current?.fitView(FIT);
      else void flow.current?.setViewport(view);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [active]);

  // Another tab, or a group that is gone (ungrouped, undone): back to the whole pipeline.
  useEffect(() => {
    useCanvasView.setState({ entered: null, region: null });
  }, [active]);
  useEffect(() => {
    if (entered !== null && inGroup === null) useCanvasView.getState().leave();
  }, [entered, inGroup]);
  // A selected group or frame that is gone (deleted block, undo) is no longer selected.
  useEffect(() => {
    const gone =
      region !== null &&
      !(region.kind === "group"
        ? groups.some((g) => g.group_id === region.id)
        : frames.some((f) => f.frame_id === region.id));
    if (gone) useCanvasView.getState().select(null);
  }, [region, groups, frames]);
  // Entering or leaving a group shows its blocks at a fitting zoom.
  useEffect(() => {
    const frame = requestAnimationFrame(() => void flow.current?.fitView(FIT));
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [inGroup]);
  // `Esc` leaves the group, unless it closes a panel first (C12: not while typing).
  useEffect(() => {
    if (inGroup === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || ignoredKey(event)) return;
      if (insert !== null || palette || sheet) return;
      useCanvasView.getState().leave();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [inGroup, insert, palette, sheet]);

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
  const view = useMemo(
    () => groupView(labelled, edges, groups, frames, inGroup, sizes),
    [labelled, edges, groups, frames, inGroup, sizes],
  );
  // Until the block list and the port types are loaded nothing may connect (unknown port).
  // Read from the store, not the render: quick insert checks an edge to a block added just before.
  const why = (c: Parameters<typeof refusal>[0]) => {
    const now = usePipeline.getState();
    return refusal(c, now.nodes, now.edges, blocks ?? [], compatibility);
  };

  /** Add the block chosen in quick insert at the pointer and wire it on: one undo entry. */
  const insertBlock = (blockId: string) => {
    const box = pane.current?.getBoundingClientRect();
    const block = blocks?.find((b) => b.block_id === blockId);
    if (insert === null || flow.current === null || box === undefined || block === undefined)
      return;
    const from = insert.from;
    const at = flow.current.screenToFlowPosition({
      x: box.left + insert.at.x,
      y: box.top + insert.at.y,
    });
    startBatch();
    const id = add(blockId, at);
    const port =
      from === undefined ? null : matchingPort(block, from.side, from.type, compatibility);
    if (from !== undefined && port !== null) {
      const c =
        from.side === "source"
          ? { source: from.nodeId, sourceHandle: from.handle, target: id, targetHandle: port }
          : { source: id, sourceHandle: port, target: from.nodeId, targetHandle: from.handle };
      if (why(c) === null) connect(c);
    }
    endBatch();
  };
  const wire = insert?.from;
  const offered =
    wire === undefined
      ? (blocks ?? [])
      : (blocks ?? []).filter((b) => matchingPort(b, wire.side, wire.type, compatibility) !== null);
  const commands: PaletteCommand[] = [
    { id: "run", label: t("commands.run"), run: onRun },
    { id: "fit", label: t("commands.fit"), run: fitAll },
    { id: "fit-selection", label: t("commands.fit_selection"), run: fitSelection },
    {
      id: "learn",
      label: t("commands.learn"),
      run: () => {
        const picked = nodes.find((n) => n.selected === true);
        useLearn.getState().openLearn(picked?.data.blockId ?? null);
      },
    },
  ];

  const onConnectEnd = (event: MouseEvent | TouchEvent, end: FinalConnectionState) => {
    // A wire let go on the empty canvas opens quick insert, filtered to blocks it can feed.
    const target = event.target instanceof Element ? event.target : null;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (
      end.toHandle === null &&
      end.fromHandle?.id != null &&
      point !== undefined &&
      target?.closest(".react-flow__node, .react-flow__panel") === null
    ) {
      const { nodeId, id, type: side } = end.fromHandle;
      const blockId = nodes.find((n) => n.id === nodeId)?.data.blockId;
      const block = blocks?.find((b) => b.block_id === blockId);
      const port = (side === "source" ? block?.outputs : block?.inputs)?.find(
        (p) => p.port_id === id,
      );
      if (port !== undefined) {
        openInsert(
          { x: point.clientX, y: point.clientY },
          {
            nodeId,
            handle: id,
            side,
            type: port.port_type,
          },
        );
      }
      return;
    }
    if (end.isValid !== false || end.fromHandle === null || end.toHandle === null) return;
    const c = toConnection(end.fromHandle, end.toHandle);
    const reason = c === null ? null : why(c);
    if (reason !== null && end.pointer !== null) {
      setRefused({ text: refusalText(reason, t), at: end.pointer });
    }
  };

  const effectiveAutoRun = (id: string) => {
    const node = nodes.find((n) => n.id === id);
    if (node === undefined) return false;
    if (node.data.autoRun != null) return node.data.autoRun;
    const block = blocks?.find((b) => b.block_id === node.data.blockId);
    return block?.cost === "light";
  };

  return (
    <CanvasMenu
      isDrawn={(id) => nodes.some((n) => n.id === id)}
      autoRunFor={effectiveAutoRun}
      onToggleAutoRun={(id) => {
        setAutoRun(id, !effectiveAutoRun(id));
      }}
      onLearn={(id) => {
        const found = nodes.find((n) => n.id === id);
        if (found !== undefined) useLearn.getState().openLearn(found.data.blockId);
      }}
      onDuplicate={(id) => {
        duplicate(actsOn(id));
      }}
      onDelete={(id) => {
        remove(actsOn(id));
      }}
      onAddBlock={(at) => {
        openInsert(at);
      }}
      onFit={fitAll}
    >
      <ReactFlow<CanvasNode>
        ref={pane}
        aria-label={t("canvas.label")}
        nodes={[...(inGroup === null ? skeleton : []), ...view.nodes]}
        edges={[...(inGroup === null ? SKELETON_EDGES : []), ...view.edges]}
        nodeTypes={NODE_TYPES}
        onNodesChange={(changes) => {
          // Only the drawn pipeline's nodes are in the store; the skeleton ones are fixed.
          const mine = changes.filter((c) => "id" in c && nodes.some((n) => n.id === c.id));
          if (mine.length > 0) onNodesChange(mine as NodeChange<PipelineNode>[]);
          for (const c of changes) {
            if (c.type === "dimensions" && c.dimensions !== undefined && !mine.includes(c)) {
              const { id, dimensions } = c;
              setSizes((all) =>
                all[id]?.width === dimensions.width && all[id].height === dimensions.height
                  ? all
                  : { ...all, [id]: dimensions },
              );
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
        onDoubleClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.classList.contains("react-flow__pane")
          ) {
            openInsert({ x: event.clientX, y: event.clientY });
          }
        }}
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
        onNodeDoubleClick={(_, node) => {
          if (node.type === "group") useCanvasView.getState().enter(node.id);
          if (node.type !== "library") return;
          onNodesChange(
            nodes.map((n) => ({ type: "select", id: n.id, selected: n.id === node.id })),
          );
          onInspect?.();
        }}
        onNodeClick={(_, node) => {
          if (node.type === "library") useCanvasView.getState().select(null);
        }}
        onPaneClick={() => {
          useCanvasView.getState().select(null);
        }}
        fitView
        fitViewOptions={FIT}
        onInit={onInit}
        onMoveEnd={(_, view) => {
          keepView(view);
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
        {inGroup !== null && (
          <nav
            aria-label={t("region.breadcrumb")}
            data-layer="float"
            className="bg-surface absolute top-3 left-3 z-(--z-overlay) flex items-center gap-1 rounded-lg border p-1 text-xs shadow-float"
          >
            <Button
              onClick={() => {
                useCanvasView.getState().leave();
              }}
              className="border-0 px-2"
            >
              {t("hud.pipeline")}
            </Button>
            <ChevronRight aria-hidden size={14} className="text-muted-foreground" />
            <span aria-current="page" className="max-w-48 truncate px-2 font-semibold">
              {groups.find((g) => g.group_id === inGroup)?.label}
            </span>
          </nav>
        )}
        {chosen.length >= 2 && inGroup === null && (
          <SelectionBar
            count={chosen.length}
            canGroup={groupable({ nodes, groups }).length >= 2}
            onGroup={() => {
              groupSelection(groupLabel);
            }}
            onFrame={() => {
              frameSelection(frameLabel);
            }}
            onArrange={(how) => {
              place(
                arrange(
                  chosen.map((n) => ({
                    id: n.id,
                    position: n.position,
                    width: n.measured?.width ?? 0,
                    height: n.measured?.height ?? 0,
                  })),
                  how,
                ),
              );
            }}
            onDuplicate={() => {
              duplicate(chosen.map((n) => n.id));
            }}
            onDelete={() => {
              remove(chosen.map((n) => n.id));
            }}
          />
        )}
        {insert !== null && (
          <BlockPicker
            label={t("picker.add_block")}
            blocks={offered}
            onPick={insertBlock}
            onClose={closeInsert}
            style={{ left: insert.at.x, top: insert.at.y }}
          />
        )}
        {palette && (
          <BlockPicker
            label={t("picker.palette")}
            blocks={blocks ?? []}
            commands={commands}
            onPick={(blockId) => {
              add(blockId);
            }}
            onClose={closePalette}
            style={{ left: "50%", top: 12, translate: "-50% 0" }}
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
    </CanvasMenu>
  );
}
