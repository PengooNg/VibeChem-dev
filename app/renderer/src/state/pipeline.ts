// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/pipeline.ts — the pipeline drawn on the canvas: nodes, positions, edges.
//
// Nodes and edges are kept in React Flow's own shapes (the usual zustand + React Flow pattern);
// node ids `nd_<n>` and edge ids `eg_<n>` follow DATA_MODEL.md §2.6. `load` and `toDocument`
// convert from and to the saved pipeline document (§2.6, §6.3), keeping what the canvas does not
// edit (params, labels, block versions) so a reload is unchanged. Free canvas notes keep the file's
// own shape (`annotations`, ids `nt_<n>`).
//
// Undo/redo (UI_GUIDE.md §8) is zundo's `temporal` history over what the user draws only:
// selection, measured sizes and `meta` are not history. A drag or a delete is one entry
// (`startBatch` / `endBatch`); `load` starts a fresh history.
import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type XYPosition,
} from "@xyflow/react";
import { temporal } from "zundo";
import { create } from "zustand";

import type { Schemas } from "@/api/client";
import {
  type Compatibility,
  matchingPort,
  outputPorts,
  refusal,
  typesMatch,
} from "@/canvas/connection";
import type { PillView } from "@/canvas/stage7/PillNodeShell";
import type { ProfileSettings } from "@/hints/profilesState";
import { isVisible, type ParamSpec, resolvedValues } from "@/inspector/schema";
import type { BlockSummary } from "@/library/useBlocks";
import { useTryMemory } from "@/panel/tryMemory";

export type PipelineFile = Schemas["PipelineFile"];
export type Group = Schemas["Group"];
/** An executable search group (`best_of`, `one_of`, `all_of`; Format 3, plan §6.7). */
export type ExecGroup = Exclude<NonNullable<PipelineFile["groups"]>[number], Group>;
/** The options of an executable group; each kind has its own (DATA_MODEL.md §6.3). */
export type ExecGroupSettings = Partial<
  Pick<Extract<ExecGroup, { kind: "best_of" }>, "allow_skip" | "scaling_last" | "ties"> &
    Pick<Extract<ExecGroup, { kind: "one_of" }>, "allow_none">
>;
/** Values a parameter tries: a list, or a range with both ends (`node.try`, DATA_MODEL.md §6.3). */
export type TryValues =
  readonly (number | string | boolean)[] | { from: number; to: number; step: number };
/** Reserved key inside `node.try` holding per-controller scoped sub-parameter sweeps (§6.3). */
export const WHEN_KEY = "when";
/** Canonical JSON key for a controlling parameter value inside `try["when"]` (matches engine `_when_key`). */
export function whenKey(value: unknown): string {
  return typeof value === "boolean" ? (value ? "true" : "false") : String(value);
}
export type TryWhenBranch = Readonly<Record<string, TryValues>>;
export type TryWhenBranches = Readonly<Record<string, TryWhenBranch>>;
export type TryWhenMap = Readonly<Record<string, TryWhenBranches>>;

/** Extract the typed `try["when"]` map from a node's `tryParams`, or `{}` when absent. */
export function whenMapOf(tryParams: NodeFile["try"] | null | undefined): TryWhenMap {
  const raw = tryParams?.[WHEN_KEY];
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as unknown as TryWhenMap;
}
export function isExecGroup(g: NonNullable<PipelineFile["groups"]>[number]): g is ExecGroup {
  return "kind" in g;
}
export type Frame = Schemas["Frame"];
/** A free note on the canvas: a text box or an arrow (DATA_MODEL.md §6.3). */
export type Annotation = NonNullable<PipelineFile["annotations"]>[number];
export type TextAnnotation = Extract<Annotation, { kind: "text" }>;
export type ArrowAnnotation = Extract<Annotation, { kind: "arrow" }>;
type AnnotationPatch =
  Partial<Omit<TextAnnotation, "id" | "kind">> | Partial<Omit<ArrowAnnotation, "id" | "kind">>;
type Params = PipelineFile["nodes"][number]["params"];
type NodeFile = PipelineFile["nodes"][number];

export type PipelineNode = Node<
  {
    blockId: string;
    params?: Params;
    label?: string | null;
    blockVersion?: string;
    autoRun?: boolean | null;
    autoRunOverride?: NodeFile["auto_run_override"];
    tryParams?: NodeFile["try"];
    tests?: NodeFile["tests"];
    /** Plain-text note on the block (DATA_MODEL.md §6.3, at most `NOTE_MAX` characters). */
    notes?: string | null;
  },
  "library"
>;
/** The saved document's own fields; `null` while no project pipeline is open. */
export type PipelineMeta = Omit<
  PipelineFile,
  "nodes" | "edges" | "groups" | "frames" | "annotations"
>;
/** Longest note the file format accepts (DATA_MODEL.md §6.3). */
export const NOTE_MAX = 2000;

interface PipelineState {
  meta: PipelineMeta | null;
  nodes: PipelineNode[];
  edges: Edge[];
  /** Canvas groups (ADR-012): disjoint sets of blocks that can collapse into one block. */
  groups: Group[];
  /** Executable search groups (`best_of`, `one_of`, `all_of`; plan §6.7). */
  execGroups: ExecGroup[];
  /** Labelled regions drawn behind blocks. */
  frames: Frame[];
  /** Free text boxes and arrows; they never change what a run computes. */
  annotations: Annotation[];
  /** Blocks added without a drop point so far; they fill a grid under the skeleton pipeline. */
  unplaced: number;
  next: number;
  /** Add a block at `position` (canvas coordinates), or in the next grid slot; returns its id. */
  add: (blockId: string, position?: XYPosition) => string;
  /**
   * Copy blocks, whole executable groups and the edges between them a little lower right; the copies
   * become the selection. A group is copied with all its blocks, or by its id.
   */
  duplicate: (ids: readonly string[]) => void;
  /** Move blocks to new positions in one undo entry (align, distribute). */
  place: (positions: Readonly<Record<string, XYPosition>>) => void;
  onNodesChange: (changes: NodeChange<PipelineNode>[]) => void;
  /** Selection and removal of edges (a removed block takes its edges with it). */
  onEdgesChange: (changes: EdgeChange[]) => void;
  /** Draw an edge, once; the canvas has checked it (`canvas/connection.ts`). */
  connect: (connection: Connection) => void;
  /** Set one parameter of a node live (DATA_MODEL.md §5; marks downstream stale in the caller). */
  setParam: (nodeId: string, paramId: string, value: unknown) => void;
  /** Remove an overridden parameter so it falls back to the block schema default. */
  resetParam: (nodeId: string, paramId: string) => void;
  /** Pin a block's auto-run mode (`true` = auto-run, `false` = wait for Run, `null` = default). */
  setAutoRun: (nodeId: string, value: boolean | null) => void;
  /** Group the blocks not yet in a group (needs two); returns the group id, else `null`. */
  group: (ids: readonly string[], label: string) => string | null;
  /** Dissolve a group; its blocks stay where they are. */
  ungroup: (groupId: string) => void;
  setGroup: (groupId: string, patch: Partial<Pick<Group, "label" | "collapsed">>) => void;
  /** Promote (or take back) one parameter of a block in a group to the group's panel. */
  togglePromoted: (groupId: string, nodeId: string, param: string) => void;
  /** Draw a labelled frame around blocks; returns its id, else `null` for no blocks. */
  addFrame: (ids: readonly string[], label: string) => string | null;
  setFrame: (frameId: string, patch: Partial<Pick<Frame, "label" | "color" | "notes">>) => void;
  removeFrame: (frameId: string) => void;
  /** Set the tests of a Validation block. */
  setTests: (nodeId: string, tests: readonly ValidationTest[]) => void;
  /** Set the values a block tries, by parameter; none left removes them. */
  setTry: (nodeId: string, tried: NonNullable<NodeFile["try"]>) => void;
  /** Set the values one parameter tries; `null` or an empty list stops trying it. */
  setTryParam: (nodeId: string, paramId: string, values: TryValues | null) => void;
  /** Set a scoped sub-parameter sweep under `try["when"][parentParamId][parentValue][subParamId]`. */
  setWhenTryParam: (
    nodeId: string,
    parentParamId: string,
    parentValue: string | number | boolean,
    subParamId: string,
    values: TryValues | null,
  ) => void;
  /** Replace or remove all `try["when"][parentParamId]` branches at once (used by misclick restore). */
  setWhenBranches: (
    nodeId: string,
    parentParamId: string,
    branches: TryWhenBranches | null,
  ) => void;
  /**
   * Put an executable group round the blocks of `ids` that may stand in one, or an empty group when
   * none may. Wires between the members go away: the group says how they follow each other. Some of
   * the blocks of a group become a group inside it, and a group whose blocks are all in `ids` goes
   * into the new one with others, as long as groups nest two levels at most.
   */
  addExecGroup: (kind: ExecGroup["kind"], ids: readonly string[]) => string;
  setExecGroup: (groupId: string, patch: { members?: string[]; folded?: boolean }) => void;
  /** Turn a group into another kind, unless one of its blocks may not stand in that one. */
  setExecGroupKind: (groupId: string, kind: ExecGroup["kind"]) => void;
  /**
   * Tie two members of a "Best of" in this order, or untie them when they are. A member follows one
   * other at most, so the new tie takes the place of those in its way. Wires between members, which
   * the engine reads as ties, become ties here; `isMainInput` tells them from other wires.
   */
  toggleTie: (
    groupId: string,
    tie: readonly [first: string, second: string],
    isMainInput?: (edge: Edge) => boolean,
  ) => void;
  /** Set options of an executable group; those its kind does not have are left out. */
  setExecGroupSettings: (groupId: string, patch: ExecGroupSettings) => void;
  /** Take an executable group away; its members stay. */
  removeExecGroup: (groupId: string) => void;
  /** Set a block's note; blank text removes it. */
  setNote: (nodeId: string, text: string) => void;
  /** Add a text box with its top left at `at`; returns its id. */
  addTextNote: (at: XYPosition, text?: string) => string;
  /** Add an arrow that points at `to`; returns its id. */
  addArrowNote: (from: XYPosition, to: XYPosition) => string;
  /** Move or edit one note; a text box given blank text goes away. */
  updateAnnotation: (id: string, patch: AnnotationPatch) => void;
  removeAnnotations: (ids: readonly string[]) => void;
  /** Copy notes a little lower right; returns the new ids. */
  duplicateAnnotations: (ids: readonly string[]) => string[];
  /** The same for notes that may no longer be on this canvas (the clipboard). */
  pasteAnnotations: (notes: readonly Annotation[]) => string[];
  /** Replace the canvas with a saved pipeline. */
  load: (doc: PipelineFile) => void;
}

