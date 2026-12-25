// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useInputFacts.ts — what the number controls need to know of the data that
// flows into the block of the Block panel (numberRanges.ts).
import { useMemo } from "react";

import { type Dataset, useDatasets } from "@/drawer/useDatasets";
import { usePipeline } from "@/state/pipeline";

import type { InputFacts } from "./numberRanges";
import { usePanel } from "./panelState";
import { upstreamOf } from "./usePanelInput";

const sum = (numbers: readonly number[]) => numbers.reduce((a, b) => a + b, 0);

/** The facts of `datasets`; `points` is unknown where a block upstream makes new ones. */
export function factsOf(datasets: readonly Dataset[], newPoints = false): InputFacts {
  const [first] = datasets;
  if (first === undefined) return {};
  const { min, max, step, unit } = first.axis;
  return {
    unit,
    axis: [min, max],
    step: Math.abs(step),
    // Datasets can be joined on the way, side by side or one below the other.
    ...(newPoints ? {} : { points: sum(datasets.map((d) => d.n_variables)) }),
    samples: sum(datasets.map((d) => d.n_samples)),
    ...(datasets.every((d) => d.has_groups)
      ? { groups: sum(datasets.map((d) => d.n_groups)) }
      : {}),
  };
}

/** Facts about the data in front of the block the panel shows; `{}` while no data is connected. */
export function useInputFacts(): InputFacts {
  const nodeId = usePanel((s) => s.nodeId);
  // Text, so the store can compare it.
  const feeding = usePipeline(({ nodes, edges }) => {
    if (nodeId === null) return "[]";
    const ids = upstreamOf(nodeId, edges);
    return JSON.stringify(
      nodes
        .filter((n) => ids.includes(n.id) && /^data\.(dataset|interpolate)$/.test(n.data.blockId))
        .map((n) => (n.data.blockId === "data.dataset" ? n.data.params?.["dataset_id"] : null)),
    );
  });
  const { data } = useDatasets();
  return useMemo(() => {
    const ids = JSON.parse(feeding) as unknown[];
    return factsOf(
      (data ?? []).filter((d) => ids.includes(d.dataset_id)),
      ids.includes(null),
    );
  }, [feeding, data]);
}
