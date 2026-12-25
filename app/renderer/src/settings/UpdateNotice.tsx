// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/UpdateNotice.tsx — "a newer version is available", with a link to the
// download page (F-82). Nothing is downloaded by the app.
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";

import { loadUpdate, openDownloadPage, useUpdate } from "./update";

export function UpdateNotice() {
  const { t } = useTranslation();
  const { status, dismissed, failed } = useUpdate();
  useEffect(() => {
    void loadUpdate();
  }, []);
  const version = status?.newVersion ?? null;
  if (dismissed || (version === null && failed !== "open")) return null;
  return (
    <div
      role="status"
      className="bg-surface flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-1.5 text-xs"
    >
      {version !== null && (
        <span className="tabular-nums">{t("update.available", { version })}</span>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {failed === "open" && (
          <span role="alert" className="text-state-error">
            {t("update.open_failed")}
          </span>
        )}
        {version !== null && (
          <Button
            onClick={() => {
              void openDownloadPage();
            }}
          >
            {t("update.open")}
          </Button>
        )}
        <Button
          onClick={() => {
            useUpdate.setState({ dismissed: true });
          }}
        >
          {t("update.dismiss")}
        </Button>
      </div>
    </div>
  );
}
