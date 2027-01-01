// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/viewState.test.ts — persistent per-surface UI view state store & hook.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useProject } from "./project";
import { usePersistentViewState, useViewState } from "./viewState";

afterEach(() => {
  cleanup();
  useViewState.getState().reset();
  useProject.setState({ project: null });
});

describe("useViewState", () => {
  it("merges partial updates, ignores no-op writes, and supports replace/merge/clear", () => {
    const store = useViewState.getState();
    store.setView("data:prj_1", { filter: "nir", sort: "size" });
    const firstRef = useViewState.getState().views;
    // Identical write is a shallow no-op (preserves reference).
    store.setView("data:prj_1", { filter: "nir" });
    expect(useViewState.getState().views).toBe(firstRef);

    store.mergeViews({ "data:prj_1": { descending: true }, "results:ppl_1": { view: "compare" } });
    expect(useViewState.getState().views).toEqual({
      "data:prj_1": { filter: "nir", sort: "size", descending: true },
      "results:ppl_1": { view: "compare" },
    });

    store.clearView("data:prj_1");
    expect(useViewState.getState().views["data:prj_1"]).toBeUndefined();

    store.replaceViews({ "panel:nd_1": { choice: true } });
    expect(useViewState.getState().views).toEqual({ "panel:nd_1": { choice: true } });
  });

  it("preserves views on initial null -> project load, and resets when switching or closing project", () => {
    useViewState.getState().setView("data:prj_1", { filter: "honey" });
    useProject.setState({ project: { project_id: "prj_1" } as never });
    expect(useViewState.getState().views["data:prj_1"]).toEqual({ filter: "honey" });

    useProject.setState({ project: { project_id: "prj_2" } as never });
    expect(useViewState.getState().views).toEqual({});

    useViewState.getState().setView("data:prj_2", { filter: "oil" });
    useProject.setState({ project: null });
    expect(useViewState.getState().views).toEqual({});
  });
});

describe("usePersistentViewState", () => {
  it("persists state across unmount/remount when keyed and isolates state when unkeyed", () => {
    const first = renderHook(() =>
      usePersistentViewState("viewer:rk_1", { showPeaks: false, showMeanSd: false }),
    );
    act(() => {
      first.result.current[1]({ showPeaks: true });
    });
    expect(first.result.current[0]).toEqual({ showPeaks: true, showMeanSd: false });
    first.unmount();

    const second = renderHook(() =>
      usePersistentViewState("viewer:rk_1", { showPeaks: false, showMeanSd: false }),
    );
    expect(second.result.current[0]).toEqual({ showPeaks: true, showMeanSd: false });

    const local = renderHook(() => usePersistentViewState(undefined, { count: 1 }));
    act(() => {
      local.result.current[1]((prev) => ({ count: prev.count + 2 }));
    });
    expect(local.result.current[0].count).toBe(3);
  });
});
