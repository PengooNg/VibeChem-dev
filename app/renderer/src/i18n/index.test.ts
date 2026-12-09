// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/i18n/index.test.ts — the `?lng=` start-up language (T4.10).
import { describe, expect, it } from "vitest";

import { initialLanguage } from ".";

describe("initialLanguage", () => {
  it("reads ja and vi from the query", () => {
    expect(initialLanguage("?lng=ja")).toBe("ja");
    expect(initialLanguage("?theme=dark&lng=vi")).toBe("vi");
  });

  it("falls back to en for nothing or an unknown code", () => {
    expect(initialLanguage("")).toBe("en");
    expect(initialLanguage("?lng=fr")).toBe("en");
  });
});
