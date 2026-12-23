// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/SkeletonCanvas.tsx — pipeline canvas: blocks from the library, typed
// connections (UI_GUIDE.md §6, §8). The file keeps its walking-skeleton name (T4.08b removed the
// fixed Dataset → SNV blocks).
// Navigation (T4.06e): minimap and canvas controls, §8 shortcuts, undo/redo of the drawn pipeline.
// A drag on the empty canvas draws a selection box; the hand tool, Space or the middle button pan.
// Insert (T4.06f): quick insert from a dropped wire or a double-click, and the `Ctrl/⌘+K` palette,
// both through `BlockPicker`; right-click menus (`CanvasMenu`) and the selection bar.
import "@xyflow/react/dist/style.css";

import * as Tooltip from "@radix-ui/react-tooltip";
import {
  Background,
  type Dimensions,
  type FinalConnectionState,
  type HandleType,
  MiniMap,
  type NodeChange,
  ReactFlow,
  type ReactFlowInstance,
  type Rect,
  SelectionMode,
  useReactFlow,
  useStore,
  type XYPosition,
} from "@xyflow/react";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Focus,
  Hand,
  Map as MapIcon,
  Maximize,
  MoveUpRight,
  Network,
  Pencil,
  Type,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { useLearn } from "@/learn/state";
import { BLOCK_DRAG_TYPE, LIBRARY_SEARCH_ID } from "@/library/dragType";
import { useBlocks } from "@/library/useBlocks";
import { usePanel } from "@/panel/panelState";
import { openBlockPanel } from "@/panel/popoutLink";
import {
  frameSelection,
  groupable,
  groupSelection,
  selectedTargets,
  ungroupSelection,
  useCanvasView,
} from "@/state/canvasView";
import { registerCommandHandler } from "@/state/commands";
import { explainRunRefusal, startRun, useExecution } from "@/state/execution";
import { useLibraryPrefs } from "@/state/libraryPrefs";
import { addSmart, endBatch, type PipelineNode, startBatch, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { keepView, newTab, step, useTabs } from "@/state/tabs";
import { Button } from "@/ui/Button";

import { ArcEdge } from "./ArcEdge";
import { arrange } from "./arrange";
import { autoLayout } from "./autoLayout";
import { BlockPicker, type PaletteCommand } from "./BlockPicker";
import { CanvasMenu } from "./CanvasMenu";
import { CanvasNotes } from "./CanvasNotes";
import {
  compatiblePorts,
  matchingPort,
  outputPorts,
  type PortPair,
  refusal,
  refusalText,
  toConnection,
} from "./connection";
import { GLYPHS } from "./glyphs/glyphs";
import { GroupNode } from "./GroupNode";
import { groupView, type ViewNode } from "./groupView";
import { LibraryNode } from "./LibraryNode";
import { CARD_HEIGHT, CARD_WIDTH } from "./nodeGeometry";
import { PortPickerPopover } from "./PortPickerPopover";
import { RegionNode } from "./RegionNode";
import { Action, SelectionBar, TIP_DELAY_MS } from "./SelectionBar";
import { ignoredKey, useShortcuts } from "./shortcuts";
import { ShortcutSheet } from "./ShortcutSheet";
import { usePortTypes } from "./usePortTypes";

type CanvasNode = ViewNode;

const NODE_TYPES = {
  library: LibraryNode,
  collapsedGroup: GroupNode,
  region: RegionNode,
};
const EDGE_TYPES = { default: ArcEdge };
const FIT = { padding: 0.1, maxZoom: 1.25 };
/** `Del` (UI_GUIDE.md §8) as well as React Flow's default `Backspace`. */
const DELETE_KEYS = ["Backspace", "Delete"];
/** How near (canvas px) a dragged connection snaps to a handle; React Flow's default is 20. */
const SNAP_RADIUS = 32;
const REFUSAL_MS = 5000;
const NO_WATERMARK = { hideAttribution: true };
/** Small at rest; under the pointer it grows to 168 × 112 px (`hover:scale-140`). */
const MINIMAP_SIZE = { width: 120, height: 80 };
/** A canvas narrower than this has no room for the minimap, px (shows at 1280 px, hides at 800 px). */
const MINIMAP_MIN_CANVAS = 680;
/** Block size assumed until it is measured, canvas px (Stage 4 card: 112 × 58). */
const UNMEASURED = { width: CARD_WIDTH, height: CARD_HEIGHT };
/**
 * The selection box in the theme's own colour, and no pointing hand on a canvas that selects (React
 * Flow's default; C9: nothing to press there).
 */
const CANVAS =
  "[--xy-selection-background-color:color-mix(in_oklab,var(--focus)_8%,transparent)] [--xy-selection-border:1px_solid_var(--focus)] [&_.selection]:cursor-default!";
/** The middle button always pans; the left one draws a selection box. */
const PAN_BUTTONS = [1];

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

/** Minimap blocks in their class hue at 40 % (TASKS.md T4.06e); collapsed groups in the primary hue. */
function minimapColor(node: CanvasNode): string {
  if (node.type === "collapsedGroup") return "color-mix(in oklab, var(--primary) 35%, transparent)";
  if (node.type === "region") return "transparent";
  const cls = GLYPHS[node.data.blockId]?.cls;
  return `color-mix(in oklab, var(--block-${cls ?? "data"}) 40%, transparent)`;
}

function rectOf(n: PipelineNode): Rect {
  const { width = UNMEASURED.width, height = UNMEASURED.height } = n.measured ?? {};
  return { ...n.position, width, height };
}

/** The box around blocks, canvas px. */
function boundsOf(nodes: readonly PipelineNode[]): Rect {
  const rects = nodes.map(rectOf);
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((r) => r.x + r.width)) - x,
    height: Math.max(...rects.map((r) => r.y + r.height)) - y,
  };
}

