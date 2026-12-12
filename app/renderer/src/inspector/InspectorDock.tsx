// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/InspectorDock.tsx — resizable right dock (UI_GUIDE.md §5, 280–560 px;
// docked beside the canvas, never over it: R106 (4)) hosting the Inspector tab: block header,
// auto-generated parameter form, and output preview.
import { ArrowUpRight, PanelRightClose, PanelRightOpen } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText, nodeErrorText } from "@/api/errorText";
import { Glyph } from "@/canvas/glyphs/Glyph";
import { hasLearnContent } from "@/learn/registry";
import { useLearn } from "@/learn/state";
import { EXPORTABLE_MODEL_BLOCKS } from "@/predict/predictData";
import { SaveModelButton } from "@/predict/SaveModelButton";
import { useCanvasView } from "@/state/canvasView";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { markStale, useRun } from "@/state/run";

import { OutputPreview } from "./OutputPreview";
import { ParamForm } from "./ParamForm";
import { NoteField, RegionPanel } from "./RegionPanel";
import { downstreamNodeIds, type Issue } from "./schema";
import { useBlockDetail } from "./useBlockDetail";

const LearnPanel = lazy(() => import("@/learn/LearnPanel"));

const EMPTY_ISSUES: readonly Issue[] = [];

const MIN_WIDTH = 280;
const MAX_WIDTH = 560;
const DEFAULT_WIDTH = 320;
const WIDTH_KEY = "vibechem.dock.width";

function clampWidth(value: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(value)));
}

