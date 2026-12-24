// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/csv.ts — one CSV cell, safe to open in a spreadsheet (RFC 4180).

/** Text a spreadsheet reads as a number, never as a formula: `-1.23`, `+5`, `-1e-05`. */
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const FORMULA = /^[=+\-@\t\r]/;

/** Other text that would start a formula gets a leading `'`. */
export function csvCell(value: string): string {
  const safe = FORMULA.test(value) && !NUMBER.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}
