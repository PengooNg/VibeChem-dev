// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/ResultsTab.tsx — the results of the selected block, or the models compared;
// also the content of the Results window.
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { errorText } from "@/api/errorText";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { PlotSelectionProvider } from "@/plots/PlotSelectionProvider";
import { PlotsTab } from "@/plots/PlotsTab";
import { requestFocusNode } from "@/panel/popoutLink";
import { runAuto, useExecution } from "@/state/execution";
import { endBatch, type PipelineNode, startBatch, usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { usePersistentViewState } from "@/state/viewState";
import { PopoutElementContext } from "@/viewers/ElementActions";
import { ResultViewer } from "@/viewers/ResultViewer";

import { CompareModelsView } from "./CompareModelsView";
import { findSources, repeatChange, useValidationComparisons } from "./compareModels";
import { blockName, showNode, useBlockList, useSelectedNode } from "./nodes";
import { useRoomForPlots } from "./useRoomForPlots";

const VALIDATION = "validate.validation";
/** A second copy of a model, on the same inputs and in the same Validation block. */
function duplicateModel(nodeId: string): void {
  const { nodes, edges, duplicate } = usePipeline.getState();
  startBatch();
  duplicate([nodeId]);
  const { nodes: after, connect } = usePipeline.getState();
  const known = new Set(nodes.map((n) => n.id));
  const copy = after.find((n) => !known.has(n.id))?.id;
  const takesMany = (id: string) => nodes.find((n) => n.id === id)?.data.blockId === VALIDATION;
  const wire = (from: string, to: string, edge: (typeof edges)[number]) => {
    const { sourceHandle = null, targetHandle = null } = edge;
    connect({ source: from, sourceHandle, target: to, targetHandle });
  };
  for (const edge of edges) {
    if (copy === undefined) break;
    if (edge.target === nodeId) wire(edge.source, copy, edge);
    if (edge.source === nodeId && takesMany(edge.target)) wire(copy, edge.target, edge);
  }
  endBatch();
}

/** Put every tested model on one Validation block, which gives them the same folds. */
function wireIntoOne(): void {
  const { nodes, edges, add } = usePipeline.getState();
  const { models } = findSources(nodes, edges);
  startBatch();
  const target = nodes.find((n) => n.data.blockId === VALIDATION)?.id ?? add(VALIDATION);
  const wired = new Set(models.filter((m) => m.validationNodeId === target).map((m) => m.modelNodeId)); // prettier-ignore
  for (const model of models) {
    if (wired.has(model.modelNodeId)) continue;
    wired.add(model.modelNodeId);
    usePipeline.getState().connect({
      source: model.modelNodeId,
      sourceHandle: model.modelHandle,
      target,
      targetHandle: "model",
    });
  }
  endBatch();
  showNode(target);
}

/** Repeat the folds of these validation blocks; `null` when one of them cannot. */
function useRepeat() {
  const { t } = useTranslation();
  const nodes = useBlockList();
  const edges = usePipeline((s) => s.edges);
  return (validationNodeIds: readonly string[]) => {
    const changes = validationNodeIds.map((id) => repeatChange(nodes, edges, id));
    if (changes.some((change) => change === null)) return null;
    return () => {
      const changed = new Set<string>();
      for (const change of changes) {
        if (change === null) continue;
        changed.add(change.nodeId);
        if (change.blockId !== undefined) {
          // Replacing a k-fold block with a repeated k-fold one keeps its node id and wires.
          usePipeline.setState((s) => ({
            nodes: s.nodes.map((node) =>
              node.id !== change.nodeId
                ? node
                : {
                    ...node,
                    data: {
                      ...node.data,
                      blockId: change.blockId ?? node.data.blockId,
                      blockVersion: undefined,
                      params: { ...(node.data.params ?? {}), ...(change.params ?? {}) },
                    },
                  },
            ),
          }));
        } else {
          usePipeline.getState().setParam(change.nodeId, change.paramId, change.value);
        }
      }
      const exec = useExecution.getState();
      const checked = useProject.getState().checked;
      const blocked = [...validationNodeIds, ...changed].some((id) => {
        const node = usePipeline.getState().nodes.find((n) => n.id === id);
        return node?.data.autoRun === false || checked?.limits?.[id]?.wait_reason != null;
      });
      if (!exec.autoRun) {
        toast.info(
          t("right_drawer.compare.repeat_manual_auto_off", {
            defaultValue: "Auto-run is off. Press Run to repeat the folds.",
          }),
        );
      } else if (blocked) {
        toast.info(
          t("right_drawer.compare.repeat_manual_limit", {
            defaultValue:
              "This comparison is over the Auto-run limit. Press Run to repeat the folds.",
          }),
        );
      } else if (exec.manualRunId !== null) {
        toast.info(
          t("right_drawer.compare.repeat_busy", {
            defaultValue: "A run is already in progress. Run again when it finishes.",
          }),
        );
      } else {
        void runAuto();
      }
    };
  };
}

function Comparison() {
  const { t } = useTranslation();
  const { groups, loading, error, outdated, partial } = useValidationComparisons(t);
  const repeatFor = useRepeat();
  return (
    <CompareModelsView
      groups={groups}
      loading={loading}
      error={error === null ? null : errorText(error, t)}
      outdated={outdated}
      partial={partial}
      onSelectNode={requestFocusNode}
      onDuplicateModel={duplicateModel}
      onWireIntoOne={wireIntoOne}
      repeatFor={repeatFor}
    />
  );
}

/** The numbers of a test first; where a block gives a table, its chart says more and comes first. */
function BlockResults({ node }: { node: PipelineNode }) {
  const { t } = useTranslation();
  const full = useRoomForPlots();
  const { list } = useNodeOutputs(node.id);
  const charts = <PlotsTab node={node} />;
  const numbers = list.some((output) => output.port_type === "Results");
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className="text-foreground text-sm font-semibold break-words">{blockName(node, t)}</h3>
      <PlotSelectionProvider nodeId={node.id}>
        {!numbers && charts}
        <ResultViewer nodeId={node.id} full={full} />
        {numbers && charts}
      </PlotSelectionProvider>
    </div>
  );
}