const COLUMNS = 3;
/** Fallback block size and clear space when placing a clicked block in a free grid slot. */
const NODE_SIZE = { width: 192, height: 112 };
const SLOT_PADDING = 20;
const SLOT = { stepX: 220, stepY: 170, top: 90 };
/** How far a duplicate lands from its original, canvas px (lower right, so both stay visible). */
const DUPLICATE_OFFSET = 24;
/** Undo entries kept (TASKS.md T4.06e). */
const HISTORY_LIMIT = 100;

/** What undo restores: the parts of nodes and edges the user changes. */
type Tracked = Pick<
  PipelineState,
  "nodes" | "edges" | "groups" | "execGroups" | "frames" | "annotations"
>;
const tracked = ({ nodes, edges, groups, execGroups, frames, annotations }: Tracked): Tracked => ({
  groups,
  execGroups,
  frames,
  annotations,
  nodes: nodes.map(({ id, type, position, data }) => ({ id, type, position, data })),
  edges: edges.map(({ id, source, sourceHandle, target, targetHandle }) => ({
    id,
    source,
    sourceHandle,
    target,
    targetHandle,
  })),
});
/** An executable group with other members; a tie of a member that left goes with it. */
function withMembers(group: ExecGroup, members: string[]): ExecGroup {
  if (group.kind !== "best_of") return { ...group, members };
  const ties = (group.ties ?? []).filter((tie) => tie.every((id) => members.includes(id)));
  return { ...group, members, ties };
}
/** Forget removed blocks in groups and frames; a group left with fewer than two blocks, or a frame with none, goes away. */
function prune(
  { groups, execGroups, frames }: Pick<Tracked, "groups" | "execGroups" | "frames">,
  gone: ReadonlySet<string>,
) {
  const keep = (id: string) => !gone.has(id);
  return {
    // An empty one stays: it is a frame to drop blocks into.
    execGroups: execGroups.map((g) =>
      (g.members ?? []).every(keep) ? g : withMembers(g, (g.members ?? []).filter(keep)),
    ),
    groups: groups
      .map((g) => ({
        ...g,
        node_ids: g.node_ids.filter(keep),
        promoted_params: (g.promoted_params ?? []).filter((p) => keep(p.node_id)),
      }))
      .filter((g) => g.node_ids.length > 1), // one block left is no group
    frames: frames
      .map((f) => ({ ...f, node_ids: (f.node_ids ?? []).filter(keep) }))
      .filter((f) => (f.node_ids?.length ?? 0) > 0),
  };
}
const same = (a: Tracked, b: Tracked) => JSON.stringify(a) === JSON.stringify(b);

/** Number after the last `_` of an id (`nd_12` → 12), or 0. */
const serial = (id: string) => Number(/_(\d+)$/.exec(id)?.[1] ?? 0);

/** A note moved by `dx`, `dy` canvas px. */
export function shiftNote(note: Annotation, dx: number, dy: number): Annotation {
  if (note.kind === "text") return { ...note, x: note.x + dx, y: note.y + dy };
  return {
    ...note,
    x1: note.x1 + dx,
    y1: note.y1 + dy,
    x2: note.x2 + dx,
    y2: note.y2 + dy,
  };
}

/** The blocks that a new block at (`x`, `y`) would overlap (padded clear space). */
function blocksAt({ x, y }: XYPosition, nodes: readonly PipelineNode[]): PipelineNode[] {
  const left = x - SLOT_PADDING;
  const right = x + NODE_SIZE.width + SLOT_PADDING;
  const top = y - SLOT_PADDING;
  const bottom = y + NODE_SIZE.height + SLOT_PADDING;
  return nodes.filter((n) => {
    const width = n.measured?.width ?? NODE_SIZE.width;
    const height = n.measured?.height ?? NODE_SIZE.height;
    const nx = n.position.x;
    const ny = n.position.y;
    return nx < right && nx + width > left && ny < bottom && ny + height > top;
  });
}

const slotPosition = (slot: number): XYPosition => ({
  x: (slot % COLUMNS) * SLOT.stepX,
  y: SLOT.top + Math.floor(slot / COLUMNS) * SLOT.stepY,
});

/** First grid slot from 0 that does not overlap any existing block. */
function firstFreeSlot(nodes: readonly PipelineNode[]): number {
  let slot = 0;
  while (blocksAt(slotPosition(slot), nodes).length > 0) slot += 1;
  return slot;
}

/** The free place nearest `center`: the block centred on it, else in rings of grid steps around it. */
function freeAround(center: XYPosition, nodes: readonly PipelineNode[]): XYPosition {
  for (let ring = 0; ; ring += 1) {
    const free: { at: XYPosition; far: number }[] = [];
    for (let row = ring; row >= -ring; row -= 1) {
      for (let column = ring; column >= -ring; column -= 1) {
        if (Math.max(Math.abs(row), Math.abs(column)) !== ring) continue; // an inner ring: tried
        const [dx, dy] = [column * SLOT.stepX, row * SLOT.stepY];
        const at = {
          x: Math.round(center.x - NODE_SIZE.width / 2 + dx),
          y: Math.round(center.y - NODE_SIZE.height / 2 + dy),
        };
        if (blocksAt(at, nodes).length === 0) free.push({ at, far: Math.hypot(dx, dy) });
      }
    }
    const [nearest] = free.sort((a, b) => a.far - b.far);
    if (nearest !== undefined) return nearest.at;
  }
}

// ---- Validation tests and values to try (Format 3, plan_phase7.md §6.3) ----

export const VALIDATION_BLOCK = "validate.validation";
/** One test of a Validation block; `inner` chooses, the test round it judges (`validation.py`). */
export interface ValidationTest {
  id: string;
  type: string;
  params?: Readonly<Record<string, unknown>>;
  inner?: ValidationTest;
  /** An upgraded test draws its folds as the fold block it replaced: keep it on every edit. */
  seed_node?: string;
}
/** Each type of test and the block with its settings; `from_column` has no block. */
export const TEST_BLOCKS: Readonly<Partial<Record<string, string>>> = {
  kfold: "validate.kfold",
  venetian: "validate.venetian_blinds",
  contiguous: "validate.contiguous_blocks",
  loo: "validate.loo",
  repeated_kfold: "validate.repeated_kfold",
  group_kfold: "validate.group_kfold",
  monte_carlo: "validate.monte_carlo",
  test_set: "validate.test_set",
  permutation: "validate.permutation",
};
/** `DEFAULT_TESTS` of validation.py: what a block without tests of its own runs. */
const DEFAULT_TESTS: readonly ValidationTest[] = [{ id: "t1", type: "kfold", params: { k: 5 } }];

/** The fold tests that take a number of folds, and a seed (`validation.py`). */
const WITH_K: ReadonlySet<string> = new Set([
  "kfold",
  "venetian",
  "contiguous",
  "repeated_kfold",
  "group_kfold",
]);
const WITH_SEED: ReadonlySet<string> = new Set([
  "kfold",
  "repeated_kfold",
  "group_kfold",
  "monte_carlo",
]);

let validationDefaults: ProfileSettings["validation"] = {};
/** The active profile's validation defaults, for the Validation blocks added from now on. */
export function setValidationDefaults(defaults: ProfileSettings["validation"] = {}): void {
  validationDefaults = defaults;
}

/** A new block's tests from those defaults; `null` leaves the block's own. */
function defaultTests(): readonly ValidationTest[] | null {
  const { scheme, folds, seed } = validationDefaults;
  if (scheme === undefined && folds === undefined && seed === undefined) return null;
  // A scheme that needs more than these (a column, a test set) cannot come from a profile.
  const fold = scheme === "loo" || WITH_K.has(scheme ?? "") || WITH_SEED.has(scheme ?? "");
  const type = scheme !== undefined && fold ? scheme : "kfold";
  const params = {
    ...(folds !== undefined && WITH_K.has(type) ? { k: folds } : {}),
    ...(seed !== undefined && WITH_SEED.has(type) ? { seed } : {}),
  };
  return [{ id: "t1", type, params }];
}

/** In the saved document a test is a plain JSON object. */
const toFile = (tests: readonly ValidationTest[]) =>
  [...tests] as unknown as NonNullable<NodeFile["tests"]>;

/** The tests in a list or its JSON text; anything else holds none, which the engine reports. */
function parseTests(value: unknown): readonly ValidationTest[] {
  try {
    const list: unknown = typeof value === "string" ? JSON.parse(value) : value;
    if (!Array.isArray(list)) return [];
    // The older parameter is free text of a file: `[null]` must not stop the canvas.
    const isTest = (item: unknown) => typeof item === "object" && item !== null;
    return (list as ValidationTest[]).filter(isTest);
  } catch {
    return [];
  }
}

/** The tests a Validation block runs: its own, else those of the older parameter, else the default. */
export function testsOf({ tests, params }: PipelineNode["data"]): readonly ValidationTest[] {
  const given = tests ?? params?.["tests"];
  return given == null ? DEFAULT_TESTS : parseTests(given);
}

/** Every test, an inner one right after the test round it. */
export const flatTests = (tests: readonly ValidationTest[]): ValidationTest[] =>
  tests.flatMap((test) => (test.inner === undefined ? [test] : [test, test.inner]));

/** An id no test of the block has yet. */
export function freshTestId(tests: readonly ValidationTest[]): string {
  const taken = new Set(flatTests(tests).map((test) => test.id));
  let n = 1;
  while (taken.has(`t${String(n)}`)) n += 1;
  return `t${String(n)}`;
}

/** `tests` with a 5-fold inside test `id`. */
export const withInnerFolds = (tests: readonly ValidationTest[], id: string): ValidationTest[] =>
  tests.map((test) =>
    test.id === id
      ? { ...test, inner: { id: freshTestId(tests), type: "kfold", params: { k: 5 } } }
      : test,
  );

/** Library entries of the kinds of test: `test:<type>`. */
const TEST_ENTRY = "test:";
/** The type of test a library entry stands for; `null` for anything else. */
export function testTypeOf(entryId: string): string | null {
  const type = entryId.slice(TEST_ENTRY.length);
  const isTest = Object.hasOwn(TEST_BLOCKS, type) || type === "from_column";
  return entryId.startsWith(TEST_ENTRY) && isTest ? type : null;
}

/** `tests` and one more; `chooses`: something is open on the way, so it gets folds inside. */
function withTest(
  tests: readonly ValidationTest[],
  type: string,
  chooses: boolean,
): ValidationTest[] {
  const id = freshTestId(tests);
  const all = [...tests, { id, type, params: type === "kfold" ? { k: 5 } : {} }];
  return chooses && type !== "permutation" ? withInnerFolds(all, id) : all;
}

