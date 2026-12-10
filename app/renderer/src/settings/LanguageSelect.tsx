// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/LanguageSelect.tsx — language setting (R106 (9)): EN/JA/VI, each named
// in its own language; saved like the theme.
import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";

import { type Language, LANGUAGES, setLanguage } from "@/i18n";

export function LanguageSelect() {
  const { t, i18n } = useTranslation();
  return (
    <label
      className="text-muted-foreground flex items-center gap-1.5"
      title={t("settings.language")}
    >
      <Languages aria-hidden size={16} />
      <select
        aria-label={t("settings.language")}
        value={i18n.language}
        onChange={(event) => {
          setLanguage(event.target.value as Language);
        }}
        className="bg-surface text-foreground focus-visible:outline-focus h-8 cursor-default rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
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
