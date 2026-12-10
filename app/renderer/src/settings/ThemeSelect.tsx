// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/ThemeSelect.tsx — theme setting (UI_GUIDE §1.2): the four themes by name.
import { useTranslation } from "react-i18next";

import { setTheme, type Theme, THEMES, useTheme } from "./theme";

export function ThemeSelect() {
  const { t } = useTranslation();
  const theme = useTheme((s) => s.theme);
  return (
    <label className="text-muted-foreground flex items-center justify-between gap-2">
      {t("settings.theme")}
      <select
        value={theme}
        onChange={(event) => {
          setTheme(event.target.value as Theme);
        }}
        className="bg-surface text-foreground focus-visible:outline-focus h-8 w-36 cursor-default rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {THEMES.map((name) => (
          <option key={name} value={name}>
            {t(`settings.themes.${name}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