/** Expand a single `TryValues` entry (list or `{ from, to, step }`) into distinct values. */
function expandTryValues(raw: unknown): unknown[] {
  if (Array.isArray(raw)) {
    const seen = new Set<string>();
    const out: unknown[] = [];
    for (const v of raw) {
      const k = JSON.stringify(v);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(v);
      }
    }
    return out;
  }
  const { from, to, step = 1 } = (raw ?? {}) as { from?: number; to?: number; step?: number };
  if (from === undefined || to === undefined || !(step > 0) || to < from) return [];
  const count = Math.min(1000, Math.floor((to - from) / step + 1e-9) + 1);
  return Array.from({ length: count }, (_, i) => Number((from + i * step).toPrecision(10)));
}

/** How many values a `try` entry stands for: a list, or a range with both ends. */
export function tryCount(raw: unknown): number {
  if (Array.isArray(raw)) return new Set(raw.map((v) => JSON.stringify(v))).size;
  const { from, to, step = 1 } = (raw ?? {}) as { from?: number; to?: number; step?: number };
  return from === undefined || to === undefined || !(step > 0) || to < from
    ? 1
    : Math.floor((to - from) / step + 1e-9) + 1; // 0.1 … 0.3 in steps of 0.1 are three values
}

/** Models with a number of latent variables to choose: one fit gives all of them (`tuning_param`). */
export const LV_MODELS: ReadonlySet<string> = new Set(["model.pls", "model.pcr", "model.plsda"]);

/** Order controlling parameters so parents precede children, matching engine `_order_controllers`. */
function orderControllers(
  controllers: ReadonlySet<string>,
  params: readonly ParamSpec[] | undefined,
): string[] {
  const byId = new Map((params ?? []).map((p) => [p.param_id, p]));
  const ordered = [
    ...(params ?? []).map((p) => p.param_id).filter((id) => controllers.has(id)),
    ...[...controllers].filter((id) => !byId.has(id)).sort(),
  ];
  const result: string[] = [];
  const visiting = new Set<string>();
  const visit = (name: string) => {
    if (result.includes(name) || visiting.has(name)) return;
    visiting.add(name);
    const parent = byId.get(name)?.visible_if?.param_id;
    if (parent !== undefined && controllers.has(parent)) visit(parent);
    visiting.delete(name);
    result.push(name);
  };
  for (const name of ordered) visit(name);
  return result;
}

/**
 * Exact pruned combination count for a node's `tryParams` (including `try["when"]` and `visible_if`
 * pruning when `params` is supplied), excluding free LV counts on `LV_MODELS`.
 */
export function nodeTryCount(
  { blockId, params: storedParams, tryParams }: PipelineNode["data"],
  params?: readonly ParamSpec[],
): number {
  const tried = tryParams ?? {};
  const isLv = LV_MODELS.has(blockId);
  const flatEntries = Object.entries(tried).filter(
    ([param]) => param !== WHEN_KEY && !(param === "n_components" && isLv),
  );
  const when = whenMapOf(tried);
  const whenControllers = Object.keys(when);
  const hasVisibleIf = params !== undefined && params.some((p) => p.visible_if != null);

  if (whenControllers.length === 0 && !hasVisibleIf) {
    return flatEntries.reduce((product, [, raw]) => product * tryCount(raw), 1);
  }

  const controllers = new Set<string>(whenControllers);
  if (params !== undefined) {
    for (const p of params) {
      if (p.visible_if != null) controllers.add(p.visible_if.param_id);
    }
  }
  const ordered = orderControllers(controllers, params);
  const byId = new Map((params ?? []).map((p) => [p.param_id, p]));
  const flatMap = new Map(flatEntries);
  const defaults = params === undefined ? {} : resolvedValues(params, undefined);
  const initialValues: Record<string, unknown> = { ...defaults, ...(storedParams ?? {}) };

  const visible = (paramId: string, values: Readonly<Record<string, unknown>>): boolean => {
    if (params === undefined) return true;
    const spec = byId.get(paramId);
    return spec === undefined ? true : isVisible(spec, values, params);
  };

  let total = 0;
  const recurse = (index: number, current: Record<string, unknown>) => {
    if (index === ordered.length) {
      const leafCounts = new Map<string, number>();
      for (const [k, raw] of flatMap) {
        if (!controllers.has(k) && visible(k, current)) leafCounts.set(k, tryCount(raw));
      }
      for (const [ctrl, ctrlBranches] of Object.entries(when)) {
        if (!visible(ctrl, current)) continue;
        const branch = ctrlBranches[whenKey(current[ctrl])];
        if (branch === undefined) continue;
        for (const [sub, raw] of Object.entries(branch)) {
          if (sub === "n_components" && isLv) continue;
          if (!controllers.has(sub) && visible(sub, current)) leafCounts.set(sub, tryCount(raw));
        }
      }
      let product = 1;
      for (const count of leafCounts.values()) product *= count;
      total += product;
      return;
    }

    const ctrl = ordered[index] ?? "";
    if (!visible(ctrl, current)) {
      recurse(index + 1, { ...current, [ctrl]: defaults[ctrl] });
      return;
    }
    let sweptRaw: unknown;
    for (let i = 0; i < index; i++) {
      const prev = ordered[i] ?? "";
      const sub = when[prev]?.[whenKey(current[prev])]?.[ctrl];
      if (sub !== undefined) {
        sweptRaw = sub;
        break;
      }
    }
    if (sweptRaw === undefined) sweptRaw = flatMap.get(ctrl);
    if (sweptRaw === undefined) {
      recurse(index + 1, current);
      return;
    }
    const values = expandTryValues(sweptRaw);
    if (values.length === 0) {
      recurse(index + 1, current);
      return;
    }
    for (const val of values) {
      recurse(index + 1, { ...current, [ctrl]: val });
    }
  };
  recurse(0, initialValues);
  return total;
}

/** Exact candidate count for one branch `parentParamId = parentValue` inside macro tuning. */
export function branchTryCount(
  tryParams: NodeFile["try"] | null | undefined,
  parentParamId: string,
  parentValue: unknown,
  blockId: string,
  subParams?: readonly ParamSpec[],
): number {
  const isLv = LV_MODELS.has(blockId);
  const allowed =
    subParams === undefined ? null : new Set(subParams.map((param) => param.param_id));
  const shared = Object.entries(tryParams ?? {}).filter(([id]) => allowed?.has(id) === true);
  const branch: Readonly<Record<string, unknown>> = {
    ...Object.fromEntries(shared),
    ...whenMapOf(tryParams)[parentParamId]?.[whenKey(parentValue)],
  };
  let product = 1;
  for (const [subId, raw] of Object.entries(branch)) {
    if (subId === "n_components" && isLv) continue;
    if (allowed !== null && !allowed.has(subId)) continue;
    product *= tryCount(raw);
  }
  return product;
}

/** How many settings of a block are fitted: its tried values multiplied, without the LV counts. */
export const settingsOf = (data: PipelineNode["data"], params?: readonly ParamSpec[]): number =>
  nodeTryCount(data, params);

/** Whether a node has any flat or scoped `try` sweep configured. */
export function hasAnyTry(tryParams: NodeFile["try"] | null | undefined): boolean {
  if (tryParams == null) return false;
  if (Object.keys(tryParams).some((k) => k !== WHEN_KEY)) return true;
  return Object.keys(whenMapOf(tryParams)).length > 0;
}

/** Pills under a block: its tests, or one for each flat parameter it tries values of. */
export const pillCount = (data: PipelineNode["data"]): number =>
  data.blockId === VALIDATION_BLOCK
    ? flatTests(testsOf(data)).length
    : Object.keys(data.tryParams ?? {}).filter((k) => k !== WHEN_KEY).length;

/**
 * How the pills are shown now: never on the undo stack. What the user folded or opened is also kept
 * on this computer, by pipeline and block id: the file has no field for it (DATA_MODEL.md §6.3).
 */
export const usePills = create<{
  /** What the user chose, by block or folded group. */
  views: Readonly<Partial<Record<string, PillView>>>;
  /** Blocks and folded groups whose pills are open. */
  open: readonly string[];
  /** The test the Block panel edits. */
  focus: { nodeId: string; pillId: string } | null;
}>()(() => ({ views: {}, open: [], focus: null }));

export function setPillView(id: string, view: PillView): void {
  usePills.setState((s) => ({ views: { ...s.views, [id]: view } }));
  const pipelineId = usePipeline.getState().meta?.pipeline_id;
  if (pipelineId !== undefined) savePillViews(pipelineId, usePills.getState().views);
}

const PILL_VIEWS_KEY = "vibechem.pillViews";
type PillViews = Partial<Record<string, PillView>>;

/** Every pipeline's folded and opened pills; nothing when storage is off or unreadable. */
function storedPillViews(): Partial<Record<string, PillViews>> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PILL_VIEWS_KEY) ?? "{}");
    return Object(value) as Partial<Record<string, PillViews>>;
  } catch {
    return {};
  }
}

/** "auto" is what a block without an entry does, so only the choices of the user are kept. */
function savePillViews(pipelineId: string, views: Readonly<PillViews>): void {
  const chosen = Object.entries(views).filter(([, view]) => view === "folded" || view === "open");
  const others = Object.entries(storedPillViews()).filter(([id]) => id !== pipelineId);
  if (chosen.length > 0) others.push([pipelineId, Object.fromEntries(chosen)]);
  try {
    localStorage.setItem(PILL_VIEWS_KEY, JSON.stringify(Object.fromEntries(others)));
  } catch {
    // Storage full or off: the pills stay as they are until the app closes.
  }
}

/**
 * The stored views of the blocks and groups a pipeline still has. The others are forgotten: a new
 * block can take the id of a removed one.
 */
function restoredPillViews(pipelineId: string, ids: ReadonlySet<string>): PillViews {
  const stored = storedPillViews()[pipelineId];
  if (stored === undefined) return {};
  const kept = Object.fromEntries(
    Object.entries(Object(stored) as PillViews).filter(([id]) => ids.has(id)),
  );
  savePillViews(pipelineId, kept);
  return kept;
}
export function setPillsOpen(id: string, open: boolean): void {
  if (usePills.getState().open.includes(id) === open) return;
  usePills.setState((s) => ({ open: open ? [...s.open, id] : s.open.filter((o) => o !== id) }));
}

// ---- Executable groups (ADR-013, plan_phase7.md §6.7) ----

/** Steps whose output samples are not their input samples (`ROW_BLOCKS` of graph/groups.py). */
const ROW_BLOCKS = new Set(["data.average", "data.select"]);
const isModel = (blockId: string) => blockId.startsWith("model.");

