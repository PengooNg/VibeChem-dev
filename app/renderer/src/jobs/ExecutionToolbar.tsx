// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ExecutionToolbar.tsx — icon-only execution toolbar (TASKS.md T4.09b;
// UI_GUIDE.md §0 C1/C8/C13/C14, §5, §8): Run, Run to selected, Run next block, Auto-run toggle,
// Export menu, Stop. Tooltips after 400 ms via Radix Tooltip (including disabled reasons).
import * as Tooltip from "@radix-ui/react-tooltip";
import { Download, Group, Play, SkipForward, Square, StepForward, Zap } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useShowTips } from "@/settings/appSettings";
import { groupable, groupSelection, selectedTargets, useCanvasView } from "@/state/canvasView";
import {
  cancelActiveRun,
  exportPipelineJson,
  exportProjectVcz,
  exportPython,
  exportReport,
  exportReportPdf,
  nextStaleNode,
  startRun,
  uiLanguage,
  useExecution,
} from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { Button } from "@/ui/Button";

interface TipButtonProps {
  tip: string;
  children: ReactNode;
}

function Tipped({ tip, children }: TipButtonProps) {
  // The tip explains the button (shortcut or disabled reason); it stays shut with the tips off.
  // `key`: the root flips between uncontrolled and controlled, which Radix only accepts on a remount.
  const tips = useShowTips((s) => s.showStudentTips);
  return (
    <Tooltip.Root key={String(tips)} {...(tips ? {} : { open: false })}>
      <Tooltip.Trigger asChild>
        {/* Wrapper span ensures hover still opens the tooltip when the inner button is disabled. */}
        <span className="inline-flex">{children}</span>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          sideOffset={6}
          className="bg-surface text-foreground border-border z-(--z-tooltip) rounded-md border px-2 py-1 text-xs shadow-float"
        >
          {tip}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function ExecutionToolbar() {
  const { t } = useTranslation();
  const project = useProject((s) => s.project);
  const checked = useProject((s) => s.checked);
  const nodes = usePipeline((s) => s.nodes);
  const edges = usePipeline((s) => s.edges);
  const groups = usePipeline((s) => s.groups);
  const frames = usePipeline((s) => s.frames);
  const region = useCanvasView((s) => s.region);
  const nodeStates = useRun((s) => s.nodes);
  const autoRun = useExecution((s) => s.autoRun);
  const manualRunId = useExecution((s) => s.manualRunId);
  const toggleAutoRun = useExecution((s) => s.toggleAutoRun);

  const [exportOpen, setExportOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (event: MouseEvent) => {
      if (exportRef.current !== null && !exportRef.current.contains(event.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExportOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [exportOpen]);

  const hasRealPipeline = project !== null && nodes.length > 0;
  const selectedIds = [...selectedTargets(nodes, groups, frames, region)];
  const singleSelectedId = selectedIds.length === 1 ? (selectedIds[0] ?? null) : null;
  const reportNodeId =
    singleSelectedId !== null && nodeStates[singleSelectedId]?.state === "done"
      ? singleSelectedId
      : null;
  const canGroup = groupable({ nodes, groups }).length >= 2;
  const nextId = hasRealPipeline
    ? nextStaleNode(nodes, edges, checked?.staleNodes ?? [], nodeStates)
    : null;
  const runDisabled = !hasRealPipeline || manualRunId !== null;
  const runSelectedDisabled = !hasRealPipeline || selectedIds.length === 0 || manualRunId !== null;
  const runNextDisabled = !hasRealPipeline || nextId === null || manualRunId !== null;
  const stopDisabled = manualRunId === null;

  const autoRunLabel = autoRun ? t("toolbar.auto_run_on") : t("toolbar.auto_run_off");

  return (
    <Tooltip.Provider delayDuration={400} skipDelayDuration={150}>
      <div role="toolbar" aria-label={t("toolbar.label")} className="flex items-center gap-1">
        <Tipped tip={hasRealPipeline ? t("toolbar.tip.run") : t("toolbar.tip.run_disabled")}>
          <Button
            variant="primary"
            aria-label={t("toolbar.run")}
            disabled={runDisabled}
            onClick={() => {
              void startRun({ targets: [], lane: "manual" });
            }}
            className="size-8 justify-center px-0"
          >
            <Play aria-hidden size={16} strokeWidth={1.75} className="translate-x-px" />
          </Button>
        </Tipped>

        <Tipped
          tip={
            selectedIds.length === 0
              ? t("toolbar.tip.run_selected_disabled")
              : t("toolbar.tip.run_selected")
          }
        >
          <Button
            aria-label={t("toolbar.run_selected")}
            disabled={runSelectedDisabled}
            onClick={() => {
              if (selectedIds.length > 0) void startRun({ targets: selectedIds, lane: "manual" });
            }}
            className="size-8 justify-center px-0"
          >
            <StepForward aria-hidden size={16} strokeWidth={1.75} />
          </Button>
        </Tipped>

        <Tipped
          tip={nextId === null ? t("toolbar.tip.run_next_disabled") : t("toolbar.tip.run_next")}
        >
          <Button
            aria-label={t("toolbar.run_next")}
            disabled={runNextDisabled}
            onClick={() => {
              if (nextId !== null) void startRun({ targets: [nextId], lane: "manual" });
            }}
            className="size-8 justify-center px-0"
          >
            <SkipForward aria-hidden size={16} strokeWidth={1.75} className="translate-x-px" />
          </Button>
        </Tipped>

        <Tipped tip={autoRunLabel}>
          <Button
            aria-label={autoRunLabel}
            aria-pressed={autoRun}
            onClick={toggleAutoRun}
            className={`size-8 justify-center px-0 ${
              autoRun ? "border-primary bg-surface-2 text-foreground" : "text-muted-foreground"
            }`}
          >
            <Zap aria-hidden size={16} strokeWidth={1.75} />
          </Button>
        </Tipped>

        <span aria-hidden className="bg-border mx-1 h-5 w-px" />

        <Tipped tip={canGroup ? t("toolbar.tip.group") : t("toolbar.tip.group_disabled")}>
          <Button
            aria-label={t("toolbar.group")}
            disabled={!canGroup}
            onClick={() => {
              groupSelection((n) => t("region.default_group", { n }));
            }}
            className="size-8 justify-center px-0"
          >
            <Group aria-hidden size={16} strokeWidth={1.75} />
          </Button>
        </Tipped>

        <div ref={exportRef} className="relative">
          <Tipped tip={t("toolbar.tip.export")}>
            <Button
              aria-label={t("toolbar.export")}
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              disabled={project === null}
              onClick={() => {
                setExportOpen((open) => !open);
              }}
              className="size-8 justify-center px-0"
            >
              <Download aria-hidden size={16} strokeWidth={1.75} />
            </Button>
          </Tipped>
          {exportOpen && (
            <div
              role="menu"
              aria-label={t("toolbar.export")}
              className="bg-surface border-border z-(--z-popover) absolute right-0 mt-1 w-56 rounded-md border p-1 shadow-float"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  exportPipelineJson();
                  setExportOpen(false);
                }}
                className="text-foreground hover:bg-surface-2 focus-visible:outline-focus flex min-h-8 w-full cursor-default items-center rounded-sm px-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                {t("toolbar.export_pipeline")}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  void exportProjectVcz(t("toolbar.export_project_title"));
                  setExportOpen(false);
                }}
                className="text-foreground hover:bg-surface-2 focus-visible:outline-focus flex min-h-8 w-full cursor-default items-center rounded-sm px-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                {t("toolbar.export_project")}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={!hasRealPipeline}
                onClick={() => {
                  void exportPython(t("toolbar.export_python_title"));
                  setExportOpen(false);
                }}
                className="text-foreground hover:bg-surface-2 focus-visible:outline-focus flex min-h-8 w-full cursor-default flex-col items-start justify-center rounded-sm px-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-2 disabled:text-muted-foreground disabled:hover:bg-transparent"
              >
                <span>{t("toolbar.export_python")}</span>
                {!hasRealPipeline && (
                  <span className="text-muted-foreground text-[0.6875rem] leading-tight">
                    {t("execution.refuse.empty_pipeline")}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={reportNodeId === null}
                onClick={() => {
                  if (reportNodeId === null) return;
                  void exportReport(
                    t("toolbar.export_report_html_title"),
                    uiLanguage(),
                    reportNodeId,
                  );
                  setExportOpen(false);
                }}
                className="text-foreground hover:bg-surface-2 focus-visible:outline-focus flex min-h-8 w-full cursor-default flex-col items-start justify-center rounded-sm px-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-2 disabled:text-muted-foreground disabled:hover:bg-transparent"
              >
                <span>{t("toolbar.export_report_html")}</span>
                {reportNodeId === null && (
                  <span className="text-muted-foreground text-[0.6875rem] leading-tight">
                    {t("toolbar.report_disabled")}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={reportNodeId === null}
                onClick={() => {
                  if (reportNodeId === null) return;
                  void exportReportPdf(
                    t("toolbar.export_report_pdf_title"),
                    uiLanguage(),
                    reportNodeId,
                  );
                  setExportOpen(false);
                }}
                className="text-foreground hover:bg-surface-2 focus-visible:outline-focus flex min-h-8 w-full cursor-default flex-col items-start justify-center rounded-sm px-2 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-2 disabled:text-muted-foreground disabled:hover:bg-transparent"
              >
                <span>{t("toolbar.export_report_pdf")}</span>
                {reportNodeId === null && (
                  <span className="text-muted-foreground text-[0.6875rem] leading-tight">
                    {t("toolbar.report_disabled")}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        <span aria-hidden className="bg-border mx-2 h-5 w-px" />

        <Tipped tip={stopDisabled ? t("toolbar.tip.stop_disabled") : t("toolbar.tip.stop")}>
          <Button
            aria-label={t("toolbar.stop")}
            disabled={stopDisabled}
            onClick={() => {
              void cancelActiveRun();
            }}
            className="size-8 justify-center px-0"
          >
            <Square aria-hidden size={16} strokeWidth={1.75} />
          </Button>
        </Tipped>
      </div>
    </Tooltip.Provider>
  );
}
