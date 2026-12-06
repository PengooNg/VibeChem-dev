// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/theme.ts — the chosen theme (UI_GUIDE §1.2): `data-theme` on the root,
// saved in this machine's app storage, the window chrome follows it (main/index.ts, nativeTheme).
import { create } from "zustand";

export const THEMES = ["daylight", "golden-hour", "moonlight", "campfire"] as const;
export type Theme = (typeof THEMES)[number];

const KEY = "vibechem.theme";
const DARK: ReadonlySet<Theme> = new Set(["moonlight", "campfire"]);

function isTheme(value: unknown): value is Theme {
  return THEMES.includes(value as Theme);
}

/** The saved choice; on first start the OS look: moonlight when it is dark, else daylight. */
export function initialTheme(): Theme {
  const saved = localStorage.getItem(KEY);
  if (isTheme(saved)) return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "moonlight" : "daylight";
}

function apply(theme: Theme): void {
  document.documentElement.dataset["theme"] = theme;
  window.vibechem?.setTheme(DARK.has(theme) ? "dark" : "light").catch((error: unknown) => {
    console.error("[theme] window chrome not updated", error);
  });
}

export const useTheme = create<{ theme: Theme }>(() => ({ theme: "golden-hour" }));

/** Applies the saved or OS theme before the first render; saves nothing. */
export function startTheme(): void {
  const theme = initialTheme();
  useTheme.setState({ theme });
  apply(theme);
}

/** The user's pick in settings: applied at once and kept for the next start. */
export function setTheme(theme: Theme): void {
  useTheme.setState({ theme });
  apply(theme);
  localStorage.setItem(KEY, theme);
}
