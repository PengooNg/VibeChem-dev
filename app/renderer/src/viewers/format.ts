// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/format.ts — numbers and copied text of the result viewers (UI_GUIDE.md §0 C3, C15).
import { formatValue } from "@/plots/units";

import type { TableCell, TableColumnData } from "./types";

/** Counts stay exact with thousands separators; other values get `digits` significant figures. */
export function formatNumber(value: number, digits = 3): string {
  const text = Number.isSafeInteger(value)
    ? value.toLocaleString("en-US")
    : formatValue(value, digits);
  return text.replaceAll("-", "−");
}

export function isMissing(cell: TableCell | undefined): boolean {
  return (
    cell === undefined || cell === null || cell === "" || (typeof cell === "number" && isNaN(cell))
  );
}

/** Tab-separated text at full precision, for a spreadsheet; a missing value is an empty cell. */
export function toTsv(
  columns: readonly TableColumnData[],
  rows: readonly (readonly TableCell[])[],
): string {
  const clean = (text: string) => text.replace(/[\t\r\n]+/g, " ");
  const head = columns.map((c) => clean(c.unit ? `${c.label} (${c.unit})` : c.label));
  const body = rows.map((row) =>
    row.map((cell) => (isMissing(cell) ? "" : clean(String(cell)))).join("\t"),
  );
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
