// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/SkeletonCanvas.tsx — pipeline canvas: blocks from the library, typed
// connections (UI_GUIDE.md §6, §8). The file keeps its walking-skeleton name (T4.08b removed the
// fixed Dataset → SNV blocks).
// Navigation (T4.06e): minimap and canvas controls, §8 shortcuts, undo/redo of the drawn pipeline.
// A drag on the empty canvas draws a selection box; the hand tool, Space or the middle button pan.
// Insert (T4.06f): quick insert from a dropped wire or a double-click, and the `Ctrl/⌘+K` palette,
// both through `BlockPicker`; right-click menus (`CanvasMenu`) and the selection bar.
// Stage 7.6: the frames of executable groups, and room for open pills. Both only change where blocks
// are drawn: `drawingOf` works that out from the saved positions, and a drag is turned back into them.
import "@xyflow/react/dist/style.css";

import * as Tooltip from "@radix-ui/react-tooltip";
import {
  Background,
  type Dimensions,
  type Edge,
  type EdgeMouseHandler,
  type FinalConnectionState,
  Handle,
  type HandleType,
  MiniMap,
  type Node,
  type NodeChange,
  type NodeMouseHandler,
  type NodeProps,
  Position,
  ReactFlow,
  type ReactFlowInstance,
  type ReactFlowProps,
  type Rect,
  SelectionMode,
  useReactFlow,
  useStore,
  type XYPosition,
} from "@xyflow/react";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import { useShallow } from "zustand/react/shallow";

import { errorText, nodeErrorText } from "@/api/errorText";
import { comparisonOf } from "@/drawer/compareModels";
import { useDrawer } from "@/drawer/drawerState";
import { blockName } from "@/drawer/nodes";
import { markUsed } from "@/hints/hintsState";
import { useCanvasHints } from "@/hints/useHintTriggers";
import { downstreamNodeIds } from "@/inspector/schema";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { useLearn } from "@/learn/state";
import { BLOCK_DRAG_TYPE, LIBRARY_SEARCH_ID } from "@/library/dragType";
import { groupKindOf } from "@/library/groupEntries";
import { listedBlocks } from "@/library/hiddenBlocks";
import { useBlocks } from "@/library/useBlocks";
import { usePanel } from "@/panel/panelState";
import { openBlockPanel } from "@/panel/popoutLink";
import {
  frameSelection,
  groupable,
  groupSelection,
  selectedTargets,
  ungroupExecGroup,
  ungroupSelection,
  useCanvasView,
} from "@/state/canvasView";
import { registerCommandHandler } from "@/state/commands";
import { explainRunRefusal, startRun, useExecution } from "@/state/execution";
import { useLibraryPrefs } from "@/state/libraryPrefs";
import {
  addSmart,
  applyCombination,
  chainedEdges,
  endBatch,
  type ExecGroup,
  fitsExecGroup,
  leavesOf,
  openChoices,
  outerGroup,
  parentGroup,
  pillCount,
  type PipelineNode,
  setPillView,
  setPillsOpen,
  settingsOf,
  startBatch,
  usePills,
  usePipeline,
  VALIDATION_BLOCK,
} from "@/state/pipeline";
import { useProject } from "@/state/project";
import { markStale, useRun } from "@/state/run";
import { keepView, newTab, step, useTabs } from "@/state/tabs";
import { Button } from "@/ui/Button";
import { useOutsidePointerDown } from "@/ui/useOutsidePointerDown";
import { GroupSettingsEditor } from "@/validation/GroupSettingsEditor";

import { ArcEdge, type WireData } from "./ArcEdge";
import { arrange } from "./arrange";
import { autoLayout } from "./autoLayout";
import { BlockPicker, type PaletteCommand } from "./BlockPicker";
import { CanvasMenu } from "./CanvasMenu";
import { CanvasNotes } from "./CanvasNotes";
import {
  type Compatibility,
  compatiblePorts,
  matchingPort,
  outputPorts,
  portLabel,
  type PortPair,
  refusal,
  refusalText,
  toConnection,
} from "./connection";
import { EditLinksDialog } from "./EditLinksDialog";
import { GLYPHS } from "./glyphs/glyphs";
import { GroupNode } from "./GroupNode";
import { groupView, type ViewNode } from "./groupView";
import { LibraryNode } from "./LibraryNode";
import type { Ends } from "./links";
import {
  ARC_GAP,
  arcPath,
  type ArcSide,
  CARD_HEIGHT,
  CARD_WIDTH,
  DOT_RADIUS,
} from "./nodeGeometry";
import { PortPickerPopover } from "./PortPickerPopover";
import { useRenameBlock } from "./renameBlock";
import { RenameBlockDialog } from "./RenameBlockDialog";
import { RegionNode } from "./RegionNode";
import { Action, SelectionBar, TIP_DELAY_MS } from "./SelectionBar";
import { addValidation, canValidate, membersOf } from "./selectionActions";
import { ignoredKey, useShortcuts } from "./shortcuts";
import { ShortcutSheet } from "./ShortcutSheet";
import { ExecutableGroupFrame } from "./stage7/ExecutableGroupFrame";
import {
  countGroupCombinations,
  type ExecutableGroup,
  groupLayout,
  type GroupMember,
} from "./stage7/groupCombinations";
import { issueStatus, type NodeStatus, worstStatus } from "./stage7/nodeStatus";
import { type LayoutNode, type Offset, pillNodeSize, solvePillLayout } from "./stage7/pillLayout";
import { usePortTypes } from "./usePortTypes";
import { announceWire } from "./wireStart";

// ---- Executable groups and open pills: where things are drawn ----

interface Size {
  width: number;
  height: number;
}
interface Graph {
  nodes: readonly PipelineNode[];
  groups: readonly ExecGroup[];
  /** Where a group was dropped, if it was. */
  droppedAt?: (groupId: string) => XYPosition | undefined;
}

interface Drawing {
  /** How far a block is drawn from its saved position; only blocks that are. */
  offsets: Readonly<Partial<Record<string, Offset>>>;
  /** The frames, or folded cards, of the groups. */
  frames: Readonly<Partial<Record<string, XYPosition & Size>>>;
  /** Where an outermost group is with every pill closed. */
  origins: Readonly<Partial<Record<string, XYPosition>>>;
  /** What the blocks and outermost groups moved to make room. */
  moved: Readonly<Partial<Record<string, Offset>>>;
}

const CLOSED: ReadonlySet<string> = new Set();
const EMPTY_DRAWING: Drawing = { offsets: {}, frames: {}, origins: {}, moved: {} };
/** An empty group that was not dropped somewhere stands this far under the pipeline, canvas px. */
const EMPTY_GAP = 60;

/** Drawn size of a block or group while the pills in `open` show. */
function sizeOf(id: string, graph: Graph, open: ReadonlySet<string>): Size {
  const group = graph.groups.find((g) => g.group_id === id);
  if (group === undefined) {
    const data = graph.nodes.find((n) => n.id === id)?.data;
    return pillNodeSize(data === undefined ? 0 : pillCount(data), open.has(id));
  }
  const members = group.members ?? [];
  if (group.folded === true) return pillNodeSize(members.length, open.has(id));
  const { width, height } = groupLayout(
    group.kind,
    members.map((m) => sizeOf(m, graph, open)),
  );
  return { width, height };
}

/** Where everything inside a group stands, from the group's top-left corner. */
function placesIn(
  group: ExecGroup,
  graph: Graph,
  open: ReadonlySet<string>,
): Record<string, XYPosition> {
  const members = group.members ?? [];
  const layout = groupLayout(
    group.kind,
    members.map((m) => sizeOf(m, graph, open)),
  );
  const places: Record<string, XYPosition> = {};
  members.forEach((member, i) => {
    const { left = 0, top = 0 } = layout.members[i] ?? {};
    places[member] = { x: left, y: top };
    const inner = graph.groups.find((g) => g.group_id === member);
    if (inner === undefined) return;
    for (const [id, at] of Object.entries(placesIn(inner, graph, open))) {
      places[id] = { x: left + at.x, y: top + at.y };
    }
  });
  return places;
}