/** May a block join these members? Steps that keep the samples; in a "One of" models instead. */
export function fitsExecGroup(
  kind: ExecGroup["kind"],
  { data: { blockId } }: PipelineNode,
  members: readonly PipelineNode[],
): boolean {
  if (members.some((m) => isModel(m.data.blockId) !== isModel(blockId))) return false;
  if (isModel(blockId)) return kind === "one_of";
  return (
    /^(preprocess|select|data)\./.test(blockId) &&
    blockId !== "data.dataset" &&
    !ROW_BLOCKS.has(blockId)
  );
}

/** The group a block or group stands in directly, or `null`. */
export const parentGroup = (id: string, groups: readonly ExecGroup[]): ExecGroup | null =>
  groups.find((g) => g.members?.includes(id)) ?? null;

/** The outermost group round a block, or `null`. */
export function outerGroup(id: string, groups: readonly ExecGroup[]): ExecGroup | null {
  const parent = parentGroup(id, groups);
  return parent === null ? null : (outerGroup(parent.group_id, groups) ?? parent);
}

/** The blocks of a group with those of the groups inside it, in order; a block is its own. */
export function leavesOf(id: string, groups: readonly ExecGroup[]): string[] {
  const group = groups.find((g) => g.group_id === id);
  return group === undefined ? [id] : (group.members ?? []).flatMap((m) => leavesOf(m, groups));
}

/** Executable groups nest two levels at most (`MAX_GROUP_DEPTH` of graph/groups.py). */
const isInside = (group: ExecGroup, groups: readonly ExecGroup[]) =>
  parentGroup(group.group_id, groups) !== null;
const holdsGroup = (group: ExecGroup, groups: readonly ExecGroup[]) =>
  group.members?.some((m) => groups.some((g) => g.group_id === m)) === true;

/** May `id`, new to `group`, become its member? The file refuses what this refuses. */
function mayJoin(id: string, group: ExecGroup, groups: readonly ExecGroup[]): boolean {
  if (parentGroup(id, groups) !== null) return false;
  const inner = groups.find((g) => g.group_id === id);
  return (
    inner === undefined ||
    (inner !== group && !isInside(group, groups) && !holdsGroup(inner, groups))
  );
}

/** May a group become one of this kind? Its blocks decide: models stand in a "One of" only. */
export const canBeKind = (
  groupId: string,
  kind: ExecGroup["kind"],
  { nodes, execGroups }: Pick<PipelineState, "nodes" | "execGroups">,
): boolean => {
  const leaves = leavesOf(groupId, execGroups);
  return nodes.filter((n) => leaves.includes(n.id)).every((n) => fitsExecGroup(kind, n, []));
};

/** Would `id` in `group` make a third level? */
export const tooDeep = (id: string, group: ExecGroup, groups: readonly ExecGroup[]): boolean => {
  const inner = groups.find((g) => g.group_id === id);
  return inner !== undefined && (isInside(group, groups) || holdsGroup(inner, groups));
};

/** Do these blocks stand in groups that already nest, so that a group round them is a third level? */
export const standsInNest = (id: string, groups: readonly ExecGroup[]): boolean => {
  const outer = outerGroup(id, groups);
  return outer !== null && holdsGroup(outer, groups);
};

/**
 * A new empty group inside `hostId`, at place `index` of its members, in one change. `null` when
 * that would be a third level, or the blocks of the host cannot stand in this kind.
 */
export function addGroupInside(
  kind: ExecGroup["kind"],
  hostId: string,
  index?: number,
): string | null {
  const s = usePipeline.getState();
  const host = s.execGroups.find((g) => g.group_id === hostId);
  if (host === undefined || isInside(host, s.execGroups) || !canBeKind(hostId, kind, s))
    return null;
  const id = `grp_${String(s.next)}`;
  const members = host.members ?? [];
  const around = withMembers(host, members.toSpliced(index ?? members.length, 0, id));
  usePipeline.setState({
    execGroups: [
      ...s.execGroups.map((g) => (g === host ? around : g)),
      { group_id: id, kind, members: [], folded: false },
    ],
    next: s.next + 1,
  });
  return id;
}

/** May this block or group join `group`, as far as its blocks and the two levels allow? */
export function canJoin(
  id: string,
  group: ExecGroup,
  { nodes, execGroups }: Pick<PipelineState, "nodes" | "execGroups">,
): boolean {
  if (tooDeep(id, group, execGroups)) return false;
  const parent = parentGroup(group.group_id, execGroups);
  const around = parent === null ? [group] : [group, parent];
  const own = leavesOf(id, execGroups);
  const all = leavesOf((parent ?? group).group_id, execGroups);
  const mates = nodes.filter((n) => all.includes(n.id) && !own.includes(n.id));
  return nodes
    .filter((n) => own.includes(n.id))
    .every((n) => around.every((g) => fitsExecGroup(g.kind, n, mates)));
}

/** The wires between two members of a group, with the members they join. */
function wiresInside(group: ExecGroup, groups: readonly ExecGroup[], edges: readonly Edge[]) {
  const memberOf = new Map(
    (group.members ?? []).flatMap((m) => leavesOf(m, groups).map((leaf) => [leaf, m] as const)),
  );
  return edges.flatMap((edge) => {
    const [first, second] = [memberOf.get(edge.source), memberOf.get(edge.target)];
    if (first === undefined || second === undefined || first === second) return [];
    return [{ edge, tie: [first, second] as [string, string] }];
  });
}

/** What a "Best of" keeps in order: its ties, and the wires between its members, which say the same. */
export function tiesOf(
  group: ExecGroup,
  groups: readonly ExecGroup[],
  edges: readonly Edge[],
  isMainInput: (edge: Edge) => boolean = () => true,
): [string, string][] {
  if (group.kind !== "best_of") return [];
  const wired = wiresInside(group, groups, edges).filter(({ edge }) => isMainInput(edge));
  const all = [...(group.ties ?? []), ...wired.map(({ tie }) => tie)] as [string, string][];
  return all.filter(
    ([a, b], i) => all.findIndex(([first, second]) => first === a && second === b) === i,
  );
}

/** The visual groups after these blocks went into an executable group: the file allows one only. */
function withoutBlocks(groups: Group[], ids: readonly string[]): Group[] {
  const gone = new Set(ids);
  return groups.some((g) => g.node_ids.some((id) => gone.has(id)))
    ? prune({ groups, execGroups: [], frames: [] }, gone).groups
    : groups;
}

/**
 * What a new group round the blocks `ids` holds: blocks, or whole groups. `host` is the group they
 * stand in when only some of its members are meant; the new group then takes their place in it.
 */
function unitsOf(
  ids: readonly string[],
  nodes: readonly PipelineNode[],
  groups: readonly ExecGroup[],
): { units: string[]; host: ExecGroup | null } {
  const meant = new Set(ids.flatMap((id) => leavesOf(id, groups)));
  const chosen = nodes.filter((n) => meant.has(n.id)).map((n) => n.id);
  const host = chosen.length > 1 ? parentGroup(chosen[0] ?? "", groups) : null;
  if (
    host !== null &&
    !isInside(host, groups) &&
    chosen.length < (host.members?.length ?? 0) &&
    chosen.every((id) => host.members?.includes(id))
  ) {
    return { units: chosen, host };
  }
  const units = chosen.flatMap((id) => {
    const outer = outerGroup(id, groups);
    if (outer === null) return [id];
    const whole = leavesOf(outer.group_id, groups).every((leaf) => meant.has(leaf));
    return whole && !holdsGroup(outer, groups) ? [outer.group_id] : [];
  });
  const [only, ...others] = [...new Set(units)];
  // A group alone in another one would choose nothing.
  if (others.length === 0 && groups.some((g) => g.group_id === only)) {
    return { units: [], host: null };
  }
  return { units: [...new Set(units)], host: null };
}

/**
 * The members, in their order, of a new group of this kind round the blocks `ids`; `leaves` are their
 * blocks, `host` is the group the new one goes into, if any.
 */
export function membersFor(
  kind: ExecGroup["kind"],
  ids: readonly string[],
  nodes: readonly PipelineNode[],
  groups: readonly ExecGroup[],
): { members: string[]; leaves: PipelineNode[]; host: ExecGroup | null } {
  const { units, host } = unitsOf(ids, nodes, groups);
  const axis = kind === "one_of" ? "y" : "x"; // one above the other, else side by side
  const blocksOf = (unit: string) => {
    const own = leavesOf(unit, groups);
    return nodes.filter((n) => own.includes(n.id));
  };
  const startOf = (unit: string) => Math.min(...blocksOf(unit).map((n) => n.position[axis]));
  const members: string[] = [];
  const leaves: PipelineNode[] = [];
  for (const unit of units.sort((a, b) => startOf(a) - startOf(b))) {
    const blocks = blocksOf(unit);
    if (!blocks.every((n) => fitsExecGroup(kind, n, leaves))) continue;
    members.push(unit);
    leaves.push(...blocks);
  }
  return { members, leaves, host };
}

/** The groups without one of them; its members go to the group round it. */
function withoutGroup(groups: readonly ExecGroup[], groupId: string): ExecGroup[] {
  const gone = groups.find((g) => g.group_id === groupId);
  return groups
    .filter((g) => g !== gone)
    .map((g) =>
      g.members?.includes(groupId) === true
        ? withMembers(
            g,
            g.members.flatMap((m) => (m === groupId ? (gone?.members ?? []) : [m])),
          )
        : g,
    );
}

/**
 * The wires with every group as one chain of its blocks: what enters a group reaches the first, what
 * leaves it comes from the last. For following the way of the data, never for saving.
 */
export function chainedEdges(
  edges: readonly Edge[],
  groups: readonly ExecGroup[],
): readonly Edge[] {
  const chains = groups
    .filter((g) => parentGroup(g.group_id, groups) === null)
    .map((g) => leavesOf(g.group_id, groups))
    .filter((chain) => chain.length > 0);
  if (chains.length === 0) return edges;
  const chainOf = new Map(chains.flatMap((chain) => chain.map((id) => [id, chain] as const)));
  const outside = edges.flatMap((e) => {
    const [from, to] = [chainOf.get(e.source), chainOf.get(e.target)];
    if (from !== undefined && from === to) return [];
    return [{ ...e, source: from?.at(-1) ?? e.source, target: to?.[0] ?? e.target }];
  });
  const links = chains.flatMap((chain) =>
    chain.slice(1).map((target, i) => ({ id: `chain:${target}`, source: chain[i] ?? "", target })),
  );
  return [...outside, ...links];
}

type Drawn = Pick<PipelineState, "nodes" | "edges" | "groups" | "execGroups" | "frames" | "next">;