/** Whether the canvas is wide enough for the minimap (React Flow observes the size of its box). */
const useMinimapFits = () => useStore((s) => s.width >= MINIMAP_MIN_CANVAS);

function Overview({ hasNodes }: { hasNodes: boolean }) {
  const shown = useCanvasView((s) => s.minimapVisible);
  const fits = useMinimapFits();
  if (!hasNodes || !fits || !shown) return null;
  return (
    <MiniMap
      position="bottom-right"
      nodeColor={minimapColor}
      nodeBorderRadius={2}
      style={{ ...MINIMAP_SIZE, margin: 12, pointerEvents: "auto" }}
      className="origin-bottom-right transition-[scale] duration-(--dur-2) ease-(--ease-out) hover:scale-140 motion-reduce:transition-none"
    />
  );
}

const DIVIDER = <span aria-hidden className="bg-border mx-1 h-5 w-px" />;
const TOGGLE = "aria-pressed:bg-surface-2 aria-pressed:text-primary";

/** The bar at the bottom left: zoom, fit, tidy up, and the canvas tools and modes. */
function CanvasControls({
  onFit,
  onTidy,
  canNote,
}: {
  onFit: () => void;
  onTidy: () => void;
  canNote: boolean;
}) {
  const { t } = useTranslation();
  const { zoomIn, zoomOut } = useReactFlow();
  const { tool, handMode, focusMode, minimapVisible } = useCanvasView();
  const { setTool, toggleHandMode, toggleFocusMode, toggleMinimap } = useCanvasView.getState();
  const mapFits = useMinimapFits();
  const [notesOpen, setNotesOpen] = useState(false);
  const showNotes = notesOpen && canNote;
  return (
    <Tooltip.Provider delayDuration={TIP_DELAY_MS}>
      <div
        role="toolbar"
        aria-label={t("canvas.controls")}
        className="bg-surface absolute bottom-3 left-3 z-(--z-overlay) flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1 rounded-lg border p-1"
      >
        <Action label={t("canvas.zoom_in")} icon={ZoomIn} onClick={() => void zoomIn()} />
        <Action label={t("canvas.zoom_out")} icon={ZoomOut} onClick={() => void zoomOut()} />
        <Action label={t("canvas.fit_view")} icon={Maximize} onClick={onFit} />
        <Action
          label={t("canvas.tidy", { defaultValue: "Tidy up" })}
          icon={Network}
          onClick={onTidy}
        />
        {DIVIDER}
        <Action
          label={t("canvas.hand_tool", { defaultValue: "Hand tool" })}
          icon={Hand}
          aria-pressed={handMode}
          onClick={toggleHandMode}
          className={TOGGLE}
        />
        <Action
          label={t("toolbar.focus_mode")}
          icon={Focus}
          aria-pressed={focusMode}
          onClick={toggleFocusMode}
          className={TOGGLE}
        />
        <Action
          label={t("canvas.minimap")}
          icon={MapIcon}
          aria-pressed={minimapVisible && mapFits}
          disabled={!mapFits}
          onClick={toggleMinimap}
          className={TOGGLE}
        />
        {DIVIDER}
        <Action
          label={t("canvas.notes_tool", { defaultValue: "Notes" })}
          icon={Pencil}
          aria-expanded={showNotes}
          disabled={!canNote}
          onClick={() => {
            setNotesOpen(!showNotes);
            setTool("select");
          }}
          className="aria-expanded:bg-surface-2"
        />
        {showNotes &&
          (
            [
              ["text", t("canvas.notes_text", { defaultValue: "Text box" }), Type],
              ["arrow", t("canvas.notes_arrow", { defaultValue: "Arrow" }), MoveUpRight],
            ] as const
          ).map(([kind, label, icon]) => (
            <Action
              key={kind}
              label={label}
              icon={icon}
              aria-pressed={tool === kind}
              onClick={() => {
                setTool(tool === kind ? "select" : kind);
              }}
              className={TOGGLE}
            />
          ))}
      </div>
    </Tooltip.Provider>
  );
}

