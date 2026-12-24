// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/jobs/ArchiveNotice.tsx — the bar that says a project copy (.vcz) is being
// unpacked, or where it is when it was not opened (DATA_MODEL.md §2.4, §6.6).
import { useTranslation } from "react-i18next";

import { useArchive } from "@/state/openAt";
import { Button } from "@/ui/Button";

export function ArchiveNotice() {
  const { t } = useTranslation();
  const { step, unpacked } = useArchive();
  if (step !== "unpacking" && unpacked === null) return null;
  return (
    <div
      role="status"
      className="bg-surface flex shrink-0 items-center justify-between gap-3 border-b px-4 py-1.5 text-xs"
    >
      <span className="min-w-0 break-words">
        {unpacked === null
          ? t("project.archive_unpacking")
          : t("project.archive_unpacked", { path: unpacked })}
      </span>
      {unpacked !== null && (
        <Button
          onClick={() => {
            useArchive.setState({ unpacked: null });
          }}
        >
          {t("engine.dismiss")}
        </Button>
      )}
    </div>
  );
}