/** The saved positions that put the blocks of a group where its frame at `origin` draws them. */
function settled(group: ExecGroup, graph: Graph, origin: XYPosition): Record<string, XYPosition> {
  const places = placesIn(group, graph, CLOSED);
  return Object.fromEntries(
    leavesOf(group.group_id, graph.groups).map((id) => {
      const { x = 0, y = 0 } = places[id] ?? {};
      return [id, { x: origin.x + x, y: origin.y + y }];
    }),
  );
}

const least = (all: readonly XYPosition[]): XYPosition => ({
  x: Math.min(...all.map((p) => p.x)),
  y: Math.min(...all.map((p) => p.y)),
});

/**
 * Where groups and open pills put things. The members of a group stand close together in its frame,
 * whose corner follows from their saved positions; a node with open pills pushes its neighbours.
 */
function drawingOf(
  graph: Graph,
  open: ReadonlySet<string>,
  still?: Offset & { id: string },
): Drawing {
  const { nodes, groups, droppedAt } = graph;
  if (groups.length === 0 && open.size === 0) return EMPTY_DRAWING;
  const saved = new Map(nodes.map((n) => [n.id, n.position]));
  const outer = groups.filter((g) => parentGroup(g.group_id, groups) === null);
  const grouped = new Set(outer.flatMap((g) => leavesOf(g.group_id, groups)));
  const origins: Record<string, XYPosition> = {};
  const opened = new Set(open);
  const boxes: LayoutNode[] = nodes
    .filter((n) => !grouped.has(n.id))
    .map((n) => ({ id: n.id, ...n.position, pills: pillCount(n.data) }));
  let bottom = Math.max(0, ...nodes.map((n) => n.position.y + CARD_HEIGHT));
  for (const group of outer) {
    const id = group.group_id;
    const leaves = leavesOf(id, groups);
    const { width, height } = sizeOf(id, graph, CLOSED);
    const put = droppedAt?.(id);
    if (leaves.length === 0 && put !== undefined) {
      origins[id] = put;
    } else if (leaves.length === 0) {
      const { x } = nodes.length === 0 ? { x: 0 } : least(nodes.map((n) => n.position));
      origins[id] = { x, y: nodes.length === 0 ? 0 : bottom + EMPTY_GAP };
      bottom += EMPTY_GAP + height;
    } else {
      const places = placesIn(group, graph, CLOSED);
      const from = least(leaves.map((leaf) => saved.get(leaf) ?? { x: 0, y: 0 }));
      const corner = least(leaves.map((leaf) => places[leaf] ?? { x: 0, y: 0 }));
      origins[id] = { x: from.x - corner.x, y: from.y - corner.y };
    }
    const at = origins[id];
    if (group.folded === true) boxes.push({ id, ...at, pills: group.members?.length ?? 0 });
    else {
      // shortcut: a frame grows by the pills of its members in height only; the up to 44 px it gets
      // wider are not pushed for, because blocks are usually further apart than that.
      const pills = leaves
        .filter((leaf) => open.has(leaf))
        .map((leaf) => pillCount(nodes.find((n) => n.id === leaf)?.data ?? { blockId: "" }));
      if (pills.length > 0) opened.add(id);
      boxes.push({ id, ...at, width, height, pills: Math.max(0, ...pills) });
    }
  }
  const moved = opened.size === 0 ? {} : solvePillLayout(boxes, opened, still);

  const offsets: Record<string, Offset> = {};
  for (const [id, by] of Object.entries(moved)) {
    if (saved.has(id) && (by.dx !== 0 || by.dy !== 0)) offsets[id] = by;
  }
  const frames: Record<string, XYPosition & Size> = {};
  for (const group of outer) {
    const id = group.group_id;
    const { dx = 0, dy = 0 } = moved[id] ?? {};
    const { x = 0, y = 0 } = origins[id] ?? {};
    const corner = { x: x + dx, y: y + dy };
    frames[id] = { ...corner, ...sizeOf(id, graph, open) };
    for (const [inner, place] of Object.entries(placesIn(group, graph, open))) {
      const at = { x: corner.x + place.x, y: corner.y + place.y };
      const from = saved.get(inner);
      if (from === undefined) frames[inner] = { ...at, ...sizeOf(inner, graph, open) };
      else offsets[inner] = { dx: at.x - from.x, dy: at.y - from.y };
    }
  }
  return { offsets, frames, origins, moved };
}

/** The outermost folded group round a block or group (or itself), or `null`. */
function foldedRound(id: string, groups: readonly ExecGroup[]): string | null {
  const parent = parentGroup(id, groups);
  const above = parent === null ? null : foldedRound(parent.group_id, groups);
  if (above !== null) return above;
  return groups.some((g) => g.group_id === id && g.folded === true) ? id : null;
}

/** Room between the ends of wires that share one end of a group, and for all of them, canvas px. */
const FAN = { step: 8, room: 24 };

/** Wires that end at the same side of a group, side by side on its arc: else one hides the others. */
function fanned(wires: readonly Edge[], isGroup: (id: string) => boolean): Edge[] {
  const shift = (all: readonly Edge[], e: Edge) =>
    all.length < 2
      ? 0
      : (all.indexOf(e) - (all.length - 1) / 2) * Math.min(FAN.step, FAN.room / (all.length - 1));
  return wires.map((e) => {
    const out = isGroup(e.source) ? wires.filter((w) => w.source === e.source) : [];
    const into = isGroup(e.target) ? wires.filter((w) => w.target === e.target) : [];
    const fan = [shift(out, e), shift(into, e)] as const;
    return fan[0] === 0 && fan[1] === 0 ? e : { ...e, data: { ...e.data, fan } satisfies WireData };
  });
}

/** The wires as drawn: one into or out of a group ends at its frame, one inside a folded group is not drawn. */
function throughGroups(
  edges: readonly Edge[],
  groups: readonly ExecGroup[],
  isMainInput: (edge: Edge) => boolean,
): Edge[] {
  const drawn = edges.flatMap((e) => {
    const [out, into] = [outerGroup(e.source, groups), outerGroup(e.target, groups)];
    const apart = out !== into;
    const from = apart && out !== null ? out.group_id : foldedRound(e.source, groups);
    const to =
      apart && into !== null && isMainInput(e) ? into.group_id : foldedRound(e.target, groups);
    if (from === null && to === null) return [e];
    if (from === to) return [];
    return [
      {
        ...e,
        ...(from === null ? {} : { source: from, sourceHandle: "out" }),
        ...(to === null ? {} : { target: to, targetHandle: "in" }),
      },
    ];
  });
  return fanned(drawn, (id) => groups.some((g) => g.group_id === id));
}

interface ExecGroupData extends Record<string, unknown> {
  group: ExecGroup;
  /** Drawn size of each member, in order. */
  sizes: readonly Size[];
  picked: boolean;
}
type ExecGroupNodeType = Node<ExecGroupData, "execGroup">;
type CanvasNode = ViewNode | ExecGroupNodeType;

/** Steps `scaling_last` keeps behind the others (`SCALING_BLOCKS` of graph/groups.py). */
const SCALING_BLOCKS: ReadonlySet<string> = new Set(
  ["mean_centre", "autoscale", "pareto", "range_scale", "scale", "shift_scale"].map(
    (name) => `preprocess.${name}`,
  ),
);

