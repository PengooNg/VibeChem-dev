// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/useProblems.ts — the open pipeline's validation issues and failed blocks,
// errors first.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { issueText, nodeErrorText } from "@/api/errorText";
import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

import { blockName } from "./nodes";

export interface ProblemItem {
  id: string;
  /** The block to show; `null` when the problem is not on a block of the canvas. */
  nodeId: string | null;
  severity: "error" | "warning";
  block: string;
  message: string;
  /** The block's settings are where it is put right; else it is a connection on the canvas. */
  inSettings: boolean;
}

export function useProblems(): ProblemItem[] {
  const { t } = useTranslation();
  const nodes = usePipeline((s) => s.nodes);
  const issues = useProject((s) => s.checked?.issues);
  const runs = useRun((s) => s.nodes);
  return useMemo(() => {
    const failed = nodes.flatMap((node): ProblemItem[] => {
      const run = runs[node.id];
      if (run?.state !== "error") return [];
      return [
        {
          id: `run-${node.id}`,
          nodeId: node.id,
          severity: "error",
          block: blockName(node, t),
          message: nodeErrorText(run.error, t, node.data.blockId),
          inSettings: true,
        },
      ];
    });
    const found = (issues ?? []).map((issue, i): ProblemItem => {
      const node = nodes.find((n) => n.id === issue.node_id);
      const ids = issue.params["node_ids"];
      // One note may be about several blocks (blocks changed since the project was saved).
      const blocks = Array.isArray(ids)
        ? nodes.filter((n) => ids.includes(n.id)).map((n) => blockName(n, t))
        : [];
      return {
        id: `issue-${String(i)}`,
        nodeId: node?.id ?? null,
        severity: issue.severity,
        block: node === undefined ? t("hud.pipeline") : blockName(node, t),
        message: issueText(
          { ...issue, params: { ...issue.params, blocks: [...new Set(blocks)].join(", ") } },
          node?.data.blockId,
          t,
        ),
        inSettings: issue.port_id === null,
      };
    });
    const all = [...failed, ...found];
    return [
      ...all.filter((p) => p.severity === "error"),
      ...all.filter((p) => p.severity === "warning"),
    ];
  }, [nodes, issues, runs, t]);
}