interface SkeletonCanvasProps {
  /** Open "Change data source" (double-click on a Dataset block); without it: the Block panel. */
  onOpenChangeDataSource?: (nodeId: string) => void;
}

export function SkeletonCanvas({ onOpenChangeDataSource }: SkeletonCanvasProps) {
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
  const manualRunId = useExecution((s) => s.manualRunId);
  const focusNodeRequest = useExecution((s) => s.focusNodeRequest);
  const { entered, region, focusMode, handMode } = useCanvasView();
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
  const [portPick, setPortPick] = useState<{
    at: XYPosition;
    source: string;
    target: string;
    pairs: readonly PortPair[];
    replaceEdgeId?: string;
    current?: PortPair;
  } | null>(null);
  const [palette, setPalette] = useState(false);
  const closeInsert = useCallback(() => {
    setInsert(null);
  }, []);
  const closePalette = useCallback(() => {
    setPalette(false);
  }, []);
  const [refused, setRefused] = useState<{ text: string; at: XYPosition } | null>(null);
  // Measured sizes of the group nodes, which are not in the store (`groupView`).
  const [sizes, setSizes] = useState<Record<string, Dimensions>>({});
  const groupLabel = (n: number) => t("region.default_group", { n });
  const frameLabel = (n: number) => t("region.default_frame", { n });
  const [sheet, setSheet] = useState(false);
  const panelOpen = usePanel((s) => s.open && !s.poppedOut);
  const panelNodeId = usePanel((s) => s.nodeId);
  const history = usePipeline.temporal.getState();
  const compatibility = portTypes.data?.compatibility ?? [];
  const fitAll = () => void flow.current?.fitView(FIT);
  // R101 (h): a Run that cannot start says why instead of doing nothing.
  const runAll = () => {
    if (project === null || nodes.length === 0) {
      explainRunRefusal("all");
      return;
    }
    void startRun({ targets: [], lane: "manual" });
  };
  /** Auto-layout the drawn pipeline as one undoable action, then fit it in view (T6.17a). */
  const runAutoLayout = () => {
    endBatch();
    const now = usePipeline.getState();
    const positions = autoLayout(now.nodes, now.edges, now.groups);
    place(positions);
    requestAnimationFrame(() => void flow.current?.fitView(FIT));
  };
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

  /** Double-click or `Enter` on a block: its settings and result, or the data source of a Dataset. */
  const openBlock = (id: string) => {
    onNodesChange(nodes.map((n) => ({ type: "select", id: n.id, selected: n.id === id })));
    const blockId = nodes.find((n) => n.id === id)?.data.blockId;
    if (blockId === "data.dataset" && onOpenChangeDataSource !== undefined) {
      onOpenChangeDataSource(id);
    } else openBlockPanel(id);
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
    "run-all": runAll,
    "run-selected": () => {
      const targets = selectedTargets(nodes, groups, frames, region);
      // R101 (h): a Run that cannot start says why instead of doing nothing.
      if (project === null || targets.length === 0) {
        explainRunRefusal("selected");
        return;
      }
      void startRun({ targets: [...targets], lane: "manual" });
    },
    "focus-mode": () => {
      useCanvasView.getState().toggleFocusMode();
    },
    "auto-layout": runAutoLayout,
  });

  useEffect(
    () => registerCommandHandler("view.toggle_minimap", useCanvasView.getState().toggleMinimap),
    [],
  );
  // Also in the menu: Block → Block settings.
  const openChosen = useEffectEvent(() => {
    if (chosen.length === 1 && chosen[0] !== undefined) openBlockPanel(chosen[0].id);
  });
  useEffect(
    () =>
      registerCommandHandler("block.open_settings", () => {
        openChosen();
      }),
    [],
  );
  // `Enter` on the focused block, or on the canvas with one block selected. On a control inside a
  // block (Run, a badge) it presses that control.
  const onEnter = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.defaultPrevented || event.repeat || ignoredKey(event))
      return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const at = event.target instanceof Element ? event.target : null;
    const onBlock = at?.classList.contains("react-flow__node") === true;
    const onCanvas = at === document.body || at?.classList.contains("react-flow__pane") === true;
    const id = onBlock
      ? at.getAttribute("data-id")
      : onCanvas && chosen.length === 1
        ? chosen[0]?.id
        : undefined;
    if (!nodes.some((n) => n.id === id) || id == null) return;
    event.preventDefault();
    openBlock(id);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      onEnter(event);
    };
    window.addEventListener("keydown", listener);
    return () => {
      window.removeEventListener("keydown", listener);
    };
  }, []);
  // The panel's block was deleted: a later click must not bring the panel back.
  const panelBlockGone = panelNodeId !== null && !nodes.some((n) => n.id === panelNodeId);
  useEffect(() => {
    if (panelBlockGone) usePanel.getState().closePanel();
  }, [panelBlockGone]);

  // Where a block added without a drop point goes (`addSmart`); unknown while the canvas is hidden.
  useEffect(() => {
    useCanvasView.setState({
      center: () => {
        const box = pane.current?.getBoundingClientRect();
        if (box === undefined || box.width === 0) return undefined;
        return flow.current?.screenToFlowPosition({
          x: box.left + box.width / 2,
          y: box.top + box.height / 2,
        });
      },
    });
    return () => {
      useCanvasView.setState({ center: null });
    };
  }, []);

  // Centre on a node when the Run HUD progress pill is clicked (TASKS.md T4.09b).
  useEffect(() => {
    if (focusNodeRequest === null) return;
    const target = flow.current?.getNodes().find((n) => n.id === focusNodeRequest.nodeId);
    if (target === undefined) return;
    const zoom = Math.max(flow.current?.getZoom() ?? 1, 0.9);
    void flow.current?.setCenter(
      target.position.x + CARD_WIDTH / 2,
      target.position.y + CARD_HEIGHT / 2,
      {
        zoom,
        duration: 200,
      },
    );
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
    useCanvasView.setState({ entered: null, region: null, notes: [], tool: "select" });
    usePanel.getState().closePanel(); // block ids start again in every pipeline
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
      if (insert !== null || palette || sheet || panelOpen) return;
      useCanvasView.getState().leave();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [inGroup, insert, palette, sheet, panelOpen]);

  // A block added without a drop point may land outside the view: bring everything into view then.
  // One that can be seen leaves the view alone, except the first, which a fit centres.
  useEffect(() => {
    if (unplaced === 0) return;
    const frame = requestAnimationFrame(() => {
      const { nodes: all } = usePipeline.getState();
      const added = all.at(-1);
      const box = pane.current?.getBoundingClientRect();
      if (flow.current === null || added === undefined || box === undefined) return;
      const { x, y, width, height } = rectOf(added);
      const { x: left, y: top, zoom } = flow.current.getViewport();
      const seen =
        x * zoom + left >= 0 &&
        y * zoom + top >= 0 &&
        (x + width) * zoom + left <= box.width &&
        (y + height) * zoom + top <= box.height;
      if (all.length === 1 || !seen) void flow.current.fitView(FIT);
    });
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

  const labelled = useMemo(
    () =>
      nodes.map((n) => {
        const block = blocks?.find((b) => b.block_id === n.data.blockId);
        return block === undefined ? n : { ...n, ariaLabel: t(block.title_key) };
      }),
    [nodes, blocks, t],
  );
  const view = useMemo(() => {
    const shown = groupView(labelled, edges, groups, frames, inGroup, sizes);
    // Edges are announced by block names, not internal node ids (R107 (d)).
    const name = (id: string) => labelled.find((n) => n.id === id)?.ariaLabel ?? id;
    return {
      ...shown,
      edges: shown.edges.map((e) => ({
        ...e,
        ariaLabel: t("canvas.edge_label", { from: name(e.source), to: name(e.target) }),
      })),
    };
  }, [labelled, edges, groups, frames, inGroup, sizes, t]);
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
    useLibraryPrefs.getState().recordRecent(blockId);
    const port =
      from === undefined ? null : matchingPort(block, from.side, from.type, compatibility);
    if (from !== undefined && port !== null) {
      const c =
        from.side === "source"
          ? { source: from.nodeId, sourceHandle: from.handle, target: id, targetHandle: port }
          : { source: id, sourceHandle: port, target: from.nodeId, targetHandle: from.handle };
      const reason = why(c);
      if (reason === null) connect(c);
      else setRefused({ text: refusalText(reason, t), at: insert.at });
    }
    endBatch();
  };
  const wire = insert?.from;
  const offered =
    wire === undefined
      ? (blocks ?? [])
      : (blocks ?? []).filter((b) => {
          const port = matchingPort(b, wire.side, wire.type, compatibility);
          if (port === null) return false;
          // Exclude blocks that the T8 unsupervised-model rule would refuse (S6).
          const fromNode = nodes.find((n) => n.id === wire.nodeId);
          if (fromNode === undefined) return true;
          const probeId = "__probe__";
          const probeNodes = [fromNode, { id: probeId, data: { blockId: b.block_id } }];
          const probeWire =
            wire.side === "source"
              ? {
                  source: fromNode.id,
                  sourceHandle: wire.handle,
                  target: probeId,
                  targetHandle: port,
                }
              : {
                  source: probeId,
                  sourceHandle: port,
                  target: fromNode.id,
                  targetHandle: wire.handle,
                };
          return refusal(probeWire, probeNodes, [], blocks ?? [], compatibility) === null;
        });
  const commands: PaletteCommand[] = [
    { id: "run", label: t("commands.run"), run: runAll },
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
    { id: "auto-layout", label: t("picker.auto_layout"), run: runAutoLayout },
    {
      id: "focus-mode",
      label: t(focusMode ? "toolbar.focus_mode_exit" : "picker.focus_mode"),
      run: () => {
        useCanvasView.getState().toggleFocusMode();
      },
    },
  ];

  const onConnectEnd = (event: MouseEvent | TouchEvent, end: FinalConnectionState) => {
    const target = event.target instanceof Element ? event.target : null;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (end.toHandle === null && end.fromHandle?.id != null && point !== undefined) {
      // Dropped anywhere on another block: connect when one port pair matches, else ask.
      const hitNode = target?.closest(".react-flow__node");
      const targetId = hitNode?.getAttribute("data-id") ?? null;
      if (targetId !== null && targetId !== end.fromHandle.nodeId) {
        const now = usePipeline.getState();
        const fromSide = end.fromHandle.type;
        const sourceId = fromSide === "source" ? end.fromHandle.nodeId : targetId;
        const destId = fromSide === "source" ? targetId : end.fromHandle.nodeId;
        const sourceNode = now.nodes.find((n) => n.id === sourceId);
        const destNode = now.nodes.find((n) => n.id === destId);
        if (sourceNode !== undefined && destNode !== undefined) {
          const allPairs = compatiblePorts(
            sourceNode,
            destNode,
            blocks ?? [],
            now.edges,
            compatibility,
          );
          const pairs = allPairs.filter(
            (p) =>
              (fromSide === "source" ? p.sourcePort.port_id : p.targetPort.port_id) ===
              end.fromHandle?.id,
          );
          if (pairs.length === 1 && pairs[0] !== undefined) {
            connect({
              source: sourceId,
              sourceHandle: pairs[0].sourcePort.port_id,
              target: destId,
              targetHandle: pairs[0].targetPort.port_id,
            });
          } else if (pairs.length > 1) {
            const box = pane.current?.getBoundingClientRect();
            if (box !== undefined) {
              setPortPick({
                at: { x: point.clientX - box.left, y: point.clientY - box.top },
                source: sourceId,
                target: destId,
                pairs,
              });
            }
          } else {
            const fromBlock = blocks?.find((b) => b.block_id === sourceNode.data.blockId);
            const destBlock = blocks?.find((b) => b.block_id === destNode.data.blockId);
            const outputs =
              fromBlock === undefined ? [] : outputPorts(fromBlock, sourceNode.data.params);
            const firstOut =
              fromSide === "source" ? end.fromHandle.id : (outputs[0]?.port_id ?? null);
            const firstIn =
              fromSide === "target" ? end.fromHandle.id : (destBlock?.inputs[0]?.port_id ?? null);
            const reason = why({
              source: sourceId,
              sourceHandle: firstOut,
              target: destId,
              targetHandle: firstIn,
            });
            const box = pane.current?.getBoundingClientRect();
            if (reason !== null && box !== undefined) {
              setRefused({
                text: refusalText(reason, t),
                at: { x: point.clientX - box.left, y: point.clientY - box.top },
              });
            }
          }
        }
        return;
      }
      // A wire let go on the empty canvas opens quick insert, filtered to blocks it can feed.
      if (target?.closest(".react-flow__node, .react-flow__panel") === null) {
        const { nodeId, id, type: side } = end.fromHandle;
        const data = nodes.find((n) => n.id === nodeId)?.data;
        const block = blocks?.find((b) => b.block_id === data?.blockId);
        const ports =
          block === undefined
            ? []
            : side === "source"
              ? outputPorts(block, data?.params)
              : block.inputs;
        const port = ports.find((p) => p.port_id === id);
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
      onRunToHere={
        project === null || manualRunId !== null
          ? undefined
          : (id) => {
              void startRun({ targets: [id], lane: "manual" });
            }
      }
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
      onAutoLayout={runAutoLayout}
    >
      <ReactFlow<CanvasNode>
        ref={pane}
        aria-label={t("canvas.label")}
        nodes={view.nodes}
        edges={view.edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={(changes) => {
          // Only the drawn pipeline's nodes are in the store; group nodes keep their size here.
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
        minZoom={0.25}
        selectionOnDrag
        selectionMode={SelectionMode.Partial}
        panOnDrag={handMode ? true : PAN_BUTTONS}
        panOnScroll
        zoomOnPinch
        proOptions={NO_WATERMARK}
        className={CANVAS}
        onDoubleClick={(event) => {
          if (
            event.target instanceof Element &&
            event.target.classList.contains("react-flow__pane")
          ) {
            openInsert({ x: event.clientX, y: event.clientY });
          }
        }}
        ariaLabelConfig={{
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
        onEdgeDoubleClick={(event, edge) => {
          const box = pane.current?.getBoundingClientRect();
          if (box === undefined) return;
          const now = usePipeline.getState();
          const sourceNode = now.nodes.find((n) => n.id === edge.source);
          const destNode = now.nodes.find((n) => n.id === edge.target);
          if (sourceNode === undefined || destNode === undefined) return;
          const without = now.edges.filter((e) => e.id !== edge.id);
          const pairs = compatiblePorts(sourceNode, destNode, blocks ?? [], without, compatibility);
          if (pairs.length <= 1) return;
          const current = pairs.find(
            (p) =>
              p.sourcePort.port_id === edge.sourceHandle &&
              p.targetPort.port_id === edge.targetHandle,
          );
          setPortPick({
            at: { x: event.clientX - box.left, y: event.clientY - box.top },
            source: edge.source,
            target: edge.target,
            pairs,
            replaceEdgeId: edge.id,
            current,
          });
        }}
        onNodeDoubleClick={(_, node) => {
          if (node.type === "collapsedGroup") useCanvasView.getState().enter(node.id);
          if (node.type === "library") openBlock(node.id);
        }}
        onNodeClick={(event, node) => {
          if (node.type !== "library") return;
          useCanvasView.getState().select(null);
          // `Ctrl/⌘` and `Shift` pick several blocks; the panel shows one.
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
            usePanel.getState().followNode(node.id);
          }
        }}
        onSelectionStart={() => {
          useCanvasView.getState().select(null);
        }}
        onPaneClick={() => {
          useCanvasView.getState().select(null);
        }}
        // No `fitView` prop: on an empty canvas it would fit the first dropped block and move it
        // away from the drop point. Showing a tab fits its blocks (effect above).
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
          useLibraryPrefs.getState().recordRecent(blockId);
          const point = { x: event.clientX, y: event.clientY };
          add(blockId, flow.current.screenToFlowPosition(point));
        }}
      >
        <Background gap={16} size={1} color="var(--border)" />
        {inGroup === null && <CanvasNotes key={active ?? "none"} />}
        <Overview hasNodes={nodes.length > 0} />
        <CanvasControls onFit={fitAll} onTidy={runAutoLayout} canNote={inGroup === null} />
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
            bounds={boundsOf(chosen)}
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
        {portPick !== null && (
          <PortPickerPopover
            at={portPick.at}
            pairs={portPick.pairs}
            current={portPick.current}
            onPick={(pair) => {
              const now = usePipeline.getState();
              const candidate = {
                source: portPick.source,
                sourceHandle: pair.sourcePort.port_id,
                target: portPick.target,
                targetHandle: pair.targetPort.port_id,
              };
              if (portPick.replaceEdgeId !== undefined) {
                const unchanged =
                  portPick.current !== undefined &&
                  portPick.current.sourcePort.port_id === pair.sourcePort.port_id &&
                  portPick.current.targetPort.port_id === pair.targetPort.port_id;
                const exists = now.edges.some((e) => e.id === portPick.replaceEdgeId);
                if (!unchanged && exists) {
                  const without = now.edges.filter((e) => e.id !== portPick.replaceEdgeId);
                  if (
                    refusal(candidate, now.nodes, without, blocks ?? [], compatibility) === null
                  ) {
                    // Update the edge in place so input order (e.g. validate.compare) stays stable (S4).
                    usePipeline.setState((s) => ({
                      edges: s.edges.map((e) =>
                        e.id === portPick.replaceEdgeId
                          ? {
                              ...e,
                              sourceHandle: candidate.sourceHandle,
                              targetHandle: candidate.targetHandle,
                            }
                          : e,
                      ),
                    }));
                  }
                }
              } else if (
                now.nodes.some((n) => n.id === candidate.source) &&
                now.nodes.some((n) => n.id === candidate.target) &&
                why(candidate) === null
              ) {
                connect(candidate);
              }
              setPortPick(null);
            }}
            onClose={() => {
              setPortPick(null);
            }}
          />
        )}
        {palette && (
          <BlockPicker
            label={t("picker.palette")}
            blocks={blocks ?? []}
            commands={commands}
            onPick={(blockId) => {
              useLibraryPrefs.getState().recordRecent(blockId);
              const center = useCanvasView.getState().center?.();
              addSmart(blockId, { blocks: blocks ?? [], compatibility, center });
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
