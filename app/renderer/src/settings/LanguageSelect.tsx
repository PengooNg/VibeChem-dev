// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/LanguageSelect.tsx — language setting (R106 (9)): EN/JA/VI/ZH, each
// named in its own language, saved like the theme.
import { useTranslation } from "react-i18next";

import { type Language, LANGUAGES, setLanguage } from "@/i18n";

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
        className="bg-surface text-foreground focus-visible:outline-focus min-h-8 w-auto min-w-0 max-w-full cursor-pointer rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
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
