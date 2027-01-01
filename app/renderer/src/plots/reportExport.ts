// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/reportExport.ts — what the report dialog asks of the engine: a preview, and the
// file (DATA_MODEL.md §2.9 `kind: report`). PDF is the engine's HTML, printed by the main process.
import i18next from "i18next";

import { EngineRequestError, getEngineConnection, request } from "@/api/client";
import { pollExport } from "@/api/exportPoll";
import { type Language, LANGUAGES } from "@/i18n";
import { safeFileName } from "@/state/execution";
import { usePipeline } from "@/state/pipeline";
import { flush, useProject } from "@/state/project";

export const REPORT_TYPES = ["html", "pdf", "md", "txt"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const REPORT_BIB_FORMATS = ["bibtex", "ris"] as const;
export type ReportBibFormat = (typeof REPORT_BIB_FORMATS)[number];
export type ReportScope = "project" | "pipeline" | "selected_blocks" | "single_block";
export type ReportForm = "summary" | "full" | "methods_text";
export type ReportNumberFormat = "sigfigs" | "decimals";

export interface ReportChoices {
  scope: ReportScope;
  form: ReportForm;
  type: ReportType;
  language: Language;
  /** The blocks of `selected_blocks`, or the one of `single_block`. */
  nodeIds: readonly string[];
  number_format: ReportNumberFormat;
  precision: number;
  decimal_sign: "." | ",";
  include_canvas_image: boolean;
  include_settings: boolean;
  include_warnings: boolean;
  include_tables: boolean;
  include_plots: boolean;
  include_versions: boolean;
  include_seed: boolean;
  include_bibliography: boolean;
  bib_format: ReportBibFormat;
}

/** What a saved preset holds: every choice but the blocks, which belong to one pipeline. */
export type ReportPresetChoices = Omit<ReportChoices, "nodeIds">;
export interface ReportPreset {
  name: string;
  choices: ReportPresetChoices;
}

const PRESETS_KEY = "vibechem.reportPresets";

/** The values each choice can take; a stored preset with any other one is not offered. */
const PRESET_VALUES: { [K in keyof ReportPresetChoices]: (value: unknown) => boolean } = {
  scope: oneOf(["project", "pipeline", "selected_blocks", "single_block"]),
  form: oneOf(["summary", "full", "methods_text"]),
  type: oneOf(REPORT_TYPES),
  language: oneOf(LANGUAGES),
  number_format: oneOf(["sigfigs", "decimals"]),
  precision: (value) => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 15,
  decimal_sign: oneOf([".", ","]),
  include_canvas_image: oneOf([true, false]),
  include_settings: oneOf([true, false]),
  include_warnings: oneOf([true, false]),
  include_tables: oneOf([true, false]),
  include_plots: oneOf([true, false]),
  include_versions: oneOf([true, false]),
  include_seed: oneOf([true, false]),
  include_bibliography: oneOf([true, false]),
  bib_format: oneOf(REPORT_BIB_FORMATS),
};

function oneOf(values: readonly unknown[]): (value: unknown) => boolean {
  return (value) => values.includes(value);
}

function isPreset(value: unknown): value is ReportPreset {
  const { name, choices } = Object(value) as Partial<ReportPreset>;
  const given = Object(choices) as Record<string, unknown>;
  return (
    typeof name === "string" &&
    name !== "" &&
    Object.entries(PRESET_VALUES).every(([key, allowed]) => allowed(given[key]))
  );
}

/** The presets kept on this machine, by name; damaged ones are left out. */
export function readReportPresets(): ReportPreset[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PRESETS_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter(isPreset) : [];
  } catch (error) {
    console.warn("[report] saved presets not read", error);
    return [];
  }
}

/** Keeps exactly these presets; `false` when this machine's storage refuses them. */
export function writeReportPresets(presets: readonly ReportPreset[]): boolean {
  try {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
    return true;
  } catch (error) {
    console.warn("[report] presets not saved", error);
    return false;
  }
}

/** The sections of the texts that a report names things from. */
const REPORT_TEXTS = [["blocks"], ["warnings"], ["metrics", "names"]] as const;

/** The names of blocks, settings, metrics and warnings as the app shows them, by i18n key. */
export function reportLabels(language: Language): Record<string, string> {
  const found: Record<string, string> = {};
  const add = (key: string, value: unknown) => {
    if (typeof value === "string") {
      if (!/\.(tip|search)$/.test(key)) found[key] = value;
    } else if (typeof value === "object" && value !== null) {
      for (const [name, item] of Object.entries(value)) add(`${key}.${name}`, item);
    }
  };
  // English first: it stands in for a text that a user's translation file does not have.
  for (const lng of new Set(["en", language])) {
    for (const path of REPORT_TEXTS)
      add(path.join("."), i18next.getResource(lng, "common", path.join(".")));
  }
  return found;
}