/** Where the wires of a group end: on the arc of each side, at half its height. */
function GroupEnds({ folded, height }: { folded: boolean; height: number }) {
  const middle = folded ? CARD_HEIGHT / 2 : height / 2;
  const end = (side: ArcSide) => (
    <div
      key={side}
      className={`pointer-events-none absolute top-0 ${side === "left" ? "left-0" : "right-0"}`}
      style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}
    >
      {folded && (
        <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
          <path d={arcPath(side)} fill="none" stroke="var(--text-muted)" strokeWidth={2} />
        </svg>
      )}
      <Handle
        id={side === "left" ? "in" : "out"}
        type={side === "left" ? "target" : "source"}
        position={side === "left" ? Position.Left : Position.Right}
        isConnectable={false}
        style={{
          left: side === "left" ? -ARC_GAP : CARD_WIDTH + ARC_GAP,
          right: "auto",
          top: middle,
          width: 2 * DOT_RADIUS,
          height: 2 * DOT_RADIUS,
          transform: "translate(-50%, -50%)",
        }}
        className="!min-h-0 !min-w-0 !border-0 !bg-transparent"
      />
    </div>
  );
  return <>{[end("left"), end("right")]}</>;
}

/** What the last run chose for an outermost group, while that run is still up to date. */
function useGroupWinner(group: ExecGroup) {
  const { t } = useTranslation();
  const blocks = useBlocks().data ?? [];
  const nodes = usePipeline((s) => s.nodes);
  const edges = usePipeline((s) => s.edges);
  const execGroups = usePipeline((s) => s.execGroups);
  const id = group.group_id;
  const leaves = leavesOf(id, execGroups);
  const members = nodes.filter((n) => leaves.includes(n.id));
  const after = downstreamNodeIds(leaves.at(-1) ?? "", [...chainedEdges(edges, execGroups)]);
  const validationId =
    nodes.find((n) => after.includes(n.id) && n.data.blockId === VALIDATION_BLOCK)?.id ?? "";
  const { list } = useNodeOutputs(validationId);
  const done = useRun((s) => s.nodes[validationId]?.state === "done");
  const stale = useProject((s) => s.checked?.staleNodes.includes(validationId) === true);
  // Which model of a "One of" won is not in the summary.
  if (!done || stale || members.some((n) => n.data.blockId.startsWith("model."))) return undefined;
  const models = comparisonOf(list.find((o) => o.port_id === "results")?.summary) ?? [];
  const found = models.filter(
    (m) =>
      m.status === "succeeded" &&
      m.n_combinations > 1 &&
      openChoices(m.node_id, { nodes, edges, execGroups }).groups.includes(id),
  );
  const best = found.find((m) => m.is_best) ?? found[0];
  if (best === undefined) return undefined;
  const names = best.upstream_steps.flatMap((step) => {
    const node = members.find((n) => n.id === step.node_id);
    if (node === undefined) return [];
    const values = Object.keys(node.data.tryParams ?? {}).map((param) =>
      String(step.params[param]),
    );
    return [`${blockName(node, t)}${values.length === 0 ? "" : ` (${values.join(", ")})`}`];
  });
  return {
    label:
      names.length > 0
        ? names.join(" → ")
        : t("panel.validation.no_preprocessing", { defaultValue: "no preprocessing" }),
    onUse: () => {
      applyCombination({ groups: [id], tried: [] }, best.upstream_steps, blocks);
    },
  };
}

function ExecGroupNode({ id, data }: NodeProps<ExecGroupNodeType>) {
  const { t } = useTranslation();
  const { group, sizes, picked } = data;
  const nodes = usePipeline((s) => s.nodes);
  const execGroups = usePipeline((s) => s.execGroups);
  const view = usePills((s) => s.views[id] ?? "auto");
  const winner = useGroupWinner(group);
  const issues = useProject((s) => s.checked?.issues);
  const runs = useRun((s) => s.nodes);
  const folded = group.folded === true;
  const nameOf = {
    best_of: t("canvas.exec_group.best_of", { defaultValue: "Best of" }),
    one_of: t("canvas.exec_group.one_of", { defaultValue: "One of" }),
    all_of: t("canvas.exec_group.all_of", { defaultValue: "All of" }),
  };
  // What the engine says, or the last run said, about one block of the group.
  const statusOf = (nodeId: string): NodeStatus | undefined => {
    const run = runs[nodeId];
    const blockId = nodes.find((n) => n.id === nodeId)?.data.blockId;
    if (run?.state === "error") {
      return { kind: "locked", text: nodeErrorText(run.error, t, blockId) };
    }
    return issueStatus(
      (issues ?? []).filter(
        (i) => i.node_id === nodeId && i.code !== "PIPELINE_REQUIRED_INPUT_MISSING",
      ),
      blockId ?? "",
      t,
    );
  };
  const modelOf = (g: ExecGroup): ExecutableGroup => ({
    ...g,
    id: g.group_id,
    members: (g.members ?? []).map((member): GroupMember => {
      const inner = execGroups.find((other) => other.group_id === member);
      const status = worstStatus(leavesOf(member, execGroups).map(statusOf));
      if (inner !== undefined) {
        return { id: member, label: nameOf[inner.kind], status, group: modelOf(inner) };
      }
      const node = nodes.find((n) => n.id === member);
      if (node === undefined) return { id: member, label: member };
      return {
        id: member,
        label: blockName(node, t),
        status,
        tries: settingsOf(node.data),
        scaling: SCALING_BLOCKS.has(node.data.blockId),
      };
    }),
  });
  const model = modelOf(group);
  // The pills of a folded group ask the neighbours for room, as those of a block do.
  const isOpen = folded && view === "open" && model.members.length > 0;
  useEffect(() => {
    setPillsOpen(id, isOpen);
    return () => {
      setPillsOpen(id, false);
    };
  }, [id, isOpen]);
  const outermost = parentGroup(id, execGroups) === null;
  const settingsChanged = () => {
    const [first = ""] = leavesOf(id, execGroups);
    const wires = chainedEdges(usePipeline.getState().edges, execGroups);
    markStale(downstreamNodeIds(first, [...wires]));
  };
  return (
    <div
      className="group/exec"
      // A selection elsewhere must not be dragged along with the frame.
      onPointerDownCapture={() => {
        const { nodes: all, onNodesChange } = usePipeline.getState();
        const chosen = all.filter((n) => n.selected === true);
        if (chosen.length === 0) return;
        onNodesChange(chosen.map((n) => ({ type: "select", id: n.id, selected: false })));
      }}
    >
      <ExecutableGroupFrame
        group={model}
        folded={folded}
        onFoldedChange={(next) => {
          usePipeline.getState().setExecGroup(id, { folded: next });
        }}
        view={view}
        onViewChange={(next) => {
          setPillView(id, next);
        }}
        memberSizes={sizes}
        winner={outermost && countGroupCombinations(model) > 1 ? winner : undefined}
        selected={picked}
        onUngroup={() => {
          ungroupExecGroup(id);
        }}
      >
        <GroupEnds folded={folded} height={groupLayout(group.kind, sizes).height} />
        {!folded && group.kind !== "all_of" && (
          // Above the frame, clear of its blocks; shown while the group is picked or has the focus.
          <div
            className={`nodrag nopan nokey bg-surface border-node-border absolute bottom-full left-0 mb-1 w-max rounded-lg border px-2 ${
              picked ? "" : "invisible group-focus-within/exec:visible"
            }`}
          >
            <GroupSettingsEditor
              groupId={id}
              labels={{
                allow_skip: t("canvas.exec_group.allow_skip"),
                scaling_last: t("canvas.exec_group.scaling_last"),
                allow_none: t("canvas.exec_group.allow_none"),
              }}
              onChanged={settingsChanged}
            />
          </div>
        )}
      </ExecutableGroupFrame>
    </div>
  );
}

