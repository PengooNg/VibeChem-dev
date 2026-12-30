// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useLivePreview.test.ts — plot blocks in the live preview: the engine's preview
// route refuses them, so the figure of the run is shown and nothing is asked for.
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hasLivePreview, type LivePreviewOptions, useLivePreview } from "./useLivePreview";

const fetchMock = vi.fn<typeof fetch>();
const prepare = vi.fn(() => Promise.resolve());
const options = (rest: Partial<LivePreviewOptions> = {}): LivePreviewOptions => ({
  open: true,
  projectId: "prj_1",
  pipelineId: "ppl_1",
  nodeId: "nd_1",
  blockId: "plot.scatter",
  params: { title: "" },
  dragging: false,
  prepare,
  ...rest,
});
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  prepare.mockClear();
  fetchMock.mockImplementation(() => new Promise(() => undefined));
  vi.stubGlobal("fetch", fetchMock);
  window.vibechem = {
    engine: () => Promise.resolve({ port: 1, token: "t" }),
  } as unknown as typeof window.vibechem;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.vibechem;
});

describe("useLivePreview of a plot block", () => {
  it.each(["plot.scatter", "plot.heatmap", "plot.linear_projection", "plot.combine"])(
    "shows the figure of the run for %s and asks the engine for nothing",
    async (blockId) => {
      expect(hasLivePreview(blockId)).toBe(true);
      const { result, rerender } = renderHook((props) => useLivePreview(props), {
        initialProps: options({ blockId }),
      });
      await settle();
      for (const change of [{ params: { title: "a" } }, { dragging: true }, { inputKey: "b" }]) {
        rerender(options({ blockId, ...change }));
        await settle();
      }
      expect(result.current).toMatchObject({
        active: true,
        fromRun: true,
        preview: null,
        loading: false,
        staleDimmed: false,
        error: null,
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(prepare).not.toHaveBeenCalled();
    },
  );

  it.each([{ open: false }, { projectId: null }, { pipelineId: null }])(
    "stays quiet without data: %o",
    async (missing) => {
      const { result } = renderHook(() => useLivePreview(options(missing)));
      await settle();
      expect(result.current).toMatchObject({ active: false, fromRun: false, loading: false });
      expect(vi.getTimerCount()).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("gives up the request of the block before when a plot is opened", async () => {
    const { result, rerender } = renderHook((props) => useLivePreview(props), {
      initialProps: options({ blockId: "preprocess.snv" }),
    });
    await settle();
    expect(result.current.loading).toBe(true);
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    rerender(options({ nodeId: "nd_2" }));
    await settle();
    expect(signal?.aborted).toBe(true);
    expect(result.current).toMatchObject({ fromRun: true, loading: false });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
