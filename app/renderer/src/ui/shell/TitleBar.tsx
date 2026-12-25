// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/TitleBar.tsx — accent bar at the top of the window (DC-14): the logo,
// the open project, its save state, and the system's window buttons, which the system draws
// (main/index.ts). The bar moves the window; index.css (`.titlebar`) keeps the room for the buttons.
import * as Popover from "@radix-ui/react-popover";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import logoUrl from "@/assets/logo.svg";
import { type Project, useProject } from "@/state/project";
import { useOutsidePointerDown } from "@/ui/useOutsidePointerDown";

function ProjectFolder({ project }: { project: Project }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useOutsidePointerDown(open, [trigger, content], () => {
    setOpen(false);
  });
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal={false}>
      <div className="relative flex min-w-0">
        <Popover.Trigger asChild>
          <button
            ref={trigger}
            type="button"
            title={project.name}
            className="hover:bg-titlebar-foreground/10 focus-visible:outline-titlebar-foreground h-8 min-w-8 cursor-pointer truncate px-2 text-[13px] font-medium focus-visible:outline-2 focus-visible:-outline-offset-2"
          >
            {project.name}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            ref={content}
            data-layer="float"
            side="bottom"
            align="start"
            sideOffset={6}
            collisionPadding={8}
            aria-labelledby={titleId}
            className="bg-surface text-foreground shadow-float z-(--z-popover) flex w-max max-w-[min(32rem,calc(100vw-2rem))] flex-col gap-1 rounded-lg border p-3 text-xs outline-none"
          >
            <span id={titleId} className="text-muted-foreground font-medium">
              {t("titlebar.project_folder", { defaultValue: "Project folder" })}
            </span>
            <p className="select-text font-mono break-all">{project.path}</p>
          </Popover.Content>
        </Popover.Portal>
      </div>
    </Popover.Root>
  );
}

export function TitleBar() {
  const { t } = useTranslation();
  const project = useProject((s) => s.project);
  const isScratch = useProject((s) => s.isScratch);
  const save = useProject((s) => s.save);
  return (
    <div className="titlebar bg-titlebar text-titlebar-foreground grid shrink-0 items-center gap-3 text-xs">
      <h1 className="flex items-center gap-1.5 font-semibold">
        <img src={logoUrl} alt="" aria-hidden className="size-6 shrink-0" />
        {t("app.name")}
      </h1>
      <div className="flex min-w-0 items-center gap-2">
        {project === null ? (
          <span className="truncate">{t("project.none")}</span>
        ) : isScratch ? (
          <span className="truncate font-medium">
            {t("project.untitled", { defaultValue: "Untitled project" })}
          </span>
        ) : (
          <ProjectFolder key={project.project_id} project={project} />
        )}
        {isScratch ? (
          <span role="status" className="shrink-0 whitespace-nowrap opacity-80">
            {t("project.unsaved", { defaultValue: "Unsaved" })}
          </span>
        ) : (
          save !== null && (
            <span role="status" className="shrink-0 whitespace-nowrap">
              {save === "failed"
                ? t("titlebar.save_failed", { defaultValue: "Save failed" })
                : t(save === "saving" ? "project.save.saving" : "project.save.saved")}
            </span>
          )
        )}
      </div>
    </div>
  );
}
