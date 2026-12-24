// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/previewPayloads.ts — turns a live preview (DATA_MODEL.md §2.8) into what the
// shared result viewers draw, so the panel shows results the way the drawer does. Pure.
import type { TFunction } from "i18next";

import type { Schemas } from "@/api/client";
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

function table({ columns, rows }: Schemas["TablePreview"]): TableData {
  return { columns: columns.map((label, i) => ({ id: String(i), label })), rows };
}

/** What a statistic found, its groups as boxes, its numbers and its table. */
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
    ...(stats?.summary
      ? [{ kind: "text" as const, data: { tone: "info" as const, verdict: stats.summary } }]
      : []),
    ...(groups.length > 0
      ? [
          {
            kind: "plot" as const,
            data: {
              plot: "box" as const,
              groups,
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
                // `metrics.names.p_value` is the p-value of a permutation test.
                label:
                  id === "p_value"
                    ? t("panel.preview.p_value", { defaultValue: "p-value" })
                    : t(`metrics.names.${id}`, { defaultValue: id }),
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
  const verdict = t(`warnings.${area}.${name.join("_")}`, { ...params, defaultValue: code });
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
    payloads.push({ kind: "table", data: table(preview.table) });
  }
  payloads.push(...(preview.warnings ?? []).map((w) => warning(w, t)));
  return { payloads, lines };
}
