// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useLivePreview.ts — the live preview of the block in the Block panel
// (DATA_MODEL.md §2.8 `POST …/nodes/{node_id}/preview`; rules: plan_phase7.md §8).
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { getEngineConnection, request, type Schemas } from "@/api/client";
import type { ParamValues } from "@/inspector/schema";

export type LivePreviewRequest = Schemas["LivePreviewRequest"];
export type LivePreviewResponse = Schemas["LivePreviewResponse"];

/** Spectra used while a slider moves. */
export const DRAG_ROWS = 20;
/** How long the last preview stays as it is while a new one is on its way. */
export const HOLD_MS = 1000;
/** Longer spectra come thinned to about this many points (`decimate_minmax` of api/preview.py). */
export const PREVIEW_WIDTH = 400;

const PREVIEW_CLASSES = ["preprocess.", "split.", "stats."];
const PREVIEW_DATA_BLOCKS = new Set([
  "data.average",
  "data.select",
  "data.impute",
  "data.interpolate",
  "data.transform_columns",
]);

/**
 * The preview route refuses a plot block (§2.8). Its preview is the figure of its last run, which
 * auto-run draws again after every change, so nothing is ever asked for.
 */
const isPlot = (blockId: string): boolean => blockId.startsWith("plot.");

/** The blocks with a live preview: those the preview route accepts (§2.8), and the plots. */
export function hasLivePreview(blockId: string): boolean {
  return (
    PREVIEW_CLASSES.some((c) => blockId.startsWith(c)) ||
    PREVIEW_DATA_BLOCKS.has(blockId) ||
    isPlot(blockId)
  );
}

/**
 * Whether spectrum n after the block is spectrum n before it. Averaging, selecting and dropping
 * samples change which samples there are.
 */
export function keepsSamples(blockId: string): boolean {
  return (
    blockId.startsWith("preprocess.") ||
    blockId === "data.interpolate" ||
    blockId === "data.transform_columns"
  );
}

export interface LivePreviewOptions {
  /** The panel is open and the block has its input. */
  open: boolean;
  projectId: string | null;
  pipelineId: string | null;
  nodeId: string;
  blockId: string;
  params: ParamValues;
  /** A slider or range edge is moving. */
  dragging: boolean;
  /** Changes when what flows into the block changes. */
  inputKey?: string;
  /** `false` while a parameter has a value the block refuses: nothing is asked. */
  valid?: boolean;
  /**
   * Several values are tried here or upstream: the engine has no one pipeline to preview and refuses,
   * so nothing is asked. Once it is over the preview is asked for, without any other change.
   */
  tuning?: boolean;
  /** The parameters whose full result a run has stored; the same ones are not calculated again. */
  computedParams?: ParamValues | null;
  /** Runs before the first request for a block or an input: the engine must know the pipeline. */
  prepare?: () => Promise<void>;
}

export interface LivePreviewState {
  /** The block and the panel state allow a live preview. */
  active: boolean;
  /** What to draw: the current preview, or the last one of this block while a new one is made. */
  preview: LivePreviewResponse | null;
  /** The preview on screen is made from some of the spectra only. */
  sampled: boolean;
  loading: boolean;
  /** The preview on screen has been out of date for `HOLD_MS`: draw it pale. */
  staleDimmed: boolean;
  /**
   * Show the stored output of the run instead: it has these parameters and all the data. Always so
   * for a plot with its input connected.
   */
  fromRun: boolean;
  error: Error | null;
}

interface Shown {
  nodeKey: string;
  /** The block and its input, once the engine has answered for them. */
  input: string;
  /** Block, input and parameters the preview belongs to. */
  key: string;
  full: boolean;
  data: LivePreviewResponse;
}

