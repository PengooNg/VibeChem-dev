// SPDX-License-Identifier: GPL-3.0-or-later
// app/scripts/check-i18n.d.mts — types for check-i18n.mjs (used by check-i18n.test.ts).
export type FindingCode =
  | "MISSING_KEY"
  | "EMPTY_VALUE"
  | "PLACEHOLDER"
  | "UNKNOWN_KEY"
  | "UNUSED_KEY"
  | "LITERAL_TEXT"
  | "PARSE_ERROR";
export interface Finding {
  code: FindingCode;
  message: string;
}
export const LANGS: readonly string[];
/** Run every check against `<appDir>/renderer/src`; an empty result means the check passes. */
export function checkI18n(appDir: string): Finding[];
