// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/previewPayloads.ts — turns a live preview (DATA_MODEL.md §2.8) into what the
// shared result viewers draw, so the panel shows results the way the drawer does. Pure.
import type { TFunction } from "i18next";

import type { Schemas } from "@/api/client";
import { codedText } from "@/api/errorText";
import { signalLabel } from "@/plots/units";
import type { BoxSummary, PlotSeriesData, TableData, ViewerPayload } from "@/viewers/types";

import { sampleRows } from "./spectraPath";
import type { LivePreviewResponse } from "./useLivePreview";

/** Lines drawn per side; a small plot with more is only slower, not clearer. */
const MAX_LINES = 60;

export interface PreviewPayloads {
  payloads: ViewerPayload[];
  /** The plot shows some of the spectra only. */
  lines: { shown: number; total: number } | null;
}

type Rows = readonly (readonly (number | null)[])[];
const toLine = (row: readonly (number | null)[]) => row.map((v) => v ?? Number.NaN);

function spectra(preview: LivePreviewResponse, sameSamples: boolean, t: TFunction) {
  const axis = preview.axis ?? [];
  const x = preview.after_axis ?? axis;
  // A row without a value per axis point cannot be placed on the axis.
  const fitting = (rows: Rows | null | undefined, points: readonly number[]) =>
    (rows ?? []).filter((row) => row.length === points.length && row.length > 0);
  const before = fitting(preview.before, axis);
  const after = fitting(preview.after, x);
  const total = Math.max(preview.n_total_rows, before.length);
  const paired = sameSamples && before.length === after.length;
  const drawn = sampleRows(before, MAX_LINES);
  const payload: ViewerPayload = {
    kind: "spectra",
    data: {
      x,
      after: sampleRows(after, MAX_LINES).map(toLine),
      ...(before.length === 0 ? {} : { before: drawn.map(toLine) }),
      ...(preview.after_axis == null ? {} : { beforeX: axis }),
      ...(paired
        ? { sampleIds: sampleRows(preview.sample_ids ?? [], MAX_LINES) }
        : { unpaired: true }),
      xUnit: preview.axis_unit ?? "index",
      yLabel: signalLabel("", t),
    },
  };
  return { payload, lines: drawn.length < total ? { shown: drawn.length, total } : null };
}

/** The five numbers of a box, from columns named as the engine (`q1`) or `stats.describe` (`q25`) does. */
function boxesOf({ columns, rows }: Schemas["TablePreview"]): PlotGroup[] {
  return rows.flatMap((row) => {
    const at = (...names: string[]) => {
      const cell = names.map((name) => row[columns.indexOf(name)]).find((c) => c !== undefined);
      return cell === undefined || cell === "" ? Number.NaN : Number(cell);
    };
    const summary: BoxSummary = {
      n: at("n", "count"),
      min: at("min"),
      q1: at("q1", "q25"),
      median: at("median"),
      q3: at("q3", "q75"),
      max: at("max"),
    };
    const { min, q1, median, q3, max } = summary;
    if (![min, q1, median, q3, max].every(Number.isFinite)) return [];
    return [{ label: row[columns.indexOf("group")] ?? "", values: [], summary }];
  });
}
type PlotGroup = Extract<PlotSeriesData, { plot: "box" }>["groups"][number];

/** Columns that repeat a setting. */
const ECHOES = new Set(["test", "method", "alternative", "alpha", "confidence", "ss_type"]);

/** The name of a number or column of a statistic; a column of the user stays as it is. */
function statisticName(name: string, t: TFunction): string {
  const own = t(`metrics.statistics.${name}`, { defaultValue: name });
  return t(`panel.preview.columns.${name}`, { defaultValue: own });
}

function table(
  { columns, rows }: Schemas["TablePreview"],
  ofStatistic: boolean,
  t: TFunction,
): TableData {
  const shown = columns.flatMap((name, i) =>
    ofStatistic && ECHOES.has(name) ? [] : [{ name, i }],
  );
  return {
    columns: shown.map(({ name, i }) => ({
      id: String(i),
      label: ofStatistic ? statisticName(name, t) : name,
    })),
    rows: rows.map((row) =>
      shown.map(({ name, i }) => {
        const cell = row[i] ?? null;
        if (ofStatistic && name === "group" && cell === "all" && rows.length === 1) {
          return t("panel.preview.all");
        }
        if (!ofStatistic || name !== "reject_h0") return cell;
        return t(String(cell).toLowerCase() === "true" ? "panel.preview.yes" : "panel.preview.no");
      }),
    ),
  };
}

