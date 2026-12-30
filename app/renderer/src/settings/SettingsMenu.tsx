// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/SettingsMenu.tsx — top-bar settings button (DC-14): Auto-run, CPU cores,
// theme, language and the student tips in one small non-modal popover, and "All settings" for the
// rest (AllSettingsDialog.tsx).
import * as Popover from "@radix-ui/react-popover";
import { Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { CoresControl } from "@/jobs/JobsPanel";
import { Button } from "@/ui/Button";
import { useOutsidePointerDown } from "@/ui/useOutsidePointerDown";

import { AllSettingsDialog, AutoRunToggle } from "./AllSettingsDialog";
import { useAllSettings } from "./appSettings";
import { LanguageSelect } from "./LanguageSelect";
import { ThemeSelect } from "./ThemeSelect";
import { TipsToggle } from "./TipsToggle";

export function SettingsMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  /** The keyboard opened or closed it: no animation then (UI_GUIDE.md §1.3). */
  const [byKey, setByKey] = useState(false);
  const all = useAllSettings((s) => s.open !== false);
  const button = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useOutsidePointerDown(open, [button, content], () => {
    setOpen(false);
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault(); // claimed: the canvas behind keeps its selection
        setByKey(true);
        setOpen(false);
        button.current?.focus(); // R127 (b): keyboard focus lands back on the settings button
      }
    };
    window.addEventListener("keydown", onKey, true); // before the canvas looks at the key
    return () => {
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div className="relative">
      <Popover.Root open={open} onOpenChange={setOpen} modal={false}>
        <Popover.Trigger asChild>
          <Button
            ref={button}
            brutal
            aria-label={t("settings.title")}
            title={t("settings.title")}
            aria-expanded={open}
            onClick={(event) => {
              setByKey(event.detail === 0); // Enter and Space click without a pointer
            }}
            className="w-8 justify-center px-0"
          >
            <Settings aria-hidden size={16} />
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            ref={content}
            aria-label={t("settings.title")}
            data-layer="float"
            data-instant={byKey ? "" : undefined}
            side="bottom"
            align="end"
            sideOffset={6}
            collisionPadding={8}
            className="popover-pop bg-surface text-foreground shadow-float z-(--z-popover) flex max-h-[min(80vh,var(--radix-popover-content-available-height))] w-[min(21rem,calc(100vw-1rem))] flex-col gap-2 overflow-y-auto rounded-lg border p-2 text-xs outline-none"
          >
            <AutoRunToggle />
            <CoresControl />
            <ThemeSelect />
            <LanguageSelect />
            <TipsToggle />
            <Button
              className="justify-center"
              onClick={() => {
                setOpen(false);
                useAllSettings.setState({ open: "top" });
              }}
            >
              {t("settings.all.open", { defaultValue: "All settings…" })}
            </Button>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <AllSettingsDialog
        open={all}
        onClose={() => {
          useAllSettings.setState({ open: false });
        }}
        returnFocus={() => {
          button.current?.focus();
        }}
      />
    </div>
  );
}
