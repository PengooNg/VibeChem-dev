// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/NodeMarkers.tsx — pills under a pipeline block: "Data here" under the
// furthest `done` block of each branch (UI_GUIDE.md §2.3) and the F-42 "Leakage-safe" badge on
// validation blocks (UI_GUIDE.md §6). Dot and check are drawn, not font glyphs (Quan, 2026-12-10).
import { Check } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { getEngineConnection, request } from "@/api/client";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import { cn } from "@/ui/utils";

import type { RunState } from "./BlockWidget";

const PILL =
  "bg-surface inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap tabular-nums text-muted-foreground";

interface NodeMarkersProps {
  id: string;
  state: RunState;
  /** A validation block with a `Results` output: it carries the leakage badge. */
  validates: boolean;
}

/** `rows × cols` of the node's first output with a 2-D shape (§2.6 `summary`), once it is done. */
function useShape(id: string, enabled: boolean) {
  const projectId = useProject((s) => s.project?.project_id);
  const pipelineId = usePipeline((s) => s.meta?.pipeline_id);
  const outputs = useQuery({
    // Invalidated when a run finishes (state/run.ts).
    queryKey: ["outputs", projectId, pipelineId, id],
    enabled: enabled && projectId !== undefined && pipelineId !== undefined,
    queryFn: async () =>
      request(
        await getEngineConnection(),
        "get",
        "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/outputs",
        { path: { project_id: projectId ?? "", pipeline_id: pipelineId ?? "", node_id: id } },
      ),
  });
  if (!enabled) return undefined;
  for (const o of outputs.data?.outputs ?? []) {
    const shape = "shape" in o.summary ? o.summary.shape : [];
    if (shape.length === 2) return { rows: shape[0] ?? 0, cols: shape[1] ?? 0 };
  }
  return undefined;
}

export function NodeMarkers({ id, state, validates }: NodeMarkersProps) {
  const { t } = useTranslation();
  const edges = usePipeline((s) => s.edges);
  const furthest = useRun(
    (s) =>
      state === "done" &&
      !edges.some((e) => e.source === id && s.nodes[e.target]?.state === "done"),
  );
  const shape = useShape(id, furthest);
  const safe = useProject((s) => validates && s.checked?.leakageSafe === true);
  if (shape === undefined && !safe) return null;
  return (
    <div className="absolute top-full left-1/2 mt-2 flex -translate-x-1/2 flex-col items-center gap-1">
      {safe && (
        <span title={t("canvas.leakage_safe_tip")} className={cn(PILL, "border-state-done")}>
          {t("canvas.leakage_safe")}
          <Check aria-hidden size={12} strokeWidth={2.5} className="text-state-done shrink-0" />
        </span>
      )}
      {shape !== undefined && (
        <span className={PILL}>
          <svg
            aria-hidden
            width={8}
            height={8}
            viewBox="0 0 8 8"
            className="text-state-done shrink-0"
          >
            <circle cx={4} cy={4} r={3.5} fill="currentColor" />
          </svg>
          {t("canvas.data_here", shape)}
        </span>
      )}
    </div>
  );
}
