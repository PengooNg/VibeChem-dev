// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/useLivePreview.ts — the live preview of the block in the Block panel
// (DATA_MODEL.md §2.8 `POST …/nodes/{node_id}/preview`; rules: plan_phase7.md §8).
import { useEffect, useEffectEvent, useState } from "react";

import { type EngineConnection, getEngineConnection, request } from "@/api/client";
import type { ParamValues } from "@/inspector/schema";

/** Body of the preview route (§2.8). Local until `schema.d.ts` is generated with it. */
export interface LivePreviewRequest {
  params: ParamValues;
  /** Rows to use, evenly sampled; `null` = all of them. */
  max_rows: number | null;
  width: number;
}

/**
 * Answer of the preview route (§2.8). The section names the fields but not what is inside
 * `summary`, `table` and `warnings`, so those stay `unknown` and PreviewView.tsx reads them with care.
 */
export interface LivePreviewResponse {
  kind: "spectra_before_after" | "split" | "stats" | "table";
  axis: number[] | null;
  axis_unit: string | null;
  before: (number | null)[][] | null;
  after: (number | null)[][] | null;
  sample_ids: string[] | null;
  split_counts: Record<string, number> | null;
  summary: unknown;
  metrics: Record<string, number | null> | null;
  table: unknown;
  warnings: unknown[] | null;
  elapsed_ms: number;
}

/** Spectra used while a slider moves. */
export const DRAG_ROWS = 20;
/** How long the last preview stays as it is while a new one is on its way. */
export const HOLD_MS = 1000;
const WIDTH = 400;

const PREVIEW_CLASSES = ["preprocess.", "split.", "stats."];
const PREVIEW_DATA_BLOCKS = new Set([
  "data.average",
  "data.select",
  "data.impute",
  "data.interpolate",
  "data.transform_columns",
]);

/** The blocks the preview route accepts (§2.8): never a model or a validation block. */
export function hasLivePreview(blockId: string): boolean {
  return PREVIEW_CLASSES.some((c) => blockId.startsWith(c)) || PREVIEW_DATA_BLOCKS.has(blockId);
}

/** `request` types its routes from `schema.d.ts`, which does not have this one yet. */
const post = request as unknown as (
  connection: EngineConnection,
  method: "post",
  route: string,
  options: { path: object; body: LivePreviewRequest; fetchFn: typeof fetch },
) => Promise<LivePreviewResponse>;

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
  /** Show the stored output of the run instead: it has these parameters and all the data. */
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
  const { inputKey = "", valid = true, computedParams = null } = options;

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

  const onScreen = lastFull?.key === key ? lastFull : latest?.nodeKey === nodeKey ? latest : null;
  const current = onScreen !== null && onScreen.key === key && (dragging || onScreen.full);
  // On opening there is no preview yet: ask for one, the run stored only the "after" half.
  const fromRun =
    active &&
    !dragging &&
    !current &&
    onScreen !== null &&
    computedParams !== null &&
    JSON.stringify(computedParams) === paramsKey;
  const wanted = active && valid && !current && !fromRun;
  const outdated = active && onScreen !== null && !current && !fromRun;

  const load = useEffectEvent(async (signal: AbortSignal): Promise<Shown> => {
    const input = JSON.stringify([nodeKey, inputKey]);
    if (prepared !== input) await options.prepare?.();
    const connection = await getEngineConnection();
    signal.throwIfAborted(); // a newer change came while this one waited
    const data = await post(
      connection,
      "post",
      "/api/v1/projects/{project_id}/pipelines/{pipeline_id}/nodes/{node_id}/preview",
      {
        path: { project_id: projectId, pipeline_id: pipelineId, node_id: nodeId },
        body: { params, max_rows: maxRows, width: WIDTH },
        fetchFn: (url, init) =>
          fetch(url, {
            ...init,
            signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
          }),
      },
    );
    return { nodeKey, input, key, full: maxRows === null, data };
  });

  // Every change of block, input, parameters or drag state ends the request before it.
  useEffect(() => {
    if (!wanted) return;
    const controller = new AbortController();
    load(controller.signal).then(
      (shown) => {
        if (controller.signal.aborted) return;
        setPrepared(shown.input);
        setFailed(null);
        setLatest(shown);
        if (shown.full) setLastFull(shown);
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        const error = cause instanceof Error ? cause : new Error(String(cause));
        setFailed({ requestKey, error });
      },
    );
    return () => {
      controller.abort();
    };
  }, [wanted, requestKey]);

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

  const error = wanted && failed?.requestKey === requestKey ? failed.error : null;
  return {
    active,
    preview: onScreen?.data ?? null,
    sampled: onScreen !== null && !onScreen.full,
    loading: wanted && error === null,
    staleDimmed: outdated && !held,
    fromRun,
    error,
  };
}
