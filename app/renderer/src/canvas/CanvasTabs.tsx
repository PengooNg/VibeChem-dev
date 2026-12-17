// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CanvasTabs.tsx — one tab per pipeline above the canvas (UI_GUIDE.md §5).
//
// Click shows a pipeline; double-click or the menu renames it; × closes the tab (the pipeline stays
// in the project, reopen it from the list at the end); Delete is a separate, confirmed action.
// A tab whose run is running or failed carries a small mark (UI_GUIDE.md §2.3 colours).
import * as ContextMenu from "@radix-ui/react-context-menu";
import { ChevronDown, Plus, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import {
  activate,
  close,
  duplicate,
  newTab,
  remove,
  rename,
  saveAsTemplate,
  type Tab,
  type TabMark,
  tabMark,
  useTabs,
} from "@/state/tabs";
import { Button } from "@/ui/Button";

import { TemplateMenu } from "./TemplateMenu";

const ITEM =
  "flex min-h-8 cursor-default items-center rounded-sm px-2 text-[13px] break-words outline-none data-[highlighted]:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const ICON_BUTTON =
  "hover:bg-surface-2 text-muted-foreground inline-flex size-8 shrink-0 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus";

function Mark({ state }: { state: TabMark | undefined }) {
  const { t } = useTranslation();
  if (state === undefined) return null;
  const label = t(`tabs.run.${state}`);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`size-2 shrink-0 rounded-full ${
        state === "running" ? "bg-primary motion-safe:animate-pulse" : "bg-state-error"
      }`}
    />
  );
}

function Rename({ tab, onDone }: { tab: Tab; onDone: () => void }) {
  const { t } = useTranslation();
  return (
    <input
      autoFocus
      aria-label={t("tabs.rename")}
      defaultValue={tab.name}
      onFocus={(event) => {
        event.target.select();
      }}
      onBlur={(event) => {
        void rename(tab.pipeline_id, event.target.value);
        onDone();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return; // JA: Enter confirms the composition
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.currentTarget.value = tab.name; // blur then writes the old name: no change
          event.currentTarget.blur();
        }
      }}
      className="bg-background h-8 w-40 rounded-md border px-2 text-[13px] outline-none focus-visible:outline-2 focus-visible:outline-focus"
    />
  );
}

export function CanvasTabs() {
  const { t } = useTranslation();
  const { all, open, active } = useTabs();
  const jobs = useRun((s) => s.jobs);
  const project = useProject((s) => s.project);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [list, setList] = useState(false);
  if (project === null) return null;
  const shown = open.flatMap((id) => all.filter((tab) => tab.pipeline_id === id));
  const closed = all.filter((tab) => !open.includes(tab.pipeline_id));
  const confirmDelete = (tab: Tab) => {
    if (window.confirm(t("tabs.confirm_delete", { name: tab.name }))) void remove(tab.pipeline_id);
  };
  return (
    <div className="bg-surface flex h-10 shrink-0 items-center gap-1 border-b px-2">
      <div role="tablist" aria-label={t("tabs.label")} className="flex min-w-0 items-center gap-1">
        {shown.map((tab) => {
          const id = tab.pipeline_id;
          const selected = id === active;
          return (
            <ContextMenu.Root key={id} modal={false}>
              <ContextMenu.Trigger asChild>
                <div
                  className={`flex min-w-0 shrink items-center rounded-md border ${
                    selected ? "bg-background border-border" : "border-transparent"
                  }`}
                >
                  {renaming === id ? (
                    <Rename
                      tab={tab}
                      onDone={() => {
                        setRenaming(null);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => void activate(id)}
                      onDoubleClick={() => {
                        setRenaming(id);
                      }}
                      className={`flex h-8 min-w-0 max-w-48 cursor-default items-center gap-2 rounded-md px-3 text-[13px] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus ${
                        selected
                          ? "font-semibold"
                          : "text-muted-foreground hover:bg-surface-2 font-medium"
                      }`}
                    >
                      <Mark state={tabMark(jobs, id)} />
                      <span className="truncate">{tab.name}</span>
                    </button>
                  )}
                  {open.length > 1 && renaming !== id && (
                    <button
                      type="button"
                      aria-label={t("tabs.close", { name: tab.name })}
                      onClick={() => void close(id)}
                      className={ICON_BUTTON}
                    >
                      <X aria-hidden size={14} />
                    </button>
                  )}
                </div>
              </ContextMenu.Trigger>
              <ContextMenu.Portal>
                <ContextMenu.Content
                  aria-label={t("tabs.menu", { name: tab.name })}
                  collisionPadding={8}
                  className="bg-surface z-(--z-popover) max-w-72 min-w-44 rounded-lg border p-1 shadow-float"
                >
                  <ContextMenu.Item
                    className={ITEM}
                    onSelect={() => {
                      void activate(id).then(() => {
                        setRenaming(id);
                      });
                    }}
                  >
                    {t("tabs.rename")}
                  </ContextMenu.Item>
                  <ContextMenu.Item className={ITEM} onSelect={() => void duplicate(id)}>
                    {t("tabs.duplicate")}
                  </ContextMenu.Item>
                  <ContextMenu.Item className={ITEM} onSelect={() => void saveAsTemplate(id)}>
                    {t("tabs.save_as_template")}
                  </ContextMenu.Item>
                  {open.length > 1 && (
                    <ContextMenu.Item className={ITEM} onSelect={() => void close(id)}>
                      {t("tabs.close_item")}
                    </ContextMenu.Item>
                  )}
                  {all.length > 1 && (
                    <>
                      <ContextMenu.Separator className="bg-border my-1 h-px" />
                      <ContextMenu.Item
                        className={`${ITEM} text-state-error`}
                        onSelect={() => {
                          confirmDelete(tab);
                        }}
                      >
                        {t("tabs.delete")}
                      </ContextMenu.Item>
                    </>
                  )}
                </ContextMenu.Content>
              </ContextMenu.Portal>
            </ContextMenu.Root>
          );
        })}
      </div>
      <Button
        aria-label={t("tabs.new")}
        title={t("tabs.new")}
        onClick={() => void newTab()}
        className="w-8 justify-center border-0 px-0"
      >
        <Plus aria-hidden size={16} />
      </Button>
      <TemplateMenu />
      {closed.length > 0 && (
        <div
          className="relative"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setList(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setList(false);
          }}
        >
          <Button
            aria-expanded={list}
            aria-label={t("tabs.closed", { count: closed.length })}
            title={t("tabs.closed", { count: closed.length })}
            onClick={() => {
              setList((v) => !v);
            }}
            className="border-0 px-2"
          >
            <ChevronDown aria-hidden size={16} />
            <span className="tabular-nums">{closed.length}</span>
          </Button>
          {list && (
            <ul className="bg-surface absolute top-9 left-0 z-(--z-popover) max-h-64 w-56 overflow-y-auto rounded-lg border p-1 shadow-float">
              {closed.map((tab) => (
                <li key={tab.pipeline_id}>
                  <button
                    type="button"
                    className={`${ITEM} w-full text-left`}
                    onClick={() => {
                      setList(false);
                      void activate(tab.pipeline_id);
                    }}
                  >
                    <span className="truncate">{tab.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
