// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/focusRing.test.ts — C13 (UI_GUIDE.md §0): in Tailwind 4 `outline-none` also
// switches off a `focus-visible:outline-2` on the same element, so its focus ring never shows. The
// Block panel and every menu had lost theirs this way; neither jsdom nor axe can see it.
import { expect, it } from "vitest";

const SOURCES = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*"], {
  query: "?raw",
  import: "default",
  eager: true,
});

it("has no element whose own classes take its focus ring away", () => {
  expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
  const clashes = Object.entries(SOURCES).flatMap(([file, source]) =>
    [...source.matchAll(/"[^"\n]*"|`[^`]*`/g)]
      .map(([text]) => text.slice(1, -1).split(/\s+/))
      .filter((names) => names.includes("outline-none"))
      // `FOCUS` and `RING` are what the files call their ring when several elements share it.
      .filter((names) =>
        names.some((name) => /^(focus-visible:outline-2|\$\{(FOCUS|RING)\})$/.test(name)),
      )
      .map((names) => `${file}: ${names.slice(0, 4).join(" ")}`),
  );
  expect(clashes).toEqual([]);
});
