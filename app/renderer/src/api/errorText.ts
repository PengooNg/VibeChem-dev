// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/api/errorText.ts — the user-visible message of a failed engine request.
import type { TFunction } from "i18next";

import { signalLabel, unitSymbol } from "@/plots/units";
import { usePipeline } from "@/state/pipeline";
import type { NodeError } from "@/state/run";

import { EngineRequestError, type Problem, type Schemas } from "./client";
import { brokenRule } from "./settingRules";

type Params = Readonly<Record<string, unknown>>;
/** A setting of a block: `label_key` is `blocks.<id>.params.<param_id>`. */
type Setting = Readonly<{ param_id: string; label_key: string }>;

/** The engine's coded message when the app has its text, else a general one. */
export function errorText(error: Error, t: TFunction): string {
  if (!(error instanceof EngineRequestError) || error.status === 0) {
    return t("errors.engine.unreachable");
  }
  const fallback = t("errors.engine.request_failed");
  const problem = error.problem;
  if (problem === undefined) return fallback;
  return (
    refusedRunText(problem, t) ?? codedText(problem.message_key, problem.params, t, { fallback })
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

// ---- Values of a message, in the words of the screen ----

/** What a port carries, by port type; ports go by their own id (`errors.detail.port.*`). */
const PORT_TYPES: Readonly<Record<string, string>> = {
  Spectra: "spectra",
  Table: "table",
  Model: "model",
  Transform: "transform",
  Folds: "folds",
  Results: "results",
  ImageCube: "image_cube",
  Figure: "figures",
};
const PORTS = new Set(["port", "to_port", "from_port", "port_id"]);

/** "256 points, 1100 to 2500 nm", as the engine describes an axis for its log. */
const AXIS = /^(\d+) points, (\S+) to (\S+) (\S+)$/;

/** An axis or a signal unit that was expected or found. */
function expectedText(value: string, t: TFunction): string {
  const axis = AXIS.exec(value);
  if (axis !== null) {
    const [, count, from, to, unit = ""] = axis;
    return t("errors.detail.axis", { count, from, to, unit: unitSymbol(unit) })
      .replaceAll(/ {2,}/g, " ")
      .replaceAll(" ,", ",");
  }
  return ["absorbance", "reflectance", "transmittance", "counts"].includes(value)
    ? signalLabel(value, t).toLowerCase()
    : value;
}

/** A metric as the results name it: `secv`, `bias_p`, or `sensitivity` of one class. */
function metricText(metric: string, className: unknown, t: TFunction): string {
  const base = metric.replace(/_(?:cv|p|c)$/, "");
  const named = [metric, `${base}_cv`]
    .map((name) => t(`metrics.names.${name}`, { defaultValue: "" }))
    .find((name) => name !== "");
  if (named === undefined)
    return base.startsWith("r_") ? `r (${base.slice(2)})` : base.toUpperCase();
  return typeof className === "string"
    ? `${named.replace(/\s*[(（].*$/, "")} (${className})`
    : named;
}

/** `params` of a coded message as the user knows them: names on the screen, rounded numbers. */
function shownValues(params: Params, t: TFunction): Record<string, unknown> {
  const text = (name: string, value: unknown): unknown => {
    if (typeof value === "number") {
      return Number.isInteger(value) ? value : Number(value.toPrecision(2));
    }
    if (Array.isArray(value)) return value.join(", ");
    if (typeof value !== "string") return value;
    if (PORTS.has(name)) {
      return t(`errors.detail.port.${value === "" ? "spectra" : value}`, { defaultValue: value });
    }
    if (name === "from_type" || name === "to_type") {
      return t(`errors.detail.port.${PORT_TYPES[value] ?? ""}`, { defaultValue: value });
    }
    if (name === "kind") return t(`canvas.exec_group.${value}`, { defaultValue: value });
    if (name === "set") return t(`errors.detail.set.${value}`, { defaultValue: value });
    if (name === "expected" || name === "found") return expectedText(value, t);
    if (name === "metric") return metricText(value, params["class"], t);
    return value;
  };
  return Object.fromEntries(
    Object.entries(params).map(([name, value]) => [name, text(name, value)]),
  );
}

/** Messages whose `reason` has a sentence of its own, as `errors.detail.<group>.<reason>`. */
const BY_REASON: Readonly<Record<string, string>> = {
  "errors.block.stats_insufficient_samples": "stats",
  "errors.block.class_too_small": "classes",
  "errors.pipeline.group_member_invalid": "member",
  "errors.pipeline.validation_required": "needs_validation",
};

/** What an input lacks (`requirement` of `BLOCK_INPUT_REQUIREMENT_MISSING`), and what to do. */
function requirementKey({ requirement, expected }: Params): string {
  const missing = String(requirement);
  if (missing === "y" && expected === "one column") return "errors.block.requirement.y_column";
  if (missing === "y" && expected !== undefined) return "errors.block.requirement.y_named";
  if (missing.startsWith("metadata:")) return "errors.detail.rule.numeric_column";
  return `errors.block.requirement.${missing}`;
}

/**
 * The text of a coded error or warning (`errors.*`, `warnings.*`) with every value in the user's
 * words. `paramsKey` is `blocks.<id>.params.`, where the settings of the block have their labels.
 */
export function codedText(
  messageKey: string,
  params: Params,
  t: TFunction,
  { paramsKey, fallback }: { paramsKey?: string; fallback?: string } = {},
): string {
  if (messageKey === "errors.block.param_invalid") return settingText(params, paramsKey ?? "", t);
  const { reason, group } = params;
  const keys = [messageKey];
  const detail = BY_REASON[messageKey];
  if (detail !== undefined && typeof reason === "string") {
    keys.unshift(`errors.detail.${detail}.${reason}`);
    if (typeof group === "string" && group !== "" && group !== "all") {
      keys.unshift(`errors.detail.${detail}.${reason}_in_group`);
    }
  }
  if (messageKey === "errors.block.input_requirement_missing" && "requirement" in params) {
    keys.unshift(requirementKey(params));
  }
  return t(keys, {
    ...shownValues(params, t),
    defaultValue:
      fallback ??
      t(messageKey.startsWith("warnings.") ? "canvas.check_result" : "run_error.unknown"),
  });
}

/** Why a setting is refused (`BLOCK_PARAM_INVALID`), without its name: it stands at the setting. */
export function settingText(params: Params, paramsKey: string, t: TFunction): string {
  const { param_id: param, reason } = params;
  if (param === "dataset_id") return t("errors.block.param_invalid_reason.no_dataset");
  const rule = reason === "constraint" ? brokenRule(params) : null;
  if (rule !== null) {
    const label = (id: string | undefined): string =>
      id === undefined ? "" : t(`${paramsKey}${id}`, { defaultValue: id });
    const { setting, other } = rule.values;
    return t(`errors.detail.rule.${rule.key}`, {
      ...rule.values,
      setting: label(setting),
      other: label(other),
    });
  }
  return t([`errors.block.param_invalid_reason.${String(reason)}`, "errors.block.param_invalid"]);
}

/** What is wrong at one setting, for the line under its control. */
export function fieldErrorText(
  { reason, constraint }: { reason: string; constraint?: string | undefined },
  param: Setting,
  t: TFunction,
): string {
  const paramsKey = param.label_key.slice(0, -param.param_id.length);
  return settingText({ param_id: param.param_id, reason, constraint }, paramsKey, t);
}

/** An issue of the engine at one setting, for the same line. */
export function fieldIssueText(
  { message_key, port_id, params }: Schemas["Issue"],
  param: Setting,
  t: TFunction,
): string {
  const port = port_id ?? "";
  const paramsKey = param.label_key.slice(0, -param.param_id.length);
  return codedText(message_key, { port, to_port: port, ...params }, t, { paramsKey });
}

/** A coded problem of a block, found before a run or in one, with its setting in words. */
function blockProblemText(
  messageKey: string,
  params: Params,
  blockId: string | undefined,
  t: TFunction,
): string {
  const paramsKey = `blocks.${blockId ?? ""}.params.`;
  const text = codedText(messageKey, params, t, { paramsKey });
  const { param_id: param } = params;
  if (messageKey !== "errors.block.param_invalid" || typeof param !== "string") return text;
  const name = t(`${paramsKey}${param}`, { defaultValue: "" });
  // “A” must be smaller than “B” names its settings already
  return name === "" || text.includes(name) ? text : t("errors.detail.setting", { name, text });
}

/** A validation issue as the user reads it, on the canvas and in a refused run alike. */
export function issueText(
  issue: Schemas["Issue"],
  blockId: string | undefined,
  t: TFunction,
): string {
  // Port messages name the port; an issue carries it beside its params (U06).
  const port = issue.port_id ?? "";
  const params = { port, to_port: port, ...issue.params };
  return blockProblemText(issue.message_key, params, blockId, t);
}

/** Why a block failed in a run (UI_GUIDE.md §2.3): its coded message, else a general text. */
export function nodeErrorText(
  error: NodeError | undefined,
  t: TFunction,
  blockId?: string,
): string {
  if (error?.messageKey == null) return t("run_error.unknown");
  const port = error.params["port_id"] ?? "";
  return blockProblemText(error.messageKey, { port, to_port: port, ...error.params }, blockId, t);
}

/** Sentences for the English details of a refused import (`REQUEST_INVALID`), by their wording. */
const IMPORT_DETAILS: readonly (readonly [RegExp, string])[] = [
  [/^Duplicate sample IDs in (?<file>.+?): (?<ids>.+)$/, "duplicate_ids"],
  [/^Sample IDs .*differ only in leading zeros: (?<ids>.+)$/, "zero_ids"],
  [/^Empty sample ID/, "empty_id"],
  [/^No sample ID in column/, "no_match"],
  [/^No column|sample-ID column/, "id_column"],
  [/^Cannot read (?<file>.+): [^:]*$/, "unreadable"],
];

/** Specific role refusals, by the wording of the engine's detail. */
const ROLE_DETAILS: readonly (readonly [RegExp, string, string])[] = [
  [
    /sample_ids must be unique/,
    "roles_duplicate_ids",
    "Some sample IDs appear more than once. Fix the duplicate IDs or choose a different Sample ID column.",
  ],
  [
    /strictly monotonic/,
    "roles_axis_order",
    "Variable axis values must strictly increase or decrease without duplicates. Check the column order or headers.",
  ],
  [
    /more than one role/,
    "roles_overlap",
    "A column has been assigned more than one role. Give each column a single role.",
  ],
  [
    /could not convert string to float/,
    "roles_non_numeric_axis",
    "Variable column headers could not be read as numeric axis values.",
  ],
];

/** Why reading files with these roles or settings was refused; `null` when the field has no text. */
export function importRefusalText(field: string, detail: string, t: TFunction): string | null {
  if (["body", "paths", "options"].includes(field)) {
    for (const [wording, key] of IMPORT_DETAILS) {
      const match = wording.exec(detail);
      if (match === null) continue;
      const { file = "", ids = "" } = match.groups ?? {};
      const values = { file: file.replace(/^.*[\\/]/, "").replaceAll("'", ""), ids };
      return t(`errors.import.refused.${key}`, values);
    }
  }
  if (field === "roles") {
    for (const [wording, key, defaultValue] of ROLE_DETAILS) {
      if (wording.test(detail)) {
        return t(`errors.import.refused.${key}`, { defaultValue });
      }
    }
  }
  const text = t(`errors.import.refused.${field}`, { defaultValue: "" });
  return text === "" ? null : text;
}
