// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/format.ts — numbers and copied text of the result viewers (UI_GUIDE.md §0 C3, C15).
import { formatValue } from "@/plots/units";

import type { TableCell, TableColumnData } from "./types";

/** `text` with a decimal comma, and points between the thousands. */
export const withComma = (text: string): string =>
  text.replace(/[.,]/g, (mark) => (mark === "." ? "," : "."));

/** Counts stay exact with thousands separators; other values get `digits` significant figures. */
export function formatNumber(value: number, digits = 3, comma = false): string {
  const text = Number.isSafeInteger(value)
    ? value.toLocaleString("en-US")
    : formatValue(value, digits);
  return (comma ? withComma(text) : text).replaceAll("-", "−");
}

/**
 * The same for a number read beside others, such as a metric: it keeps its trailing zeros, so all
 * show the same precision (`0.200` beside `0.202`).
 */
export function formatMetric(value: number, digits = 3, comma = false): string {
  const text = Number.isInteger(value) ? "" : value.toPrecision(digits);
  if (!/^-?[\d.]+$/.test(text)) return formatNumber(value, digits, comma);
  return (comma ? withComma(text) : text).replaceAll("-", "−");
}

export function isMissing(cell: TableCell | undefined): boolean {
  return (
    cell === undefined || cell === null || cell === "" || (typeof cell === "number" && isNaN(cell))
  );
}

/**
 * A spreadsheet runs pasted text that starts like a formula, and these cells come from data files: an
 * apostrophe keeps it text. A signed number stays one.
 */
const asText = (text: string) =>
  /^[=+\-@]/.test(text) && !Number.isFinite(Number(text)) ? `'${text}` : text;

/** Tab-separated text at full precision, for a spreadsheet; a missing value is an empty cell. */
export function toTsv(
  columns: readonly TableColumnData[],
  rows: readonly (readonly TableCell[])[],
): string {
  const clean = (text: string) => asText(text.replace(/[\t\r\n]+/g, " "));
  const head = columns.map((c) => clean(c.unit ? `${c.label} (${c.unit})` : c.label));
  const text = (cell: TableCell) => (typeof cell === "string" ? clean(cell) : String(cell));
  const body = rows.map((row) => row.map((cell) => (isMissing(cell) ? "" : text(cell))).join("\t"));
  return [head.join("\t"), ...body].join("\n");
}

/**
 * Put text on the clipboard; `false` when the browser refused. The app denies every web permission
 * (main/security.ts), `navigator.clipboard` included, so this answers a `copy` event instead.
 */
export function copyText(text: string): boolean {
  let copied = false;
  const onCopy = (event: ClipboardEvent) => {
    if (event.clipboardData === null) return;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
    event.stopImmediatePropagation();
    copied = true;
  };
  document.addEventListener("copy", onCopy, true);
  try {
    document.execCommand("copy");
  } finally {
    document.removeEventListener("copy", onCopy, true);
  }
  return copied;
}
