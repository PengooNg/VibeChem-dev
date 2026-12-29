// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useInputFacts.test.tsx — what is known of the data in front of a block.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";
import { useRun } from "@/state/run";

import { usePanel } from "./panelState";
import { factsOfSpectrum, useInputFacts } from "./useInputFacts";

vi.mock("@/api/client", async (actual) => ({
  ...(await actual<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request: (_c: unknown, _m: unknown, route: string) =>
    Promise.resolve(
      route.endsWith("/datasets")
        ? { datasets: [dataset("ds_1", 60, 700), dataset("ds_2", 10, 50)] }
        : { outputs: [CUT] },
    ),
}));

const dataset = (id: string, samples: number, points: number) => ({
  dataset_id: id,
  n_samples: samples,
  n_variables: points,
  has_groups: false,
  n_groups: 0,
  axis: { unit: "nm", min: 1100, max: 2498, step: 2 },
});
const CUT = {
  port_id: "spectra",
  port_type: "Spectra",
  result_key: "res_cut",
  summary: { shape: [60, 101], axis: { unit: "nm", min: 1100, max: 1300 } },
};
const node = (id: string, blockId: string, params = {}) => ({
  id,
  type: "library" as const,
  position: { x: 0, y: 0 },
  data: { blockId, params },
});
const wire = (source: string, target: string) => ({ id: `${source}-${target}`, source, target });

const facts = (nodeId: string | null) => {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useInputFacts(nodeId), { wrapper }).result;
};

beforeEach(() => {
  useProject.setState({ project: { project_id: "prj_1" } as never });
  useRun.setState({ nodes: {} });
  // The panel shows another block than the one asked about.
  usePanel.setState({ open: true, nodeId: "other" });
  usePipeline.setState({
    meta: { pipeline_id: "ppl_1" } as never,
    nodes: [
      node("data", "data.dataset", { dataset_id: "ds_1" }),
      node("small", "data.dataset", { dataset_id: "ds_2" }),
      node("cut", "preprocess.cut"),
      node("sg", "preprocess.savgol"),
      node("snv", "preprocess.snv"),
      node("other", "preprocess.snv"),
    ],
    edges: [wire("data", "cut"), wire("cut", "sg"), wire("small", "other")],
    execGroups: [],
  });
});
afterEach(() => {
  usePanel.setState({ open: false, nodeId: null });
  usePipeline.setState({ meta: null, nodes: [], edges: [], execGroups: [] });
});

describe("useInputFacts", () => {
  it("is about the block it is asked for, not the one in the panel", async () => {
    const result = facts("sg");
    await waitFor(() => {
      expect(result.current).toMatchObject({ unit: "nm", step: 2, samples: 60, points: 700 });
    });
    expect(facts(null).current).toEqual({});
  });

  it("follows the data into an execution group", async () => {
    usePipeline.setState({
      edges: [wire("data", "cut")],
      execGroups: [{ group_id: "g1", kind: "one_of", members: ["cut", "sg", "snv"] }] as never,
    });
    const result = facts("snv");
    await waitFor(() => {
      expect(result.current).toMatchObject({ unit: "nm", step: 2, samples: 60, points: 700 });
    });
  });

  it("takes the points a cut left from its stored output", async () => {
    useRun.setState({ nodes: { cut: { state: "done", warning: false, stored: true } } });
    const result = facts("sg");
    await waitFor(() => {
      expect(result.current).toMatchObject({ points: 101, axis: [1100, 1300], step: 2 });
    });
  });
});

describe("factsOfSpectrum", () => {
  const spectrum = { axis: [1000, 1002, 1004, 2000, 2002], signal: [0, 1, 3, 2, 1], unit: "nm" };

  it("counts the points, with the usual distance between two of them", () => {
    expect(factsOfSpectrum(spectrum)).toEqual({
      unit: "nm",
      axis: [1000, 2002],
      points: 5,
      step: 2,
      signal: 3,
    });
  });

  it("does not take the points of a thinned preview, or two ends, for those of the data", () => {
    expect(factsOfSpectrum({ ...spectrum, thinned: true })).not.toHaveProperty("points");
    const ends = factsOfSpectrum({ axis: [1000, 2000], signal: [], unit: "nm" });
    expect(ends).toEqual({ unit: "nm", axis: [1000, 2000] });
  });
});
