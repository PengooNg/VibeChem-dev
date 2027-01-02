// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/BlockPanel.tsx — the bottom-centre Block panel (plan_phase7.md §8,
// UI_GUIDE.md §5): the settings of one block on the left, what they do to the data on the right.
//
// The panel is not modal and never blocks the canvas (C11). It fills a positioned parent.
import { useQuery } from "@tanstack/react-query";
import {
  AppWindow,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  type LucideIcon,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  RotateCcw,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { errorText, nodeErrorText } from "@/api/errorText";
import { outputPorts, portLabel } from "@/canvas/connection";
import { Glyph } from "@/canvas/glyphs/Glyph";
import { GLYPHS } from "@/canvas/glyphs/glyphs";
import { ignoredKey } from "@/canvas/shortcuts";
import { openChangeDataSource } from "@/data/importData";
import { comparisonOf, type PredictionColumns, resultColumns } from "@/drawer/compareModels";
import { useBlockList, useSelectedNode } from "@/drawer/nodes";
import { type Dataset, useDatasets } from "@/drawer/useDatasets";
import { ModelExport } from "@/inspector/ModelExport";
import { ParamField } from "@/inspector/ParamField";
import { NoteField } from "@/inspector/RegionPanel";
import {
  type BlockDetail,
  downstreamNodeIds,
  type Issue,
  issuesForField,
  isVisible,
  type ParamSpec,
  resolvedValues,
  sameValue,
  validateParam,
} from "@/inspector/schema";
import { useBlockDetail } from "@/inspector/useBlockDetail";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { useBlocks } from "@/library/useBlocks";
import { PlotSelectionProvider } from "@/plots/PlotSelectionProvider";
import { useAppPrefs } from "@/settings/appSettings";
import {
  applyCombination,
  branchTryCount,
  chainedEdges,
  type ChosenStep,
  endBatch,
  fitsExecGroup,
  flatTests,
  hasAnyTry,
  leavesOf,
  LV_MODELS,
  openChoices,
  type PipelineNode,
  startBatch,
  TEST_BLOCKS,
  testsOf,
  usePills,
  usePipeline,
  VALIDATION_BLOCK,
  type ValidationTest,
  whenKey,
  whenMapOf,
  withInnerFolds,
} from "@/state/pipeline";
import { startRun, useExecution } from "@/state/execution";
import { flush, useProject } from "@/state/project";
import { markStale, useRun } from "@/state/run";
import { usePersistentViewState } from "@/state/viewState";
import { Button } from "@/ui/Button";
import { CrashGuard } from "@/ui/CrashGuard";
import { cn } from "@/ui/utils";
import { canTry } from "@/validation/tryValues";
import { TryValuesEditor, type TryWhenScope } from "@/validation/TryValuesEditor";
import { PopoutElementContext } from "@/viewers/ElementActions";
import { formatNumber } from "@/viewers/format";
import { ResultViewer } from "@/viewers/ResultViewer";

import { addValidation } from "./addValidation";
import { CuratedField } from "./CuratedControls";
import { ICON_BUTTON } from "./FieldRow";
import { type PanelSize, usePanel } from "./panelState";
import { controlOf, optionText, paramLabel, splitParams } from "./paramUi";
import { usePillEdit } from "./pillEdit";
import { PickerInputContext, useBlockInput } from "./pickers/pickerInput";
import { Proposal } from "./pickers/Proposal";
import { mustChoose, pickerOf, readsValues } from "./pickers/settingKinds";
import { closePopOut } from "./popoutLink";
import { PreviewView } from "./PreviewView";
import { RowTryContext } from "./rowTry";
import {
  type FoldChoice,
  type FoldScheme,
  FoldSettings,
  type TestMethod,
  type TestSetChoice,
  TestSetSettings,
} from "./TestChoice";
import { TestTools } from "./TestTools";
import { extentOf, type SpectrumGuide } from "./spectraPath";
import { tryMemoryKey, useTryMemory } from "./tryMemory";
import {
  hasLivePreview,
  keepsSamples,
  type LivePreviewResponse,
  type LivePreviewState,
  PREVIEW_WIDTH,
  useLivePreview,
} from "./useLivePreview";
import { factsOfSpectrum, useInputFacts } from "./useInputFacts";
import { foldCount, useJobSize } from "./useJobSize";
import { upstreamOf, usePanelInput } from "./usePanelInput";
import {
  type CombinationResult,
  type FoldMapData,
  type FoldPlan,
  JobSummary,
  ValidationFoldMap,
} from "./ValidationFoldMap";

export interface BlockPanelProps {
  /** Opens the Docs tab at a block. */
  onOpenDocs: (blockId: string) => void;
  /** Moves the panel to its own window; without it there is no such button. */
  onPopOut?: (nodeId: string) => void;
  /** Draws the live preview in place of the panel's own small charts. */
  renderPreview?: (preview: LivePreviewResponse, state: LivePreviewState) => ReactNode;
  /** The panel is the content of its own window: it fills it, and the window's frame closes it. */
  windowed?: boolean;
  /** Makes the engine know the pipeline before a preview; by default this window saves it. */
  prepare?: () => Promise<void>;
}

const NO_ISSUES: readonly Issue[] = [];
const FOCUS = "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";

/**
 * In a narrow and low window the two halves do not fit beside or below each other: there the panel
 * shows one of them, and a button in its header goes to the other.
 */
type View = "settings" | "result";
const ONE_HALF = "@max-lg:[@media(height<45rem)]:hidden";

export function BlockPanel(props: BlockPanelProps) {
  const open = usePanel((s) => s.open && !s.poppedOut);
  const nodeId = usePanel((s) => s.nodeId);
  const node = useBlockList().find((n) => n.id === nodeId);
  return open && node !== undefined ? <Surface node={node} {...props} /> : null;
}

function HeaderButton({
  label,
  icon: Icon,
  onClick,
  pressed,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className={cn(
        "text-muted-foreground hover:text-foreground hover:bg-hover inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm",
        FOCUS,
      )}
    >
      <Icon aria-hidden size={16} />
    </button>
  );
}

const MIN_PANEL_W = 420;
const MIN_PANEL_H = 260;
const MIN_SPLIT = 0.25;
const MAX_SPLIT = 0.75;
const DEFAULT_SPLIT = 5 / 12;

type ResizeEdge = "top" | "left" | "right" | "top-left" | "top-right";

const RESIZE_HANDLES: readonly { edge: ResizeEdge; className: string }[] = [
  { edge: "top", className: "inset-x-3 top-0 h-2 cursor-ns-resize" },
  { edge: "left", className: "inset-y-3 left-0 w-2 cursor-ew-resize" },
  { edge: "right", className: "inset-y-3 right-0 w-2 cursor-ew-resize" },
  { edge: "top-left", className: "top-0 left-0 size-3 cursor-nwse-resize" },
  { edge: "top-right", className: "top-0 right-0 size-3 cursor-nesw-resize" },
];

function Surface({
  node,
  onOpenDocs,
  onPopOut,
  windowed = false,
  ...body
}: BlockPanelProps & { node: PipelineNode }) {
  const { t } = useTranslation();
  const titleId = useId();
  const root = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  const expanded = usePanel((s) => s.expanded);
  const customSize = usePanel((s) => s.customSize);
  const [view, setView] = useState<View>("settings");
  const { blockId } = node.data;

  const dragRef = useRef<{
    edge: ResizeEdge;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    maxW: number;
    maxH: number;
    /** The size so far; `null` before the first move, so that a mere click sets none. */
    size: PanelSize | null;
  } | null>(null);

  const onResizeDown = (edge: ResizeEdge, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || root.current === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const el = root.current;
    const rect = el.getBoundingClientRect();
    const parentRect = el.parentElement?.getBoundingClientRect();
    const clearPx = Number.parseFloat(getComputedStyle(el).bottom) || 12;
    const maxW =
      parentRect !== undefined && parentRect.width > 0
        ? Math.max(MIN_PANEL_W, parentRect.width - 24)
        : 1536;
    const maxH =
      parentRect !== undefined && parentRect.height > 0
        ? Math.max(MIN_PANEL_H, parentRect.height - clearPx - 12)
        : 900;
    const startW = rect.width > 0 ? rect.width : (customSize?.widthPx ?? 960);
    const startH = rect.height > 0 ? rect.height : (customSize?.heightPx ?? 480);
    dragRef.current = {
      edge,
      startX: event.clientX,
      startY: event.clientY,
      startW,
      startH,
      maxW,
      maxH,
      size: null,
    };
  };

  const onResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = root.current;
    if (d === null || el === null) return;
    const dx = event.clientX - d.startX;
    const dy = event.clientY - d.startY;
    let nextW = d.startW;
    let nextH = d.startH;
    // Panel is horizontally centred (`mx-auto`), so dragging a side edge expands symmetrically.
    if (d.edge === "right" || d.edge === "top-right") nextW = d.startW + dx * 2;
    if (d.edge === "left" || d.edge === "top-left") nextW = d.startW - dx * 2;
    if (d.edge === "top" || d.edge === "top-left" || d.edge === "top-right") {
      nextH = d.startH - dy;
    }
    const widthPx = Math.round(Math.min(d.maxW, Math.max(MIN_PANEL_W, nextW)));
    // A side does not fix the height: another node may need more of it, or less.
    const sideways = (d.edge === "left" || d.edge === "right") && !expanded;
    const heightPx = sideways
      ? (customSize?.heightPx ?? null)
      : Math.round(Math.min(d.maxH, Math.max(MIN_PANEL_H, nextH)));
    d.size = { widthPx, heightPx };
    // Direct style mutation avoids re-rendering plots on every drag frame.
    el.style.width = `${String(widthPx)}px`;
    if (heightPx === null) return;
    el.style.height = `${String(heightPx)}px`;
    el.style.maxHeight = "calc(100% - var(--clear) - 0.75rem)";
  };

  const onResizeEnd = () => {
    const d = dragRef.current;
    if (d === null) return;
    dragRef.current = null;
    if (d.size !== null) usePanel.getState().setCustomSize(d.size);
  };

  const close = () => {
    const back = opener.current;
    if (root.current?.contains(document.activeElement) && back instanceof HTMLElement) back.focus();
    usePanel.getState().closePanel();
  };

  // Opening takes the focus, so Tab goes to the first setting; following another block does not.
  useEffect(() => {
    opener.current = document.activeElement;
    root.current?.focus({ preventScroll: true });
  }, []);

  // Esc closes the panel from anywhere, except while a menu, a field or an IME uses the key.
  useEffect(() => {
    if (windowed) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const inside = event.target instanceof Node && root.current?.contains(event.target);
      if (!inside && ignoredKey(event)) return;
      event.preventDefault();
      close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [windowed]);

  const panelStyle: CSSProperties | undefined =
    !windowed && !expanded && customSize !== null
      ? {
          width: `${String(customSize.widthPx)}px`,
          maxWidth: "calc(100% - 1.5rem)",
          ...(customSize.heightPx === null
            ? {}
            : {
                height: `${String(customSize.heightPx)}px`,
                maxHeight: "calc(100% - var(--clear) - 0.75rem)",
              }),
        }
      : undefined;

  return (
    <section
      ref={root}
      role={windowed ? undefined : "dialog"}
      aria-modal={windowed ? undefined : false}
      aria-labelledby={titleId}
      tabIndex={-1}
      data-expanded={expanded}
      data-view={windowed ? undefined : view}
      style={panelStyle}
      // `--clear`: the gap below; the canvas controls stand upright at the left edge, not under it.
      // `nokey`: React Flow must not delete the selected block on Backspace pressed in here.
      className={cn(
        "nokey bg-surface @container pointer-events-auto flex flex-col overflow-hidden outline-none",
        windowed
          ? "h-full"
          : "border-border shadow-float rounded-lg border transition-[opacity,translate] duration-(--dur-2) ease-(--ease-out) motion-reduce:transition-none in-data-[motion=reduced]:transition-none starting:translate-y-2 starting:opacity-0 absolute inset-x-0 bottom-(--clear) z-(--z-panel) mx-auto [--clear:0.75rem]",
        !windowed &&
          (expanded
            ? "h-[calc(100%-var(--clear)-0.75rem)] w-[min(100%-1.5rem,96rem)]"
            : (customSize === null || customSize.heightPx === null) &&
              // One height for every node. The panel stands on its lower edge: as high as its content,
              // it moved up under the pointer when a preview came or Tune opened.
              "h-[min(100%-var(--clear)-0.75rem,max(68%,24rem),32rem)] w-[min(100%-1.5rem,60rem)]"),
      )}
    >
      {!windowed &&
        RESIZE_HANDLES.map(({ edge, className }) => (
          <div
            key={edge}
            aria-hidden
            data-resize-handle={edge}
            onPointerDown={(event) => {
              onResizeDown(edge, event);
            }}
            onPointerMove={onResizeMove}
            onPointerUp={onResizeEnd}
            onPointerCancel={onResizeEnd}
            onDoubleClick={() => {
              usePanel.getState().setCustomSize(null);
            }}
            className={cn("absolute z-20 touch-none select-none", className)}
          />
        ))}
      <header
        className={cn(
          "flex shrink-0 flex-wrap items-center gap-1 py-1 pr-1 pl-3 @max-sm:gap-0.5 @max-sm:pl-2",
          "border-border border-b",
          !windowed && "bg-surface-2/75",
        )}
      >
        <span
          className="mr-1 inline-flex"
          style={{ color: `var(--block-${GLYPHS[blockId]?.cls ?? "data"})` }}
        >
          <Glyph name={blockId} size={20} />
        </span>
        <h2
          id={titleId}
          className="font-display text-foreground min-w-0 flex-1 truncate text-base font-semibold tracking-[-0.015em]"
        >
          {node.data.label ?? t(`blocks.${blockId}.title`, { defaultValue: blockId })}
        </h2>
        {!windowed && (
          <button
            type="button"
            onClick={() => {
              setView(view === "settings" ? "result" : "settings");
            }}
            className={cn(
              "text-foreground hover:bg-hover hidden h-8 shrink-0 cursor-pointer items-center rounded-md border px-2 text-xs font-medium @max-lg:[@media(height<45rem)]:inline-flex",
              FOCUS,
            )}
          >
            {view === "result"
              ? t("panel.settings", { defaultValue: "Settings" })
              : hasLivePreview(blockId)
                ? t("panel.preview.title")
                : t("panel.last_result")}
          </button>
        )}
        <HeaderButton
          label={t("panel.docs", { defaultValue: "Open the docs of this node" })}
          icon={CircleHelp}
          onClick={() => {
            onOpenDocs(blockId);
          }}
        />
        {!windowed && (
          <HeaderButton
            label={
              expanded
                ? t("panel.shrink", { defaultValue: "Make the panel smaller" })
                : t("panel.expand", { defaultValue: "Expand the panel" })
            }
            icon={expanded ? Minimize2 : Maximize2}
            onClick={() => {
              usePanel.getState().toggleExpanded();
            }}
          />
        )}
        {onPopOut !== undefined && (
          <HeaderButton
            label={t("panel.pop_out", { defaultValue: "Open in a separate window" })}
            icon={AppWindow}
            onClick={() => {
              onPopOut(node.id);
            }}
          />
        )}
        {!windowed && (
          <HeaderButton
            label={t("panel.close", { defaultValue: "Close the panel" })}
            icon={X}
            onClick={close}
          />
        )}
      </header>
      <CrashGuard message={t("state.part_failed")} resetKey={node.id}>
        <Loader
          key={node.id}
          node={node}
          windowed={windowed}
          view={windowed ? null : view}
          {...body}
        />
      </CrashGuard>
    </section>
  );
}

/** The live preview of one block and nothing else: the content of a window of its own. */
export function BlockPreview({
  nodeId,
  prepare,
}: {
  nodeId: string | null;
  prepare: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const node = useBlockList().find((n) => n.id === nodeId);
  if (node === undefined) return null;
  return (
    <CrashGuard message={t("state.part_failed")} resetKey={node.id}>
      <Loader key={node.id} node={node} view={null} windowed previewOnly prepare={prepare} />
    </CrashGuard>
  );
}

type BodyProps = Pick<BlockPanelProps, "renderPreview" | "windowed" | "prepare"> & {
  node: PipelineNode;
  /** Without the settings. */
  previewOnly?: boolean;
  /** The half a small window shows; null: always both. */
  view: View | null;
};

function Loader({ node, ...rest }: BodyProps) {
  const { t } = useTranslation();
  const detail = useBlockDetail(node.data.blockId);
  if (detail.error !== null) {
    return (
      <p role="alert" className="text-state-error p-3 text-xs">
        {errorText(detail.error, t)}
      </p>
    );
  }
  if (detail.data === undefined) {
    return <p className="text-muted-foreground p-3 text-xs">{t("inspector.loading")}</p>;
  }
  return <Body node={node} detail={detail.data} {...rest} />;
}

/** The average spectrum of the preview's input, to pick ranges on. */
function guideOf(preview: LivePreviewResponse | null): SpectrumGuide | null {
  const axis = preview?.axis ?? null;
  const rows = (preview?.before ?? []).filter((row) => row.length === axis?.length);
  if (axis === null || extentOf(rows) === null) return null;
  const signal = axis.map((_, i) => {
    const values = rows.map((row) => row[i]).filter((v): v is number => typeof v === "number");
    return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
  });
  const thinned = axis.length >= PREVIEW_WIDTH;
  return { axis, signal, unit: preview?.axis_unit ?? "index", thinned };
}

function Body({
  node,
  detail,
  renderPreview,
  windowed = false,
  previewOnly = false,
  prepare = flush,
  view,
}: BodyProps & { detail: BlockDetail }) {
  const { t } = useTranslation();
  const { id: nodeId } = node;
  const blockId = detail.block_id;
  const expanded = usePanel((s) => s.expanded);
  const scroller = useRef<HTMLDivElement>(null);
  const outcome = useRef<HTMLDivElement>(null);
  // The numbers of a validation stand below its fold map: "Results" goes to them, past the map.
  useEffect(() => {
    const body = scroller.current;
    if (body === null) return;
    const past = view === "result" && blockId === VALIDATION_BLOCK ? outcome.current : null;
    if (past === null || body.firstElementChild === null) {
      body.scrollTop = 0;
      return;
    }
    const toNumbers = () => {
      body.scrollTop += past.getBoundingClientRect().top - body.getBoundingClientRect().top - 12;
    };
    toNumbers();
    // The map is still loading and pushes them down: stay with them until the user takes over.
    const growing = new ResizeObserver(toNumbers);
    growing.observe(body.firstElementChild);
    const taken = new AbortController();
    const stop = () => {
      growing.disconnect();
      taken.abort();
    };
    for (const input of ["wheel", "pointerdown", "keydown"]) {
      body.addEventListener(input, stop, { signal: taken.signal, passive: true });
    }
    return stop;
  }, [view, blockId]);
  const projectId = useProject((s) => s.project?.project_id ?? null);
  const issues = useProject((s) => s.checked?.issues ?? NO_ISSUES);
  const listedStale = useProject((s) => s.checked?.staleNodes.includes(nodeId) === true);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id ?? null);
  const { connected, tuned, inputKey, metadataColumns } = usePanelInput(nodeId);
  const previewOut = usePanel((s) => s.previewNodeId === nodeId);

  const { params } = detail;
  const values = resolvedValues(params, node.data.params);
  // The value a slider or range edge passes through; it is saved only when it is let go. Kept in the
  // store, so the preview in a window of its own moves with it.
  const draft = usePanel((s) => (s.draft?.nodeId === nodeId ? s.draft : null));
  const setDraft = (next: { paramId: string; value: unknown } | null) => {
    usePanel.setState({ draft: next === null ? null : { nodeId, ...next } });
  };
  useEffect(
    () => () => {
      usePanel.setState({ draft: null });
    },
    [],
  );
  const shown = draft === null ? values : { ...values, [draft.paramId]: draft.value };

  // A run already going when a value changes computes the old value: its result does not count.
  const [outrun, setOutrun] = useState<string | null>(null);
  const computed =
    useRun(
      (s) =>
        s.nodes[nodeId]?.state === "done" &&
        s.hud.kind !== "running" &&
        (outrun === null || s.hud.runId !== outrun),
    ) && !listedStale;
  const [run, setRun] = useState({ computed, values });
  if (run.computed !== computed) setRun({ computed, values });

  const offered = params.filter((p) => pickerOf(p) !== null && isVisible(p, values, params));
  // A Validation block has the settings of the test that is edited, too.
  const test = useTestParams(node);
  const offeredByTest = [...test.main, ...test.more].filter((p) => pickerOf(p) !== null);
  const needsValues =
    offered.some((p) => readsValues(p, values)) ||
    offeredByTest.some((p) => readsValues(p, test.values));
  const input = useBlockInput(nodeId, needsValues);
  // Nothing is wrong yet with a setting that waits for its first choice.
  const unset = offered.find((p) => mustChoose(p, shown));

  // The engine previews one pipeline, and a block that tries values stands for several.
  const tuning = tuned || hasAnyTry(node.data.tryParams);

  const state = useLivePreview({
    // Calculated once: by the window that shows it.
    open: (connected || detail.inputs.length === 0) && !previewOut,
    projectId,
    pipelineId,
    nodeId,
    blockId,
    params: shown,
    dragging: draft !== null,
    inputKey,
    valid:
      unset === undefined &&
      params.every((p) => validateParam(p, shown[p.param_id], shown) === null),
    tuning,
    // A run stores spectra that can stand in for the preview; of a split or a statistic the panel
    // has no such view, so those are always calculated.
    computedParams: run.computed && /^(preprocess|data)\./.test(blockId) ? run.values : null,
    prepare,
  });

  const changed = () => {
    const { hud } = useRun.getState();
    setOutrun(hud.kind === "running" ? hud.runId : null);
    markStale(downstreamNodeIds(nodeId, usePipeline.getState().edges));
  };
  const commit = (paramId: string, value: unknown) => {
    setDraft(null);
    // Letting go where it began changes nothing, so no undo entry and no run either.
    if (sameValue(value, values[paramId])) return;
    usePipeline.getState().setParam(nodeId, paramId, value);
    changed();
  };

  const { preview } = state;
  const guide = useMemo(() => guideOf(preview), [preview]);
  const spectrum = guide ?? input.spectrum;
  // Column names are known before a run; values are not.
  const waitsForRun =
    input.status === "not_run" &&
    offered.length + offeredByTest.length > 0 &&
    (needsValues || input.columns.length === 0);
  // Inside a group the data come through the block before: there are results, but no live preview.
  const inGroup = !connected && input.status !== "none";
  const dataset = useDatasets().data?.find((d) => d.dataset_id === values["dataset_id"]);
  const live = hasLivePreview(blockId) && !inGroup;
  // Two points, the least there can be, are no spectrum: offer as many as there are now.
  const inputFacts = useInputFacts(nodeId);
  const points = (guide === null ? undefined : factsOfSpectrum(guide).points) ?? inputFacts.points;
  const offersPoints =
    blockId === "data.interpolate" &&
    values["n_points"] === 2 &&
    points !== undefined &&
    points > 2;
  const job = useJobSize(nodeId);

  // Its parameters can be shown on the group itself (T4.13b).
  const group = usePipeline((s) => s.groups.find((g) => g.node_ids.includes(nodeId)));
  const failed = useRun((s) => s.nodes[nodeId]);
  const running = useExecution((s) => s.manualRunId !== null);
  const hasResult = failed?.stored === true;

  // "Tune": a step or a model (`_try_issues` of graph/groups.py). Only a Validation block after
  // it compares the values; until there is one, the panel says so.
  const compared = usePipeline(
    (s) =>
      /^(preprocess|data|select|model)\./.test(blockId) &&
      downstreamNodeIds(nodeId, [...chainedEdges(s.edges, s.execGroups)]).some((id) =>
        s.nodes.some((n) => n.id === id && n.data.blockId === VALIDATION_BLOCK),
      ),
  );

  const triesValues = compared || fitsExecGroup("one_of", node, []);
  const tried = node.data.tryParams ?? {};
  const blocks = useBlocks().data ?? [];
  const tryOpen = useTryMemory((s) => s.open);
  const tryDraftChoices = useTryMemory((s) => s.draftChoices);
  const splitRatio = usePanel((s) => s.splitRatio);
  const splitGridRef = useRef<HTMLDivElement>(null);
  const splitDragRef = useRef<{ ratio: number } | null>(null);

  const onSplitDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || splitGridRef.current === null) return;
    event.preventDefault();
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    splitDragRef.current = { ratio: splitRatio ?? DEFAULT_SPLIT };
  };
  const onSplitMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = splitDragRef.current;
    const grid = splitGridRef.current;
    if (drag === null || grid === null) return;
    const rect = grid.getBoundingClientRect();
    if (rect.width <= 0) return;
    const raw = (event.clientX - rect.left) / rect.width;
    drag.ratio = Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, raw));
    grid.style.setProperty("--panel-split", `${String(drag.ratio * 100)}%`);
  };
  const onSplitEnd = () => {
    const drag = splitDragRef.current;
    if (drag === null) return;
    splitDragRef.current = null;
    usePanel.getState().setSplitRatio(drag.ratio);
  };
  const onSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const current = splitRatio ?? DEFAULT_SPLIT;
    const next =
      event.key === "ArrowLeft"
        ? Math.max(MIN_SPLIT, current - 0.05)
        : event.key === "ArrowRight"
          ? Math.min(MAX_SPLIT, current + 0.05)
          : event.key === "Home"
            ? MIN_SPLIT
            : event.key === "End"
              ? MAX_SPLIT
              : null;
    if (next === null) return;
    event.preventDefault();
    usePanel.getState().setSplitRatio(next);
  };

  // A pill of the block was picked on the canvas: show its setting. The focus follows, unless the pill
  // was only clicked and still has it.
  const target = usePills((s) => (s.focus?.nodeId === nodeId ? s.focus : null));
  const pill = blockId === VALIDATION_BLOCK ? null : target;
  useEffect(() => {
    if (pill === null) return undefined;
    // After "More settings" has opened, and after the panel took the focus itself.
    const frame = requestAnimationFrame(() => {
      const editors = scroller.current?.querySelectorAll<HTMLElement>("[data-try-editor]") ?? [];
      const editor = [...editors].find((el) => el.dataset["tryEditor"] === pill.pillId);
      const { asked } = usePillEdit.getState();
      usePillEdit.setState({ asked: false });
      if (editor === undefined) return;
      editor.scrollIntoView({ block: "nearest" });
      if (!asked && document.activeElement?.closest("[data-pill]") != null) return;
      (
        editor.querySelector<HTMLElement>("[aria-checked=true]") ??
        editor.querySelector<HTMLElement>("input") ??
        editor.querySelector("button")
      )?.focus({
        preventScroll: true,
      });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [pill]);

  const validates = blockId === VALIDATION_BLOCK;
  // The tests have controls of their own, not a field of JSON text.
  const fields = validates ? params.filter((p) => p.param_id !== "tests") : params;

  // Macro controllers: any param referenced by other params' `visible_if`.
  const controllerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of fields) {
      if (p.visible_if != null) ids.add(p.visible_if.param_id);
    }
    return ids;
  }, [fields]);

  const isControllerTuning = (paramId: string): boolean => {
    if (!controllerIds.has(paramId)) return false;
    return tried[paramId] !== undefined || tryOpen[tryMemoryKey(nodeId, "", paramId)] === true;
  };

  /** Transitive ancestor controllers of `param` via `visible_if`. */
  const dependsOnMacroController = (param: ParamSpec): boolean => {
    const seen = new Set<string>();
    let curr: ParamSpec | undefined = param;
    while (curr?.visible_if != null && !seen.has(curr.param_id)) {
      seen.add(curr.param_id);
      const parentId: string = curr.visible_if.param_id;
      if (isControllerTuning(parentId)) return true;
      curr = fields.find((p) => p.param_id === parentId);
    }
    return false;
  };

  /** Sub-parameters that belong exclusively to a macro controller when `ctrl = choice`. */
  const branchParamsFor = (ctrl: ParamSpec, choice: unknown): ParamSpec[] => {
    const branchValues = { ...values, [ctrl.param_id]: choice };
    const dependsOnCtrl = (p: ParamSpec): boolean => {
      const seen = new Set<string>();
      let curr: ParamSpec | undefined = p;
      while (curr?.visible_if != null && !seen.has(curr.param_id)) {
        seen.add(curr.param_id);
        if (curr.visible_if.param_id === ctrl.param_id) return true;
        curr = fields.find((f) => f.param_id === curr?.visible_if?.param_id);
      }
      return false;
    };
    return fields.filter(
      (p) => p.param_id !== ctrl.param_id && dependsOnCtrl(p) && isVisible(p, branchValues, fields),
    );
  };

  /** Currently ticked choices of a macro controller, in exact controller choice order. */
  const selectedControllerChoices = (ctrl: ParamSpec): (string | number | boolean)[] => {
    const allChoices: readonly (string | number | boolean)[] =
      ctrl.type === "enum"
        ? (ctrl.choices as readonly (string | number | boolean)[])
        : ctrl.type === "bool"
          ? [false, true]
          : [];
    const memKey = tryMemoryKey(nodeId, "", ctrl.param_id);
    const raw = Array.isArray(tried[ctrl.param_id])
      ? (tried[ctrl.param_id] as readonly unknown[])
      : (tryDraftChoices[memKey] ?? []);
    return allChoices.filter((c) => raw.some((s) => Object.is(s, c)));
  };

  const renderField = (param: ParamSpec, whenScope?: TryWhenScope) => {
    const scopeKey =
      whenScope === undefined ? "" : `${whenScope.parentParamId}=${whenKey(whenScope.parentValue)}`;
    const memKey = tryMemoryKey(nodeId, scopeKey, param.param_id);
    const storedTry =
      whenScope === undefined
        ? tried[param.param_id]
        : (whenMapOf(tried)[whenScope.parentParamId]?.[whenKey(whenScope.parentValue)]?.[
            param.param_id
          ] ?? tried[param.param_id]);
    const isTried = storedTry !== undefined;
    const isTuning = isTried || tryOpen[memKey] === true;
    const isCtrl = whenScope === undefined && controllerIds.has(param.param_id);
    const key = whenScope === undefined ? param.param_id : `${scopeKey}:${param.param_id}`;

    const own =
      canTry(param) && (triesValues || isTried || whenScope !== undefined) ? (
        <RowTryContext
          key={key}
          value={{
            morphed: isTuning,
            previewing: null,
            editor: (
              <TryValuesEditor
                nodeId={nodeId}
                param={param}
                allValues={values}
                label={t("panel.try_several")}
                whenScope={whenScope}
                {...(isCtrl
                  ? {
                      branch: {
                        value: values[param.param_id],
                        params: branchParamsFor(param, values[param.param_id]).map(
                          (sub) => sub.param_id,
                        ),
                        count: selectedControllerChoices(param).reduce<number>(
                          (sum, choice) =>
                            sum +
                            branchTryCount(
                              node.data.tryParams,
                              param.param_id,
                              choice,
                              blockId,
                              branchParamsFor(param, choice),
                            ),
                          0,
                        ),
                      },
                    }
                  : {})}
                onChanged={changed}
              />
            ),
          }}
        >
          {withPoints(param)}
        </RowTryContext>
      ) : (
        withPoints(param)
      );

    const macroCards = isCtrl && isTuning ? renderMacroGroups(param) : null;

    if (group === undefined || windowed || whenScope !== undefined) {
      if (macroCards === null) return own;
      return (
        <div key={key} className="flex min-w-0 flex-col gap-2">
          {own}
          {macroCards}
        </div>
      );
    }
    const pinned = (group.promoted_params ?? []).some(
      (p) => p.node_id === nodeId && p.param === param.param_id,
    );
    return (
      <div key={key} className="flex min-w-0 flex-col gap-2">
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">{own}</div>
          <HeaderButton
            label={t(pinned ? "inspector.unpin_param" : "inspector.pin_param", {
              name: paramLabel(param, t),
            })}
            icon={pinned ? PinOff : Pin}
            pressed={pinned}
            onClick={() => {
              usePipeline.getState().togglePromoted(group.group_id, nodeId, param.param_id);
            }}
          />
        </div>
        {macroCards}
      </div>
    );
  };

  const renderMacroGroups = (ctrl: ParamSpec) => {
    const picked = selectedControllerChoices(ctrl);
    if (picked.length === 0) return null;
    return (
      <div data-macro-groups={ctrl.param_id} className="flex min-w-0 flex-col gap-2">
        {picked.map((choice) => {
          const valKey = whenKey(choice);
          const subParams = branchParamsFor(ctrl, choice);
          const candidates = branchTryCount(
            node.data.tryParams,
            ctrl.param_id,
            choice,
            blockId,
            subParams,
          );
          const choiceLabel =
            ctrl.type === "bool"
              ? t(choice === true ? "inspector.on" : "inspector.off")
              : optionText(ctrl, choice, t);
          const candidateText = t("panel.macro.candidates", {
            count: candidates,
            defaultValue: candidates === 1 ? "1 candidate" : "{{count, number}} candidates",
          });
          return (
            <div
              key={valKey}
              data-when-branch={`${ctrl.param_id}:${valKey}`}
              className="border-border bg-surface-2/50 flex min-w-0 flex-col gap-2.5 rounded-md border p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-foreground min-w-0 truncate text-xs font-semibold">
                  {choiceLabel}
                </span>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {candidateText}
                </span>
              </div>
              {subParams.map((sub) =>
                renderField(sub, { parentParamId: ctrl.param_id, parentValue: choice }),
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const field = (param: ParamSpec) => renderField(param);
  const withPoints = (param: ParamSpec) =>
    offersPoints && param.param_id === "n_points" ? (
      <div key={param.param_id} className="flex min-w-0 flex-col">
        {control(param)}
        <Proposal
          name={String(points)}
          onUse={() => {
            commit("n_points", points);
          }}
        />
      </div>
    ) : (
      control(param)
    );
  const control = (param: ParamSpec) => {
    const { errors, warnings } = issuesForField(issues, nodeId, param.param_id);
    const onReset = () => {
      setDraft(null);
      usePipeline.getState().resetParam(nodeId, param.param_id);
      changed();
    };
    const onCommit = (value: unknown) => {
      commit(param.param_id, value);
    };
    return controlOf(param) === null && pickerOf(param) === null ? (
      <ParamField
        key={param.param_id}
        nodeId={nodeId}
        param={param}
        value={values[param.param_id]}
        allValues={values}
        engineErrors={errors}
        engineWarnings={warnings}
        onChange={onCommit}
        onReset={onReset}
      />
    ) : (
      <CuratedField
        key={param.param_id}
        nodeId={nodeId}
        param={param}
        value={shown[param.param_id]}
        allValues={shown}
        engineErrors={errors}
        engineWarnings={warnings}
        spectrum={spectrum}
        onPreview={(value) => {
          // Only a setting the block marks (§5.1 `preview`) asks for previews on the way.
          if (param.preview === true) setDraft({ paramId: param.param_id, value });
        }}
        onCommit={onCommit}
        onReset={onReset}
      />
    );
  };
  // A dataset has few settings, and all of them matter: none is folded away.
  const isDataset = blockId === "data.dataset";
  const offeredFields = fields.filter(
    (p) => !dependsOnMacroController(p) && isVisible(p, values, params),
  );
  const { main, more } = isDataset ? { main: offeredFields, more: [] } : splitParams(offeredFields);
  const reveal = pill !== null && more.some((p) => p.param_id === pill.pillId) ? pill : null;
  const moreHasProblem =
    more.some(
      (p) =>
        issuesForField(issues, nodeId, p.param_id).errors.length > 0 ||
        validateParam(p, values[p.param_id], values) !== null,
    ) ||
    (validates && test.more.some((p) => test.problems(p.param_id, "error").length > 0));
  const modified = params.filter((p) => !sameValue(values[p.param_id], p.default));
  const testParams = test.edited === undefined ? [] : [...test.main, ...test.more];
  const modifiedTest = testParams.filter((p) => !sameValue(test.values[p.param_id], p.default));
  const canReset = modified.length > 0 || modifiedTest.length > 0;
  const resetAll = () => {
    if (!canReset) return;
    setDraft(null);
    startBatch();
    for (const p of modified) usePipeline.getState().resetParam(nodeId, p.param_id);
    if (test.edited !== undefined && modifiedTest.length > 0) {
      const changedIds = new Set(modifiedTest.map((p) => p.param_id));
      const own = Object.fromEntries(
        Object.entries(test.stored ?? {}).filter(([id]) => !changedIds.has(id)),
      ) as NonNullable<ValidationTest["params"]>;
      saveTestParams(node, test.edited, own);
    }
    endBatch();
    changed();
  };

  const note = (
    <NoteField
      label={t("inspector.note")}
      value={node.data.notes ?? ""}
      onChange={(text) => {
        usePipeline.getState().setNote(nodeId, text);
      }}
    />
  );
  /** The right half: what the settings do to the data, or what the last run gave. */
  const result = (
    <>
      {/* The live preview says it itself, about the settings as they are now. */}
      {failed?.state === "error" && !(live && (state.error !== null || unset !== undefined)) && (
        <p
          role="alert"
          className="border-state-error text-state-error rounded-md border px-2 py-1.5 text-xs leading-relaxed"
        >
          {nodeErrorText(failed.error, t, blockId)}
        </p>
      )}
      {live ? (
        <PopoutElementContext value={{ kind: "preview", nodeId }}>
          {previewOut ? (
            <PreviewElsewhere />
          ) : (
            <LivePreview
              nodeId={nodeId}
              sameSamples={keepsSamples(blockId)}
              state={state}
              connected={connected}
              tuning={tuning}
              unset={unset === undefined ? null : paramLabel(unset, t)}
              render={renderPreview}
              full={windowed || expanded}
            />
          )}
        </PopoutElementContext>
      ) : (
        <LastResult
          nodeId={nodeId}
          connected={connected || inGroup || detail.inputs.length === 0}
          full={windowed || expanded}
          numbers={outcome}
        >
          {!windowed && hasResult && (
            <ModelExport
              blockId={blockId}
              nodeId={nodeId}
              suggestedName={node.data.label ?? t(detail.title_key, { defaultValue: blockId })}
            />
          )}
          {!validates && job !== null && <JobSummary job={job} />}
          {validates && <ValidationMap node={node} changed={changed} />}
        </LastResult>
      )}
    </>
  );
  if (previewOnly) {
    return (
      <div className="flex min-w-0 flex-col gap-3 p-4 [--plot-max-h:max(12rem,65vh)]">{result}</div>
    );
  }

  return (
    // No container of its own: the halves and the button between them (in the header) are measured
    // on the panel, so none is hidden without the other.
    <PopoutElementContext value={{ kind: "panel", nodeId }}>
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto">
        <div
          ref={splitGridRef}
          style={
            splitRatio === null
              ? undefined
              : ({ "--panel-split": `${String(splitRatio * 100)}%` } as CSSProperties)
          }
          className="grid min-h-full @lg:h-full @lg:grid-cols-[minmax(14rem,var(--panel-split,41.67%))_auto_minmax(14rem,1fr)]"
        >
          <section
            aria-label={t("panel.settings", { defaultValue: "Settings" })}
            className={cn(
              "flex min-w-0 flex-col gap-3 p-3 @lg:overflow-y-auto",
              view === "result" && ONE_HALF,
            )}
          >
            <div className="flex min-h-8 items-center gap-2">
              <h3 className="text-foreground min-w-0 flex-1 text-xs font-semibold">
                {t("panel.settings", { defaultValue: "Settings" })}
              </h3>
              <button
                type="button"
                aria-label={t("panel.reset_all", { defaultValue: "Reset settings" })}
                title={t("panel.reset_all", { defaultValue: "Reset settings" })}
                disabled={!canReset}
                onClick={resetAll}
                className={ICON_BUTTON}
              >
                <RotateCcw aria-hidden size={16} />
              </button>
            </div>
            {waitsForRun && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p role="status" className="text-muted-foreground min-w-0 flex-1 basis-40 text-xs">
                  {t("panel.pick.not_run")}
                </p>
                {!windowed && input.sourceId !== undefined && (
                  <Button
                    className="text-xs"
                    disabled={running}
                    onClick={() => {
                      void startRun({ targets: [input.sourceId ?? ""], lane: "manual" });
                    }}
                  >
                    {t("panel.pick.run")}
                  </Button>
                )}
              </div>
            )}
            {params.length === 0 && !validates && (
              <p className="text-muted-foreground text-xs">{t("inspector.no_params")}</p>
            )}
            {!compared && hasAnyTry(tried) && (
              <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="text-muted-foreground min-w-0 flex-1 basis-40 text-xs">
                  {t("panel.try_no_validation", {
                    defaultValue: "Values are not chosen yet. Add Validation.",
                  })}
                </p>
                {/* Another window cannot add a block to the canvas. */}
                {!windowed && (
                  <Button
                    className="text-xs"
                    onClick={() => {
                      const added = addValidation(nodeId, blocks);
                      // Without a model there is nothing to wire: its own panel says what it lacks.
                      if (!added.wired) usePanel.getState().openPanel(added.id);
                    }}
                  >
                    {t("panel.add_validation", { defaultValue: "Add Validation" })}
                  </Button>
                )}
              </div>
            )}
            {isDataset && <DatasetSource node={node} dataset={dataset} />}
            <PickerInputContext value={input}>
              {validates && (
                <TestSettings node={node} columns={metadataColumns} changed={changed} />
              )}
              {main.map(field)}
            </PickerInputContext>
            {isDataset ? (
              note
            ) : (
              <MoreSettings
                viewKey={
                  projectId === null ? undefined : `panel:${pipelineId ?? "default"}:${nodeId}`
                }
                problem={moreHasProblem}
                reveal={reveal}
              >
                <PickerInputContext value={input}>
                  {validates && <TestParams node={node} part="more" changed={changed} />}
                  {more.map(field)}
                </PickerInputContext>
                {note}
              </MoreSettings>
            )}
          </section>
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t("panel.resize_split", { defaultValue: "Resize settings and preview" })}
            aria-valuemin={Math.round(MIN_SPLIT * 100)}
            aria-valuemax={Math.round(MAX_SPLIT * 100)}
            aria-valuenow={Math.round((splitRatio ?? DEFAULT_SPLIT) * 100)}
            data-testid="panel-split-handle"
            onPointerDown={onSplitDown}
            onPointerMove={onSplitMove}
            onPointerUp={onSplitEnd}
            onPointerCancel={onSplitEnd}
            onKeyDown={onSplitKeyDown}
            onDoubleClick={() => {
              usePanel.getState().setSplitRatio(null);
            }}
            className={cn(
              "border-border hover:bg-primary/20 active:bg-primary/30 hidden w-1.5 shrink-0 cursor-col-resize touch-none items-center justify-center border-l transition-colors select-none @lg:flex motion-reduce:transition-none",
              FOCUS,
            )}
          />
          <div
            className={cn(
              "flex min-w-0 flex-col gap-3 border-t p-3 @lg:overflow-y-auto @lg:border-t-0",
              view === "settings" && ONE_HALF,
              view === "result" && "@max-lg:[@media(height<45rem)]:border-t-0",
              // At its small size the panel shows a whole plot without scrolling.
              !windowed && !expanded && "[--plot-max-h:clamp(5rem,14vh,12rem)]",
            )}
          >
            {result}
          </div>
        </div>
      </div>
    </PopoutElementContext>
  );
}

// ---- Dataset: where its data come from ----

/** What a Dataset block reads and gives: the name and the size of its data, and its outputs. */
function DatasetSource({ node, dataset }: { node: PipelineNode; dataset: Dataset | undefined }) {
  const { t } = useTranslation();
  const comma = useAppPrefs((s) => s.decimal_sign === "comma");
  // The picker below has the same button, but only while its block is the selected one.
  const inPicker = useSelectedNode()?.id === node.id;
  const ports =
    dataset === undefined
      ? []
      : outputPorts(
          {
            block_id: node.data.blockId,
            outputs: [{ port_id: "spectra", port_type: "Spectra" }],
          } as Parameters<typeof outputPorts>[0],
          node.data.params,
          [dataset],
        );
  return (
    <div data-testid="dataset-source" className="flex min-w-0 flex-col items-start gap-2">
      {dataset !== undefined && (
        <div className="min-w-0">
          <p className="text-foreground text-sm font-medium break-words">{dataset.name}</p>
          <p className="text-muted-foreground text-xs tabular-nums">
            {t("right_drawer.data.spectra_line", {
              n: formatNumber(dataset.n_samples, 3, comma),
              p: formatNumber(dataset.n_variables, 3, comma),
            })}
          </p>
        </div>
      )}
      {!inPicker && (
        <Button
          className="text-xs"
          onClick={() => {
            openChangeDataSource(node.id);
          }}
        >
          {t("inspector.change_source.open")}
        </Button>
      )}
      {ports.length > 0 && (
        <div className="min-w-0 text-xs">
          <h4 className="text-foreground font-medium">{t("right_drawer.data.outputs")}</h4>
          <ul className="text-muted-foreground tabular-nums">
            {ports.map((port) => (
              <li key={port.port_id} className="break-words">
                {portLabel(port, ports, t, node.data.blockId)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ---- Validation: its tests, the fold map and the winner (plan_phase7.md §6.3) ----

const isFolds = (test: ValidationTest) => test.type !== "test_set" && test.type !== "permutation";

/** `tests` with test `id`, inner or not, replaced. */
const withTest = (tests: readonly ValidationTest[], id: string, next: ValidationTest) =>
  tests.map((test) =>
    test.id === id ? next : test.inner?.id === id ? { ...test, inner: next } : test,
  );

/** The edited test with `own` as its parameters; a test set keeps them inside its split. */
function saveTestParams(
  node: PipelineNode,
  edited: ValidationTest,
  own: NonNullable<ValidationTest["params"]>,
): void {
  const params = edited.type === "test_set" ? { split: { ...splitOf(edited), params: own } } : own;
  const tests = withTest(testsOf(node.data), edited.id, { ...edited, params });
  usePipeline.getState().setTests(node.id, tests);
}

/** The test the panel edits: the one whose pill was clicked, else the first. */
function useEditedTest(node: PipelineNode): ValidationTest | undefined {
  const focus = usePills((s) => (s.focus?.nodeId === node.id ? s.focus.pillId : null));
  const all = flatTests(testsOf(node.data));
  return all.find((test) => test.id === focus) ?? all[0];
}

/** The settings of the edited test's own block (folds, repeats, rounds, seed), split like a block's. */
function useTestParams(node: PipelineNode) {
  const edited = useEditedTest(node);
  const issues = useProject((s) => s.checked?.issues ?? NO_ISSUES);
  // Folds from a column have settings of their own, and so has a test set, but for its random seed.
  const split = edited?.type === "test_set" ? splitOf(edited) : null;
  const blockId =
    node.data.blockId !== VALIDATION_BLOCK
      ? undefined
      : split === null
        ? TEST_BLOCKS[edited?.type ?? ""]
        : split.block_id;
  const detail = useBlockDetail(blockId ?? null).data;
  const params = (blockId === undefined ? undefined : detail?.params) ?? [];
  const stored = split === null ? edited?.params : split.params;
  const values = resolvedValues(params, stored);
  const shown = params.filter((p) => isVisible(p, values, params));
  // The engine names the test at fault, and the setting of it in `value`.
  const problems = (paramId: string, severity: Issue["severity"]) =>
    issues.filter(
      (i) =>
        i.node_id === node.id &&
        i.severity === severity &&
        i.params["test"] === edited?.id &&
        i.params["value"] === paramId,
    );
  return {
    edited,
    stored,
    values,
    problems,
    ...(split === null
      ? splitParams(shown)
      : { main: [], more: shown.filter((p) => p.param_id === "seed") }),
  };
}

function TestParams({
  node,
  part,
  changed,
}: {
  node: PipelineNode;
  part: "main" | "more";
  changed: () => void;
}) {
  const { edited, stored, values, problems, ...parts } = useTestParams(node);
  if (edited === undefined) return null;
  const save = (own: NonNullable<ValidationTest["params"]>) => {
    saveTestParams(node, edited, own);
    changed();
  };
  return parts[part].map((p) => (
    <ParamField
      key={`${edited.id}.${p.param_id}`}
      nodeId={node.id}
      param={p}
      value={values[p.param_id]}
      allValues={values}
      engineErrors={problems(p.param_id, "error")}
      engineWarnings={problems(p.param_id, "warning")}
      onChange={(value) => {
        if (sameValue(value, values[p.param_id])) return;
        save({ ...stored, [p.param_id]: value });
      }}
      onReset={() => {
        const rest = Object.entries(stored ?? {}).filter(([id]) => id !== p.param_id);
        save(Object.fromEntries(rest));
      }}
    />
  ));
}

/** Which test is edited, how it divides the samples, and its first settings. */
function TestSettings({
  node,
  columns,
  changed,
}: {
  node: PipelineNode;
  /** The metadata columns of the data. */
  columns: readonly string[];
  changed: () => void;
}) {
  const tests = testsOf(node.data);
  const edited = useEditedTest(node);
  const chooses = usePipeline((s) => {
    const open = openChoices(node.id, s);
    const isLv = (id: string) =>
      LV_MODELS.has(s.nodes.find((n) => n.id === id)?.data.blockId ?? "");
    return (
      open.groups.length + open.tried.length > 0 ||
      chainedEdges(s.edges, s.execGroups).some((e) => e.target === node.id && isLv(e.source))
    );
  });
  if (edited === undefined) return null;
  const replace = (test: ValidationTest) => {
    usePipeline.getState().setTests(node.id, withTest(tests, edited.id, test));
    changed();
  };
  return (
    <>
      <TestTools
        tests={tests}
        edited={edited}
        testShare={planOf(tests).testShare}
        chooses={chooses}
        onSelect={(id) => {
          usePills.setState({ focus: { nodeId: node.id, pillId: id } });
        }}
        onChange={(next, shown) => {
          usePipeline.getState().setTests(node.id, next);
          usePills.setState({ focus: { nodeId: node.id, pillId: shown } });
          changed();
        }}
      />
      {edited.type === "test_set" && (
        <TestSetSettings
          choice={choiceOf(edited)}
          columns={columns}
          onChange={(choice) => {
            replace(withChoice(edited, choice));
          }}
        />
      )}
      {isFolds(edited) && (
        <FoldSettings
          choice={{
            scheme: edited.type as FoldScheme,
            column: String(edited.params?.["column"] ?? ""),
          }}
          columns={columns}
          onChange={(choice) => {
            replace(withScheme(edited, choice));
          }}
        />
      )}
      <TestParams node={node} part="main" changed={changed} />
    </>
  );
}

/** The block of each way to draw a test set. */
const SPLITS: Readonly<Record<TestMethod, string>> = {
  random: "split.random",
  by_group: "split.by_group",
  from_column: "split.by_column",
  kennard_stone: "split.kennard_stone",
  spxy: "split.spxy",
  duplex: "split.duplex",
};

/** The split block a test set is drawn with, `split.random` without one (`DEFAULT_SPLIT`). */
function splitOf(test: ValidationTest): { block_id: string; params: Record<string, unknown> } {
  const split = (test.params?.["split"] ?? {}) as {
    block_id?: string;
    params?: Record<string, unknown>;
  };
  return { block_id: split.block_id ?? SPLITS.random, params: split.params ?? {} };
}

/** What the file has as `split` of a test set. */
function choiceOf(test: ValidationTest): TestSetChoice {
  const { block_id, params: own } = splitOf(test);
  const params = own as {
    test_fraction?: number;
    column?: string;
    group_by?: string;
    group_column?: string;
  };
  const methods = Object.keys(SPLITS) as TestMethod[];
  return {
    method: methods.find((m) => SPLITS[m] === block_id) ?? "random",
    share: params.test_fraction ?? 0.25,
    column: params.column ?? "",
    group_column: params.group_by === "metadata" ? (params.group_column ?? "") : "",
  };
}

function withChoice(test: ValidationTest, choice: TestSetChoice): ValidationTest {
  const { method, share, column, group_column = "" } = choice;
  // The seed and other settings stay while the method does.
  const before = choiceOf(test).method === method ? { ...splitOf(test).params } : {};
  // Without a column any more the replicates are the groups again, the default of `split.by_group`.
  if (before["group_by"] === "metadata") {
    delete before["group_by"];
    delete before["group_column"];
  }
  const own =
    method === "from_column"
      ? { column }
      : method !== "by_group"
        ? { test_fraction: share }
        : {
            test_fraction: share,
            select_by: "fraction",
            ...(group_column === "" ? {} : { group_by: "metadata", group_column }),
          };
  return {
    ...test,
    params: { split: { block_id: SPLITS[method], params: { ...before, ...own } } },
  };
}

const WITH_K = new Set(["kfold", "venetian", "contiguous", "repeated_kfold", "group_kfold"]);
const WITH_SEED = new Set(["kfold", "repeated_kfold", "group_kfold", "monte_carlo"]);

/** The test with another scheme; it keeps the number of folds and the seed where both have them. */
function withScheme(test: ValidationTest, { scheme, column }: FoldChoice): ValidationTest {
  const { k, seed } = test.params ?? {};
  const params =
    scheme === "from_column"
      ? { column }
      : {
          ...(k !== undefined && WITH_K.has(scheme) ? { k } : {}),
          ...(seed !== undefined && WITH_SEED.has(scheme) ? { seed } : {}),
        };
  return { ...test, type: scheme, params };
}

/** Schemes that judge every sample they may use: what they leave out is the test set. */
const JUDGES_ALL = new Set([
  "kfold",
  "venetian",
  "contiguous",
  "loo",
  "repeated_kfold",
  "group_kfold",
]);

/**
 * The folds of a stored result, from its table of predictions (DATA_MODEL.md §4.4), which has only the
 * samples its test judged. `all`: every sample the model gets, where that is known; the others are then
 * those a test set learns from, or those the folds leave to it.
 */
function foldsOf(
  columns: PredictionColumns,
  isTestSet: boolean,
  all: readonly number[] = [],
): FoldMapData | null {
  const { row_index: index, fold, repeat } = columns;
  if (index === undefined || fold === undefined || repeat === undefined) return null;
  const order = Array.from(index, Number);
  const rows = [...new Set(order)].sort((a, b) => a - b);
  const known = new Set(rows);
  const others = all.filter((row) => !known.has(row));
  const drawn = [...rows, ...others].sort((a, b) => a - b);
  if (isTestSet) return { rows: drawn, folds: [], test: rows };
  const held = new Map<string, { fold: number; repeat: number; validation: number[] }>();
  order.forEach((row, i) => {
    const at = { fold: Number(fold[i]), repeat: Number(repeat[i]) };
    const key = `${String(at.repeat)}/${String(at.fold)}`;
    const entry = held.get(key) ?? { ...at, validation: [] };
    entry.validation.push(row);
    held.set(key, entry);
  });
  const folds = [...held.values()]
    .sort((a, b) => a.repeat - b.repeat || a.fold - b.fold)
    .map((entry) => {
      const judged = new Set(entry.validation);
      return { ...entry, train: rows.filter((row) => !judged.has(row)) };
    });
  return { rows: drawn, folds, test: others };
}

/** What the tests will do, for the time before a run: the first folds, and the test set. */
function planOf(tests: readonly ValidationTest[]): FoldPlan {
  const testSet = tests.find((test) => test.type === "test_set");
  const shuffled = tests.find((test) => test.type === "permutation");
  const folds: Omit<ValidationTest, "id"> | undefined =
    tests.find(isFolds) ??
    testSet?.inner ??
    (shuffled === undefined
      ? undefined
      : ((shuffled.params?.["folds"] as ValidationTest | undefined) ?? { type: "kfold" }));
  const choice = testSet === undefined ? null : choiceOf(testSet);
  return {
    folds: folds === undefined ? 0 : foldCount(folds),
    testShare: choice === null ? 0 : choice.method === "from_column" ? null : choice.share,
  };
}

/**
 * Every sample the model before a Validation block gets, by `row_index`; `undefined` until it is known.
 * It is read only while `wanted`, and not past a block that may leave samples out.
 */
function useModelRows(nodeId: string, wanted: boolean): readonly number[] | undefined {
  const model = usePipeline((s) => {
    const wires = chainedEdges(s.edges, s.execGroups);
    const id = wires.find((e) => e.target === nodeId)?.source;
    const keeps = (blockId = "") =>
      blockId === "data.dataset" || blockId.startsWith("select.") || keepsSamples(blockId);
    return id !== undefined &&
      upstreamOf(id, wires).every((up) => keeps(s.nodes.find((n) => n.id === up)?.data.blockId))
      ? id
      : "";
  });
  const rows = useBlockInput(model, wanted && model !== "").table?.["row_index"];
  return useMemo(() => (rows === undefined ? undefined : Array.from(rows, Number)), [rows]);
}

/** Did an outer fold choose these steps? Its `chain` is JSON of the steps and the model. */
function chose(chain: string, steps: readonly ChosenStep[]): boolean {
  const found = JSON.parse(chain) as { block_id: string; params: unknown }[];
  return (
    found.length === steps.length + 1 &&
    steps.every((s, i) => s.block_id === found[i]?.block_id && sameValue(s.params, found[i].params))
  );
}

function ValidationMap({ node, changed }: { node: PipelineNode; changed: () => void }) {
  const { t } = useTranslation();
  const nodeId = node.id;
  const tests = testsOf(node.data);
  const limits = useProject((s) => s.checked?.limits?.[nodeId]);
  const projectId = useProject((s) => s.project?.project_id);
  const nodes = useBlockList();
  const edges = usePipeline((s) => s.edges);
  const execGroups = usePipeline((s) => s.execGroups);
  const blocks = useBlocks().data ?? [];
  const open = openChoices(nodeId, { nodes, edges, execGroups });
  const job = useJobSize(nodeId);

  const output = useNodeOutputs(nodeId).list.find((o) => o.port_id === "results");
  const summary = output !== undefined && "metrics" in output.summary ? output.summary : undefined;
  const table = useQuery({
    queryKey: ["result-data", projectId, output?.result_key],
    // A permutation test has no predictions.
    enabled: projectId !== undefined && summary !== undefined && summary.kind !== "permutation",
    staleTime: Infinity,
    queryFn: () => resultColumns(projectId ?? "", output?.result_key ?? ""),
  });
  const [first] = tests;
  const isTestSet = summary?.kind === "test_set";
  // The table has the samples of one test: with a test set as well, the others are told from the input.
  const divided =
    isTestSet ||
    (JUDGES_ALL.has(first?.type ?? "") && tests.some((test) => test.type === "test_set"));
  const all = useModelRows(nodeId, summary !== undefined && divided);
  const map =
    table.data === undefined ? null : foldsOf(table.data, isTestSet, divided ? all : undefined);

  // A test set cannot choose at all. Else the first test gives the number on the node, so it is the
  // one that must not choose and judge.
  const chooses = open.groups.length + open.tried.length > 0;
  const bareTestSet = tests.find((test) => test.type === "test_set" && test.inner === undefined);
  const lacksInner = !chooses
    ? undefined
    : (bareTestSet ??
      (first?.type !== "permutation" && first?.inner === undefined ? first : undefined));

  // ---- The winner of each model ----
  const compared = comparisonOf(summary) ?? [];
  const searched = compared.filter((m) => m.status === "succeeded" && m.n_combinations > 1);
  const nameOf = (id: string) => {
    const data = nodes.find((n) => n.id === id)?.data;
    return data === undefined ? id : (data.label ?? t(`blocks.${data.blockId}.title`));
  };
  // From the result, not from the pills: those may have changed since the run.
  const outer = summary?.outer ?? [];
  const judged = outer.length > 0;
  const results = searched.map((m): CombinationResult => {
    const steps = m.upstream_steps.map((s) => nameOf(s.node_id));
    const names = searched.length > 1 ? [...steps, nameOf(m.node_id)] : steps;
    return {
      id: m.node_id,
      label: names.length === 0 ? null : names.join(" → "),
      lv: m.n_components,
      // Folds that chose the winner do not judge it.
      innerError: judged ? null : m.rmsecv,
      outerError: judged ? m.rmsecv : m.rmsep,
      winner: m.is_best,
    };
  });
  const [single] = compared.length === 1 ? searched : [];
  const agreement =
    single === undefined || !judged
      ? undefined
      : {
          chosen: outer.filter((o) => chose(o.chain, single.upstream_steps)).length,
          folds: outer.length,
        };
  // Which model of a "One of" won is not in the summary: such a group stays as it is.
  const usable = open.groups.filter(
    (groupId) =>
      !leavesOf(groupId, execGroups).some((id) =>
        nodes.some((n) => n.id === id && n.data.blockId.startsWith("model.")),
      ),
  );
  const onUse = (id: string) => {
    const winner = searched.find((m) => m.node_id === id);
    if (winner === undefined) return;
    applyCombination({ groups: usable, tried: open.tried }, winner.upstream_steps, blocks);
    changed();
  };

  return (
    <ValidationFoldMap
      map={map}
      plan={summary === undefined && tests.length > 0 ? planOf(tests) : undefined}
      job={job}
      waits={["fits", "values", "memory"].includes(limits?.wait_reason ?? "")}
      results={results}
      yUnit={summary?.y_unit ?? undefined}
      agreement={agreement}
      onUse={usable.length + open.tried.length === 0 ? undefined : onUse}
      testSetChooses={bareTestSet !== undefined}
      onAddInner={
        lacksInner === undefined
          ? undefined
          : () => {
              usePipeline.getState().setTests(nodeId, withInnerFolds(tests, lacksInner.id));
              changed();
            }
      }
    />
  );
}

function MoreSettings({
  viewKey,
  problem,
  reveal,
  children,
}: {
  viewKey?: string | undefined;
  problem: boolean;
  /** One of the settings in here was asked for; every new object asks again. */
  reveal: object | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [{ choice }, setViewState] = usePersistentViewState(viewKey, {
    choice: null as boolean | null,
  });
  useEffect(() => {
    if (reveal !== null) setViewState({ choice: true });
  }, [reveal, setViewState]);
  // A setting with an error is never left out of sight.
  const open = choice ?? (reveal !== null || problem);
  return (
    <div className="border-t pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setViewState({ choice: !open });
        }}
        className={cn(
          "text-muted-foreground hover:text-foreground flex h-8 w-full cursor-pointer items-center gap-1 rounded-md text-xs font-medium",
          FOCUS,
        )}
      >
        {open ? <ChevronDown aria-hidden size={16} /> : <ChevronRight aria-hidden size={16} />}
        {t("panel.more_settings", { defaultValue: "More settings" })}
      </button>
      <div id={id} hidden={!open} className={cn("mt-2 flex-col gap-3", open && "flex")}>
        {open && children}
      </div>
    </div>
  );
}

/** Says which of the two the right half shows: the settings as they are now, or the last run. */
function HalfTitle({ children }: { children: string }) {
  return <h3 className="text-foreground text-xs font-semibold">{children}</h3>;
}

/** In place of the live preview while it is in a window of its own. */
function PreviewElsewhere() {
  const { t } = useTranslation();
  return (
    <section aria-label={t("panel.preview.title")} className="flex min-w-0 flex-col gap-2">
      <HalfTitle>{t("panel.preview.title")}</HalfTitle>
      <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
        <p>{t("right_drawer.popped_out")}</p>
        <Button
          className="text-xs"
          onClick={() => {
            usePanel.setState({ previewNodeId: null });
            closePopOut("preview");
          }}
        >
          {t("right_drawer.bring_back")}
        </Button>
      </div>
    </section>
  );
}

function LivePreview({
  nodeId,
  sameSamples,
  state,
  connected,
  tuning,
  unset,
  render,
  full,
}: {
  nodeId: string;
  sameSamples: boolean;
  state: LivePreviewState;
  connected: boolean;
  /** Several values are tried here or upstream. */
  tuning: boolean;
  /** The name of a setting that must be chosen first. */
  unset: string | null;
  render: BlockPanelProps["renderPreview"];
  full: boolean;
}) {
  const { t } = useTranslation();
  const { preview, loading, staleDimmed, error } = state;
  if (state.fromRun) return <LastResult nodeId={nodeId} connected full={full} />;
  const message = !connected
    ? t("panel.preview.not_connected")
    : tuning
      ? t("panel.preview.tuning", {
          defaultValue: "Preview unavailable — multiple settings are being tuned.",
        })
      : unset !== null
        ? t("panel.preview.unset", { name: unset })
        : preview !== null || error !== null
          ? null
          : t(loading ? "panel.preview.loading" : "panel.preview.invalid");
  return (
    <section
      aria-label={t("panel.preview.title")}
      aria-busy={loading}
      data-sampled={state.sampled}
      className="flex min-w-0 flex-col gap-2"
    >
      {message === null ? (
        <HalfTitle>{t("panel.preview.title")}</HalfTitle>
      ) : (
        <p role={tuning ? "status" : undefined} className="text-muted-foreground text-xs">
          {message}
        </p>
      )}
      {error !== null && message === null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(error, t)}
        </p>
      )}
      {preview !== null && message === null && (
        <div
          data-testid="live-preview"
          data-stale={staleDimmed}
          className={cn(
            "min-w-0 transition-opacity duration-(--dur-2) ease-(--ease-out) motion-reduce:transition-none",
            staleDimmed && "opacity-40",
          )}
        >
          {render === undefined ? (
            <PreviewView preview={preview} sameSamples={sameSamples} />
          ) : (
            render(preview, state)
          )}
        </div>
      )}
    </section>
  );
}

/** What the last run gave, below `children`. */
function LastResult({
  nodeId,
  connected,
  full,
  numbers,
  children,
}: {
  nodeId: string;
  connected: boolean;
  full: boolean;
  /** Is given the part below `children`. */
  numbers?: Ref<HTMLDivElement>;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const stored = useRun((s) => s.nodes[nodeId]?.stored === true);
  if (!stored && !connected) {
    return <p className="text-muted-foreground text-xs">{t("panel.connect_result")}</p>;
  }
  return (
    <>
      {stored && <HalfTitle>{t("panel.last_result")}</HalfTitle>}
      {children}
      <PlotSelectionProvider nodeId={nodeId}>
        <div ref={numbers} className="min-w-0">
          <ResultViewer nodeId={nodeId} full={full} />
        </div>
      </PlotSelectionProvider>
    </>
  );
}
