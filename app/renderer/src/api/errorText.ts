// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/errorText.ts — the user-visible message of a failed engine request.
import type { TFunction } from "i18next";

import { usePipeline } from "@/state/pipeline";
import type { NodeError } from "@/state/run";

import { EngineRequestError, type Problem, type Schemas } from "./client";

/** The engine's coded message when the app has its text, else the HTTP status. */
export function errorText(error: Error, t: TFunction): string {
  if (!(error instanceof EngineRequestError) || error.status === 0) {
    return t("errors.engine.unreachable");
  }
  const fallback = t("errors.engine.request_failed", { status: error.status });
  const problem = error.problem;
  if (problem === undefined) return fallback;
  return (
    refusedRunText(problem, t) ??
    t(problem.message_key, { ...problem.params, defaultValue: fallback })
  );
}

/** A refused run (`RUN_PIPELINE_INVALID`): the first problem, with the block it is on (#174). */
function refusedRunText(problem: Problem, t: TFunction): string | null {
  const errors = problem.issues?.filter((i) => i.severity === "error") ?? [];
  const first = errors[0];
  if (first === undefined) return null;
  const node = usePipeline.getState().nodes.find((n) => n.id === first.node_id);
  const block =
    node === undefined
      ? t("hud.pipeline")
      : (node.data.label ??
        t(`blocks.${node.data.blockId}.title`, { defaultValue: node.data.blockId }));
  const text = t("errors.run.pipeline_invalid", {
    block,
    reason: issueText(first, node?.data.blockId, t),
  });
  return errors.length === 1
    ? text
    : `${text} ${t("errors.run.more_problems", { count: errors.length - 1 })}`;
}

/** English texts of what an input port can require (DATA_MODEL.md §4.3). */
const REQUIREMENTS: Readonly<Record<string, string>> = {
  y: "reference values (Y)",
  classes: "class labels",
  groups: "sample groups",
  spatial: "pixel positions",
  predictive_model: "a model that predicts Y or classes",
};

/** What an input lacks (`requirement` of `BLOCK_INPUT_REQUIREMENT_MISSING`), in words. */
export function requirementText(requirement: string, t: TFunction): string {
  return t(`errors.block.requirement.${requirement}`, {
    defaultValue: REQUIREMENTS[requirement] ?? requirement,
  });
}

/** A coded problem of a block, found before a run or in one, with its setting and port in words. */
function blockProblemText(
  { code, messageKey, params }: { code: string; messageKey: string; params: NodeError["params"] },
  portId: string,
  blockId: string | undefined,
  fallback: string,
  t: TFunction,
): string {
  const { param_id: param, reason, requirement } = params;
  if (code === "BLOCK_PARAM_INVALID" && typeof param === "string") {
    const name = t(`blocks.${blockId ?? ""}.params.${param}`, { defaultValue: param });
    const why = t(`errors.block.param_invalid_reason.${String(reason)}`, {
      ...params,
      defaultValue: fallback,
    });
    return `${name}: ${why}`;
  }
  return t(messageKey, {
    port: portId,
    to_port: portId,
    ...params,
    ...(typeof requirement === "string" ? { requirement: requirementText(requirement, t) } : {}),
    defaultValue: fallback,
  });
}

/** A validation issue as the user reads it, on the canvas and in a refused run alike. */
export function issueText(
  issue: Schemas["Issue"],
  blockId: string | undefined,
  t: TFunction,
): string {
  const { code, message_key: messageKey, params } = issue;
  const fallback = t("errors.run.issue_code", { code });
  // Port messages name the port; an issue carries it beside its params (U06).
  const port = issue.port_id ?? "";
  return blockProblemText({ code, messageKey, params }, port, blockId, fallback, t);
}

/** Why a block failed in a run (UI_GUIDE.md §2.3): its coded message, else the code, else a general text. */
export function nodeErrorText(
  error: NodeError | undefined,
  t: TFunction,
  blockId?: string,
): string {
  if (error === undefined || error.code === null) return t("run_error.unknown");
  const { code, messageKey, params } = error;
  const fallback = t("run_error.code", { code });
  if (messageKey === null) return fallback;
  const port = params["port_id"];
  const portId = typeof port === "string" ? port : "";
  return blockProblemText({ code, messageKey, params }, portId, blockId, fallback, t);
}
