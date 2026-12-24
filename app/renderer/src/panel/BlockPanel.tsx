// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/BlockPanel.tsx — the bottom-centre Block panel (plan_phase7.md §8,
// UI_GUIDE.md §5): the settings of one block on the left, what they do to the data on the right.
//
// The panel is not modal and never blocks the canvas (C11). It fills a positioned parent.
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
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText, nodeErrorText } from "@/api/errorText";
import { Glyph } from "@/canvas/glyphs/Glyph";
import { GLYPHS } from "@/canvas/glyphs/glyphs";
import { ignoredKey } from "@/canvas/shortcuts";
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
import { EXPORTABLE_MODEL_BLOCKS } from "@/predict/predictData";
import { SaveModelButton } from "@/predict/SaveModelButton";
import { type PipelineNode, usePipeline } from "@/state/pipeline";
import { flush, useProject } from "@/state/project";
import { markStale, useRun } from "@/state/run";
import { cn } from "@/ui/utils";
import { ResultViewer } from "@/viewers/ResultViewer";

import { CuratedField, type SpectrumGuide } from "./CuratedControls";
import { usePanel } from "./panelState";
import { columnsFor, controlOf, paramLabel, splitParams, takesSeveralColumns } from "./paramUi";
import { PreviewView } from "./PreviewView";
import { extentOf } from "./spectraPath";
import {
  hasLivePreview,
  keepsSamples,
  type LivePreviewResponse,
  type LivePreviewState,
  useLivePreview,
} from "./useLivePreview";
import { usePanelInput } from "./usePanelInput";

/** What a model or validation block will compute (DATA_MODEL.md §9.3). */
export interface JobSize {
  fits: number;
  values: number;
}

export interface BlockPanelProps {
  /** Opens the Docs tab at a block. */
  onOpenDocs: (blockId: string) => void;
  /** Moves the panel to its own window; without it there is no such button. */
  onPopOut?: (nodeId: string) => void;
  /** Draws the live preview in place of the panel's own small charts. */
  renderPreview?: (preview: LivePreviewResponse, state: LivePreviewState) => ReactNode;
  /** The checked job size of the block, when it is known. */
  jobSize?: JobSize | null;
  /** The panel is the content of its own window: it fills it, and the window's frame closes it. */
  windowed?: boolean;
  /** Makes the engine know the pipeline before a preview; by default this window saves it. */
  prepare?: () => Promise<void>;
}

const NO_ISSUES: readonly Issue[] = [];
const FOCUS =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2 outline-none";

export function BlockPanel(props: BlockPanelProps) {
  const open = usePanel((s) => s.open && !s.poppedOut);
  const nodeId = usePanel((s) => s.nodeId);
  const node = usePipeline((s) => s.nodes.find((n) => n.id === nodeId));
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
        "text-muted-foreground hover:text-foreground hover:bg-surface-2 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md",
        FOCUS,
      )}
    >
      <Icon aria-hidden size={16} />
    </button>
  );
}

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
  const { blockId } = node.data;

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

  return (
    <section
      ref={root}
      role={windowed ? undefined : "dialog"}
      aria-modal={windowed ? undefined : false}
      aria-labelledby={titleId}
      tabIndex={-1}
      data-expanded={expanded}
      // `bottom-14`: clear of the canvas controls at the bottom left.
      // `nokey`: React Flow must not delete the selected block on Backspace pressed in here.
      className={cn(
        "nokey bg-surface pointer-events-auto flex flex-col overflow-hidden outline-none",
        windowed
          ? "h-full"
          : "shadow-float absolute inset-x-0 bottom-14 z-(--z-panel) mx-auto rounded-lg border",
        !windowed &&
          (expanded
            ? "h-[calc(100%-4.25rem)] w-[min(100%-1.5rem,96rem)]"
            : "max-h-[min(68%,32rem)] w-[min(100%-1.5rem,60rem)]"),
      )}
    >
      <header className="flex shrink-0 items-center gap-1 border-b py-1 pr-1 pl-3">
        <span
          className="mr-1 inline-flex"
          style={{ color: `var(--block-${GLYPHS[blockId]?.cls ?? "data"})` }}
        >
          <Glyph name={blockId} size={20} />
        </span>
        <h2 id={titleId} className="text-foreground min-w-0 flex-1 truncate text-sm font-semibold">
          {node.data.label ?? t(`blocks.${blockId}.title`, { defaultValue: blockId })}
        </h2>
        <HeaderButton
          label={t("panel.docs", { defaultValue: "Open the docs of this block" })}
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
      <Loader key={node.id} node={node} windowed={windowed} {...body} />
    </section>
  );
}