function loadWidth(): number {
  try {
    const raw = window.localStorage.getItem(WIDTH_KEY);
    if (raw === null) return DEFAULT_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampWidth(parsed) : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

export interface InspectorDockProps {
  /** Incremented when the user double-clicks a block on the canvas to focus its first field. */
  focusSignal?: number;
}

export function InspectorDock({ focusSignal = 0 }: InspectorDockProps) {
  const { t } = useTranslation();
  const [width, setWidth] = useState<number>(loadWidth);
  const [override, setOverride] = useState<{ key: string; open: boolean } | null>(null);
  const nodes = usePipeline((s) => s.nodes);
  const edges = usePipeline((s) => s.edges);
  const groups = usePipeline((s) => s.groups);
  const region = useCanvasView((s) => s.region);
  const setParam = usePipeline((s) => s.setParam);
  const resetParam = usePipeline((s) => s.resetParam);
  const setNote = usePipeline((s) => s.setNote);
  const togglePromoted = usePipeline((s) => s.togglePromoted);
  const issues = useProject((s) => s.checked?.issues ?? EMPTY_ISSUES);
  const dockTab = useLearn((s) => s.tab);
  const learnBlockId = useLearn((s) => s.blockId);
  const learnOpenSignal = useLearn((s) => s.openSignal);
  const setDockTab = useLearn((s) => s.setTab);
  const openLearn = useLearn((s) => s.openLearn);

  useEffect(() => {
    try {
      window.localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      // storage unavailable in private contexts; ignore
    }
  }, [width]);

  const selected = nodes.filter((n) => n.selected === true);
  const node = selected.length === 1 ? selected[0] : undefined;
  const triggerKey = `${selected.map((n) => n.id).join(",")}|${region?.id ?? ""}|${String(focusSignal)}|${String(learnOpenSignal)}`;
  const open =
    override !== null && override.key === triggerKey
      ? override.open
      : selected.length === 1 || region !== null || focusSignal > 0 || learnOpenSignal > 0;
  const detail = useBlockDetail(
    open && dockTab === "inspector" ? (node?.data.blockId ?? null) : null,
  );
  const failed = useRun((s) => (node === undefined ? undefined : s.nodes[node.id]));
  const owner = groups.find((g) => node !== undefined && g.node_ids.includes(node.id));
  const activeLearnBlock = learnBlockId ?? node?.data.blockId ?? null;

  const startResize = (startX: number) => {
    const origin = width;
    const onMove = (event: PointerEvent) => {
      setWidth(clampWidth(origin + (startX - event.clientX)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  if (!open) {
    return (
      <aside
        aria-label={t("inspector.title")}
        className="bg-surface relative z-(--z-panel) flex h-full w-9 shrink-0 flex-col items-center border-l py-1"
      >
        <button
          type="button"
          aria-label={t("inspector.open")}
          title={t("inspector.open")}
          onClick={() => {
            setOverride({ key: triggerKey, open: true });
          }}
          className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <PanelRightOpen aria-hidden size={16} />
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label={t("inspector.title")}
      style={{ width }}
      className="bg-surface relative z-(--z-panel) flex h-full shrink-0 flex-col border-l"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("inspector.resize")}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        onPointerDown={(event) => {
          event.preventDefault();
          startResize(event.clientX);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") setWidth((w) => clampWidth(w + 16));
          else if (event.key === "ArrowRight") setWidth((w) => clampWidth(w - 16));
        }}
        className="hover:bg-focus/30 focus-visible:outline-focus absolute inset-y-0 -left-1 w-2 cursor-ew-resize focus-visible:outline-2 focus-visible:outline-offset-0"
      />

      <div className="flex h-10 shrink-0 items-center justify-between border-b px-2">
        <div
          role="tablist"
          aria-label={t("inspector.title")}
          className="flex h-full items-center gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={dockTab === "inspector"}
            onClick={() => {
              setDockTab("inspector");
            }}
            className={`focus-visible:outline-focus -mb-px inline-flex h-full cursor-default items-center border-b-2 px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${
              dockTab === "inspector"
                ? "text-foreground border-primary"
                : "text-muted-foreground hover:text-foreground border-transparent"
            }`}
          >
            {t("inspector.title")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={dockTab === "learn"}
            onClick={() => {
              setDockTab("learn");
            }}
            className={`focus-visible:outline-focus -mb-px inline-flex h-full cursor-default items-center border-b-2 px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${
              dockTab === "learn"
                ? "text-foreground border-primary"
                : "text-muted-foreground hover:text-foreground border-transparent"
            }`}
          >
            {t("inspector.learn_tab")}
          </button>
        </div>
        <button
          type="button"
          aria-label={t("inspector.close")}
          title={t("inspector.close")}
          onClick={() => {
            setOverride({ key: triggerKey, open: false });
          }}
          className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <PanelRightClose aria-hidden size={16} />
        </button>
      </div>

      <div role="tabpanel" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">
        {dockTab === "learn" ? (
          <Suspense
            fallback={<p className="text-muted-foreground text-xs">{t("library.loading")}</p>}
          >
            <LearnPanel
              blockId={activeLearnBlock}
              onSelectBlock={(id) => {
                openLearn(id);
              }}
            />
          </Suspense>
        ) : selected.length === 0 && region !== null ? (
          <RegionPanel region={region} />
        ) : selected.length === 0 ? (
          <p className="text-muted-foreground text-xs">{t("inspector.empty")}</p>
        ) : selected.length > 1 || node === undefined ? (
          <p className="text-muted-foreground text-xs">
            {t("inspector.multi", { count: selected.length })}
          </p>
        ) : detail.isLoading ? (
          <p className="text-muted-foreground text-xs">{t("inspector.loading")}</p>
        ) : detail.error !== null ? (
          <p role="alert" className="text-state-error text-xs">
            {errorText(detail.error, t)}
          </p>
        ) : detail.data !== undefined ? (
          (() => {
            const resultsFirst = detail.data.outputs.some((o) => o.port_type === "Results");
            return (
              <>
                <header className="flex items-center gap-2 border-b pb-2">
                  <Glyph name={detail.data.block_id} size={20} />
                  <div className="min-w-0 flex-1">
                    <h2 className="text-foreground truncate text-sm font-semibold">
                      {t(detail.data.title_key, { defaultValue: detail.data.block_id })}
                    </h2>
                  </div>
                  {hasLearnContent(detail.data.block_id) && (
                    <button
                      type="button"
                      onClick={() => {
                        openLearn(detail.data.block_id);
                      }}
                      className="text-primary hover:bg-surface-2 focus-visible:outline-focus inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-xs font-medium active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      <span>{t("inspector.learn_more")}</span>
                      <ArrowUpRight aria-hidden size={13} />
                    </button>
                  )}
                </header>

                {failed?.state === "error" && (
                  <section
                    role="alert"
                    aria-label={t("run_error.title")}
                    className="border-state-error text-state-error rounded-md border px-2 py-1.5 text-xs leading-relaxed"
                  >
                    {nodeErrorText(failed.error, t)}
                  </section>
                )}

                {EXPORTABLE_MODEL_BLOCKS.has(detail.data.block_id) && (
                  <SaveModelButton
                    key={node.id}
                    nodeId={node.id}
                    suggestedName={
                      node.data.label ??
                      t(detail.data.title_key, { defaultValue: detail.data.block_id })
                    }
                  />
                )}

                {resultsFirst && <OutputPreview nodeId={node.id} position="top" />}

                <ParamForm
                  nodeId={node.id}
                  detail={detail.data}
                  storedParams={node.data.params}
                  issues={issues}
                  focusSignal={focusSignal}
                  promote={
                    owner === undefined
                      ? undefined
                      : {
                          isPromoted: (paramId) =>
                            (owner.promoted_params ?? []).some(
                              (p) => p.node_id === node.id && p.param === paramId,
                            ),
                          toggle: (paramId) => {
                            togglePromoted(owner.group_id, node.id, paramId);
                          },
                        }
                  }
                  onChange={(paramId, next) => {
                    setParam(node.id, paramId, next);
                    markStale(downstreamNodeIds(node.id, edges));
                  }}
                  onReset={(paramId) => {
                    resetParam(node.id, paramId);
                    markStale(downstreamNodeIds(node.id, edges));
                  }}
                />

                <NoteField
                  label={t("inspector.note")}
                  value={node.data.notes ?? ""}
                  onChange={(text) => {
                    setNote(node.id, text);
                  }}
                />

                {!resultsFirst && <OutputPreview nodeId={node.id} />}
              </>
            );
          })()
        ) : null}
      </div>
    </aside>
  );
}
