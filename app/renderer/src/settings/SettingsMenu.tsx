// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/SettingsMenu.tsx — top-bar settings button (DC-14): theme, language,
// Auto-run, the student tips, the update check and the CPU cores in one small non-modal panel,
// and "All settings" for the rest (AllSettingsDialog.tsx). Every on/off setting is a Switch.
import { Settings } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { CoresControl } from "@/jobs/JobsPanel";
import { Button } from "@/ui/Button";

import { AllSettingsDialog, AutoRunToggle } from "./AllSettingsDialog";
import { useAllSettings } from "./appSettings";
import { LanguageSelect } from "./LanguageSelect";
import { ThemeSelect } from "./ThemeSelect";
import { TipsToggle } from "./TipsToggle";
import { UpdateCheckSetting } from "./UpdateCheckSetting";

export function SettingsMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const all = useAllSettings((s) => s.open !== false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (box.current !== null && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault(); // claimed: the canvas behind keeps its selection
        setOpen(false);
        button.current?.focus(); // R127 (b): keyboard focus lands back on the settings button
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true); // before the canvas looks at the key
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        ref={button}
        type="button"
        aria-label={t("settings.title")}
        title={t("settings.title")}
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
        }}
        className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <Settings aria-hidden size={16} />
      </button>
      {open && (
        <div
          role="group"
          aria-label={t("settings.title")}
          data-layer="float"
          className="bg-surface border-border absolute right-0 z-(--z-popover) mt-1 flex w-72 flex-col gap-2 rounded-md border p-2 text-xs shadow-float"
        >
          <ThemeSelect />
          <LanguageSelect />
          <AutoRunToggle />
          <TipsToggle />
          <UpdateCheckSetting />
          <CoresControl />
          <Button
            onClick={() => {
              setOpen(false);
              useAllSettings.setState({ open: "top" });
            }}
          >
            {t("settings.all.open", { defaultValue: "All settings…" })}
          </Button>
        </div>
      )}
      <AllSettingsDialog
        open={all}
        onClose={() => {
          useAllSettings.setState({ open: false });
        }}
        returnFocus={() => button.current?.focus()}
      />
    </div>
  );
}