type BodyProps = Pick<BlockPanelProps, "renderPreview" | "jobSize" | "windowed" | "prepare"> & {
  node: PipelineNode;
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
  return { axis, signal, unit: preview?.axis_unit ?? "index" };
}

function Body({
  node,
  detail,
  renderPreview,
  jobSize = null,
  windowed = false,
  prepare = flush,
}: BodyProps & { detail: BlockDetail }) {
  const { t } = useTranslation();
  const { id: nodeId } = node;
  const blockId = detail.block_id;
  const expanded = usePanel((s) => s.expanded);
  const live = hasLivePreview(blockId);
  const projectId = useProject((s) => s.project?.project_id ?? null);
  const issues = useProject((s) => s.checked?.issues ?? NO_ISSUES);
  const listedStale = useProject((s) => s.checked?.staleNodes.includes(nodeId) === true);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id ?? null);
  const { connected, inputKey, datasets, yColumns, metadataColumns } = usePanelInput(nodeId);

  const { params } = detail;
  const values = resolvedValues(params, node.data.params);
  /** The value a slider or range edge passes through; it is saved only when it is let go. */
  const [draft, setDraft] = useState<{ paramId: string; value: unknown } | null>(null);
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

  const state = useLivePreview({
    open: connected || detail.inputs.length === 0,
    projectId,
    pipelineId,
    nodeId,
    blockId,
    params: shown,
    dragging: draft !== null,
    inputKey,
    valid: params.every((p) => validateParam(p, shown[p.param_id], shown) === null),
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
  const [first] = datasets;
  const spectrum =
    guide ??
    (first === undefined || !connected
      ? null
      : { axis: [first.axis.min, first.axis.max], signal: [], unit: first.axis.unit });

  // Its parameters can be shown on the group itself (T4.13b).
  const group = usePipeline((s) => s.groups.find((g) => g.node_ids.includes(nodeId)));
  const failed = useRun((s) => s.nodes[nodeId]);

  const field = (param: ParamSpec) => {
    const own = control(param);
    if (group === undefined || windowed) return own;
    const pinned = (group.promoted_params ?? []).some(
      (p) => p.node_id === nodeId && p.param === param.param_id,
    );
    return (
      <div key={param.param_id} className="flex items-start gap-1">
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
    );
  };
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
    return controlOf(param) === null ? (
      <ParamField
        key={param.param_id}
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
        param={param}
        value={shown[param.param_id]}
        allValues={shown}
        engineErrors={errors}
        engineWarnings={warnings}
        spectrum={spectrum}
        columns={
          takesSeveralColumns(param)
            ? values["target"] === "metadata"
              ? metadataColumns
              : yColumns
            : columnsFor(param, values, datasets)
        }
        hasReplicates={datasets.some((d) => d.has_groups)}
        onPreview={(value) => {
          // Only a setting the block marks (§5.1 `preview`) asks for previews on the way.
          if (param.preview === true) setDraft({ paramId: param.param_id, value });
        }}
        onCommit={onCommit}
        onReset={onReset}
      />
    );
  };
  const { main, more } = splitParams(params.filter((p) => isVisible(p, values, params)));
  const moreHasProblem = more.some(
    (p) =>
      issuesForField(issues, nodeId, p.param_id).errors.length > 0 ||
      validateParam(p, values[p.param_id], values) !== null,
  );

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="grid min-h-full @lg:h-full @lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section
          aria-label={t("panel.settings", { defaultValue: "Settings" })}
          className="flex min-w-0 flex-col gap-3 p-3 @lg:overflow-y-auto"
        >
          {params.length === 0 && (
            <p className="text-muted-foreground text-xs">{t("inspector.no_params")}</p>
          )}
          {main.map(field)}
          <MoreSettings problem={moreHasProblem}>
            {more.map(field)}
            <NoteField
              label={t("inspector.note")}
              value={node.data.notes ?? ""}
              onChange={(text) => {
                usePipeline.getState().setNote(nodeId, text);
              }}
            />
          </MoreSettings>
        </section>
        <div
          className={cn(
            "flex min-w-0 flex-col gap-3 border-t p-3 @lg:overflow-y-auto @lg:border-t-0 @lg:border-l",
            // At its small size the panel shows a whole plot without scrolling.
            !windowed && !expanded && "[--plot-max-h:clamp(5rem,14vh,12rem)]",
          )}
        >
          {failed?.state === "error" && (
            <p
              role="alert"
              className="border-state-error text-state-error rounded-md border px-2 py-1.5 text-xs leading-relaxed"
            >
              {nodeErrorText(failed.error, t)}
            </p>
          )}
          {!windowed && EXPORTABLE_MODEL_BLOCKS.has(blockId) && (
            <SaveModelButton
              nodeId={nodeId}
              suggestedName={node.data.label ?? t(detail.title_key, { defaultValue: blockId })}
            />
          )}
          {live ? (
            <LivePreview
              nodeId={nodeId}
              sameSamples={keepsSamples(blockId)}
              state={state}
              connected={connected}
              render={renderPreview}
            />
          ) : (
            <LastResult nodeId={nodeId} jobSize={jobSize} detail={detail} />
          )}
        </div>
      </div>
    </div>
  );
}

