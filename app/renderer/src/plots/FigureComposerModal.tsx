// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/plots/FigureComposerModal.tsx — the figure composer in a dialog, opened by
// File → Export → Figures (plan_phase7.md §10).
import * as Dialog from "@radix-ui/react-dialog";
import { useRef } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";

import { FigureComposerTab } from "./FigureComposerTab";

export function FigureComposerModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const opener = useRef<Element | null>(null);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-(--z-modal) grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center bg-black/40 p-4 transition-opacity duration-200 ease-(--ease-out) motion-reduce:transition-none starting:opacity-0">
          <Dialog.Content
            aria-modal="true"
            aria-describedby={undefined}
            onKeyDown={(event) => {
              event.stopPropagation(); // not a canvas shortcut
            }}
            // There is no Dialog.Trigger, so the element to give focus back to is kept here.
            onOpenAutoFocus={() => {
              opener.current = document.activeElement;
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (opener.current instanceof HTMLElement) opener.current.focus();
            }}
            className="bg-surface text-foreground shadow-float flex max-h-full w-full max-w-5xl min-w-0 origin-center flex-col rounded-lg border transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
              <Dialog.Title className="text-sm font-semibold">
                {t("plots.figure.modal_title", { defaultValue: "Figure composer" })}
              </Dialog.Title>
              <Button className="text-xs" onClick={onClose}>
                {t("settings.all.close")}
              </Button>
            </div>
            <div className="min-h-0 overflow-y-auto">
              <FigureComposerTab />
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