const NODE_TYPES = {
  library: LibraryNode,
  collapsedGroup: GroupNode,
  region: RegionNode,
  execGroup: ExecGroupNode,
};
const EDGE_TYPES = { default: ArcEdge };
const FIT = { padding: 0.1, maxZoom: 1.25 };
/** `Del` (UI_GUIDE.md §8) as well as React Flow's default `Backspace`. */
const DELETE_KEYS = ["Backspace", "Delete"];
/** How near (canvas px) a dragged connection snaps to a handle; React Flow's default is 20. */
const SNAP_RADIUS = 32;
const REFUSAL_MS = 5000;
const NO_CONVERSIONS: readonly Compatibility[] = [];
const NO_WATERMARK = { hideAttribution: true };
/** Small at rest; under the pointer it grows to 168 × 112 px (`hover:scale-140`). */
const MINIMAP_SIZE = { width: 120, height: 80 };
/** A canvas narrower than this has no room for the minimap, px (shows at 1280 px, hides at 800 px). */
const MINIMAP_MIN_CANVAS = 680;
/** The same while the Right drawer lies over the canvas: the minimap then stands left of it. */
const MINIMAP_MIN_BESIDE_DRAWER = 960;
/** A press that moves less than this is a click on the canvas, not a selection box, screen px. */
const CLICK_DISTANCE = 5;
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

/** The handlers that React Flow keeps in its store. */
type StoredHandlers = Required<
  Pick<
    ReactFlowProps<CanvasNode>,
    | "onNodesChange"
    | "onNodeDragStart"
    | "onNodeDragStop"
    | "onSelectionDragStart"
    | "onSelectionDragStop"
    | "onBeforeDelete"
    | "onConnectStart"
    | "onConnect"
    | "onConnectEnd"
    | "isValidConnection"
    | "onMoveEnd"
  >
>;
/**
 * The handlers as functions that stay the same and call the newest ones. React Flow writes every new
 * handler into its store in a step of its own, and each step wakes all blocks: handlers made anew by
 * every render cost more than the change that was drawn.
 */
function useStable(handlers: StoredHandlers): StoredHandlers {
  const newest = useRef(handlers);
  useLayoutEffect(() => {
    newest.current = handlers;
  });
  const [stable] = useState(() => {
    const calling =
      (name: keyof StoredHandlers) =>
      (...args: never[]): unknown =>
        (newest.current[name] as (...a: never[]) => unknown)(...args);
    const names = Object.keys(handlers) as (keyof StoredHandlers)[];
    return Object.fromEntries(names.map((name) => [name, calling(name)])) as StoredHandlers;
  });
  return stable;
}

/** The last drawn form of every saved block: see `drawnNode`. */
const drawnNodes = new WeakMap<PipelineNode, PipelineNode>();
/**
 * A block as it is drawn, `by` from its saved place. The same object as long as nothing about it
 * changes: React Flow redraws every block that comes as a new object, and a drag comes here for all
 * of them in every frame.
 */
function drawnNode(n: PipelineNode, by: Offset | undefined, ariaLabel?: string): PipelineNode {
  if (by === undefined && ariaLabel === undefined) return n;
  const position = { x: n.position.x + (by?.dx ?? 0), y: n.position.y + (by?.dy ?? 0) };
  const last = drawnNodes.get(n);
  if (
    last?.position.x === position.x &&
    last.position.y === position.y &&
    last.ariaLabel === ariaLabel
  ) {
    return last;
  }
  const drawn = { ...n, position, ...(ariaLabel === undefined ? {} : { ariaLabel }) };
  drawnNodes.set(n, drawn);
  return drawn;
}

/** The same for wires: a wire more or less must not redraw the others. */
const drawnWires = new WeakMap<Edge, Edge<WireData>>();
function drawnWire(e: Edge, ariaLabel: string, channels: readonly string[]): Edge {
  const last = drawnWires.get(e);
  if (last?.ariaLabel === ariaLabel && last.data?.channels?.join("\n") === channels.join("\n")) {
    return last;
  }
  const drawn = { ...e, ariaLabel, data: { channels } };
  drawnWires.set(e, drawn);
  return drawn;
}

