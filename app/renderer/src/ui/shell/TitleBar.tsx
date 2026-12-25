// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/TitleBar.tsx — accent bar at the top of the window (DC-14): the logo,
// the open project, its save state, and the system's window buttons, which the system draws
// (main/index.ts). The bar moves the window; index.css (`.titlebar`) keeps the room for the buttons.
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";

import logoUrl from "@/assets/logo.svg";
import { useProject } from "@/state/project";

export function TitleBar() {
  const { t } = useTranslation();
  const project = useProject((s) => s.project);
  const save = useProject((s) => s.save);
  return (
    <div className="titlebar bg-titlebar text-titlebar-foreground grid shrink-0 items-center gap-3 text-xs">
      <h1 className="flex items-center gap-1.5 font-semibold">
        {/* No plate: a hairline of light round its shape keeps its teal foot visible on the bar. */}
        <img src={logoUrl} alt="" aria-hidden className="logo-edge size-6 shrink-0" />
        {t("app.name")}
      </h1>
      <div className="flex min-w-0 items-center gap-2">
        {project === null ? (
          <span className="truncate">{t("project.none")}</span>
        ) : (
          <Dialog.Root modal={false} key={project.project_id}>
            <div className="relative flex min-w-0">
              <Dialog.Trigger
                title={project.name}
                className="hover:bg-titlebar-foreground/10 focus-visible:outline-titlebar-foreground h-8 min-w-8 cursor-pointer truncate px-2 text-[13px] font-medium focus-visible:outline-2 focus-visible:-outline-offset-2"
              >
                {project.name}
              </Dialog.Trigger>
              <Dialog.Content
                aria-describedby={undefined}
                data-layer="float"
                className="bg-surface text-foreground shadow-float absolute top-full left-1/2 z-(--z-popover) mt-1 flex w-max max-w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-1 rounded-lg border p-3 outline-none"
              >
                <Dialog.Title className="text-muted-foreground font-medium">
                  {t("titlebar.project_folder", { defaultValue: "Project folder" })}
                </Dialog.Title>
                <p className="font-mono break-all select-text">{project.path}</p>
              </Dialog.Content>
            </div>
          </Dialog.Root>
        )}
        {save !== null && (
          <span role="status" className="shrink-0 whitespace-nowrap">
            {save === "failed"
              ? t("titlebar.save_failed", { defaultValue: "Save failed" })
              : t(save === "saving" ? "project.save.saving" : "project.save.saved")}
          </span>
        )}
      </div>
    </div>
  );
}