function ThisBlock() {
  const { t } = useTranslation();
  const selectedId = useSelectedNode()?.id;
  const node = useBlockList().find((n) => n.id === selectedId);
  if (node === undefined) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("right_drawer.results.empty", {
          defaultValue: "Select one node on the canvas to see its results.",
        })}
      </p>
    );
  }
  return <BlockResults key={node.id} node={node} />;
}

export const ResultsTab = memo(function ResultsTab() {
  const { t } = useTranslation();
  const projectId = useProject((s) => s.project?.project_id);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const selectedId = useSelectedNode()?.id;
  // Not one per node: picking a model in the comparison selects its node, and must not close it.
  const viewKey = projectId === undefined ? undefined : `results:${pipelineId ?? "default"}`;
  const [{ view }, setViewState] = usePersistentViewState(viewKey, {
    view: "block" as "block" | "compare",
  });
  const views = [
    ["block", t("right_drawer.results.this_block", { defaultValue: "This node" })],
    ["compare", t("right_drawer.results.compare", { defaultValue: "Compare models" })],
  ] as const;
  return (
    <PopoutElementContext value={{ kind: "results", nodeId: selectedId }}>
      <div className="bg-surface border-border flex min-w-0 flex-col rounded-md border">
        <div
          role="group"
          aria-label={t("right_drawer.results.view", { defaultValue: "Results view" })}
          className="bg-surface-2 border-border flex w-full gap-1 rounded-t-[5px] border-b p-1"
        >
          {views.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => {
                setViewState({ view: id });
              }}
              className={`focus-visible:outline-focus min-h-8 flex-1 cursor-pointer rounded-[3px] px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 ${
                view === id
                  ? "bg-surface text-foreground shadow-[0_0_0_1px_var(--border)]"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="bg-surface min-w-0 p-2">
          {view === "block" ? <ThisBlock /> : <Comparison />}
        </div>
      </div>
    </PopoutElementContext>
  );
});