function MoreSettings({ problem, children }: { problem: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  const id = useId();
  const [choice, setChoice] = useState<boolean | null>(null);
  // A setting with an error is never left out of sight.
  const open = choice ?? problem;
  return (
    <div className="border-t pt-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setChoice(!open);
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

function LivePreview({
  nodeId,
  sameSamples,
  state,
  connected,
  render,
}: {
  nodeId: string;
  sameSamples: boolean;
  state: LivePreviewState;
  connected: boolean;
  render: BlockPanelProps["renderPreview"];
}) {
  const { t } = useTranslation();
  const { preview, loading, staleDimmed, error } = state;
  if (state.fromRun) return <ResultViewer nodeId={nodeId} />;
  return (
    <section
      aria-label={t("panel.preview.title", { defaultValue: "Live preview" })}
      aria-busy={loading}
      className="flex min-w-0 flex-col gap-2"
    >
      <div className="flex min-h-5 items-center justify-between gap-2">
        <h3 className="text-foreground text-xs font-semibold">
          {t("panel.preview.title", { defaultValue: "Live preview" })}
        </h3>
        {preview !== null && (
          <span className="text-muted-foreground flex gap-2 text-xs tabular-nums">
            {state.sampled && (
              <span>{t("panel.preview.sampled", { defaultValue: "Some spectra only" })}</span>
            )}
            <span data-testid="preview-elapsed" className="min-w-[7ch] text-right">
              {t("panel.preview.elapsed", {
                ms: Math.round(preview.elapsed_ms),
                defaultValue: "{{ms, number}} ms",
              })}
            </span>
          </span>
        )}
      </div>
      {error !== null && (
        <p role="alert" className="text-state-error text-xs">
          {errorText(error, t)}
        </p>
      )}
      {preview !== null ? (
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
      ) : (
        error === null && (
          <p className="text-muted-foreground text-xs">
            {!connected
              ? t("panel.preview.not_connected", {
                  defaultValue: "Connect data to this block to see a preview.",
                })
              : loading
                ? t("panel.preview.loading", { defaultValue: "Calculating the preview…" })
                : t("panel.preview.invalid", {
                    defaultValue: "Correct the marked setting to see a preview.",
                  })}
          </p>
        )
      )}
    </section>
  );
}

/** Blocks without a live preview: what the last run gave, and how big the next one is. */
function LastResult({
  nodeId,
  detail,
  jobSize,
}: {
  nodeId: string;
  detail: BlockDetail;
  jobSize: JobSize | null;
}) {
  const { t } = useTranslation();
  const heavy = /^(model|validate)\./.test(detail.block_id);
  return (
    <>
      <ResultViewer nodeId={nodeId} />
      {heavy && (
        <p className="text-muted-foreground text-xs">
          {t("panel.no_live", {
            defaultValue: "Models and validation have no live preview. Run the block to update it.",
          })}
        </p>
      )}
      {jobSize !== null && (
        <dl
          aria-label={t("panel.job.title", { defaultValue: "Job size" })}
          className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs"
        >
          <dt className="text-muted-foreground">
            {t("panel.job.fits", { defaultValue: "Model fits" })}
          </dt>
          <dd className="text-right font-mono tabular-nums">
            {t("panel.job.number", { n: jobSize.fits, defaultValue: "{{n, number}}" })}
          </dd>
          <dt className="text-muted-foreground">
            {t("panel.job.values", { defaultValue: "Values to compute" })}
          </dt>
          <dd className="text-right font-mono tabular-nums">
            {t("panel.job.number", { n: jobSize.values, defaultValue: "{{n, number}}" })}
          </dd>
        </dl>
      )}
    </>
  );
}
