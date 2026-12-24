// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/LanguageSelect.tsx — language setting (R106 (9)): EN/JA/VI/ZH, each
// named in its own language, saved like the theme; and the user's translation file.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  applyTranslationOverride,
  clearTranslationOverride,
  type Language,
  LANGUAGES,
  setLanguage,
  type TranslationOverride,
} from "@/i18n";
import { Button } from "@/ui/Button";

export function LanguageSelect() {
  const { t, i18n } = useTranslation();
  return (
    <label className="text-muted-foreground flex items-center justify-between gap-2">
      {t("settings.language")}
      <select
        value={i18n.language}
        onChange={(event) => {
          setLanguage(event.target.value as Language);
        }}
        className="bg-surface text-foreground focus-visible:outline-focus h-8 w-36 cursor-default rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {LANGUAGES.map((lng) => (
          <option key={lng} value={lng} lang={lng}>
            {t(`settings.languages.${lng}`)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** "Load a translation file" (plan_phase7.md §11.2); only in the desktop app. */
export function TranslationFile() {
  const { t, i18n } = useTranslation();
  const bridge = window.vibechem?.translations;
  const [file, setFile] = useState<TranslationOverride | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    bridge
      ?.get()
      .then(setFile)
      .catch((error: unknown) => {
        console.warn("[i18n] translation file not read", error);
      });
  }, [bridge]);

  if (bridge === undefined) return null;

  const load = async (): Promise<void> => {
    setFailed(false);
    try {
      const loaded = await bridge.pickAndLoad(i18n.language);
      if (loaded === null) return;
      setFile(loaded);
      await applyTranslationOverride(loaded.bundle, loaded.language);
    } catch (error) {
      console.warn("[i18n] translation file not loaded", error);
      setFailed(true);
    }
  };
  const reset = async (): Promise<void> => {
    setFailed(false);
    try {
      await bridge.clear();
      clearTranslationOverride();
      setFile(null);
    } catch (error) {
      console.error("[i18n] translation file not removed", error);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          onClick={() => {
            void load();
          }}
        >
          {t("settings.language.load_file")}
        </Button>
        {file !== null && (
          <Button
            onClick={() => {
              void reset();
            }}
          >
            {t("settings.language.clear_file")}
          </Button>
        )}
      </div>
      {file !== null && (
        <p role="status" className="text-muted-foreground break-words">
          {t("settings.language.loaded", {
            file: file.fileName,
            language: t(`settings.languages.${file.language}`),
            count: file.keyCount,
          })}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-state-error">
          {t("settings.language.load_failed")}
        </p>
      )}
    </div>
  );
}
