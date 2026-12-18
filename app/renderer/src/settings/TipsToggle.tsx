// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/TipsToggle.tsx — the switch of the student tips: off keeps every
// explanatory tooltip shut, the buttons keep their accessible names (UI_GUIDE.md §7).
import { useTranslation } from "react-i18next";

import { setShowStudentTips, useShowTips } from "./appSettings";

export function TipsToggle() {
  const { t } = useTranslation();
  const show = useShowTips((s) => s.showStudentTips);
  return (
    <label className="text-muted-foreground flex items-center justify-between gap-2">
      {t("settings.show_student_tips")}
      <button
        type="button"
        role="switch"
        aria-checked={show}
        onClick={() => {
          setShowStudentTips(!show);
        }}
        className={`focus-visible:outline-focus inline-flex h-8 w-10 shrink-0 cursor-default items-center rounded-full border p-1 transition-colors duration-(--dur-1) ease-(--ease-out) focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none ${
          show ? "border-primary bg-primary" : "bg-surface-2"
        }`}
      >
        <span
          aria-hidden
          className={`size-4 rounded-full transition-transform duration-(--dur-1) ease-(--ease-out) motion-reduce:transition-none ${
            show ? "translate-x-4 bg-primary-foreground" : "translate-x-0 bg-muted-foreground"
          }`}
        />
      </button>
    </label>
  );
}
