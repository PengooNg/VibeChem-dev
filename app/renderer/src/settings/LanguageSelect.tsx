// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/LanguageSelect.tsx — language setting (R106 (9)): EN/JA/VI/ZH, each
// named in its own language, saved like the theme.
import { useTranslation } from "react-i18next";

import { type Language, LANGUAGES, setLanguage } from "@/i18n";
import { Select } from "@/ui/Select";

export function LanguageSelect() {
  const { t, i18n } = useTranslation();
  return (
    <label className="text-muted-foreground flex items-center justify-between gap-2">
      {t("settings.language")}
      <Select
        value={i18n.language}
        onChange={(event) => {
          setLanguage(event.target.value as Language);
        }}
        wrapperClassName="w-auto min-w-0 max-w-full"
        className="min-h-8"
      >
        {LANGUAGES.map((lng) => (
          <option key={lng} value={lng} lang={lng}>
            {t(`settings.languages.${lng}`)}
          </option>
        ))}
      </Select>
    </label>
  );
}