/** The groups of a statistic as boxes, its numbers and its table. */
function statistics(preview: LivePreviewResponse, t: TFunction): ViewerPayload[] {
  const { stats } = preview;
  const given: PlotGroup[] = (stats?.groups ?? []).map(({ label, values, ...summary }) => ({
    label,
    values,
    summary,
  }));
  const groups = given.length > 0 || preview.table == null ? given : boxesOf(preview.table);
  const metrics = Object.entries(stats?.metrics ?? {});
  return [
    ...(groups.length > 0
      ? [
          {
            kind: "plot" as const,
            data: {
              plot: "box" as const,
              // Without a grouping the engine calls the one group "all".
              groups: groups.map((g) =>
                groups.length === 1 && g.label === "all"
                  ? { ...g, label: t("panel.preview.all") }
                  : g,
              ),
              xLabel: t("panel.preview.group", { defaultValue: "Group" }),
              yLabel: t("panel.preview.value", { defaultValue: "Value" }),
            },
          },
        ]
      : []),
    ...(metrics.length > 0
      ? [
          {
            kind: "numbers" as const,
            data: {
              items: metrics.map(([id, value]) => ({
                id,
                label: statisticName(id, t),
                value,
              })),
            },
          },
        ]
      : []),
  ];
}

/** The rule of the split, and which samples went where. */
function split(counts: Schemas["SplitPreview"], t: TFunction): ViewerPayload[] {
  const { train_ids: train, test_ids: test } = counts;
  return [
    ...(counts.groups_respected
      ? [
          {
            kind: "text" as const,
            data: {
              tone: "good" as const,
              verdict: t("panel.preview.groups_kept", {
                defaultValue: "Samples of one group always stay in the same part.",
              }),
            },
          },
        ]
      : []),
    {
      kind: "table",
      data: {
        columns: [
          { id: "train", label: t("panel.preview.train", { defaultValue: "Training" }) },
          { id: "test", label: t("panel.preview.test", { defaultValue: "Test" }) },
        ],
        rows: Array.from({ length: Math.max(train.length, test.length) }, (_, i) => [
          train[i] ?? null,
          test[i] ?? null,
        ]),
        totalRows: Math.max(counts.n_train, counts.n_test),
      },
    },
  ];
}

function warning({ code, params }: Schemas["CodedWarning"], t: TFunction): ViewerPayload {
  // `vibechem_core.errors.message_key`: the first word of the code is the area.
  const [area = "", ...name] = code.toLowerCase().split("_");
  const verdict = codedText(`warnings.${area}.${name.join("_")}`, params, t);
  return { kind: "text", data: { tone: "warning", verdict } };
}

/** `sameSamples`: spectrum n after the block is spectrum n before it (`keepsSamples`). */
export function previewPayloads(
  preview: LivePreviewResponse,
  sameSamples: boolean,
  t: TFunction,
): PreviewPayloads {
  const payloads: ViewerPayload[] = [];
  let lines: PreviewPayloads["lines"] = null;
  if (preview.kind === "spectra_before_after") {
    const drawn = spectra(preview, sameSamples, t);
    payloads.push(drawn.payload);
    lines = drawn.lines;
  } else if (preview.kind === "split" && preview.split_counts != null) {
    payloads.push(...split(preview.split_counts, t));
  } else if (preview.kind === "stats") payloads.push(...statistics(preview, t));
  if ((preview.kind === "stats" || preview.kind === "table") && preview.table != null) {
    const { rows } = preview.table;
    const ofStatistic = preview.kind === "stats";
    // One line of a test is what its numbers above say.
    if (rows.length !== 1 || Object.keys(preview.stats?.metrics ?? {}).length === 0) {
      payloads.push({ kind: "table", data: table(preview.table, ofStatistic, t) });
    }
  }
  payloads.push(...(preview.warnings ?? []).map((w) => warning(w, t)));
  return { payloads, lines };
}
