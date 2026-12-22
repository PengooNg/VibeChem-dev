// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/TipsToggle.tsx — the switch of the student tips: off keeps every
// explanatory tooltip shut, the buttons keep their accessible names (UI_GUIDE.md §7).
import { useTranslation } from "react-i18next";

import { Switch } from "@/ui/Switch";

import { setShowStudentTips, useShowTips } from "./appSettings";

export function TipsToggle() {
  const { t } = useTranslation();
  const show = useShowTips((s) => s.showStudentTips);
  return (
    <label className="text-muted-foreground flex items-center justify-between gap-2">
      {t("settings.show_student_tips")}
      <Switch checked={show} onCheckedChange={setShowStudentTips} />
    </label>
  );
}
