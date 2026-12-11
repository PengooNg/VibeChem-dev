// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/UpdateCheckSetting.tsx — the switch of the daily update check (on by
// default). Hidden where there is no main process to make the check.
import { useTranslation } from "react-i18next";

import { setUpdateCheck, useUpdate } from "./update";

export function UpdateCheckSetting() {
  const { t } = useTranslation();
  const { status, failed } = useUpdate();
  if (status === null) return null;
  return (
    <>
      <label className="text-muted-foreground flex items-center justify-between gap-2">
        {t("settings.update_check")}
        <select
          value={status.enabled ? "on" : "off"}
          onChange={(event) => {
            void setUpdateCheck(event.target.value === "on");
          }}
          className="bg-surface text-foreground focus-visible:outline-focus h-8 w-36 shrink-0 cursor-default rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <option value="on">{t("settings.on")}</option>
          <option value="off">{t("settings.off")}</option>
        </select>
      </label>
      {failed === "save" && (
        <p role="alert" className="text-state-error">
          {t("settings.update_not_saved")}
        </p>
      )}
    </>
  );
}
