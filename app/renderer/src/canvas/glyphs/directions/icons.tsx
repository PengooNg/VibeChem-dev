// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/glyphs/directions/icons.tsx — dev-only action icons for the T4.06r mocks:
// authored on the glyph grid (24 px, 1.5 px stroke, round caps), replacing Unicode ▶ ■ ! (craft-floor
// ban). Lucide is not installed; the pick decides whether these or Lucide (UI_GUIDE §4.1) ship.
const PATHS = {
  play: "M8 5.5v13l10.5-6.5z",
  runTo: "M6 5.5v13l9-6.5zM18 5.5v13",
  stepNext: "M5 5.5v13l7.5-6.5zM13 5.5v13l7.5-6.5z",
  auto: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4",
  group: "M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3M9 9h6v6H9z",
  export: "M12 4v11M7.5 8.5 12 4l4.5 4.5M5 14v5.5h14V14",
  stop: "M7 7h10v10H7z",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20 20",
  alert: "M12 4 21 19.5H3zM12 10v4.5M12 17.2v.1",
  chevron: "M9 6l6 6-6 6",
  plus: "M12 5v14M5 12h14",
} as const;

export type IconName = keyof typeof PATHS;

/** `play` and `runTo` triangles sit 1 px right of the box centre (UI_GUIDE §0 C14). */
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const optical = name === "play" || name === "runTo" ? "translate(1 0)" : undefined;
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} transform={optical} />
    </svg>
  );
}
