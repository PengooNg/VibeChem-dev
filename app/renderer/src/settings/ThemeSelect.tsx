// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/ThemeSelect.tsx — Day/Night toggle pill (plan_phase7.md §4, DC-14); the
// new theme spreads from the pill.
import { Moon, Sun } from "lucide-react";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { Switch } from "@/ui/Switch";

import { isDarkTheme, setTheme, useTheme } from "./theme";

export function ThemeSelect() {
  const { t } = useTranslation();
  const night = useTheme((s) => isDarkTheme(s.theme));
  const pill = useRef<HTMLButtonElement>(null);
  return (
    <label className="text-muted-foreground flex items-center justify-between gap-2">
      {t("settings.theme")}
      <span className="inline-flex items-center gap-1.5">
        <Sun aria-hidden size={16} className={night ? "" : "text-foreground"} />
        <Switch
          ref={pill}
          aria-label={t("settings.night_theme", { defaultValue: "Night theme" })}
          checked={night}
          onCheckedChange={(on) => {
            const box = pill.current?.getBoundingClientRect();
            setTheme(
              on ? "moonlight" : "daylight",
              box && { x: box.left + box.width / 2, y: box.top + box.height / 2 },
            );
          }}
        />
        <Moon aria-hidden size={16} className={night ? "text-foreground" : ""} />
      </span>
    </label>
  );
}
