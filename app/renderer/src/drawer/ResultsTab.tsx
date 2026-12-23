// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/ResultsTab.tsx — the results of the selected block; also the content of the
// Results window.
import { useTranslation } from "react-i18next";

import { ResultViewer } from "@/viewers/ResultViewer";

import { blockName, useSelectedNode } from "./nodes";

export function ResultsTab() {
  const { t } = useTranslation();
  const node = useSelectedNode();
  if (node === undefined) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("right_drawer.results.empty", {
          defaultValue: "Select one block on the canvas to see its results.",
        })}
      </p>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className="text-foreground text-sm font-semibold break-words">{blockName(node, t)}</h3>
      <ResultViewer nodeId={node.id} />
    </div>
  );
}
