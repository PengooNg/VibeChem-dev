// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/shell/TitleBar.tsx — accent bar at the top of the window (DC-14): the logo,
// the open project, its save state, and the system's window buttons, which the system draws
// (main/index.ts). The bar moves the window; index.css (`.titlebar`) keeps the room for the buttons.
import * as Popover from "@radix-ui/react-popover";
import { FolderSearch } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import logoUrl from "@/assets/logo.svg";
import { dispatchCommand } from "@/state/commands";
import { type Project, renameProject, useProject } from "@/state/project";
import { Button } from "@/ui/Button";
import { useOutsidePointerDown } from "@/ui/useOutsidePointerDown";

/** The name of the open project; Enter or Rename keeps a new one. The folder is not renamed. */
function ProjectName({ project }: { project: Project }) {
  const { t } = useTranslation();
  const fieldId = useId();
  const [name, setName] = useState(project.name);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const wanted = name.trim();
  return (
    <form
      className="flex flex-col gap-1 border-b pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || wanted === "" || wanted === project.name) return;
        setBusy(true);
        setError(null);
        renameProject(wanted)
          .catch((reason: unknown) => {
            setError(reason instanceof Error ? reason : new Error(String(reason)));
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    >
      <label htmlFor={fieldId} className="text-muted-foreground font-medium">
        {t("titlebar.project_name")}
      </label>
      <div className="flex gap-2">
        <input
          id={fieldId}
          value={name}
          maxLength={200}
          onChange={(event) => {
            setName(event.target.value);
          }}
          className="bg-surface text-foreground focus-visible:outline-focus h-8 min-w-0 flex-1 rounded-md border px-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
        />
        <Button type="submit" disabled={busy || wanted === "" || wanted === project.name}>
          {t("titlebar.rename")}
        </Button>
      </div>
      {error !== null && (
        <p role="alert" className="text-state-error">
          {errorText(error, t)}
        </p>
      )}
    </form>
  );
}

function ProjectFolder({ project }: { project: Project }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const showInFolder = window.vibechem?.project?.showInFolder;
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
            aria-label={t("titlebar.project")}
            className="popover-pop bg-surface text-foreground shadow-float z-(--z-popover) flex w-max max-w-[min(32rem,calc(100vw-2rem))] min-w-72 flex-col gap-1 rounded-lg border p-3 text-xs outline-none"
          >
            <ProjectName project={project} />
            <span className="text-muted-foreground pt-2 font-medium">
              {t("titlebar.project_folder", { defaultValue: "Project folder" })}
            </span>
            <p className="select-text font-mono break-all">{project.path}</p>
            {showInFolder !== undefined && (
              <Button
                className="mt-1 self-start"
                onClick={() => {
                  setFailed(false);
                  showInFolder(project.path).catch((error: unknown) => {
                    console.error("[project] folder not shown", error);
                    setFailed(true);
                  });
                }}
              >
                <FolderSearch aria-hidden size={16} />
                {t("titlebar.show_in_folder", { defaultValue: "Show in folder" })}
              </Button>
            )}
            {failed && (
              <p role="alert" className="text-state-error">
                {t("titlebar.folder_not_shown", {
                  defaultValue:
                    "The folder could not be opened. It may have been moved or deleted.",
                })}
              </p>
            )}
          </Popover.Content>
        </Popover.Portal>
      </div>
    </Popover.Root>
  );
}

/** "Untitled project · Unsaved": a click asks for a folder and saves the project there. */
function UnsavedProject() {
  const { t } = useTranslation();
  const untitled = t("project.untitled", { defaultValue: "Untitled project" });
  const unsaved = t("project.unsaved", { defaultValue: "Unsaved" });
  return (
    <button
      type="button"
      title={t("titlebar.save_untitled", {
        defaultValue: "This project is not saved yet. Click to choose a folder for it.",
      })}
      aria-label={`${untitled} · ${unsaved}`}
      onClick={() => dispatchCommand("file.save")}
      className="hover:bg-titlebar-foreground/10 focus-visible:outline-titlebar-foreground flex h-8 min-w-8 cursor-pointer items-center gap-1 px-2 text-[13px] focus-visible:outline-2 focus-visible:-outline-offset-2"
    >
      <span className="truncate font-medium">{untitled}</span>
      <span className="shrink-0 whitespace-nowrap">{`· ${unsaved}`}</span>
    </button>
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
          <UnsavedProject />
        ) : (
          <ProjectFolder key={project.project_id} project={project} />
        )}
        {!isScratch && save !== null && (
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
