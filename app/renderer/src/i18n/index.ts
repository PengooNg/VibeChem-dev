// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/i18n/index.ts — i18next set-up with the bundled EN/JA/VI/ZH string files; the chosen
// language is saved on this machine and `<html lang>` follows it (WCAG 3.1.1, R107 (a)).
// The Learn texts of all four load with the Learn content (learn/registry.ts).
import i18next from "i18next";
import { initReactI18next } from "react-i18next";

import enCommon from "./en/common.json";
import jaCommon from "./ja/common.json";
import viCommon from "./vi/common.json";
import zhCommon from "./zh/common.json";

export const LANGUAGES = ["en", "ja", "vi", "zh"] as const;
export type Language = (typeof LANGUAGES)[number];

const KEY = "vibechem.language";

export const resources = {
  en: { common: enCommon },
  ja: { common: jaCommon },
  vi: { common: viCommon },
  zh: { common: zhCommon },
} as const;

function savedLanguage(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch (error) {
    console.warn("[i18n] saved language not read", error);
    return null; // no storage: start in EN
  }
}

/** Language from a `?lng=ja` query (a QA aid), else the saved choice, else EN. */
export function initialLanguage(search: string, saved: string | null = null): Language {
  const lng = new URLSearchParams(search).get("lng") ?? saved;
  return LANGUAGES.find((l) => l === lng) ?? "en";
}

/** The user's pick in settings: applied at once and kept for the next start. */
export function setLanguage(lng: Language): void {
  void i18next.changeLanguage(lng);
  try {
    localStorage.setItem(KEY, lng);
  } catch (error) {
    console.error("[i18n] language not saved", error);
  }
}

/** The Japanese face is hundreds of files, so its CSS loads only for Japanese. */
async function loadJapaneseFont(): Promise<void> {
  try {
    await Promise.all([
      import("@fontsource/ibm-plex-sans-jp/400.css"),
      import("@fontsource/ibm-plex-sans-jp/500.css"),
      import("@fontsource/ibm-plex-sans-jp/600.css"),
    ]);
  } catch (error) {
    console.error("[i18n] Japanese font not loaded", error); // the system's own face stands in
  }
}

i18next.on("languageChanged", (lng) => {
  if (typeof document === "undefined") return;
  document.documentElement.lang = lng;
  if (lng === "ja") void loadJapaneseFont();
});

void i18next.use(initReactI18next).init({
  resources,
  lng: initialLanguage(typeof location === "undefined" ? "" : location.search, savedLanguage()),
  fallbackLng: "en",
  supportedLngs: LANGUAGES,
  defaultNS: "common",
  interpolation: { escapeValue: false }, // React already escapes rendered text
});

export default i18next;