/** Everything a Validation block has to choose: the groups and the blocks with values to try. */
export function openChoices(
  nodeId: string,
  { nodes, edges, execGroups }: Pick<Drawn, "nodes" | "edges" | "execGroups">,
): { groups: string[]; tried: string[] } {
  const wires = chainedEdges(edges, execGroups);
  const seen = new Set([nodeId]);
  for (const id of seen) for (const e of wires) if (e.target === id) seen.add(e.source);
  const outer = [...seen].flatMap((id) => outerGroup(id, execGroups)?.group_id ?? []);
  return {
    groups: [...new Set(outer)],
    tried: nodes.filter((n) => seen.has(n.id) && hasAnyTry(n.data.tryParams)).map((n) => n.id),
  };
}

/** Does a group stand for more than one way? An "All of" does when something inside it does. */
function isOpenGroup(id: string, s: Pick<Drawn, "nodes" | "execGroups">): boolean {
  const group = s.execGroups.find((g) => g.group_id === id);
  if (group === undefined) {
    const tried = s.nodes.find((n) => n.id === id)?.data.tryParams;
    return hasAnyTry(tried);
  }
  return group.kind !== "all_of" || (group.members ?? []).some((m) => isOpenGroup(m, s));
}
const hasOpenGroup = (nodeId: string, s: Pick<Drawn, "nodes" | "edges" | "execGroups">) =>
  openChoices(nodeId, s).groups.some((id) => isOpenGroup(id, s));

/** Does a test of this type at this Validation block need folds inside, which choose? */
function needsInner(nodeId: string, type: string, s: Drawn): boolean {
  if (hasOpenGroup(nodeId, s) || openChoices(nodeId, s).tried.length > 0) return true;
  // A test set cannot choose, not even the number of latent variables.
  const lv = (id: string) => LV_MODELS.has(s.nodes.find((n) => n.id === id)?.data.blockId ?? "");
  return (
    type === "test_set" &&
    chainedEdges(s.edges, s.execGroups).some((e) => e.target === nodeId && lv(e.source))
  );
}

/** Add a test to a Validation block; `false` for a second test set, which the engine refuses. */
export function addTest(nodeId: string, type: string): boolean {
  const s = usePipeline.getState();
  const node = s.nodes.find((n) => n.id === nodeId);
  if (node === undefined) return false;
  const tests = testsOf(node.data);
  if (type === "test_set" && tests.some((test) => test.type === type)) return false;
  s.setTests(nodeId, withTest(tests, type, needsInner(nodeId, type, s)));
  return true;
}

/**
 * Make `type` what a new Validation block runs. A permutation test measures no error, so it stands
 * beside the folds the block starts with.
 */
export function startWithTest(nodeId: string, type: string): void {
  const s = usePipeline.getState();
  const node = s.nodes.find((n) => n.id === nodeId);
  if (node === undefined) return;
  const first = type === "permutation" ? testsOf(node.data) : [];
  s.setTests(nodeId, withTest(first, type, needsInner(nodeId, type, s)));
}

/**
 * The blocks after new wires: a Validation block that now has a group to choose for, and still has the
 * one fold test it came with, gets folds inside it. The same folds must not choose and judge (§6.3).
 */
function withInnerWhereOpen(s: Drawn, edges: Edge[]): PipelineNode[] {
  const starts = [DEFAULT_TESTS, defaultTests() ?? DEFAULT_TESTS].map((t) => JSON.stringify(t));
  const nested = (n: PipelineNode): PipelineNode => {
    if (n.data.blockId !== VALIDATION_BLOCK) return n;
    const tests = testsOf(n.data);
    const [test] = tests;
    if (test === undefined || !starts.includes(JSON.stringify(tests))) return n;
    if (hasOpenGroup(n.id, s) || !hasOpenGroup(n.id, { ...s, edges })) return n;
    return { ...n, data: { ...n.data, tests: toFile(withInnerFolds(tests, test.id)) } };
  };
  const nodes = s.nodes.map(nested);
  return nodes.some((n, i) => n !== s.nodes[i]) ? nodes : s.nodes;
}

/** The input a group feeds: the first one of a block. */
export const mainInput = (blockId: string, blocks: readonly BlockSummary[]): string =>
  blocks.find((b) => b.block_id === blockId)?.inputs[0]?.port_id ?? "";
/** The output a group passes on: the model of a model, the spectra of a step. */
export function mainOutput(blockId: string, blocks: readonly BlockSummary[]): string {
  const outputs = blocks.find((b) => b.block_id === blockId)?.outputs ?? [];
  const type = isModel(blockId) ? "Model" : "Spectra";
  return (outputs.find((p) => p.port_type === type) ?? outputs[0])?.port_id ?? "";
}

/** The handles of the frame of a group; a wire keeps them while the group is empty. */
export const GROUP_PORTS = { in: "in", out: "out" } as const;

/**
 * A wire drawn to or from the frame of a group, with the block that stands for the group there: the
 * first one takes what enters, the last one gives what leaves. An empty group keeps the wire itself.
 */
export function anchorWire(
  wire: Connection,
  { nodes, execGroups }: Pick<Drawn, "nodes" | "execGroups">,
  blocks: readonly BlockSummary[],
): Connection {
  const isGroup = (id: string) => execGroups.some((g) => g.group_id === id);
  const blockId = (id: string) => nodes.find((n) => n.id === id)?.data.blockId ?? "";
  const next = { ...wire };
  if (isGroup(wire.source)) {
    const leaf = leavesOf(wire.source, execGroups).at(-1);
    next.source = leaf ?? wire.source;
    next.sourceHandle = leaf === undefined ? GROUP_PORTS.out : mainOutput(blockId(leaf), blocks);
  }
  if (isGroup(wire.target)) {
    const [leaf] = leavesOf(wire.target, execGroups);
    next.target = leaf ?? wire.target;
    next.targetHandle = leaf === undefined ? GROUP_PORTS.in : mainInput(blockId(leaf), blocks);
  }
  return next;
}

/**
 * The wires after blocks went into or out of groups: what entered or left a group still does, at a
 * block that is in it now. `before`: the groups until then.
 */
export function reanchored(
  { nodes, edges, execGroups }: Pick<Drawn, "nodes" | "edges" | "execGroups">,
  before: readonly ExecGroup[],
  blocks: readonly BlockSummary[],
  compatibility: readonly Compatibility[],
): Edge[] {
  const blockId = (id: string) => nodes.find((n) => n.id === id)?.data.blockId ?? "";
  const groupOf = (id: string, groups: readonly ExecGroup[]) =>
    outerGroup(id, groups)?.group_id ?? groups.find((g) => g.group_id === id)?.group_id ?? null;
  /** The group this end of a wire stood for, when its block is not in that group any more. */
  const groupLeft = (id: string, isMain: boolean) => {
    const group = groupOf(id, before);
    if (group === null || !(isMain || before.some((g) => g.group_id === id))) return null;
    const stays = leavesOf(group, execGroups).includes(id);
    return stays || !execGroups.some((g) => g.group_id === group) ? null : group;
  };
  const portType = (side: "inputs" | "outputs", id: string, port?: string | null) =>
    blocks.find((b) => b.block_id === blockId(id))?.[side].find((p) => p.port_id === port)
      ?.port_type;

  const seen = new Set<string>();
  return edges.flatMap((e) => {
    const apart = groupOf(e.source, before) !== groupOf(e.target, before);
    const isOut = e.sourceHandle === mainOutput(blockId(e.source), blocks);
    const isIn = e.targetHandle === mainInput(blockId(e.target), blocks);
    const from = apart ? groupLeft(e.source, isOut) : null;
    const to = apart ? groupLeft(e.target, isIn) : null;
    let wire = e;
    if (from !== null || to !== null) {
      const ends = {
        source: from ?? e.source,
        sourceHandle: e.sourceHandle ?? null,
        target: to ?? e.target,
        targetHandle: e.targetHandle ?? null,
      };
      wire = { ...e, ...anchorWire(ends, { nodes, execGroups }, blocks) };
      // The block went into the group that its own wire fed.
      const [out, into] = [groupOf(wire.source, execGroups), groupOf(wire.target, execGroups)];
      if (out !== null && out === into) return [];
      // A model came where a step was expected, or the other way round.
      const given = portType("outputs", wire.source, wire.sourceHandle);
      const taken = portType("inputs", wire.target, wire.targetHandle);
      if (given !== undefined && taken !== undefined && !typesMatch(given, taken, compatibility)) {
        return [];
      }
    }
    const ends = [wire.source, wire.sourceHandle, wire.target, wire.targetHandle].join("\n");
    if (seen.has(ends)) return [];
    seen.add(ends);
    return [wire];
  });
}

/** One step of a winning combination, as `models[].upstream_steps` of a result has it. */
export interface ChosenStep {
  node_id: string;
  block_id: string;
  params: Params;
}

/** Distance between the blocks that take a group's place, canvas px. */
const CHOSEN_STEP = 170;

function withoutChoice(
  s: Drawn,
  groupId: string,
  steps: readonly ChosenStep[],
  blocks: readonly BlockSummary[],
): Drawn {
  const inside = new Set(leavesOf(groupId, s.execGroups));
  const chain = steps.filter((step) => inside.has(step.node_id)).map((step) => step.node_id);
  const blockId = (id: string) => s.nodes.find((n) => n.id === id)?.data.blockId ?? "";
  const inputOf = (id: string) => mainInput(blockId(id), blocks);
  const outputOf = (id: string) => mainOutput(blockId(id), blocks);
  const gone = new Set([...inside].filter((id) => !chain.includes(id)));

  let next = s.next;
  const wires: Edge[] = [];
  const wire = (
    from: Pick<Edge, "source" | "sourceHandle">,
    target: string,
    port?: string | null,
  ) => {
    if (wires.some((w) => w.target === target && w.targetHandle === port)) return;
    wires.push({ id: `eg_${String(next++)}`, ...from, target, targetHandle: port });
  };
  const feed = s.edges.find(
    (e) => inside.has(e.target) && !inside.has(e.source) && e.targetHandle === inputOf(e.target),
  );
  let from: Pick<Edge, "source" | "sourceHandle"> | undefined = feed && {
    source: feed.source,
    sourceHandle: feed.sourceHandle,
  };
  for (const id of chain) {
    if (from !== undefined) wire(from, id, inputOf(id));
    from = { source: id, sourceHandle: outputOf(id) };
  }
  const kept = s.edges.filter((e) => {
    const [out, into] = [inside.has(e.source), inside.has(e.target)];
    if (gone.has(e.source) || gone.has(e.target)) return false;
    if (into) return e.targetHandle !== inputOf(e.target); // e.g. the reference of an MSC
    return !out || e.sourceHandle !== outputOf(e.source);
  });
  for (const e of s.edges) {
    const leaves = inside.has(e.source) && !inside.has(e.target) && !kept.includes(e);
    if (leaves && from !== undefined) wire(from, e.target, e.targetHandle);
  }

  const places = s.nodes.filter((n) => inside.has(n.id)).map((n) => n.position);
  const [x, y] = [Math.min(...places.map((p) => p.x)), Math.min(...places.map((p) => p.y))];
  const inner = (id: string): string[] => {
    const members = s.execGroups.find((g) => g.group_id === id)?.members;
    return members === undefined ? [] : [id, ...members.flatMap(inner)];
  };
  const groups = new Set(inner(groupId));
  return {
    ...s,
    ...prune(s, gone),
    execGroups: s.execGroups.filter((g) => !groups.has(g.group_id)),
    nodes: s.nodes
      .filter((n) => !gone.has(n.id))
      .map((n) =>
        inside.has(n.id) ? { ...n, position: { x: x + CHOSEN_STEP * chain.indexOf(n.id), y } } : n,
      ),
    edges: [...kept, ...wires],
    next,
  };
}