export function useLivePreview(options: LivePreviewOptions): LivePreviewState {
  const { open, projectId, pipelineId, nodeId, blockId, params, dragging } = options;
  const { inputKey = "", valid = true, tuning = false, computedParams = null } = options;

  const active = open && projectId !== null && pipelineId !== null && hasLivePreview(blockId);
  const nodeKey = JSON.stringify([projectId, pipelineId, nodeId]);
  const paramsKey = JSON.stringify(params);
  const key = JSON.stringify([nodeKey, inputKey, paramsKey]);
  const maxRows = dragging ? DRAG_ROWS : null;
  const requestKey = `${key}:${String(maxRows)}`;

  const [latest, setLatest] = useState<Shown | null>(null);
  /** The last preview made from all the data, so coming back to its parameters costs nothing. */
  const [lastFull, setLastFull] = useState<Shown | null>(null);
  const [failed, setFailed] = useState<{ requestKey: string; error: Error } | null>(null);
  const [prepared, setPrepared] = useState<string | null>(null);
  const [held, setHeld] = useState(true);
  /** The one request on its way, and how many have ended. */
  const inFlight = useRef<AbortController | null>(null);
  const [ended, setEnded] = useState(0);
  // An error belongs to one request; back at the same values later, the engine is asked again.
  if (failed !== null && (tuning || failed.requestKey !== requestKey)) setFailed(null);
  // The engine knows the pipeline as it was tuned: it is saved once more before the next request.
  if (tuning && prepared !== null) setPrepared(null);

  const onScreen = lastFull?.key === key ? lastFull : latest?.nodeKey === nodeKey ? latest : null;
  const current = onScreen !== null && onScreen.key === key && (dragging || onScreen.full);
  // On opening there is no preview yet: ask for one, the run stored only the "after" half.
  const fromRun =
    active &&
    (isPlot(blockId) ||
      (!tuning &&
        !dragging &&
        !current &&
        onScreen !== null &&
        computedParams !== null &&
        JSON.stringify(computedParams) === paramsKey));
  const wanted = active && valid && !tuning && !current && !fromRun;
  const error = wanted && failed?.requestKey === requestKey ? failed.error : null;
  const loading = wanted && error === null;
  const outdated = active && onScreen !== null && !current && !fromRun;

  const load = useEffectEvent(async (signal: AbortSignal): Promise<Shown> => {
    const input = JSON.stringify([nodeKey, inputKey]);
    if (projectId === null || pipelineId === null) throw new Error("no pipeline to preview");
    if (prepared !== input) await options.prepare?.();
    const connection = await getEngineConnection();
    signal.throwIfAborted(); // given up while it waited
    const data = await request(
      connection,
      "post",
      "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/preview",
      {
        path: { project_id: projectId, pipeline_id: pipelineId, node_id: nodeId },
        body: { params, max_rows: maxRows, width: PREVIEW_WIDTH },
        fetchFn: (url, init) =>
          fetch(url, {
            ...init,
            signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
          }),
      },
    );
    return { nodeKey, input, key, full: maxRows === null, data };
  });

  // One request at a time: an engine slower than the slider would else work through every value on
  // the way. Changes made meanwhile wait, and only the newest is sent when the request ends.
  useEffect(() => {
    if (!loading) {
      inFlight.current?.abort(); // nothing is asked for any more
      inFlight.current = null;
      return;
    }
    if (inFlight.current !== null) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const end = () => {
      inFlight.current = null;
      setEnded((n) => n + 1);
    };
    load(controller.signal).then(
      (shown) => {
        if (controller.signal.aborted) return;
        setPrepared(shown.input);
        setLatest(shown);
        if (shown.full) setLastFull(shown);
        end();
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setFailed({ requestKey, error: cause instanceof Error ? cause : new Error(String(cause)) });
        end();
      },
    );
  }, [loading, requestKey, ended]);

  // The answer for another block or input is of no use: do not wait for it. This also ends the
  // request when the panel closes.
  useEffect(
    () => () => {
      inFlight.current?.abort();
      inFlight.current = null;
    },
    [nodeKey, inputKey],
  );

  // Counted from when the preview on screen went out of date, not from the latest request: a long
  // drag over a slow block must not keep an old picture looking current.
  useEffect(() => {
    if (!outdated) return;
    const timer = setTimeout(() => {
      setHeld(false);
    }, HOLD_MS);
    return () => {
      clearTimeout(timer);
      setHeld(true);
    };
  }, [outdated, onScreen]);

  return {
    active,
    preview: onScreen?.data ?? null,
    sampled: onScreen !== null && !onScreen.full,
    loading,
    staleDimmed: outdated && !held,
    fromRun,
    error,
  };
}
