// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/guided/GuidedView.tsx — Guided mode (TASKS.md T6.16, PRD F-06): the same
// pipeline as a vertical stepper with run states, engine issues and context warnings
// (UI_GUIDE.md §5, §9). View only: picking a step selects its block — the Inspector dock on the
// right edits its parameters — and the mode itself never reaches save or undo.
import { CircleAlert, TriangleAlert } from "lucide-react";
import { useId, useRef, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import type { Schemas } from "@/api/client";
import type { RunState } from "@/canvas/BlockWidget";
import { Glyph } from "@/canvas/glyphs/Glyph";
import { ignoredKey } from "@/canvas/shortcuts";
import { useBlocks } from "@/library/useBlocks";
import { guidedOrder, replicateWarnings } from "@/state/guided";
import { usePipeline, type PipelineNode } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { cn } from "@/ui/utils";

import { useGroupedDatasets } from "./useGroupedDatasets";

const NO_ISSUES: readonly Schemas["Issue"][] = [];

/** Run state as a dot; the text beside it carries the meaning (UI_GUIDE.md §9). */
const STATE_DOT: Readonly<Record<RunState, string>> = {
  idle: "bg-muted-foreground",
  queued: "bg-muted-foreground",
  stale: "bg-state-warning",
  running: "bg-focus motion-safe:animate-pulse",
  done: "bg-state-done",
  error: "bg-state-error",
};

/** Select exactly this block; the same change a canvas click makes (`state/canvasView.ts`). */
function selectStep(id: string): void {
  const { nodes, onNodesChange } = usePipeline.getState();
  onNodesChange(nodes.map((n) => ({ type: "select", id: n.id, selected: n.id === id })));
}

interface StepRowProps {
  node: PipelineNode;
  index: number;
  total: number;
  title: string;
  selected: boolean;
  issues: readonly Schemas["Issue"][];
  /** The replicate warning above names this step: it is not "problem free". */
  flagged: boolean;
  /** Draw the connector line on to the next step. */
  hasNext: boolean;
}

function StepRow({ node, index, total, title, selected, issues, flagged, hasNext }: StepRowProps) {
  const { t } = useTranslation();
  const state = useRun((s) => s.nodes[node.id]?.state ?? "idle");
  return (
    <li className="relative">
      {/* 1 px connector between this step and the next; behind the number badge, on the row. */}
      {hasNext && (
        <span aria-hidden className="bg-border absolute top-6 -bottom-2.5 left-[1.375rem] w-px" />
      )}
      <button
        type="button"
        data-step-button
        aria-current={selected ? "step" : undefined}
        onClick={() => {
          selectStep(node.id);
        }}
        className={cn(
          "flex w-full cursor-default items-start gap-2 rounded-md border-2 p-2 text-left",
          "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2",
          selected
            ? "border-primary bg-surface-2 ring-focus ring-2"
            : "border-transparent hover:bg-surface-2",
        )}
      >
        <span className="bg-surface text-muted-foreground relative inline-flex size-6 min-w-[2ch] shrink-0 items-center justify-center rounded-full border px-1 text-xs tabular-nums">
          {index + 1}
        </span>
        <Glyph
          name={node.data.blockId}
          size={20}
          className="text-muted-foreground mt-0.5 shrink-0"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-medium break-words">{title}</span>
          <span className="text-muted-foreground text-xs tabular-nums">
            {t("guided.step", { n: index + 1, total })}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 pt-0.5 text-xs whitespace-nowrap">
          <span aria-hidden className={cn("size-2 rounded-full", STATE_DOT[state])} />
          {t(`state.${state}`)}
        </span>
      </button>
      {selected && (
        <p className="text-muted-foreground px-2 pt-1 text-xs">{t("guided.select_hint")}</p>
      )}
      {issues.map((issue, position) => (
        <p
          key={`${issue.code}:${issue.port_id ?? ""}:${String(position)}`}
          role={issue.severity === "error" ? "alert" : undefined}
          className={cn(
            "flex items-start gap-1.5 px-2 pt-1 text-xs break-words",
            issue.severity === "error" ? "text-state-error" : "text-state-warning",
          )}
        >
          {issue.severity === "error" ? (
            <CircleAlert aria-hidden size={14} className="mt-0.5 shrink-0" />
          ) : (
            <TriangleAlert aria-hidden size={14} className="mt-0.5 shrink-0" />
          )}
          <span className="min-w-0">
            {t(issue.message_key, { ...issue.params, defaultValue: issue.code })}
          </span>
        </p>
      ))}
      {selected && issues.length === 0 && !flagged && (
        <p className="text-muted-foreground px-2 pt-1 text-xs">{t("guided.no_issues")}</p>
      )}
    </li>
  );
}

/** The pipeline as a vertical stepper (PRD F-06); fills its parent and scrolls. */
export function GuidedView() {
  const { t } = useTranslation();
  const headingId = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const nodes = usePipeline((s) => s.nodes);
  const edges = usePipeline((s) => s.edges);
  const issues = useProject((s) => s.checked?.issues ?? NO_ISSUES);
  const blocks = useBlocks().data;
  const grouped = useGroupedDatasets();

  const steps = guidedOrder(nodes, edges);
  const warnings = replicateWarnings(nodes, edges, grouped);
  const selectedId = nodes.find((n) => n.selected === true)?.id ?? null;
  const titleOf = (node: PipelineNode): string => {
    if (node.data.label != null) return node.data.label;
    const summary = blocks?.find((b) => b.block_id === node.data.blockId);
    return summary === undefined
      ? node.data.blockId
      : t(summary.title_key, { defaultValue: node.data.blockId });
  };

  /** C12: arrows walk the step buttons; moving focus never changes the selection. */
  const moveFocus = (event: KeyboardEvent<HTMLOListElement>) => {
    if (ignoredKey(event.nativeEvent)) return;
    const key = event.key;
    if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
    const list = listRef.current;
    if (list === null) return;
    const buttons = Array.from(
      list.querySelectorAll<HTMLButtonElement>("button[data-step-button]"),
    );
    const at = buttons.findIndex((b) => b === document.activeElement);
    if (at === -1) return;
    event.preventDefault();
    const next =
      key === "ArrowDown"
        ? Math.min(at + 1, buttons.length - 1)
        : key === "ArrowUp"
          ? Math.max(at - 1, 0)
          : key === "Home"
            ? 0
            : buttons.length - 1;
    buttons[next]?.focus();
  };

  return (
    <div className="h-full overflow-y-auto">
      <section
        aria-labelledby={headingId}
        className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4"
      >
        <h2 id={headingId} className="text-sm font-semibold">
          {t("guided.title")}
        </h2>
        {steps.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("guided.empty")}</p>
        ) : (
          <>
            {warnings.length > 0 && (
              <ul aria-label={t("guided.warnings")} className="flex flex-col gap-2">
                {warnings.map((warning) => {
                  const node = nodes.find((n) => n.id === warning.nodeId);
                  return (
                    <li
                      key={warning.nodeId}
                      className="bg-surface flex items-start gap-2 rounded-md border p-2"
                    >
                      <TriangleAlert
                        aria-hidden
                        size={16}
                        className="text-state-warning mt-0.5 shrink-0"
                      />
                      <p className="text-state-warning min-w-0 text-xs break-words">
                        {t("guided.replicates", {
                          count: warning.nGroups,
                          block: node === undefined ? warning.nodeId : titleOf(node),
                        })}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
            <ol
              aria-label={t("guided.steps")}
              ref={listRef}
              onKeyDown={moveFocus}
              className="flex flex-col"
            >
              {steps.map((node, index) => (
                <StepRow
                  key={node.id}
                  node={node}
                  index={index}
                  total={steps.length}
                  title={titleOf(node)}
                  selected={node.id === selectedId}
                  issues={issues.filter((i) => i.node_id === node.id)}
                  flagged={warnings.some((w) => w.nodeId === node.id)}
                  hasNext={index < steps.length - 1}
                />
              ))}
            </ol>
          </>
        )}
      </section>
    </div>
  );
}
