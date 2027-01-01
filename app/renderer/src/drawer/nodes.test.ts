// SPDX-License-Identifier: GPL-3.0-or-later
// The selected block and the block list: a drag must not wake the panels that read them.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";

import { usePipeline } from "@/state/pipeline";

import { useBlockList, useSelectedNode } from "./nodes";

const change = (changes: Parameters<ReturnType<typeof usePipeline.getState>["onNodesChange"]>[0]) =>
  act(() => {
    usePipeline.getState().onNodesChange(changes);
  });
const move = (x: number) => change([{ type: "position", id: "nd_1", position: { x, y: 0 } }]);

beforeEach(() => {
  usePipeline.setState(usePipeline.getInitialState());
  usePipeline.getState().add("preprocess.snv", { x: 0, y: 0 });
  usePipeline.getState().add("model.pls", { x: 300, y: 0 });
});
afterEach(cleanup);

it("keeps the list while blocks are moved or selected, and renews it when one changes", () => {
  let renders = 0;
  const { result } = renderHook(() => {
    renders += 1;
    return useBlockList();
  });
  const before = result.current;
  for (const x of [1, 2, 3]) move(x);
  change([{ type: "select", id: "nd_1", selected: true }]);
  expect(result.current).toBe(before);
  expect(renders).toBe(1);

  act(() => {
    usePipeline.getState().setParam("nd_2", "n_components", 3);
  });
  expect(result.current).not.toBe(before);
  expect(result.current[1]?.data.params).toEqual({ n_components: 3 });
  act(() => {
    usePipeline.getState().add("model.pcr");
  });
  expect(result.current.map((n) => n.id)).toEqual(["nd_1", "nd_2", "nd_3"]);
});

it("gives the one selected block and stays the same while it is dragged", () => {
  let renders = 0;
  const { result } = renderHook(() => {
    renders += 1;
    return useSelectedNode();
  });
  expect(result.current).toBeUndefined();
  change([{ type: "select", id: "nd_1", selected: true }]);
  expect(result.current).toMatchObject({ id: "nd_1", data: { blockId: "preprocess.snv" } });
  const drawn = renders;
  for (const x of [1, 2, 3]) move(x);
  expect(renders).toBe(drawn);
  change([{ type: "select", id: "nd_2", selected: true }]);
  expect(result.current).toBeUndefined(); // two are selected
});
