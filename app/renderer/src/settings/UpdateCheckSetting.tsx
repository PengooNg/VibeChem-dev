// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/UpdateCheckSetting.tsx — the switch of the daily update check (on by
// default). Hidden where there is no main process to make the check.
import { useTranslation } from "react-i18next";

import { Switch } from "@/ui/Switch";

import { setUpdateCheck, useUpdate } from "./update";

export function UpdateCheckSetting() {
  const { t } = useTranslation();
  const { status, failed } = useUpdate();
  if (status === null) return null;
  return (
    <>
      <label className="text-muted-foreground flex items-center justify-between gap-2">
        {t("settings.update_check")}
        <Switch
          checked={status.enabled}
          onCheckedChange={(on) => {
            void setUpdateCheck(on);
          }}
        />
      </label>
      {failed === "save" && (
        <p role="alert" className="text-state-error">
          {t("settings.update_not_saved")}
        </p>
      )}
    </>
  );
}
