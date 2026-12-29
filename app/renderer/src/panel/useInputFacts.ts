// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useInputFacts.ts — what the number controls need to know of the data that
// flows into a block (numberRanges.ts).
import { useMemo } from "react";

import { type Dataset, useDatasets } from "@/drawer/useDatasets";
import { useNodeOutputs } from "@/inspector/useNodeOutputs";
import { chainedEdges, usePipeline } from "@/state/pipeline";
import { useRun } from "@/state/run";

import type { InputFacts } from "./numberRanges";
import type { SpectrumGuide } from "./spectraPath";
import { upstreamOf } from "./usePanelInput";

const sum = (numbers: readonly number[]) => numbers.reduce((a, b) => a + b, 0);

/** The facts of `datasets`; points and step are unknown where a block upstream makes new ones. */
export function factsOf(datasets: readonly Dataset[], newPoints = false): InputFacts {
  const [first] = datasets;
  if (first === undefined) return {};
  const { min, max, step, unit } = first.axis;
  return {
    unit,
    axis: [min, max],
    // Datasets can be joined on the way, side by side or one below the other.
    ...(newPoints ? {} : { step: Math.abs(step), points: sum(datasets.map((d) => d.n_variables)) }),
    samples: sum(datasets.map((d) => d.n_samples)),
    ...(datasets.every((d) => d.has_groups)
      ? { groups: sum(datasets.map((d) => d.n_groups)) }
      : {}),
  };
}

/** The axis, points and height of the spectrum at the block, which an earlier block may have changed. */
export function factsOfSpectrum({ axis, signal, unit, thinned }: SpectrumGuide): InputFacts {
  const [a, b] = [axis[0], axis.at(-1)];
  const heights = signal.filter((v) => v !== null);
  // Only a whole spectrum can be counted: not the two ends of an axis, nor one thinned for a preview.
  const whole = thinned !== true && axis.length > 1 && signal.length === axis.length;
  // The middle distance: a cut that keeps two regions leaves one wide gap.
  const gaps = axis
    .slice(1)
    .map((at, i) => Math.abs(at - (axis[i] ?? at)))
    .sort((x, y) => x - y);
  const step = Number((gaps[Math.floor(gaps.length / 2)] ?? 0).toPrecision(10));
  return {
    unit,
    ...(a === undefined || b === undefined ? {} : { axis: [Math.min(a, b), Math.max(a, b)] }),
    ...(whole ? { points: axis.length, step } : {}),
    ...(heights.length === 0 ? {} : { signal: Math.max(...heights) - Math.min(...heights) }),
  };
}

/** Facts about the data in front of block `nodeId`; `{}` while no data is connected. */
export function useInputFacts(nodeId: string | null): InputFacts {
  // Text, so the store can compare it.
  const graph = usePipeline(({ nodes, edges, execGroups }) => {
    if (nodeId === null) return "[[]]";
    const chained = chainedEdges(edges, execGroups);
    const ids = upstreamOf(nodeId, chained);
    const into = chained.filter((e) => e.target === nodeId);
    const wire = into.find((e) => e.targetHandle === "spectra") ?? into[0];
    return JSON.stringify([
      nodes
        .filter((n) => ids.includes(n.id) && /^data\.(dataset|interpolate)$/.test(n.data.blockId))
        .map((n) => (n.data.blockId === "data.dataset" ? n.data.params?.["dataset_id"] : null)),
      wire?.source,
      wire?.sourceHandle,
    ]);
  });
  const [feeding, source, port] = useMemo(
    () => JSON.parse(graph) as [unknown[], (string | null)?, (string | null)?],
    [graph],
  );
  const { data } = useDatasets();
  // Once the block before has run, its output says what the blocks on the way made of the data.
  const done = useRun((s) => s.nodes[source ?? ""]?.state === "done");
  const { list } = useNodeOutputs(source ?? "");
  const summary = done
    ? list.find((o) => o.port_type === "Spectra" && (port == null || o.port_id === port))?.summary
    : undefined;
  return useMemo(() => {
    const facts = factsOf(
      (data ?? []).filter((d) => feeding.includes(d.dataset_id)),
      feeding.includes(null),
    );
    if (summary === undefined || !("axis" in summary)) return facts;
    const { axis, shape } = summary;
    const [samples, points] = shape;
    return {
      ...facts,
      unit: axis.unit,
      axis: [axis.min, axis.max],
      ...(samples === undefined ? {} : { samples }),
      ...(points === undefined ? {} : { points }),
    };
  }, [feeding, data, summary]);
}