/**
 * "Use this": put the winning steps in the place of these groups, with their values fixed, as one
 * undo entry. Values tried by blocks in `tried` are fixed too, as far as `steps` names the block. The
 * model that won in a "One of" keeps its settings: Validation still chooses its latent variables.
 */
export function applyCombination(
  { groups, tried }: { groups: readonly string[]; tried: readonly string[] },
  steps: readonly ChosenStep[],
  blocks: readonly BlockSummary[],
): void {
  usePipeline.setState((s) => {
    const inGroups = new Set(groups.flatMap((id) => leavesOf(id, s.execGroups)));
    const plain = groups.reduce<Drawn>((now, id) => withoutChoice(now, id, steps, blocks), s);
    return {
      ...plain,
      nodes: plain.nodes.map((n) => {
        const step = steps.find((c) => c.node_id === n.id);
        if (step === undefined || isModel(n.data.blockId)) return n;
        if (!inGroups.has(n.id) && !tried.includes(n.id)) return n;
        return { ...n, data: { ...n.data, params: step.params, tryParams: undefined } };
      }),
    };
  });
}

export const usePipeline = create<PipelineState>()(
  temporal(
    (set, get) => ({
      meta: null,
      nodes: [],
      edges: [],
      groups: [],
      execGroups: [],
      frames: [],
      annotations: [],
      unplaced: 0,
      next: 1,
      add: (blockId, position) => {
        const id = `nd_${String(get().next)}`;
        set((s) => {
          const slot = position === undefined ? firstFreeSlot(s.nodes) : s.unplaced;
          const at = position ?? slotPosition(slot);
          const tests = blockId === VALIDATION_BLOCK ? defaultTests() : null;
          const node: PipelineNode = {
            id,
            type: "library",
            position: at,
            data: { blockId, ...(tests && { tests: toFile(tests) }) },
          };
          return {
            nodes: [...s.nodes, node],
            unplaced: position === undefined ? slot + 1 : slot,
            next: s.next + 1,
          };
        });
        return id;
      },
      duplicate: (ids) => {
        set((s) => {
          let next = s.next;
          const copyOf = new Map<string, string>();
          const copies: PipelineNode[] = [];
          const meant = new Set(ids.flatMap((id) => leavesOf(id, s.execGroups)));
          for (const n of s.nodes) {
            if (!meant.has(n.id)) continue;
            const id = `nd_${String(next++)}`;
            copyOf.set(n.id, id);
            // A copy is measured afresh; selection moves to the copies.
            copies.push({
              id,
              type: n.type,
              data: n.data,
              position: { x: n.position.x + DUPLICATE_OFFSET, y: n.position.y + DUPLICATE_OFFSET },
              selected: true,
            });
          }
          /** Copied with all its blocks; an empty one by its own id, or with the group round it. */
          const isWhole = (g: ExecGroup): boolean => {
            const leaves = leavesOf(g.group_id, s.execGroups);
            const parent = parentGroup(g.group_id, s.execGroups);
            return leaves.length > 0
              ? leaves.every((leaf) => meant.has(leaf))
              : ids.includes(g.group_id) || (parent !== null && isWhole(parent));
          };
          const whole = s.execGroups.filter(isWhole);
          for (const g of whole) copyOf.set(g.group_id, `grp_${String(next++)}`);
          const copied = (id: string) => copyOf.get(id) ?? id;
          const groupCopies = whole.map((g): ExecGroup => {
            const own = { group_id: copied(g.group_id), members: (g.members ?? []).map(copied) };
            if (g.kind !== "best_of" || g.ties === undefined) return { ...g, ...own };
            return { ...g, ...own, ties: g.ties.map(([a, b]) => [copied(a), copied(b)]) };
          });
          const edges = s.edges.flatMap((e) => {
            const [source, target] = [copyOf.get(e.source), copyOf.get(e.target)];
            if (source === undefined || target === undefined) return [];
            return [{ ...e, id: `eg_${String(next++)}`, source, target, selected: false }];
          });
          return {
            nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), ...copies],
            edges: [...s.edges, ...edges],
            ...(groupCopies.length > 0 ? { execGroups: [...s.execGroups, ...groupCopies] } : {}),
            next,
          };
        });
      },
      place: (positions) => {
        set((s) => ({
          nodes: s.nodes.map((n) => {
            const at = positions[n.id];
            return at === undefined ? n : { ...n, position: at };
          }),
        }));
      },
      onNodesChange: (changes) => {
        if (changes.length === 0) return;
        const gone = new Set(changes.flatMap((c) => (c.type === "remove" ? [c.id] : [])));
        set((s) => ({
          nodes: applyNodeChanges(changes, s.nodes),
          ...(gone.size > 0 ? prune(s, gone) : {}),
        }));
      },
      onEdgesChange: (changes) => {
        if (changes.length === 0) return;
        set((s) => ({ edges: applyEdgeChanges(changes, s.edges) }));
      },
      connect: ({ source, sourceHandle, target, targetHandle }) => {
        set((s) => {
          const isDrawn = s.edges.some(
            (e) =>
              e.source === source &&
              e.sourceHandle === sourceHandle &&
              e.target === target &&
              e.targetHandle === targetHandle,
          );
          if (isDrawn) return s;
          const wire = { id: `eg_${String(s.next)}`, source, sourceHandle, target, targetHandle };
          const edges = [...s.edges, wire];
          return { edges, nodes: withInnerWhereOpen(s, edges), next: s.next + 1 };
        });
      },
      setParam: (nodeId, paramId, value) => {
        set((s) => ({
          nodes: s.nodes.map((n) =>
            n.id !== nodeId
              ? n
              : // Tests on the node win over this older parameter, so the parameter would do nothing.
                paramId === "tests" && n.data.tests != null
                ? { ...n, data: { ...n.data, tests: toFile(parseTests(value)) } }
                : {
                    ...n,
                    data: { ...n.data, params: { ...(n.data.params ?? {}), [paramId]: value } },
                  },
          ),
        }));
      },
      resetParam: (nodeId, paramId) => {
        set((s) => ({
          nodes: s.nodes.map((n) => {
            if (n.id !== nodeId || n.data.params === undefined || !(paramId in n.data.params)) {
              return n;
            }
            const rest = Object.fromEntries(
              Object.entries(n.data.params).filter(([k]) => k !== paramId),
            );
            return { ...n, data: { ...n.data, params: rest } };
          }),
        }));
      },
      setAutoRun: (nodeId, value) => {
        set((s) => ({
          nodes: s.nodes.map((n) =>
            n.id === nodeId ? { ...n, data: { ...n.data, autoRun: value } } : n,
          ),
        }));
      },
      group: (ids, label) => {
        const { groups, execGroups } = get();
        // A block in two groups makes a file that cannot be saved, whatever their kinds.
        const taken = new Set([
          ...groups.flatMap((g) => g.node_ids),
          ...execGroups.flatMap((g) => g.members ?? []),
        ]);
        const members = get()
          .nodes.filter((n) => ids.includes(n.id) && !taken.has(n.id))
          .map((n) => n.id);
        if (members.length < 2) return null;
        const id = `grp_${String(get().next)}`;
        set((s) => ({
          groups: [
            ...s.groups,
            { group_id: id, label, node_ids: members, promoted_params: [], collapsed: false },
          ],
          next: s.next + 1,
        }));
        return id;
      },
      ungroup: (groupId) => {
        set((s) => ({ groups: s.groups.filter((g) => g.group_id !== groupId) }));
      },
      setGroup: (groupId, patch) => {
        set((s) => ({
          groups: s.groups.map((g) => (g.group_id === groupId ? { ...g, ...patch } : g)),
        }));
      },
      togglePromoted: (groupId, nodeId, param) => {
        set((s) => ({
          groups: s.groups.map((g) => {
            if (g.group_id !== groupId || !g.node_ids.includes(nodeId)) return g;
            const list = g.promoted_params ?? [];
            const has = list.some((p) => p.node_id === nodeId && p.param === param);
            return {
              ...g,
              promoted_params: has
                ? list.filter((p) => !(p.node_id === nodeId && p.param === param))
                : [...list, { node_id: nodeId, param }],
            };
          }),
        }));
      },
      addFrame: (ids, label) => {
        const members = get()
          .nodes.filter((n) => ids.includes(n.id))
          .map((n) => n.id);
        if (members.length === 0) return null;
        const id = `frm_${String(get().next)}`;
        set((s) => ({
          frames: [
            ...s.frames,
            { frame_id: id, label, node_ids: members, color: null, notes: null },
          ],
          next: s.next + 1,
        }));
        return id;
      },
      setFrame: (frameId, patch) => {
        set((s) => ({
          frames: s.frames.map((f) => (f.frame_id === frameId ? { ...f, ...patch } : f)),
        }));
      },
      removeFrame: (frameId) => {
        set((s) => ({ frames: s.frames.filter((f) => f.frame_id !== frameId) }));
      },
      setTests: (nodeId, tests) => {
        set((s) => ({
          nodes: s.nodes.map((n) =>
            n.id === nodeId ? { ...n, data: { ...n.data, tests: toFile(tests) } } : n,
          ),
        }));
      },
      setTry: (nodeId, tried) => {
        const tryParams = Object.keys(tried).length === 0 ? undefined : tried;
        set((s) => ({
          nodes: s.nodes.map((n) =>
            n.id === nodeId ? { ...n, data: { ...n.data, tryParams } } : n,
          ),
        }));
      },
      setTryParam: (nodeId, paramId, values) => {
        const omitKey = <T>(obj: Readonly<Record<string, T>>, key: string): Record<string, T> =>
          Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));
        const tried = get().nodes.find((n) => n.id === nodeId)?.data.tryParams ?? {};
        const none = values === null || (Array.isArray(values) && values.length === 0);
        let next: Record<string, unknown> = none
          ? omitKey(tried, paramId)
          : { ...tried, [paramId]: values };
        // Keep `try["when"][paramId]` pruned to values still selected when a controller updates.
        const when = whenMapOf(tried);
        const existingBranches = when[paramId];
        if (existingBranches !== undefined) {
          let nextWhen: Record<string, TryWhenBranches>;
          if (none) {
            nextWhen = omitKey(when, paramId);
          } else {
            const allowed = new Set(expandTryValues(values).map(whenKey));
            const pruned = Object.fromEntries(
              Object.entries(existingBranches).filter(([branchKey]) => allowed.has(branchKey)),
            );
            nextWhen =
              Object.keys(pruned).length === 0
                ? omitKey(when, paramId)
                : { ...when, [paramId]: pruned };
          }
          next =
            Object.keys(nextWhen).length === 0
              ? omitKey(next, WHEN_KEY)
              : { ...next, [WHEN_KEY]: nextWhen };
        }
        get().setTry(nodeId, next as NonNullable<NodeFile["try"]>);
      },
      setWhenTryParam: (nodeId, parentParamId, parentValue, subParamId, values) => {
        const omitKey = <T>(obj: Readonly<Record<string, T>>, key: string): Record<string, T> =>
          Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));
        const tried = get().nodes.find((n) => n.id === nodeId)?.data.tryParams ?? {};
        const own = omitKey(tried, subParamId);
        const none = values === null || (Array.isArray(values) && values.length === 0);
        const valKey = whenKey(parentValue);
        const when = whenMapOf(tried);
        const shared = tried[subParamId] as TryValues | undefined;
        // Values that all branches share become values of each of them, so that one can differ.
        const parentBranches: TryWhenBranches =
          shared === undefined
            ? (when[parentParamId] ?? {})
            : {
                ...when[parentParamId],
                ...Object.fromEntries(
                  expandTryValues(tried[parentParamId]).map((value) => {
                    const branch = when[parentParamId]?.[whenKey(value)];
                    return [whenKey(value), { [subParamId]: shared, ...branch }];
                  }),
                ),
              };
        const currentBranch = parentBranches[valKey] ?? {};

        const nextBranch = none
          ? omitKey(currentBranch, subParamId)
          : { ...currentBranch, [subParamId]: values };
        const nextParentBranches =
          Object.keys(nextBranch).length === 0
            ? omitKey(parentBranches, valKey)
            : { ...parentBranches, [valKey]: nextBranch };
        const nextWhen =
          Object.keys(nextParentBranches).length === 0
            ? omitKey(when, parentParamId)
            : { ...when, [parentParamId]: nextParentBranches };
        const next =
          Object.keys(nextWhen).length === 0
            ? omitKey(own, WHEN_KEY)
            : { ...own, [WHEN_KEY]: nextWhen };
        get().setTry(nodeId, next as NonNullable<NodeFile["try"]>);
      },
      setWhenBranches: (nodeId, parentParamId, branches) => {
        const omitKey = <T>(obj: Readonly<Record<string, T>>, key: string): Record<string, T> =>
          Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));
        const tried = get().nodes.find((n) => n.id === nodeId)?.data.tryParams ?? {};
        const when = whenMapOf(tried);
        const nextWhen =
          branches === null || Object.keys(branches).length === 0
            ? omitKey(when, parentParamId)
            : { ...when, [parentParamId]: branches };
        const next =
          Object.keys(nextWhen).length === 0
            ? omitKey(tried, WHEN_KEY)
            : { ...tried, [WHEN_KEY]: nextWhen };
        get().setTry(nodeId, next as NonNullable<NodeFile["try"]>);
      },
      addExecGroup: (kind, ids) => {
        const { nodes, execGroups, next } = get();
        const { members, leaves, host } = membersFor(kind, ids, nodes, execGroups);
        const id = `grp_${String(next)}`;
        const within = new Set(leaves.map((n) => n.id));
        const inside = (e: Edge) => within.has(e.source) && within.has(e.target);
        const inHost = (g: ExecGroup): ExecGroup => {
          if (g !== host || members.length === 0) return g;
          const all = g.members ?? [];
          const at = all.findIndex((m) => members.includes(m));
          return withMembers(
            g,
            all.flatMap((m, i) => (i === at ? [id] : members.includes(m) ? [] : [m])),
          );
        };
        set((s) => ({
          execGroups: [...s.execGroups.map(inHost), { group_id: id, kind, members, folded: false }],
          groups: withoutBlocks(s.groups, [...within]),
          edges: s.edges.some(inside) ? s.edges.filter((e) => !inside(e)) : s.edges,
          next: s.next + 1,
        }));
        return id;
      },
      setExecGroup: (groupId, { members, ...patch }) => {
        set((s) => {
          const allowed = (g: ExecGroup) =>
            [...new Set(members)].filter(
              (m) => g.members?.includes(m) === true || mayJoin(m, g, s.execGroups),
            );
          return {
            execGroups: s.execGroups.map((g) => {
              if (g.group_id !== groupId) return g;
              const changed = { ...g, ...patch };
              return members === undefined ? changed : withMembers(changed, allowed(g));
            }),
            ...(members === undefined ? {} : { groups: withoutBlocks(s.groups, members) }),
          };
        });
      },
      setExecGroupKind: (groupId, kind) => {
        set((s) => {
          const group = s.execGroups.find((g) => g.group_id === groupId);
          if (group === undefined || group.kind === kind || !canBeKind(groupId, kind, s)) return s;
          const { members = [], folded = false } = group;
          // Ties, also those drawn as wires, mean nothing in the other kinds.
          const wired = new Set(wiresInside(group, s.execGroups, s.edges).map(({ edge }) => edge));
          return {
            execGroups: s.execGroups.map((g) =>
              g === group ? { group_id: groupId, kind, members, folded } : g,
            ),
            edges: wired.size === 0 ? s.edges : s.edges.filter((e) => !wired.has(e)),
          };
        });
      },
      toggleTie: (groupId, [first, second], isMainInput = () => true) => {
        set((s) => {
          const group = s.execGroups.find((g) => g.group_id === groupId);
          const isMember = (id: string) => group?.members?.includes(id) === true;
          if (group?.kind !== "best_of" || first === second) return s;
          if (!isMember(first) || !isMember(second)) return s;
          const old = tiesOf(group, s.execGroups, s.edges, isMainInput);
          let ties = old.filter(([a, b]) => a !== first || b !== second);
          if (ties.length === old.length) {
            ties = old.filter(([a, b]) => a !== first && b !== second);
            const after = new Map(ties);
            const passed = new Set([second]);
            for (const id of passed) passed.add(after.get(id) ?? id);
            // The new tie would close a loop: the one behind it gives way.
            if (passed.has(first)) ties = ties.filter(([a]) => a !== second);
            ties = [...ties, [first, second]];
          }
          const wired = new Set(
            wiresInside(group, s.execGroups, s.edges)
              .filter(({ edge }) => isMainInput(edge))
              .map(({ edge }) => edge),
          );
          return {
            execGroups: s.execGroups.map((g) => (g === group ? { ...group, ties } : g)),
            edges: wired.size === 0 ? s.edges : s.edges.filter((e) => !wired.has(e)),
          };
        });
      },
      setExecGroupSettings: (groupId, { allow_skip, scaling_last, allow_none, ties }) => {
        const given = (options: ExecGroupSettings) =>
          Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
        set((s) => ({
          execGroups: s.execGroups.map((g) => {
            if (g.group_id !== groupId || g.kind === "all_of") return g;
            if (g.kind === "one_of") return { ...g, ...given({ allow_none }) };
            // `withMembers` drops a tie that names no member: the file refuses it.
            return withMembers(
              { ...g, ...given({ allow_skip, scaling_last, ties }) },
              g.members ?? [],
            );
          }),
        }));
      },
      removeExecGroup: (groupId) => {
        const isOnFrame = (e: Edge) => e.source === groupId || e.target === groupId;
        set((s) => ({
          execGroups: withoutGroup(s.execGroups, groupId),
          // Wires of an empty group end at its frame, which goes.
          edges: s.edges.some(isOnFrame) ? s.edges.filter((e) => !isOnFrame(e)) : s.edges,
        }));
      },
      setNote: (nodeId, text) => {
        const notes = text.trim() === "" ? null : text.slice(0, NOTE_MAX);
        set((s) => ({
          nodes: s.nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, notes } } : n)),
        }));
      },
      addTextNote: (at, text = "") => {
        const id = `nt_${String(get().next)}`;
        const note: Annotation = {
          id,
          kind: "text",
          x: at.x,
          y: at.y,
          text: text.slice(0, NOTE_MAX),
        };
        set((s) => ({ annotations: [...s.annotations, note], next: s.next + 1 }));
        return id;
      },
      addArrowNote: (from, to) => {
        const id = `nt_${String(get().next)}`;
        const note: Annotation = { id, kind: "arrow", x1: from.x, y1: from.y, x2: to.x, y2: to.y };
        set((s) => ({ annotations: [...s.annotations, note], next: s.next + 1 }));
        return id;
      },
      updateAnnotation: (id, patch) => {
        const text = "text" in patch ? patch.text : undefined;
        if (text?.trim() === "") {
          get().removeAnnotations([id]);
          return;
        }
        const change = text === undefined ? patch : { ...patch, text: text.slice(0, NOTE_MAX) };
        set((s) => ({
          annotations: s.annotations.map((a) =>
            a.id === id ? ({ ...a, ...change } as Annotation) : a,
          ),
        }));
      },
      removeAnnotations: (ids) => {
        set((s) => ({ annotations: s.annotations.filter((a) => !ids.includes(a.id)) }));
      },
      duplicateAnnotations: (ids) =>
        get().pasteAnnotations(get().annotations.filter((a) => ids.includes(a.id))),
      pasteAnnotations: (notes) => {
        const first = get().next;
        const copies = notes.map((a, i) => ({
          ...shiftNote(a, DUPLICATE_OFFSET, DUPLICATE_OFFSET),
          id: `nt_${String(first + i)}`,
        }));
        set((s) => ({
          annotations: [...s.annotations, ...copies],
          next: s.next + copies.length,
        }));
        return copies.map((a) => a.id);
      },
      load: ({ nodes, edges, groups = [], frames = [], annotations = [], ...meta }) => {
        const visualGroups = groups.filter((g): g is Group => !isExecGroup(g));
        const execGroups = groups.filter(isExecGroup);
        const ids = [
          ...nodes.map((n) => n.node_id),
          ...edges.map((e) => e.edge_id),
          ...groups.map((g) => g.group_id),
          ...frames.map((f) => f.frame_id),
          ...annotations.map((a) => a.id),
        ];
        // Before the blocks, so that they appear as they were left, without a morph. Block ids start
        // again in every pipeline: nothing of the one before is kept.
        useTryMemory.getState().resetAll();
        usePills.setState({
          views: restoredPillViews(meta.pipeline_id, new Set(ids)),
          focus: null,
        });
        set({
          meta,
          groups: visualGroups,
          execGroups,
          frames,
          annotations,
          nodes: nodes.map((n) => ({
            id: n.node_id,
            type: "library",
            position: n.position,
            data: {
              blockId: n.block_id,
              params: n.params,
              label: n.label,
              blockVersion: n.block_version,
              ...(n.auto_run != null ? { autoRun: n.auto_run } : {}),
              ...(n.auto_run_override != null ? { autoRunOverride: n.auto_run_override } : {}),
              ...(n.try != null ? { tryParams: n.try } : {}),
              ...(n.tests != null ? { tests: n.tests } : {}),
              ...(n.notes != null ? { notes: n.notes } : {}),
            },
          })),
          edges: edges.map((e) => ({
            id: e.edge_id,
            source: e.from_node,
            sourceHandle: e.from_port,
            target: e.to_node,
            targetHandle: e.to_port,
          })),
          unplaced: 0,
          next: Math.max(0, ...ids.map(serial)) + 1,
        });
        batchStart = null; // a drag or delete of the previous pipeline must not reach this history
        usePipeline.temporal.getState().resume();
        usePipeline.temporal.getState().clear();
      },
    }),
    { partialize: (s: PipelineState) => tracked(s), equality: same, limit: HISTORY_LIMIT },
  ),
);