/** Minimap blocks in their class hue at 40 % (TASKS.md T4.06e); collapsed groups in the primary hue. */
function minimapColor(node: CanvasNode): string {
  if (node.type === "collapsedGroup") return "color-mix(in oklab, var(--primary) 35%, transparent)";
  if (node.type === "region") return "transparent";
  if (node.type === "execGroup") return "color-mix(in oklab, var(--block-split) 20%, transparent)";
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

/** Whether the Right drawer lies over the canvas; focus mode hides it (App.tsx). */
const useDrawerShown = () => {
  const isOpen = useDrawer((s) => s.open);
  const focusMode = useCanvasView((s) => s.focusMode);
  return isOpen && !focusMode;
};
/** Whether the canvas is wide enough for the minimap (React Flow observes the size of its box). */
const useMinimapFits = () => {
  const least = useDrawerShown() ? MINIMAP_MIN_BESIDE_DRAWER : MINIMAP_MIN_CANVAS;
  return useStore((s) => s.width >= least);
};

function Overview({ hasNodes }: { hasNodes: boolean }) {
  const shown = useCanvasView((s) => s.minimapVisible);
  const fits = useMinimapFits();
  const besideDrawer = useDrawerShown();
  if (!hasNodes || !fits || !shown) return null;
  return (
    <MiniMap
      position="bottom-right"
      // It takes the pointer from the canvas under it, so it moves the view.
      pannable
      zoomable
      nodeColor={minimapColor}
      nodeBorderRadius={2}
      style={{ ...MINIMAP_SIZE, margin: 12, pointerEvents: "auto" }}
      className={`origin-bottom-right transition-[scale] duration-(--dur-2) ease-(--ease-out) hover:scale-140 motion-reduce:transition-none ${
        besideDrawer ? "right-[24.5rem]! lg:right-[29.75rem]!" : "" // as wide as in App.tsx
      }`}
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
  isEmpty,
  onZoom,
}: {
  onZoom: () => void;
  onFit: () => void;
  onTidy: () => void;
  canNote: boolean;
  /** Nothing is drawn: there is nothing to fit, tidy up or map. */
  isEmpty: boolean;
}) {
  const { t } = useTranslation();
  const { zoomIn, zoomOut } = useReactFlow();
  const { tool, handMode, focusMode, minimapVisible } = useCanvasView();
  const { setTool, toggleHandMode, toggleFocusMode, toggleMinimap } = useCanvasView.getState();
  const hasMap = useMinimapFits() && !isEmpty;
  const [notesOpen, setNotesOpen] = useState(false);
  const showNotes = notesOpen && canNote;
  const bar = useRef<HTMLDivElement>(null);
  useOutsidePointerDown(showNotes, [bar], () => {
    setNotesOpen(false);
  });
  useEffect(() => {
    if (!showNotes) return;
    // Before the canvas clears its selection on the same key, but after a note tool in use
    // (CanvasNotes.tsx), which goes first.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || ignoredKey(event)) return;
      event.preventDefault();
      setNotesOpen(false);
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [showNotes]);
  return (
    <Tooltip.Provider delayDuration={TIP_DELAY_MS}>
      <div
        ref={bar}
        role="toolbar"
        aria-label={t("canvas.controls")}
        className="bg-surface absolute bottom-3 left-3 z-(--z-overlay) flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-1 rounded-lg border p-1"
      >
        <Action
          label={t("canvas.zoom_in")}
          icon={ZoomIn}
          onClick={() => {
            onZoom();
            void zoomIn();
          }}
        />
        <Action
          label={t("canvas.zoom_out")}
          icon={ZoomOut}
          onClick={() => {
            onZoom();
            void zoomOut();
          }}
        />
        <Action label={t("canvas.fit_view")} icon={Maximize} disabled={isEmpty} onClick={onFit} />
        <Action
          label={t("canvas.tidy", { defaultValue: "Tidy up" })}
          icon={Network}
          disabled={isEmpty}
          onClick={onTidy}
        />
        {DIVIDER}
        <Action
          label={t("canvas.hand_tool")}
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
          aria-pressed={minimapVisible && hasMap}
          disabled={!hasMap}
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
          // The tool stays in hand after its buttons are gone.
          className={`aria-expanded:bg-surface-2 ${tool === "select" ? "" : "text-primary"}`}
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
    execGroups,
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
  const { entered, region, focusMode, handMode, pickedGroup } = useCanvasView();
  const { pickGroup } = useCanvasView.getState();
  const inGroup = groups.some((g) => g.group_id === entered) ? entered : null;
  const chosen = nodes.filter((n) => n.selected === true);

  // ---- What is drawn where ----
  const drawnGroups = useMemo(() => {
    if (inGroup !== null) return [];
    const collapsed = new Set(groups.flatMap((g) => (g.collapsed === true ? g.node_ids : [])));
    const isDrawn = (g: ExecGroup) => {
      const top = outerGroup(g.group_id, execGroups) ?? g;
      return !leavesOf(top.group_id, execGroups).some((id) => collapsed.has(id));
    };
    return execGroups.filter(isDrawn);
  }, [groups, execGroups, inGroup]);
  const active = useTabs((s) => s.active);
  const dropped = useCanvasView((s) => s.dropped);
  const droppedAt = useCallback(
    (groupId: string) => dropped[`${active ?? ""}/${groupId}`], // pipelines number groups alike
    [dropped, active],
  );
  const graph = useMemo(
    (): Graph => ({ nodes, groups: drawnGroups, droppedAt }),
    [nodes, drawnGroups, droppedAt],
  );
  const openPills = usePills((s) => s.open);
  /** The node that opened last stays where it was; its neighbours move. */
  const [room, setRoom] = useState<{ open: readonly string[]; still?: Offset & { id: string } }>({
    open: [],
  });
  if (room.open !== openPills) {
    const boxOf = (id: string) => outerGroup(id, graph.groups)?.group_id ?? id;
    const last = openPills.find((id) => !room.open.includes(id));
    const keeps = openPills.some((id) => boxOf(id) === room.still?.id);
    const before = last === undefined ? {} : drawingOf(graph, new Set(room.open), room.still).moved;
    setRoom({
      open: openPills,
      still:
        last === undefined
          ? keeps
            ? room.still
            : undefined
          : { dx: 0, dy: 0, ...before[boxOf(last)], id: boxOf(last) },
    });
  }
  const current = useMemo(() => drawingOf(graph, new Set(room.open), room.still), [graph, room]);
  /** During a drag nothing makes room: the drawing of its start, and what is being dragged. */
  const [held, setHeld] = useState<
    (Drawing & { saved: Readonly<Record<string, XYPosition>>; moving: readonly string[] }) | null
  >(null);
  const drawing = held ?? current;
  const hold = (dragged: readonly CanvasNode[]) => {
    startBatch();
    setHeld({
      ...current,
      saved: Object.fromEntries(nodes.map((n) => [n.id, n.position])),
      moving: dragged.filter((n) => n.type === "execGroup").map((n) => n.id),
    });
  };
  /** A menu on a selected block acts on the whole selection, else on that block alone. */
  const actsOn = (id: string) => (chosen.some((n) => n.id === id) ? chosen.map((n) => n.id) : [id]);
  // Through React Flow, so a delete takes its edges along and is one undo entry (`onBeforeDelete`).
  const remove = (ids: readonly string[]) =>
    void flow.current?.deleteElements({ nodes: ids.map((id) => ({ id })) });
  const flow = useRef<ReactFlowInstance<CanvasNode> | null>(null);
  /** React Flow says so a moment after the first frame; a fit before that would be lost. */
  const [ready, setReady] = useState(false);
  const onInit = (instance: ReactFlowInstance<CanvasNode>) => {
    flow.current = instance;
    setReady(true);
  };
  const pane = useRef<HTMLDivElement>(null);
  /** The wire in hand; `dropped`: `Esc` lets it go, so where it ends must not count. */
  const wiring = useRef<"no" | "yes" | "dropped">("no");
  const onZoom = useCanvasHints(pane, nodes, edges.length);
  const [insert, setInsert] = useState<Insert | null>(null);
  const [portPick, setPortPick] = useState<{
    at: XYPosition;
    source: string;
    target: string;
    pairs: readonly PortPair[];
  } | null>(null);
  /** The two blocks whose wires are being edited. */
  const [linksOf, setLinksOf] = useState<Ends | null>(null);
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
  const history = usePipeline.temporal.getState();
  const compatibility = portTypes.data?.compatibility ?? NO_CONVERSIONS;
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
    const wires = chainedEdges(now.edges, now.execGroups);
    const positions = autoLayout(now.nodes, wires, now.groups);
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
  const openBlock = useCallback(
    (id: string) => {
      const now = usePipeline.getState();
      const selChanges = now.nodes
        .filter((n) => (n.selected === true) !== (n.id === id))
        .map((n) => ({ type: "select" as const, id: n.id, selected: n.id === id }));
      if (selChanges.length > 0) now.onNodesChange(selChanges);
      const blockId = now.nodes.find((n) => n.id === id)?.data.blockId;
      if (blockId === "data.dataset" && onOpenChangeDataSource !== undefined) {
        onOpenChangeDataSource(id);
      } else openBlockPanel(id);
    },
    [onOpenChangeDataSource],
  );
  // React Flow hands these three to every block and wire: new ones would redraw them all.
  const onNodeClick = useCallback<NodeMouseHandler<CanvasNode>>((event, node) => {
    useCanvasView.getState().pickGroup(node.type === "execGroup" ? node.id : null);
    if (node.type !== "library") return;
    useCanvasView.getState().select(null);
    // `Ctrl/⌘` and `Shift` pick several blocks; the panel shows one.
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
      usePanel.getState().followNode(node.id);
    }
  }, []);
  const onNodeDoubleClick = useCallback<NodeMouseHandler<CanvasNode>>(
    (_, node) => {
      if (node.type === "collapsedGroup") useCanvasView.getState().enter(node.id);
      if (node.type !== "library") return;
      if (node.data.blockId !== "data.dataset") markUsed("double_click_block");
      openBlock(node.id);
    },
    [openBlock],
  );
  const onEdgeDoubleClick = useCallback<EdgeMouseHandler>((_, edge) => {
    // The saved wire, not the drawn one: that may end at the frame of a group round its block.
    const wire = usePipeline.getState().edges.find((e) => e.id === edge.id);
    if (wire !== undefined) setLinksOf({ source: wire.source, target: wire.target });
  }, []);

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
    if (chosen.length !== 1 || chosen[0] === undefined) return;
    useCanvasView.getState().setFocusMode(false);
    openBlockPanel(chosen[0].id);
  });
  useEffect(
    () =>
      registerCommandHandler("block.open_settings", () => {
        openChosen();
      }),
    [],
  );
  // Block → Rename block and Change data source act on the one selected block.
  const renameChosen = useEffectEvent(() => {
    if (chosen.length === 1 && chosen[0] !== undefined)
      useRenameBlock.setState({ id: chosen[0].id });
  });
  const changeChosenSource = useEffectEvent(() => {
    if (chosen.length === 1 && chosen[0] !== undefined) onOpenChangeDataSource?.(chosen[0].id);
  });
  const hasSourceDialog = onOpenChangeDataSource !== undefined;
  useEffect(() => registerCommandHandler("block.rename", () => renameChosen()), []);
  useEffect(
    () =>
      hasSourceDialog
        ? registerCommandHandler("block.change_source", () => changeChosenSource())
        : undefined,
    [hasSourceDialog],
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
  // `Del` on a group takes the frame away and leaves its blocks.
  const onDeleteGroup = useEffectEvent((event: KeyboardEvent) => {
    // Not `defaultPrevented`: React Flow, which has the key too, always sets it.
    if (!DELETE_KEYS.includes(event.key) || ignoredKey(event)) return;
    const at = event.target instanceof Element ? event.target : null;
    if (at?.closest(".nokey") != null || chosen.length > 0) return;
    const id = at?.closest(".react-flow__node-execGroup")?.getAttribute("data-id") ?? pickedGroup;
    if (id === null || !execGroups.some((g) => g.group_id === id)) return;
    event.preventDefault();
    ungroupExecGroup(id);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      onDeleteGroup(event);
    };
    window.addEventListener("keydown", listener);
    return () => {
      window.removeEventListener("keydown", listener);
    };
  }, []);
  // The panel's block was deleted: a later click must not bring the panel back.
  useEffect(() => {
    const pid = usePanel.getState().nodeId;
    if (pid !== null && !nodes.some((n) => n.id === pid)) usePanel.getState().closePanel();
  }, [nodes]);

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
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => {
      const view = useTabs.getState().views[active ?? ""];
      if (view !== undefined) void flow.current?.setViewport(view);
      // A fit without blocks would wait for the first one, and take it away from where it is dropped.
      else if (usePipeline.getState().nodes.length > 0) void flow.current?.fitView(FIT);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [active, ready]);

  // Another tab, or a group that is gone (ungrouped, undone): back to the whole pipeline.
  useEffect(() => {
    useCanvasView.setState({
      entered: null,
      region: null,
      pickedGroup: null,
      notes: [],
      tool: "select",
    });
    useRenameBlock.setState({ id: null }); // block ids start again in every pipeline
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
    const frame = requestAnimationFrame(() => {
      if (usePipeline.getState().nodes.length > 0) void flow.current?.fitView(FIT);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [inGroup]);
  // `Esc` lets go of a wire being drawn, else leaves the group, else clears the selection, unless
  // something over the canvas has the key first (C12: not while typing). Menus and dialogs claim it.
  // The listener stays the first one on the window, so what `Esc` closes is still open here.
  const onEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || ignoredKey(event)) return;
    if (wiring.current === "yes") {
      event.preventDefault(); // else an open Block panel closes on the same key
      wiring.current = "dropped";
      document.dispatchEvent(new MouseEvent("mouseup")); // React Flow ends a wire on this only
      return;
    }
    const panelShowing = usePanel.getState().open && !usePanel.getState().poppedOut;
    if (insert !== null || palette || sheet || panelShowing) return;
    // The library's list of recent blocks closed and gave the focus back to its search field.
    if (document.activeElement?.id === LIBRARY_SEARCH_ID) return;
    if (inGroup !== null) {
      useCanvasView.getState().leave();
      return;
    }
    onNodesChange(chosen.map((n) => ({ type: "select", id: n.id, selected: false })));
    onEdgesChange(
      edges
        .filter((e) => e.selected === true)
        .map((e) => ({ type: "select", id: e.id, selected: false })),
    );
    pickGroup(null);
    useCanvasView.getState().select(null);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      onEscape(event);
    };
    window.addEventListener("keydown", listener);
    return () => {
      window.removeEventListener("keydown", listener);
    };
  }, []);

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
  // A new empty group stands under the pipeline, perhaps out of sight, unless it was dropped.
  const emptyGroups = execGroups.filter(
    (g) => (g.members ?? []).length === 0 && droppedAt(g.group_id) === undefined,
  ).length;
  useEffect(() => {
    if (emptyGroups === 0) return;
    const frame = requestAnimationFrame(() => void flow.current?.fitView(FIT));
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [emptyGroups]);
  useEffect(() => {
    if (refused === null) return;
    const timer = setTimeout(() => {
      setRefused(null);
    }, REFUSAL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [refused]);

  // Translated once for all blocks and wires, not again for each of them at every change.
  const titles = useMemo(
    () => new Map(blocks?.map((b) => [b.block_id, t(b.title_key)])),
    [blocks, t],
  );
  const labelled = useMemo(
    () =>
      nodes.map((n) => {
        const title = titles.get(n.data.blockId);
        const label = title === undefined ? undefined : (n.data.label ?? title);
        return drawnNode(n, drawing.offsets[n.id], label);
      }),
    [nodes, titles, drawing.offsets],
  );
  // Only what wires need of their blocks: they stay the same objects while a block moves or gets
  // another setting.
  const blockIds = usePipeline(
    useShallow((s) => Object.fromEntries(s.nodes.map((n) => [n.id, n.data.blockId]))),
  );
  const labels = usePipeline(
    useShallow((s) => Object.fromEntries(s.nodes.map((n) => [n.id, n.data.label]))),
  );
  /** The named ranges of a dataset, which are its outputs (`outputPorts`). */
  const ranges = usePipeline(
    useShallow((s) =>
      Object.fromEntries(s.nodes.map((n) => [n.id, n.data.params?.["output_ports"]])),
    ),
  );
  const wires = useMemo(() => {
    const blockOf = (id: string) => blocks?.find((b) => b.block_id === blockIds[id]);
    // Edges are announced by block names, not internal node ids (R107 (d)).
    const name = (id: string) => {
      const title = titles.get(blockIds[id] ?? "");
      return title === undefined ? id : (labels[id] ?? title);
    };
    /** What a wire carries: "Spectra and Y → Training samples". */
    const channelOf = (e: Edge) => {
      const [from, to] = [blockOf(e.source), blockOf(e.target)];
      const outputs =
        from === undefined ? [] : outputPorts(from, { output_ports: ranges[e.source] });
      const inputs = to?.inputs ?? [];
      const output = outputs.find((p) => p.port_id === e.sourceHandle);
      const input = inputs.find((p) => p.port_id === e.targetHandle);
      return [
        output === undefined ? (e.sourceHandle ?? "") : portLabel(output, outputs, t),
        input === undefined ? (e.targetHandle ?? "") : portLabel(input, inputs, t),
      ].join(" → ");
    };
    const pairOf = (e: Edge) => `${e.source}>${e.target}`;
    const channels = new Map(edges.map((e) => [e.id, channelOf(e)]));
    const between = new Map<string, string[]>();
    for (const e of edges) {
      const all = between.get(pairOf(e)) ?? [];
      between.set(pairOf(e), [...new Set([...all, channels.get(e.id) ?? ""])]);
    }
    const sharedBy = new Map(edges.map((e) => [e.id, between.get(pairOf(e)) ?? []]));

    const shown = groups.length === 0 ? edges : groupView([], edges, groups, [], inGroup).edges;
    const named = shown.map((e) =>
      drawnWire(
        e,
        t("canvas.edge_label_ports", {
          from: name(e.source),
          to: name(e.target),
          ports: channels.get(e.id),
          defaultValue: "Connection from {{from}} to {{to}}: {{ports}}",
        }),
        sharedBy.get(e.id) ?? [],
      ),
    );
    if (drawnGroups.length === 0) return named;
    return throughGroups(
      named,
      drawnGroups,
      (e) => blockOf(e.target)?.inputs[0]?.port_id === e.targetHandle,
    );
  }, [edges, groups, inGroup, blockIds, labels, ranges, blocks, titles, t, drawnGroups]);
  const drawnView = useMemo((): CanvasNode[] => {
    const shown = groupView(labelled, edges, groups, frames, inGroup, sizes);
    if (graph.groups.length === 0) return shown.nodes;

    const { groups: drawn } = graph;
    const hidden = (id: string) => (foldedRound(id, drawn) ?? id) !== id;
    const groupNodes = drawn.flatMap((group): ExecGroupNodeType[] => {
      const id = group.group_id;
      const frame = drawing.frames[id];
      if (frame === undefined || hidden(id)) return [];
      const outer = outerGroup(id, drawn)?.group_id ?? id;
      const [leaf = ""] = leavesOf(outer, drawn);
      const [from, now] = [held?.saved[leaf], nodes.find((n) => n.id === leaf)?.position];
      // The frame follows its blocks, which the drag moves.
      const by =
        held?.moving.includes(outer) === true && from !== undefined && now !== undefined
          ? { x: now.x - from.x, y: now.y - from.y }
          : { x: 0, y: 0 };
      return [
        {
          id,
          type: "execGroup",
          position: { x: frame.x + by.x, y: frame.y + by.y },
          // Behind its blocks, and a group inside it before it; never raised by a selection.
          zIndex: group.folded === true ? 0 : id === outer ? -2 : -1,
          selectable: false,
          deletable: false,
          focusable: false,
          draggable: id === outer && leaf !== "",
          measured: sizes[id],
          data: {
            group,
            sizes: (group.members ?? []).map((m) => sizeOf(m, graph, new Set(room.open))),
            picked: pickedGroup === id,
          },
        },
      ];
    });
    return [...groupNodes, ...shown.nodes.filter((n) => !hidden(n.id))];
  }, [
    labelled,
    edges,
    groups,
    frames,
    inGroup,
    sizes,
    graph,
    drawing.frames,
    held,
    nodes,
    pickedGroup,
    room.open,
  ]);

  /** Turn what React Flow says about the drawn nodes into changes of the saved ones. */
  const onDrawnChange = (changes: NodeChange<CanvasNode>[]) => {
    const mine: NodeChange<PipelineNode>[] = [];
    const moves: Record<string, XYPosition> = {};
    const nodeIds = new Set(nodes.map((n) => n.id));
    for (const c of changes) {
      if (!("id" in c)) continue;
      const frame = drawing.frames[c.id];
      if (nodeIds.has(c.id)) {
        const by = drawing.offsets[c.id];
        const moved =
          c.type === "position" && c.position !== undefined && by !== undefined
            ? { ...c, position: { x: c.position.x - by.dx, y: c.position.y - by.dy } }
            : c;
        mine.push(moved as NodeChange<PipelineNode>);
      } else if (c.type === "position" && c.position !== undefined && frame !== undefined) {
        // A frame has no place of its own: its blocks move by as much.
        for (const id of leavesOf(c.id, graph.groups)) {
          const from = held?.saved[id] ?? nodes.find((n) => n.id === id)?.position;
          if (from === undefined) continue;
          moves[id] = {
            x: from.x + c.position.x - frame.x,
            y: from.y + c.position.y - frame.y,
          };
        }
      } else if (c.type === "dimensions" && c.dimensions !== undefined) {
        const { id, dimensions } = c;
        setSizes((all) =>
          all[id]?.width === dimensions.width && all[id].height === dimensions.height
            ? all
            : { ...all, [id]: dimensions },
        );
      }
    }
    if (mine.length > 0) onNodesChange(mine);
    if (Object.keys(moves).length > 0) place(moves);
  };

  /** A block let go at `at` (its drawn corner) joins the group under `point`, or leaves its own. */
  const dropInGroup = (id: string, at: XYPosition, point: XYPosition) => {
    const { groups: drawn } = graph;
    const under = drawn
      .filter((g) => {
        const f = drawing.frames[g.group_id];
        if (f === undefined || foldedRound(g.group_id, drawn) !== null) return false;
        const [x, y] = [point.x - f.x, point.y - f.y];
        return x >= 0 && y >= 0 && x <= f.width && y <= f.height;
      })
      .sort((a, b) => leavesOf(a.group_id, drawn).length - leavesOf(b.group_id, drawn).length);
    const from = parentGroup(id, drawn);
    // A group inside another one lies over it: the inner one is meant.
    const over = under.find((g) => outerGroup(g.group_id, drawn) !== null) ?? under[0];
    const store = usePipeline.getState();
    const node = store.nodes.find((n) => n.id === id);
    if (node === undefined || (over === undefined && from === null)) return;
    const others = (over?.members ?? []).filter((m) => m !== id);
    const mates = over === undefined ? [] : leavesOf(over.group_id, drawn).filter((m) => m !== id);
    const fits =
      over !== undefined &&
      (over === from ||
        fitsExecGroup(
          over.kind,
          node,
          store.nodes.filter((n) => mates.includes(n.id)),
        ));
    if (from !== null && from !== over) {
      store.setExecGroup(from.group_id, { members: (from.members ?? []).filter((m) => m !== id) });
    }
    if (fits) {
      const axis = over.kind === "one_of" ? "y" : "x";
      const middle = (member: string) => {
        const size = sizeOf(member, graph, new Set(room.open));
        const saved = held?.saved[member] ?? nodes.find((n) => n.id === member)?.position;
        const { dx = 0, dy = 0 } = drawing.offsets[member] ?? {};
        const corner = drawing.frames[member] ?? {
          x: (saved?.x ?? 0) + dx,
          y: (saved?.y ?? 0) + dy,
        };
        return corner[axis] + (axis === "x" ? size.width : size.height) / 2;
      };
      const index = others.filter((m) => middle(m) < point[axis]).length;
      store.setExecGroup(over.group_id, { members: others.toSpliced(index, 0, id) });
      if (over !== from) {
        // The group says how its members follow each other; a wire would tie two of them.
        const inner = store.edges.filter(
          (e) =>
            (e.source === id && mates.includes(e.target)) ||
            (e.target === id && mates.includes(e.source)),
        );
        store.onEdgesChange(inner.map((e) => ({ type: "remove", id: e.id })));
      }
    } else if (over !== undefined && flow.current !== null) {
      const { x, y } = flow.current.flowToScreenPosition(point);
      const box = pane.current?.getBoundingClientRect();
      setRefused({
        text: t(
          over.kind === "one_of"
            ? "canvas.exec_group.does_not_fit_one_of"
            : "canvas.exec_group.does_not_fit",
          { name: t(`canvas.exec_group.${over.kind}`) },
        ),
        at: { x: x - (box?.left ?? 0), y: y - (box?.top ?? 0) },
      });
    }
    // Both groups keep their corner; what is saved is what is drawn.
    const after = usePipeline.getState();
    const now: Graph = { nodes: after.nodes, groups: after.execGroups };
    const moves: Record<string, XYPosition> = { [id]: at };
    for (const g of [from, fits ? over : null]) {
      if (g === null) continue;
      const top = outerGroup(g.group_id, now.groups) ?? g;
      const group = now.groups.find((other) => other.group_id === top.group_id);
      const origin = drawing.origins[top.group_id];
      if (group !== undefined && origin !== undefined) {
        Object.assign(moves, settled(group, now, origin));
      }
    }
    store.place(moves);
  };
  const letGo = (dragged: readonly CanvasNode[]) => {
    const [node, ...others] = dragged;
    if (node?.type === "library" && others.length === 0 && graph.groups.length > 0) {
      const { x, y } = node.position;
      dropInGroup(node.id, node.position, { x: x + CARD_WIDTH / 2, y: y + CARD_HEIGHT / 2 });
    }
    endBatch();
    setHeld(null);
  };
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
  const listed = useMemo(() => listedBlocks(blocks ?? []), [blocks]);
  const offered =
    wire === undefined
      ? listed
      : listed.filter((b) => {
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
    { id: "auto-layout", label: t("canvas.tidy"), run: runAutoLayout },
    {
      id: "focus-mode",
      label: t(focusMode ? "toolbar.focus_mode_exit" : "toolbar.focus_mode"),
      run: () => {
        useCanvasView.getState().toggleFocusMode();
      },
    },
  ];

  const onConnectEnd = (event: MouseEvent | TouchEvent, end: FinalConnectionState) => {
    const dropped = wiring.current === "dropped";
    wiring.current = "no";
    announceWire(null);
    if (dropped) return;
    const target = event.target instanceof Element ? event.target : null;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    if (end.toHandle === null && end.fromHandle?.id != null && point !== undefined) {
      // Dropped anywhere on another block: connect when one port pair matches, else ask.
      const hitNode = target?.closest(".react-flow__node");
      const hitId = hitNode?.getAttribute("data-id") ?? null;
      // On a group it feeds the first of its blocks, or comes from the last one.
      const leaves = hitId === null ? [] : leavesOf(hitId, graph.groups);
      const targetId = leaves.at(end.fromHandle.type === "source" ? 0 : -1) ?? hitId;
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

  /** What the blocks a menu on `id` acts on are set to; `undefined` when they differ. */
  const autoRunFor = (id: string) => {
    const ids = actsOn(id);
    const all = nodes.filter((n) => ids.includes(n.id)).map((n) => n.data.autoRun ?? null);
    return new Set(all).size === 1 ? all[0] : undefined;
  };
  /** Groups count: an empty one is drawn too. */
  const isEmpty = nodes.length === 0 && execGroups.length === 0;

  const stored = useStable({
    onNodesChange: onDrawnChange,
    // A drag, or a block deleted with its edges, is one undo entry (UI_GUIDE.md §8).
    onNodeDragStart: (_, __, dragged) => {
      hold(dragged);
    },
    onNodeDragStop: (_, __, dragged) => {
      letGo(dragged);
    },
    onSelectionDragStart: (_, dragged) => {
      hold(dragged);
    },
    onSelectionDragStop: (_, dragged) => {
      letGo(dragged);
    },
    onBeforeDelete: ({ nodes: gone, edges: cut }) => {
      if (gone.length + cut.length > 0) startBatch();
      return Promise.resolve(true);
    },
    onConnectStart: (_, { nodeId, handleId, handleType }) => {
      wiring.current = "yes";
      if (nodeId !== null && handleType !== null) {
        announceWire({ nodeId, id: handleId, type: handleType });
      }
      markUsed("drag_from_port");
      setRefused(null);
    },
    onConnect: (connection) => {
      if (wiring.current === "dropped") return;
      markUsed("drag_from_port");
      connect(connection);
    },
    onMoveEnd: (_, view) => {
      keepView(view);
    },
    isValidConnection: (c) =>
      why({
        ...c,
        sourceHandle: c.sourceHandle ?? null,
        targetHandle: c.targetHandle ?? null,
      }) === null,
    onConnectEnd,
  });
  const ariaLabelConfig = useMemo(() => ({ "minimap.ariaLabel": t("canvas.minimap") }), [t]);

  return (
    <CanvasMenu
      isDrawn={(id) => nodes.some((n) => n.id === id)}
      isGroup={(id) => execGroups.some((g) => g.group_id === id)}
      onUngroup={ungroupExecGroup}
      autoRunFor={autoRunFor}
      onSetAutoRun={(id, value) => {
        startBatch();
        for (const each of actsOn(id)) setAutoRun(each, value);
        endBatch();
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
      onRename={(id) => {
        useRenameBlock.setState({ id });
      }}
      onSettings={(id) => {
        useCanvasView.getState().setFocusMode(false);
        openBlockPanel(id);
      }}
      onChangeSource={onOpenChangeDataSource}
      hasSource={(id) => nodes.some((n) => n.id === id && n.data.blockId === "data.dataset")}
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
      isEmpty={isEmpty}
    >
      <ReactFlow<CanvasNode>
        {...stored}
        ref={pane}
        aria-label={t("canvas.label")}
        nodes={drawnView}
        edges={wires}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onEdgesChange={onEdgesChange}
        onDelete={endBatch}
        deleteKeyCode={DELETE_KEYS}
        zoomOnDoubleClick={false}
        minZoom={0.25}
        paneClickDistance={CLICK_DISTANCE}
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
        ariaLabelConfig={ariaLabelConfig}
        connectionRadius={SNAP_RADIUS}
        nodesConnectable={portTypes.data !== undefined}
        onEdgeDoubleClick={onEdgeDoubleClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onNodeClick={onNodeClick}
        onSelectionStart={() => {
          pickGroup(null);
          useCanvasView.getState().select(null);
        }}
        onPaneClick={() => {
          pickGroup(null);
          useCanvasView.getState().select(null);
        }}
        // No `fitView` prop: on an empty canvas it would fit the first dropped block and move it
        // away from the drop point. Showing a tab fits its blocks (effect above).
        fitViewOptions={FIT}
        onInit={onInit}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(BLOCK_DRAG_TYPE)) return;
          event.preventDefault(); // allows the drop
          event.dataTransfer.dropEffect = "copy";
        }}
        onDrop={(event) => {
          const blockId = event.dataTransfer.getData(BLOCK_DRAG_TYPE);
          const kind = groupKindOf(blockId);
          if (flow.current === null) return;
          if (kind === null && !(blocks ?? []).some((b) => b.block_id === blockId)) return;
          event.preventDefault();
          const point = flow.current.screenToFlowPosition({ x: event.clientX, y: event.clientY });
          if (kind !== null) {
            const id = usePipeline.getState().addExecGroup(kind, []);
            useCanvasView.getState().dropGroup(`${active ?? ""}/${id}`, point);
            return;
          }
          useLibraryPrefs.getState().recordRecent(blockId);
          startBatch();
          dropInGroup(add(blockId, point), point, point);
          endBatch();
        }}
      >
        <Background gap={16} size={1} color="var(--border)" />
        <RenameBlockDialog key={`rename-${active ?? "none"}`} />
        {inGroup === null && <CanvasNotes key={`notes-${active ?? "none"}`} />}
        <Overview hasNodes={nodes.length > 0} />
        <CanvasControls
          onFit={fitAll}
          onTidy={runAutoLayout}
          onZoom={onZoom}
          canNote={inGroup === null}
          isEmpty={isEmpty}
        />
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
            bounds={boundsOf(labelled.filter((n) => n.selected === true))}
            count={chosen.length}
            canGroup={groupable({ nodes, groups }).length >= 2}
            onGroup={() => {
              groupSelection(groupLabel);
            }}
            // A group of one is no group yet: two of the selected blocks must fit.
            canExecGroup={(kind) => membersOf(kind, chosen, execGroups) >= 2}
            onExecGroup={(kind) => {
              usePipeline.getState().addExecGroup(
                kind,
                chosen.map((n) => n.id),
              );
            }}
            onValidate={
              canValidate(chosen, blocks ?? [])
                ? () => {
                    addValidation(blocks ?? [], compatibility);
                  }
                : undefined
            }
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
            onPick={(pair) => {
              const now = usePipeline.getState();
              const candidate = {
                source: portPick.source,
                sourceHandle: pair.sourcePort.port_id,
                target: portPick.target,
                targetHandle: pair.targetPort.port_id,
              };
              if (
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
        {linksOf !== null && (
          <EditLinksDialog
            ends={linksOf}
            blocks={blocks ?? []}
            compatibility={compatibility}
            onClose={() => {
              setLinksOf(null);
            }}
          />
        )}
        {palette && (
          <BlockPicker
            label={t("picker.palette")}
            blocks={listed}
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
