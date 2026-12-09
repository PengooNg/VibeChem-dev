// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/RegionNode.tsx — a frame or an expanded group drawn behind its blocks
// (T4.13b; UI_GUIDE.md §6.1, §8). Only the label chip takes the pointer; the body lets clicks and
// drags through to the blocks and the canvas. The chip selects the region (Inspector), runs it, and
// for a group folds it into one block.
import type { Node, NodeProps } from "@xyflow/react";
import { ChevronsDownUp, Play } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useCanvasView } from "@/state/canvasView";
import { startRun, useExecution } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { cn } from "@/ui/utils";

import type { RegionData } from "./groupView";

export type RegionNodeType = Node<RegionData, "region">;

const CHIP_BUTTON =
  "nodrag nopan text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60";

export function RegionNode({ data }: NodeProps<RegionNodeType>) {
  const { t } = useTranslation();
  const selected = useCanvasView((s) => s.region?.id === data.id);
  const select = useCanvasView((s) => s.select);
  const project = useProject((s) => s.project);
  const running = useExecution((s) => s.manualRunId !== null);
  const setGroup = usePipeline((s) => s.setGroup);
  const tint = data.color === null ? "var(--muted-foreground)" : `var(--block-${data.color})`;
  const runLabel = t(data.kind === "frame" ? "region.run_frame" : "region.run_group", {
    name: data.label,
  });
  return (
    <div
      className={cn(
        "pointer-events-none size-full rounded-xl border-2",
        data.kind === "frame" ? "border-solid" : "border-dashed",
        selected && "outline-focus outline-2 outline-offset-2",
      )}
      style={{
        borderColor: `color-mix(in oklab, ${tint} 45%, transparent)`,
        background: `color-mix(in oklab, ${tint} 6%, transparent)`,
      }}
    >
      <div className="pointer-events-auto absolute top-0 left-0 flex max-w-full items-center">
        <button
          type="button"
          aria-pressed={selected}
          onClick={() => {
            select({ kind: data.kind, id: data.id });
          }}
          className="nodrag nopan text-foreground focus-visible:outline-focus h-8 min-w-0 cursor-default truncate rounded-md px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {data.label}
        </button>
        <button
          type="button"
          aria-label={runLabel}
          title={runLabel}
          disabled={project === null || running}
          onClick={() => {
            void startRun({ targets: data.members, lane: "manual" });
          }}
          className={CHIP_BUTTON}
        >
          <Play aria-hidden size={14} strokeWidth={1.75} className="translate-x-px" />
        </button>
        {data.kind === "group" && (
          <button
            type="button"
            aria-label={t("region.collapse", { name: data.label })}
            title={t("region.collapse", { name: data.label })}
            onClick={() => {
              setGroup(data.id, { collapsed: true });
            }}
            className={CHIP_BUTTON}
          >
            <ChevronsDownUp aria-hidden size={14} strokeWidth={1.75} />
          </button>
        )}
      </div>
    </div>
  );
}