/**
 * `now`, which undo or redo took from the history, with what the history leaves out: a block or wire
 * that did not change is the object it was, and a changed block keeps its measured size. Else the
 * canvas hides, measures and draws every block again. Nothing is selected after an undo.
 */
function keepUnchanged(
  before: Pick<Tracked, "nodes" | "edges">,
  now: Pick<Tracked, "nodes" | "edges">,
): Pick<Tracked, "nodes" | "edges"> {
  const nodes = new Map(before.nodes.map((n) => [n.id, n]));
  const edges = new Map(before.edges.map((e) => [e.id, e]));
  return {
    nodes: now.nodes.map((n) => {
      const old = nodes.get(n.id);
      if (old?.measured === undefined) return n;
      const isSame = old.position === n.position && old.data === n.data && old.selected !== true;
      return isSame ? old : { ...n, measured: old.measured };
    }),
    edges: now.edges.map((e) => {
      const old = edges.get(e.id);
      const isSame =
        old?.source === e.source &&
        old.sourceHandle === e.sourceHandle &&
        old.target === e.target &&
        old.targetHandle === e.targetHandle &&
        old.selected !== true;
      return isSame ? old : e;
    }),
  };
}
usePipeline.temporal.setState(({ undo, redo }) => {
  const keeping = (go: typeof undo) => (steps?: number) => {
    const before = usePipeline.getState();
    go(steps);
    usePipeline.setState((now) => keepUnchanged(before, now));
  };
  return { undo: keeping(undo), redo: keeping(redo) };
});

