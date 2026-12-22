// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/theme.ts — Day & Night theme state (plan_phase7.md §4, DC-12/DC-14):
// `data-theme` on the root, saved in localStorage, legacy 4-theme values migrated cleanly,
// and synced to Electron nativeTheme.
import { create } from "zustand";

export const THEMES = ["daylight", "moonlight"] as const;
export type Theme = (typeof THEMES)[number];

const KEY = "vibechem.theme";
const DARK: ReadonlySet<Theme> = new Set(["moonlight"]);

const LEGACY_MAP: Readonly<Record<string, Theme>> = {
  "golden-hour": "daylight",
  campfire: "moonlight",
};

/** Normalises current or legacy theme names; returns null for unknown values. */
export function normalizeTheme(value: unknown): Theme | null {
  if (typeof value !== "string") return null;
  if ((THEMES as readonly string[]).includes(value)) return value as Theme;
  return LEGACY_MAP[value] ?? null;
}

/** Whether a theme is the Night (dark) theme. */
export function isDarkTheme(theme: Theme): boolean {
  return DARK.has(theme);
}

/** The saved choice (with legacy migration); on first start follows OS dark/light preference. */
export function initialTheme(): Theme {
  const saved = normalizeTheme(localStorage.getItem(KEY));
  if (saved !== null) return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "moonlight" : "daylight";
}

function apply(theme: Theme): void {
  document.documentElement.dataset["theme"] = theme;
  window.vibechem?.setTheme(DARK.has(theme) ? "dark" : "light").catch((error: unknown) => {
    console.error("[theme] window chrome not updated", error);
  });
}

export const useTheme = create<{ theme: Theme }>(() => ({ theme: "daylight" }));

/** Applies the saved or OS theme before the first render; saves nothing. */
export function startTheme(): void {
  const theme = initialTheme();
  useTheme.setState({ theme });
  apply(theme);
}

/** Applies and persists a theme choice. */
export function setTheme(theme: Theme): void {
  useTheme.setState({ theme });
  apply(theme);
  localStorage.setItem(KEY, theme);
}
