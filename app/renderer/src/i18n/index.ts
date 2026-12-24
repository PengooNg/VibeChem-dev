// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/i18n/index.ts — i18next set-up with the bundled EN/JA/VI/ZH string files; the chosen
// language is saved on this machine and `<html lang>` follows it (WCAG 3.1.1, R107 (a)). A
// translation file of the user is laid over one language at run time (plan_phase7.md §11.2).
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

/** Draws every text again. */
function refresh(): void {
  void i18next.changeLanguage(i18next.language);
}

let zhLearn: Promise<void> | null = null;

/** `learn/registry.ts` loads the EN/JA/VI Learn texts; the Chinese ones are added here. */
function loadZhLearn(): Promise<void> {
  zhLearn ??= import("./zh/learn.json").then((texts) => {
    i18next.addResourceBundle("zh", "learn", texts.default, true, true);
  });
  return zhLearn;
}

i18next.on("languageChanged", (lng) => {
  if (typeof document !== "undefined") document.documentElement.lang = lng;
  if (lng === "zh" && zhLearn === null) {
    void loadZhLearn()
      .then(refresh)
      .catch((error: unknown) => {
        console.error("[i18n] Chinese Learn texts not loaded", error);
      });
  }
});

void i18next.use(initReactI18next).init({
  resources: structuredClone(resources), // a translation file changes i18next's own copy only
  lng: initialLanguage(typeof location === "undefined" ? "" : location.search, savedLanguage()),
  fallbackLng: "en",
  supportedLngs: LANGUAGES,
  defaultNS: "common",
  interpolation: { escapeValue: false }, // React already escapes rendered text
});

type Texts = Record<string, unknown>;

/** The texts of a translation file (main/translations.ts). */
export interface TranslationBundle {
  common?: Texts;
  learn?: Texts;
}

export interface TranslationOverride {
  fileName: string;
  language: string;
  keyCount: number;
  bundle: TranslationBundle;
}

/** The app's own texts of what a translation file has changed. */
let replaced: { language: string; ns: string; texts: Texts | undefined }[] = [];
/** Counts changes, so that a Learn file that loads late does not undo a newer choice. */
let generation = 0;

function flatten(node: Texts, prefix = ""): [string, string][] {
  return Object.entries(node).flatMap(([name, value]) =>
    typeof value === "string"
      ? [[`${prefix}${name}`, value] as [string, string]]
      : flatten(value as Texts, `${prefix}${name}.`),
  );
}

/** Sets `a.b.c` where the app has it; below a text ("settings.language") the rest is one name. */
function put(root: Texts, parts: string[], value: string): void {
  let node = root;
  for (const [at, part] of parts.slice(0, -1).entries()) {
    const child = Object.hasOwn(node, part) ? node[part] : (node[part] = {});
    if (typeof child !== "object" || child === null) {
      node[parts.slice(at).join(".")] = value;
      return;
    }
    node = child as Texts;
  }
  const leaf = parts.at(-1) ?? "";
  if (typeof node[leaf] !== "object") node[leaf] = value; // never over a whole group of texts
}

function setTexts(language: string, ns: string, texts: Texts | undefined): void {
  i18next.removeResourceBundle(language, ns);
  if (texts !== undefined) i18next.addResourceBundle(language, ns, texts);
}

function overlay(language: string, ns: string, override: Texts | undefined): void {
  if (override === undefined) return;
  const texts = i18next.getResourceBundle(language, ns) as Texts | undefined;
  replaced.push({ language, ns, texts });
  const merged = structuredClone(texts ?? {});
  for (const [key, value] of flatten(override)) put(merged, key.split("."), value);
  setTexts(language, ns, merged);
  refresh();
}

/** Takes the translation file off again. */
export function clearTranslationOverride(): void {
  generation += 1;
  if (replaced.length === 0) return;
  for (const { language, ns, texts } of replaced) setTexts(language, ns, texts);
  replaced = [];
  refresh();
}

/**
 * Shows the texts of a translation file in `language`, in place of any earlier file. A text the
 * file does not have stays as it is (EN where the language has none).
 */
export async function applyTranslationOverride(
  bundle: TranslationBundle,
  language: string = i18next.language,
): Promise<void> {
  clearTranslationOverride();
  const mine = generation;
  overlay(language, "common", bundle.common);
  if (bundle.learn === undefined) return;
  // The app's Learn texts must be there first, or they would load over the file's.
  const { ensureLearnI18n } = await import("@/learn/registry");
  await ensureLearnI18n();
  if (language === "zh") await loadZhLearn();
  if (mine === generation) overlay(language, "learn", bundle.learn);
}

// The file kept from an earlier start.
if (typeof window !== "undefined") {
  void window.vibechem?.translations
    ?.get()
    .then((kept) => kept && applyTranslationOverride(kept.bundle, kept.language))
    .catch((error: unknown) => {
      console.warn("[i18n] translation file not applied", error);
    });
}

export default i18next;
