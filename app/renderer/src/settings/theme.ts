// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/theme.ts — Day & Night theme state (plan_phase7.md §4, DC-12/DC-14):
// `data-theme` on the root, saved in localStorage, legacy 4-theme values migrated cleanly,
// and synced to Electron nativeTheme.
import { create } from "zustand";

import { flushThemeRedraws } from "@/plots/palette";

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
  try {
    const saved = normalizeTheme(localStorage.getItem(KEY));
    if (saved !== null) return saved;
  } catch {
    // Private or unavailable storage: fall back to the OS preference.
  }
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

/** Where the reveal starts, in viewport px. */
export interface RevealOrigin {
  x?: number;
  y?: number;
}

/** The choice the browser has not applied yet: it runs the update a moment after `setTheme`. */
let requested: Theme | null = null;
/** The running reveal; an older one that it cut short must not clean up after it. */
let reveal: ViewTransition | null = null;

/**
 * Whether the user wants less motion, by the operating system or in All settings, which
 * appSettings.ts puts on `<html>`. Components follow it with `useEffectiveReducedMotion`.
 */
export const prefersReducedMotion = (): boolean =>
  document.documentElement.dataset["motion"] === "reduced" ||
  (typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches);

function clearReveal(): void {
  const root = document.documentElement;
  delete root.dataset["themeTransition"];
  for (const name of ["x", "y", "r"]) root.style.removeProperty(`--theme-reveal-${name}`);
}

/** Tells index.css which animation to run: a fade, or a circle that reaches the farthest corner. */
function prepareReveal({ x, y }: RevealOrigin): void {
  clearReveal();
  const root = document.documentElement;
  if (prefersReducedMotion()) {
    root.dataset["themeTransition"] = "fade";
  } else if (x !== undefined && y !== undefined) {
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    root.style.setProperty("--theme-reveal-x", `${String(x)}px`);
    root.style.setProperty("--theme-reveal-y", `${String(y)}px`);
    root.style.setProperty("--theme-reveal-r", `${String(radius)}px`);
    root.dataset["themeTransition"] = "circle";
  }
}

/** Applies and persists a theme choice, revealed from `options` where the browser can animate it. */
export function setTheme(theme: Theme, options: RevealOrigin = {}): void {
  const update = (): void => {
    useTheme.setState({ theme });
    apply(theme);
    try {
      localStorage.setItem(KEY, theme);
    } catch {
      // Private or unavailable storage: keep the in-memory theme and repaint plots.
    }
    // Canvases do not follow CSS: repaint them before the browser takes the new snapshot.
    flushThemeRedraws();
    if (requested === theme) requested = null;
  };
  if (typeof document.startViewTransition !== "function") {
    update();
    return;
  }
  requested = theme;
  prepareReveal(options);
  const transition = document.startViewTransition(update);
  reveal = transition;
  const settled = (): void => {
    if (reveal !== transition) return;
    reveal = null;
    clearReveal();
  };
  // `ready` rejects with an AbortError when a newer reveal cuts this one short; a failed `update`
  // still surfaces through `updateCallbackDone`.
  transition.ready.catch(() => undefined);
  transition.finished.then(settled, settled);
}

/** Switches between Day and Night; returns the theme now chosen. */
export function toggleTheme(options?: RevealOrigin): Theme {
  const next = isDarkTheme(requested ?? useTheme.getState().theme) ? "daylight" : "moonlight";
  setTheme(next, options);
  return next;
}