/** `ReportOptions` of the engine, which refuses any other field. */
export function reportOptions(choices: ReportChoices): Record<string, unknown> {
  const {
    scope,
    form,
    nodeIds,
    number_format,
    decimal_sign,
    include_canvas_image,
    include_settings,
    include_warnings,
    include_tables,
    include_plots,
    include_versions,
    include_seed,
    include_bibliography,
    bib_format,
  } = choices;
  const precision = Math.min(
    15,
    Math.max(number_format === "sigfigs" ? 1 : 0, Math.round(Number(choices.precision) || 0)),
  );
  return {
    language: choices.language,
    labels: reportLabels(choices.language),
    number_format,
    precision,
    decimal_sign,
    scope,
    form,
    include_canvas_image,
    include_settings,
    include_warnings,
    include_tables,
    include_plots,
    include_versions,
    include_seed,
    include_bibliography,
    bib_format,
    ...(scope === "selected_blocks" ? { node_ids: [...nodeIds] } : {}),
    ...(scope === "single_block" ? { node_id: nodeIds[0] } : {}),
  };
}

/** Extract the BibTeX or RIS citation block from a rendered HTML report preview, if present. */
export function extractCitationsFromHtml(html: string): string | null {
  if (html.trim() === "") return null;
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const scoped = doc.querySelector('section[id^="bibliography"] pre')?.textContent?.trim() ?? "";
    if (scoped !== "") return scoped;
    for (const pre of doc.querySelectorAll("pre")) {
      const candidate = pre.textContent?.trim() ?? "";
      if (/^@[a-z]+\{|^(?:TY\s{2}-)/im.test(candidate)) return candidate;
    }
    return null;
  }
  const match = /<section\b[^>]*\bid="bibliography[^"]*"[^>]*>[\s\S]*?<pre>([\s\S]*?)<\/pre>/i.exec(
    html,
  );
  const raw = match?.[1]?.trim() ?? "";
  if (raw === "") return null;
  return raw
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

/** The type the engine writes. */
const written = (type: ReportType) => (type === "pdf" ? "html" : type);

/** The open project and pipeline, saved: the engine reports what is in its files. */
async function current() {
  const project = useProject.getState().project;
  const meta = usePipeline.getState().meta;
  if (project === null || meta === null) throw new EngineRequestError(0);
  await flush();
  return { projectId: project.project_id, pipelineId: meta.pipeline_id };
}

export async function previewReport(choices: ReportChoices): Promise<string> {
  const { projectId, pipelineId } = await current();
  const connection = await getEngineConnection();
  const route = "/api/v1/projects/{project_id}/exports/preview";
  const { html } = await request(connection, "post", route, {
    path: { project_id: projectId },
    body: {
      pipeline_id: pipelineId,
      format: written(choices.type),
      options: reportOptions(choices),
    },
  });
  return html;
}

/**
 * Ask where to save the report and write it; its path, or `null` when the user cancels. `signal` ends
 * the wait for the engine.
 */
export async function saveReport(
  title: string,
  choices: ReportChoices,
  signal?: AbortSignal,
): Promise<string | null> {
  const bridge = window.vibechem;
  if (bridge === undefined) throw new EngineRequestError(0);
  const { type } = choices;
  const pipeline = safeFileName(usePipeline.getState().meta?.name ?? "", "pipeline");
  const name = `${pipeline}-report.${type}`;
  const target = await bridge.saveFile(title, name, type);
  if (target === null) return null;

  const { projectId, pipelineId } = await current();
  const write = async (outputPath: string) => {
    const connection = await getEngineConnection();
    const job = await request(connection, "post", "/api/v1/projects/{project_id}/exports", {
      path: { project_id: projectId },
      body: {
        kind: "report",
        format: written(type),
        pipeline_id: pipelineId,
        output_path: outputPath,
        options: reportOptions(choices),
      },
    });
    return pollExport(connection, projectId, job, { signal });
  };
  if (type !== "pdf") return write(target);

  const { reportTempPath, printReportPdf } = bridge;
  if (reportTempPath === undefined || printReportPdf === undefined) throw new EngineRequestError(0);
  try {
    await write(await reportTempPath());
    await printReportPdf(target);
    return target;
  } catch (error) {
    await bridge.discardReport?.().catch(() => undefined); // the first error is the one to show
    throw error;
  }
}
