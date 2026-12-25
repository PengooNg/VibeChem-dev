// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/LibraryNode.tsx — a block of the pipeline on the canvas: its card, its
// connectable ports and which of the four states it is in (plan_phase7.md §6.2, §6.4).
//
// Every port keeps its own React Flow handle, on the arc at its dot, so saved edges stay as they
// are. While a wire is being drawn, the ports it may end on take over the arc (`connection.ts`).
import { Handle, type NodeProps, Position, useStore, useUpdateNodeInternals } from "@xyflow/react";
import type { TFunction } from "i18next";
import { Play, Square } from "lucide-react";
import {
  type CSSProperties,
  memo,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";

import type { Schemas } from "@/api/client";
import { issueText, nodeErrorText } from "@/api/errorText";
import { WaitingBlockHint } from "@/hints/WaitingBlockHint";
import { formatGb, formatSeconds } from "@/jobs/format";
import { type BlockSummary, useBlocks } from "@/library/useBlocks";
import { openBlockPanel } from "@/panel/popoutLink";
import { cancelActiveRun, startRun, useExecution } from "@/state/execution";
import {
  chainedEdges,
  flatTests,
  freshTestId,
  LV_MODELS,
  openChoices,
  pillCount,
  type PipelineNode,
  setPillsOpen,
  setPillView,
  TEST_BLOCKS,
  testsOf,
  usePills,
  usePipeline,
  VALIDATION_BLOCK,
  type ValidationTest,
  withInnerFolds,
} from "@/state/pipeline";
import { type NodeLimits, runsByItself, useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { cn } from "@/ui/utils";

import {
  blockFacts,
  type BlockFacts,
  checkByNode,
  engineErrors,
  failedNodes,
  lacksData,
  wiredPorts,
} from "./blockFacts";
import {
  BlockWidget,
  type PortPlace,
  type PortSide,
  type RingRunControl,
  type WidgetPort,
} from "./BlockWidget";
import { DIM, glyphSize, PALE, type Zoom, zoomTier } from "./cardLook";
import { settingsText } from "./cardSummary";
import { outputPorts, portLabel, refusal, toConnection } from "./connection";
import { Glyph } from "./glyphs/Glyph";
import {
  arcPath,
  arcPoint,
  CARD_HEIGHT,
  CARD_WIDTH,
  DOT_RADIUS,
  hitZones,
  portSlots,
} from "./nodeGeometry";
import { NodeMarkers } from "./NodeMarkers";
import { NodeSummary } from "./NodeSummary";
import { PortDots } from "./PortDots";
import { issueStatus, type NodeStatus } from "./stage7/nodeStatus";
import { PillNodeShell, type ShellPill } from "./stage7/PillNodeShell";
import { usePortTypes } from "./usePortTypes";
import { useWireStart } from "./wireStart";

type Issue = Schemas["Issue"];

/** The handle is the dot itself; its `after` box, placed by the `--hit-*` properties, is the zone. */
const HANDLE =
  "!min-h-0 !min-w-0 !rounded-full !border-0 !bg-transparent after:absolute after:top-(--hit-top) after:left-(--hit-left) after:h-(--hit-height) after:w-(--hit-width) after:content-['']";

function handleStyle({ x, y, hit }: PortPlace): CSSProperties {
  const px = (value: number) => `${String(value)}px`;
  return {
    left: px(x),
    right: "auto",
    top: px(y),
    width: 2 * DOT_RADIUS,
    height: 2 * DOT_RADIUS,
    transform: "translate(-50%, -50%)",
    // Without a zone the dot lets a wire through to the port that takes it.
    pointerEvents: hit === null ? "none" : undefined,
    // From the card's corner to the dot's own corner.
    "--hit-left": px((hit?.left ?? x) - x + DOT_RADIUS),
    "--hit-top": px((hit?.top ?? y) - y + DOT_RADIUS),
    "--hit-width": px(hit?.width ?? 0),
    "--hit-height": px(hit?.height ?? 0),
  } as CSSProperties;
}

/**
 * Canvas scale in 1 % steps: grab zones follow the zoom, but not every wheel pixel redraws. Above
 * 100 % they stay as they are.
 */
const roundScale = (scale: number) => Math.min(1, Math.round(scale * 100) / 100);

/** Blocks whose handles are to be measured in the next frame. */
const toMeasure = new Set<string>();

/**
 * React Flow measures handles when a block appears: tell it when dots of `id` move along an arc, come
 * or go afterwards (`layout` changes). All blocks that change together are measured together: each measuring is a
 * change that every block hears of.
 */
function useMeasuredHandles(id: string, layout: string): void {
  const updateNodeInternals = useUpdateNodeInternals();
  const measured = useRef(layout);
  useEffect(() => {
    if (measured.current === layout) return;
    measured.current = layout;
    if (toMeasure.size === 0) {
      requestAnimationFrame(() => {
        updateNodeInternals([...toMeasure]);
        toMeasure.clear();
      });
    }
    toMeasure.add(id);
  }, [id, layout, updateNodeInternals]);
}

/** A run that is estimated to take this long says so before it starts, s. */
const SLOW_S = 5;
const NO_PORTS: readonly string[] = [];
const NO_ISSUES: readonly Issue[] = [];
const NO_FACTS: BlockFacts = { missing: [], blockedBy: undefined };

/** What to connect: data, or the thing the port takes. */
function connectText(port: BlockSummary["inputs"][number], block: BlockSummary, t: TFunction) {
  return port.port_type === "Spectra"
    ? t("canvas.lock.connect_data", { defaultValue: "Connect data" })
    : t("canvas.lock.connect_port", {
        what: portLabel(port, block.inputs, t),
        defaultValue: "Connect: {{what}}",
      });
}

/** "Too big for Auto-run: 1,260 model fits, limit 500.": why the engine leaves a block to Run; `null` when it does not say. */
function limitText(limits: NodeLimits | undefined, t: TFunction): string | null {
  switch (limits?.wait_reason) {
    case "fits":
      return t("canvas.limit.fits", {
        fits: limits.fits,
        limit: limits.fits_limit,
      });
    case "values":
      return t("canvas.limit.values", {
        values: limits.values,
        limit: limits.values_limit,
      });
    case "memory":
      return t("canvas.limit.memory", {
        needed: formatGb(limits.memory_bytes ?? 0),
        free: formatGb(limits.free_memory),
      });
    default:
      return null;
  }
}

// ---- Pills (§6.3) ----

/** What a Validation block's tests choose and measure depends on the way that leads to it. */
interface Way {
  /** Groups and blocks with values to try. */
  choices: number;
  lv: boolean;
  classes: boolean;
}

function testPill(test: ValidationTest, inner: boolean, way: Way, t: TFunction): ShellPill {
  const block = TEST_BLOCKS[test.type];
  const { k = 5 } = test.params ?? {};
  const label =
    test.type === "kfold"
      ? t("canvas.pill.kfold", { k: Number(k), defaultValue: "{{k, number}}-fold" })
      : block === undefined
        ? t("panel.validation.from_column", { defaultValue: "From a column" })
        : t(`blocks.${block}.title`);
  const chooses =
    way.choices > 0
      ? t("canvas.pill.choices", {
          count: way.choices + (way.lv ? 1 : 0),
          defaultValue_one: "{{count, number}} choice",
          defaultValue_other: "{{count, number}} choices",
        })
      : way.lv
        ? t("canvas.pill.lv", { defaultValue: "LV" })
        : undefined;
  const accuracy = t("canvas.pill.accuracy", { defaultValue: "accuracy" });
  const measures =
    test.type === "permutation"
      ? t("canvas.pill.p_value", { defaultValue: "p-value" })
      : way.classes
        ? accuracy
        : test.type === "test_set"
          ? "RMSEP"
          : "RMSECV";
  // The same folds both choose and judge while groups or values are open and none are inside.
  const alone = test.inner === undefined && way.choices > 0 && test.type !== "permutation";
  return {
    id: test.id,
    type: test.type,
    label,
    value: inner || (alone && test.type !== "test_set") ? chooses : measures,
    ...(test.inner === undefined ? {} : { inner: testPill(test.inner, true, way, t) }),
  };
}

/** The tests in the order and nesting of the pills. */
function testsFrom(
  pills: readonly ShellPill[],
  tests: readonly ValidationTest[],
): ValidationTest[] {
  const byId = new Map(flatTests(tests).map((test) => [test.id, test]));
  const back = (pill: ShellPill): ValidationTest[] => {
    const test = byId.get(pill.id);
    if (test === undefined) return [];
    const own: ValidationTest = { ...test, params: test.params ?? {} };
    delete own.inner; // the pills say what is inside
    const [inner] = pill.inner === undefined ? [] : back(pill.inner);
    return [inner === undefined ? own : { ...own, inner }];
  };
  return pills.flatMap(back);
}

/**
 * The pill with the badge of what the engine says about its test (`params.test`) or about the
 * parameter it tries values of (`params.param_id`); folded, the card shows the worst of them.
 */
function withStatus(
  pill: ShellPill,
  issues: readonly Issue[],
  blockId: string,
  t: TFunction,
): ShellPill {
  const about = issues.filter((i) => (i.params["test"] ?? i.params["param_id"]) === pill.id);
  const status = issueStatus(about, blockId, t);
  return {
    ...pill,
    ...(status === undefined ? {} : { status }),
    ...(pill.inner === undefined ? {} : { inner: withStatus(pill.inner, issues, blockId, t) }),
  };
}

/** The next kind of test the "+" adds, before another choice in the panel. */
const NEXT_TESTS = [
  { type: "kfold", params: { k: 5 } },
  { type: "permutation", params: {} },
  { type: "test_set", params: {} },
] as const;

/** "5, 15, 25" or "5–25 (step 10)", as the file has the values a block tries. */
function triedText(raw: unknown, t: TFunction): string {
  if (Array.isArray(raw)) return raw.map(String).join(", ");
  const { from, to, step = 1 } = raw as { from?: number; to?: number; step?: number };
  return step === 1
    ? `${String(from)}–${String(to)}`
    : t("canvas.pill.range", {
        from,
        to,
        step,
        defaultValue: "{{from}}–{{to}} (step {{step}})",
      });
}

/** The pills of a block and what editing them does. */
function usePillEditor(id: string, data: PipelineNode["data"], blocks: readonly BlockSummary[]) {
  const { t } = useTranslation();
  const validates = data.blockId === VALIDATION_BLOCK;
  const way = usePipeline((s) => {
    if (!validates) return "";
    const open = openChoices(id, s);
    const from = chainedEdges(s.edges, s.execGroups)
      .filter((e) => e.target === id)
      .map((e) => s.nodes.find((n) => n.id === e.source)?.data.blockId);
    const [model] = blocks.filter((b) => from.includes(b.block_id));
    return JSON.stringify({
      choices: open.groups.length + open.tried.length,
      lv: from.some((blockId) => LV_MODELS.has(blockId ?? "")),
      classes: model?.inputs.some((p) => p.requires?.includes("classes")) === true,
    } satisfies Way);
  });
  if (!validates) {
    const tried = data.tryParams ?? {};
    return {
      pills: Object.entries(tried).map(([param, raw]): ShellPill => ({
        id: param,
        type: "value",
        label: t(`blocks.${data.blockId}.params.${param}`, { defaultValue: param }),
        value: triedText(raw, t),
      })),
      onPillsChange: (pills: readonly ShellPill[]) => {
        const left = pills.flatMap((p) => (p.id in tried ? [[p.id, tried[p.id]] as const] : []));
        usePipeline.getState().setTry(id, Object.fromEntries(left) as typeof tried);
      },
    };
  }
  const tests = testsOf(data);
  const { setTests } = usePipeline.getState();
  const added = NEXT_TESTS.find(({ type }) => !tests.some((test) => test.type === type));
  const found = JSON.parse(way) as Way;
  return {
    pills: tests.map((test) => testPill(test, false, found, t)),
    onPillsChange: (pills: readonly ShellPill[]) => {
      // The block needs one test at least: the last one cannot be removed.
      if (pills.length > 0) setTests(id, testsFrom(pills, tests));
    },
    onAddPill:
      added === undefined
        ? undefined
        : () => {
            const test = { id: freshTestId(tests), ...added };
            const all = [...tests, test];
            // A test set cannot choose: with something open it gets folds inside.
            const chooses = added.type === "test_set" && (found.choices > 0 || found.lv);
            setTests(id, chooses ? withInnerFolds(all, test.id) : all);
          },
    onAddInner: (testId: string) => {
      setTests(id, withInnerFolds(tests, testId));
    },
  };
}

const ARC = {
  free: { strokeWidth: 1.4, strokeDasharray: "4 5", opacity: 0.6, stroke: "var(--text-muted)" },
  connected: { strokeWidth: 2, opacity: 1, stroke: "var(--text-muted)" },
  target: { strokeWidth: 3.2, opacity: 1, stroke: "var(--focus)" },
  refused: { strokeWidth: 1.4, strokeDasharray: "4 5", opacity: 0.25, stroke: "var(--text-muted)" },
} as const;

/**
 * The arc of one side with its ports, as `BlockWidget` draws them, in a card-sized box that stays at
 * its edge while the pills change the width of the node.
 */
function SidePorts(props: {
  side: PortSide;
  ports: readonly WidgetPort[];
  scale: number;
  /** One port of the whole block takes the wire being drawn: it takes the card too. */
  onlyMatch: boolean;
  slot: (port: WidgetPort, side: PortSide, place: PortPlace) => ReactNode;
}) {
  const { side, ports } = props;
  if (ports.length === 0) return null;
  const arc = side === "in" ? "left" : "right";
  const wired = ports.filter((p) => p.connected === true);
  const slots = portSlots(wired.length, ports.length - wired.length);
  const spots = ports.map((port, i) => ({ port, at: arcPoint(arc, slots[i] ?? 0.5) }));
  const wiring = ports.some((p) => p.accepts === true);
  const open = spots.filter(({ port }) => !wiring || port.accepts === true);
  const zones = hitZones(
    arc,
    open.map(({ at }) => at.y),
    props.scale,
  );
  const state = wiring
    ? "target"
    : ports.some((p) => p.accepts === false)
      ? "refused"
      : wired.length > 0
        ? "connected"
        : "free";
  return (
    <div
      className={cn("pointer-events-none absolute top-0", side === "in" ? "left-0" : "right-0")}
      style={{ width: CARD_WIDTH, height: CARD_HEIGHT }}
    >
      <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
        <path
          data-arc={arc}
          data-arc-state={state}
          d={arcPath(arc)}
          fill="none"
          className="card-arc"
          {...ARC[state]}
        />
        <PortDots side={side} dots={spots} />
      </svg>
      {spots.map((spot) => {
        const zone = zones[open.indexOf(spot)];
        if (zone === undefined) return props.slot(spot.port, side, { ...spot.at, hit: null });
        const left = props.onlyMatch && side === "out" ? 0 : zone.left;
        const right = props.onlyMatch && side === "in" ? CARD_WIDTH : zone.left + zone.width;
        const hit = { ...zone, left, width: right - left };
        return props.slot(spot.port, side, { ...spot.at, hit });
      })}
    </div>
  );
}

/**
 * React Flow draws a block again whenever it moves; its card changes only with these props. The
 * grab zones, and how much a card shows, take a new scale after the frame of the zoom: 200 cards do
 * not fit into one frame.
 */
export function LibraryNode({ id, data, selected }: NodeProps<PipelineNode>) {
  const scale = useDeferredValue(useStore((s) => roundScale(s.transform[2])));
  const zoom = useDeferredValue(useStore((s) => zoomTier(s.transform[2])));
  return <BlockCard id={id} data={data} selected={selected} scale={scale} zoom={zoom} />;
}

/** This block's share of `blockFacts`, from what the stores hold now. */
function factsNow(id: string, blocks: readonly BlockSummary[] | undefined): BlockFacts {
  const { nodes, edges, execGroups } = usePipeline.getState();
  const { checked } = useProject.getState();
  const failed = failedNodes(useRun.getState().nodes);
  return blockFacts(nodes, edges, execGroups, blocks, checked, failed).get(id) ?? NO_FACTS;
}
/** What holds a block up can change with the canvas, with the engine's check and with a run. */
function onFactsChange(listener: () => void): () => void {
  const stops = [usePipeline, useProject, useRun].map((store) => store.subscribe(listener));
  return () => {
    for (const stop of stops) stop();
  };
}

/**
 * Reads of each store only what this block shows: a check, a run or an edit touches a few blocks,
 * and the other 200 must not be drawn again for it.
 */
const BlockCard = memo(function BlockCard({
  id,
  data,
  selected,
  scale,
  zoom,
}: Pick<NodeProps<PipelineNode>, "id" | "data" | "selected"> & {
  scale: number;
  zoom: Zoom;
}) {
  const { t } = useTranslation();
  const blocks = useBlocks().data;
  const compatibility = usePortTypes().data?.compatibility;
  const block = blocks?.find((b) => b.block_id === data.blockId);
  const run = useRun((s) => s.nodes[id]);
  const hasProject = useProject((s) => s.project !== null);
  const issues = useProject((s) => checkByNode(s.checked).issues.get(id) ?? NO_ISSUES);
  const isStale = useProject((s) => checkByNode(s.checked).stale.has(id));
  const estS = useProject((s) => s.checked?.estS?.[id] ?? null);
  const byItself = useProject((s) =>
    runsByItself(data.autoRun, s.checked?.limits?.[id], block?.cost),
  );
  const limitSays = useProject((s) => limitText(s.checked?.limits?.[id], t));
  const from = useWireStart((s) => s.from);
  // One result for all blocks each; the selectors below only read this block's share of it.
  const wiredIn = usePipeline(
    useShallow((s) => wiredPorts(s.edges, s.nodes).get(id)?.left ?? NO_PORTS),
  );
  const wiredOut = usePipeline(
    useShallow((s) => wiredPorts(s.edges, s.nodes).get(id)?.right ?? NO_PORTS),
  );
  const missing = usePipeline(useShallow(() => factsNow(id, blocks).missing));
  const blockedBy = useSyncExternalStore(onFactsChange, () => factsNow(id, blocks).blockedBy);

  const live = run?.state ?? "idle";
  const busy = live === "queued" || live === "running";
  // `validate` lists nodes whose results are out of date; a live run state wins.
  const state = isStale && !busy ? "stale" : live;
  // Auto-run takes what is inside its limits.
  const autoRun = useExecution((s) => s.autoRun);
  const asksForRun = !(autoRun && byItself) && (state === "idle" || state === "stale");
  // A manual run is told apart only where it shows.
  const manual = useExecution((s) => (busy || asksForRun) && s.manualRunId !== null);

  const outputs = block === undefined ? [] : outputPorts(block, data.params);

  const ports = outputs.map((p) => p.port_id).join();
  useMeasuredHandles(
    id,
    `${wiredIn.join()}|${wiredOut.join()}|${String(block !== undefined)}|${ports}`,
  );

  const pillView = usePills((s) => s.views[id] ?? "auto");
  const editor = usePillEditor(id, data, blocks ?? []);
  const onOpenChange = useCallback(
    (open: boolean) => {
      setPillsOpen(id, open);
    },
    [id],
  );
  // A node that goes away, or loses its last pill, needs no room any more.
  const hasPills = pillCount(data) > 0;
  useEffect(
    () => () => {
      setPillsOpen(id, false);
    },
    [id, hasPills],
  );

  if (blocks === undefined || block === undefined) return null; // the block list is still loading

  const nameOf = (of: PipelineNode["data"]) =>
    of.label ?? t(blocks.find((b) => b.block_id === of.blockId)?.title_key ?? of.blockId);

  /** May the wire being drawn end on this port? `undefined` without one, or on its own side. */
  const accepts = (port: string, type: "source" | "target"): boolean | undefined => {
    const wire = from === null ? null : toConnection(from, { nodeId: id, id: port, type });
    if (wire === null || compatibility === undefined) return undefined;
    // Read, not subscribed: a subscription would redraw every node on every drag frame.
    const { nodes, edges } = usePipeline.getState();
    return refusal(wire, nodes, edges, blocks, compatibility) === null;
  };
  const widgetPorts = (
    list: readonly BlockSummary["outputs"][number][],
    type: "source" | "target",
    wired: readonly string[],
  ): WidgetPort[] => {
    const rank = (port: string) => (wired.includes(port) ? wired.indexOf(port) : wired.length);
    return [...list]
      .sort((a, b) => rank(a.port_id) - rank(b.port_id))
      .map((p) => ({
        name: p.port_id,
        type: p.port_type,
        connected: wired.includes(p.port_id),
        accepts: accepts(p.port_id, type),
      }));
  };

  const isData = block.block_id === "data.dataset";
  const noData = lacksData(data);

  // Locked: what this block itself lacks. A failed run counts unless a block upstream is locked.
  const lacks = [
    ...(noData
      ? [t("canvas.lock.choose_dataset", { defaultValue: "Import or choose a dataset" })]
      : []),
    ...missing.map((p) => connectText(p, block, t)),
    ...engineErrors(issues).map((i) => issueText(i, block.block_id, t)),
  ];
  const locked =
    lacks.length === 0 && state === "error" && blockedBy === undefined
      ? [nodeErrorText(run?.error, t, block.block_id)]
      : lacks;
  const waitingFor =
    lacks.length === 0 && blockedBy !== undefined
      ? t("canvas.waiting_for", {
          name: nameOf(blockedBy),
          defaultValue: "Waiting for {{name}}",
        })
      : undefined;
  const runnable = hasProject && !isData && lacks.length === 0 && waitingFor === undefined;

  const name = nameOf(data);
  const shortTitleKey = `${block.title_key.replace(/\.title$/, "")}.short_title`;
  const runHere = () => {
    void startRun({ targets: [id], lane: "manual" });
  };
  let runControl: RingRunControl | undefined;
  if (hasProject && !isData && busy) {
    runControl = {
      action: "stop",
      label: t("canvas.stop_block", { name }),
      onTrigger: () => {
        void cancelActiveRun();
      },
    };
  } else if (runnable) {
    runControl = {
      action: "run",
      label:
        estS !== null && estS >= SLOW_S
          ? t("canvas.run_block_est", { name, est: formatSeconds(estS) })
          : t("canvas.run_block", { name }),
      onTrigger: runHere,
    };
  }
  const waits = runnable && asksForRun && !manual; // a manual run under way takes no second one

  const warnings = issues
    .filter((i) => i.severity === "warning")
    .map((i) => issueText(i, block.block_id, t));

  // A block pinned to wait, or with Auto-run off, waits whatever its size: then no limit is named.
  const limit = autoRun && data.autoRun == null ? limitSays : null;
  const waitText =
    limit === null ? t("canvas.waits_for_run", { name }) : `${limit} ${t("canvas.click_to_run")}`;

  const handle = (port: WidgetPort, side: PortSide, place: PortPlace) => {
    const siblings = side === "in" ? block.inputs : outputs;
    return (
      <Handle
        key={port.name}
        id={port.name}
        type={side === "in" ? "target" : "source"}
        position={side === "in" ? Position.Left : Position.Right}
        title={portLabel({ port_id: port.name, port_type: port.type }, siblings, t)}
        style={handleStyle(place)}
        className={HANDLE}
      />
    );
  };
  const inputs = widgetPorts(block.inputs, "target", wiredIn);
  const outs = widgetPorts(outputs, "source", wiredOut);
  const hasResults =
    run?.stored === true && state === "done" && outputs.some((p) => p.port_type === "Results");
  const settings = zoom === "near" ? settingsText(data, t) : "";
  const summary =
    zoom === "near" && hasResults ? <NodeSummary id={id} fallback={settings} /> : settings;
  const markers = (
    <>
      <NodeMarkers
        validates={
          block.block_class === "validate" && block.outputs.some((p) => p.port_type === "Results")
        }
        locked={locked.length > 0}
      />
      {waits && limit !== null && <WaitingBlockHint nodeId={id} />}
    </>
  );

  if (hasPills) {
    const manualRun = busy && manual;
    const warned = warnings.length > 0 || run?.warning === true;
    const status: NodeStatus | undefined = busy
      ? undefined
      : locked.length > 0
        ? { kind: "locked", text: locked.join(" ") }
        : waits
          ? { kind: "wait", text: waitText, onTrigger: runHere }
          : warned
            ? { kind: "warning", text: [t("canvas.check_result"), ...warnings].join(" ") }
            : undefined;
    const pale = waitingFor !== undefined || (busy && !manual);
    const hasResult = run?.stored === true || state !== "idle";
    const onlyMatch = [...inputs, ...outs].filter((p) => p.accepts === true).length === 1;
    const side = { scale, onlyMatch, slot: handle };
    return (
      <div
        data-testid="block-widget"
        title={[name, waitingFor].filter((line) => line !== undefined).join("\n")}
        className="block-card relative"
      >
        <PillNodeShell
          title={name}
          glyph={block.block_id}
          icon={
            <span
              data-testid="node-glyph"
              className="block transition-opacity duration-(--dur-3) ease-(--ease-out) group-has-[[data-testid=ring-run-control]:focus-visible]/node:invisible group-has-[[data-testid=ring-run-control]:hover]/node:invisible motion-reduce:transition-none"
              style={{ opacity: pale ? DIM : hasResult ? 1 : PALE }}
            >
              <Glyph name={block.block_id} size={glyphSize(zoom)} />
            </span>
          }
          view={pillView}
          onViewChange={(view) => {
            setPillView(id, view);
          }}
          onOpenChange={onOpenChange}
          onOpenPanel={(pillId) => {
            if (pillId !== undefined) usePills.setState({ focus: { nodeId: id, pillId } });
            openBlockPanel(id);
          }}
          {...editor}
          pills={editor.pills.map((pill) => withStatus(pill, issues, block.block_id, t))}
          status={status}
          running={manualRun}
          progress={live === "queued" ? 0 : run?.progress}
          selected={selected}
          zoom={zoom}
          summary={summary}
        >
          <SidePorts side="in" ports={inputs} {...side} />
          <SidePorts side="out" ports={outs} {...side} />
          <span
            data-state={state}
            role="img"
            aria-label={waitingFor ?? t(`state.${state}`)}
            className="sr-only"
          />
          {runControl !== undefined && (
            <button
              type="button"
              data-testid="ring-run-control"
              aria-label={runControl.label}
              title={runControl.label}
              onClick={(event) => {
                event.stopPropagation();
                if (event.detail <= 1) runControl.onTrigger();
              }}
              className="text-foreground focus-visible:outline-focus absolute top-1 left-1/2 grid size-8 -translate-x-1/2 cursor-pointer place-items-center rounded-full opacity-0 transition-opacity duration-(--dur-1) hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 motion-reduce:transition-none"
            >
              {runControl.action === "stop" ? (
                <Square aria-hidden size={16} strokeWidth={2} />
              ) : (
                <Play aria-hidden size={18} strokeWidth={2} className="translate-x-px" />
              )}
            </button>
          )}
        </PillNodeShell>
        {markers}
      </div>
    );
  }
  return (
    <div className="relative">
      <BlockWidget
        glyph={block.block_id}
        titleKey={block.title_key}
        label={data.label ?? undefined}
        shortTitleKey={shortTitleKey}
        state={state}
        lane={manual ? "manual" : "auto"}
        progress={run?.progress}
        hasResult={isData ? !noData : run?.stored === true || state === "done"}
        waitingFor={waitingFor}
        locked={locked}
        wait={
          waits
            ? {
                label: waitText,
                onTrigger: runHere,
              }
            : undefined
        }
        warning={warnings.length > 0 ? warnings : run?.warning}
        selected={selected}
        fitted={block.fitted}
        inputs={inputs}
        outputs={outs}
        scale={scale}
        zoom={zoom}
        summary={summary}
        runControl={runControl}
        portSlot={handle}
      />
      {markers}
    </div>
  );
});