let batchStart: Tracked | null = null;

/** Start one undo entry that spans several updates (a drag, a block deleted with its edges). */
export function startBatch(): void {
  endBatch(); // a batch whose end never came (aborted drag) is closed, not left paused
  batchStart = tracked(usePipeline.getState());
  usePipeline.temporal.getState().pause();
}

/** Close the entry opened by `startBatch`; nothing is recorded when nothing changed. */
export function endBatch(): void {
  if (batchStart === null) return;
  const before = batchStart;
  batchStart = null;
  const history = usePipeline.temporal;
  history.getState().resume();
  if (same(before, tracked(usePipeline.getState()))) return;
  history.setState((h) => ({
    pastStates: [...h.pastStates, before].slice(-HISTORY_LIMIT),
    futureStates: [],
  }));
}

/** The output of a Dataset block whose dataset has one range (DATA_MODEL.md §4.3). */
const DATASET_PORT = "spectra";

/** The output ports a Dataset block has with these parameters. */
function portsOf(params: Readonly<Record<string, unknown>> | undefined): string[] {
  const list = params?.["output_ports"];
  const ids = typeof list === "string" ? list.split(",").map((id) => id.trim()) : [];
  const named = ids.filter((id) => id !== "");
  return named.length > 0 ? named : [DATASET_PORT];
}

/**
 * The edges after a block's outputs went from `prev` to `next`. A wire whose port is gone follows it
 * only when the ports were renamed one for one: as many as before, and a new name in its place. Else
 * it stays on the lost port, which validation reports (`PIPELINE_PORT_UNKNOWN`): another range must
 * never feed the branch unnoticed.
 */
function rewire(
  edges: readonly Edge[],
  nodeId: string,
  prev: readonly string[],
  next: readonly string[],
): Edge[] {
  return edges.map((e) => {
    const port = e.sourceHandle ?? "";
    if (e.source !== nodeId || next.includes(port) || prev.length !== next.length) return e;
    const renamed = next[prev.indexOf(port)];
    return renamed === undefined || prev.includes(renamed) ? e : { ...e, sourceHandle: renamed };
  });
}

/**
 * Point a Dataset block at a dataset, as one undo entry: one output port for each of its ranges when
 * it has several, else the block's own port. Wires whose port is gone: see `rewire`.
 */
export function setDataSource(
  nodeId: string,
  dataset: { dataset_id: string; outputs?: readonly { port_id: string }[] },
): void {
  const ids = (dataset.outputs ?? []).map((o) => o.port_id);
  const ports = ids.length > 1 ? ids : [DATASET_PORT];
  usePipeline.setState((s) => ({
    nodes: s.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      const rest = Object.entries(n.data.params ?? {}).filter(([key]) => key !== "output_ports");
      const params = {
        ...Object.fromEntries(rest),
        dataset_id: dataset.dataset_id,
        ...(ids.length > 1 ? { output_ports: ids.join(",") } : {}),
      };
      return { ...n, data: { ...n.data, params } };
    }),
    edges: rewire(
      s.edges,
      nodeId,
      portsOf(s.nodes.find((n) => n.id === nodeId)?.data.params),
      ports,
    ),
  }));
}

/** How far right of the selected block a new one lands, canvas px, at least. */
const BESIDE = 170;

/**
 * Add a block the user did not drop at a point, as one undo entry. With one block selected it goes
 * to the right of it (lower when that place is taken), wired on when exactly one output of that
 * block fits; else to the free place nearest `center` (the middle of the view), or without one to
 * the grid. Returns its id.
 */
export function addSmart(
  blockId: string,
  {
    blocks,
    compatibility,
    center,
  }: {
    blocks: readonly BlockSummary[];
    compatibility: readonly Compatibility[];
    center?: XYPosition;
  },
): string {
  const { nodes, add, connect } = usePipeline.getState();
  const [from, ...others] = nodes.filter((n) => n.selected === true);
  if (from === undefined || others.length > 0) {
    if (center === undefined) return add(blockId);
    const id = add(blockId, freeAround(center, nodes));
    usePipeline.setState((s) => ({ unplaced: s.unplaced + 1 }));
    return id;
  }
  const width = from.measured?.width ?? NODE_SIZE.width;
  const at = {
    x: from.position.x + Math.max(BESIDE, width + SLOT_PADDING),
    y: from.position.y,
  };
  for (let taken = blocksAt(at, nodes); taken.length > 0; taken = blocksAt(at, nodes)) {
    // Round up + 1 so fractional dragged coordinates (e.g. y = 0.1) always clear `blocksAt` (B2).
    const nextY =
      Math.ceil(
        Math.max(
          ...taken.map(
            (n) => n.position.y + (n.measured?.height ?? NODE_SIZE.height) + SLOT_PADDING,
          ),
        ),
      ) + 1;
    at.y = Math.max(nextY, at.y + 1);
  }
  startBatch();
  const id = add(blockId, at);
  usePipeline.setState((s) => ({ unplaced: s.unplaced + 1 }));
  const block = blocks.find((b) => b.block_id === blockId);
  const source = blocks.find((b) => b.block_id === from.data.blockId);
  const outputs = source === undefined ? [] : outputPorts(source, from.data.params);
  const now = usePipeline.getState();
  const wires = outputs.flatMap((output) => {
    const input =
      block === undefined ? null : matchingPort(block, "source", output.port_type, compatibility);
    if (input === null) return [];
    const wire = {
      source: from.id,
      sourceHandle: output.port_id,
      target: id,
      targetHandle: input,
    };
    return refusal(wire, now.nodes, now.edges, blocks, compatibility) === null ? [wire] : [];
  });
  const [wire] = wires;
  if (wire !== undefined && wires.length === 1) connect(wire);
  endBatch();
  return id;
}

/**
 * The pipeline document of the canvas (DATA_MODEL.md §2.6); `null` without an open pipeline or
 * while a new block's version is unknown. `versions`: `block_id` → version from `/blocks`.
 */
export function toDocument(
  {
    meta,
    nodes,
    edges,
    groups,
    execGroups = [],
    frames,
    annotations,
  }: Pick<PipelineState, "meta" | "nodes" | "edges" | "groups" | "frames" | "annotations"> & {
    execGroups?: ExecGroup[];
  },
  versions: Readonly<Record<string, string>>,
): PipelineFile | null {
  if (meta === null) return null;
  // The file cannot name the frame of an empty group: every wire ends at blocks (DATA_MODEL.md §6.3).
  const isOnFrame = (e: Edge) =>
    execGroups.some((g) => g.group_id === e.source || g.group_id === e.target);
  const saved = edges.some(isOnFrame) ? edges.filter((e) => !isOnFrame(e)) : edges;
  const out: PipelineFile["nodes"] = [];
  for (const n of nodes) {
    const version = n.data.blockVersion ?? versions[n.data.blockId];
    if (version === undefined) return null;
    out.push({
      node_id: n.id,
      block_id: n.data.blockId,
      block_version: version,
      params: n.data.params ?? {},
      position: { x: n.position.x, y: n.position.y },
      label: n.data.label ?? null,
      ...(n.data.autoRun != null ? { auto_run: n.data.autoRun } : {}),
      ...(n.data.autoRunOverride != null ? { auto_run_override: n.data.autoRunOverride } : {}),
      ...(n.data.tryParams != null ? { try: n.data.tryParams } : {}),
      ...(n.data.tests != null ? { tests: n.data.tests } : {}),
      ...(n.data.notes != null ? { notes: n.data.notes } : {}),
    });
  }
  return {
    ...meta,
    groups: [...groups, ...execGroups],
    frames,
    ...(annotations.length > 0 ? { annotations } : {}), // absent means none (§6.3)
    nodes: out,
    edges: saved.map((e) => ({
      edge_id: e.id,
      from_node: e.source,
      from_port: e.sourceHandle ?? "",
      to_node: e.target,
      to_port: e.targetHandle ?? "",
    })),
  };
}
