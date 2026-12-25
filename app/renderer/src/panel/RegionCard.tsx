// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/RegionCard.tsx — the settings of the selected group or frame, in the Block
// panel's place at the bottom centre of the canvas.
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { RegionPanel } from "@/inspector/RegionPanel";
import { type Region, useCanvasView } from "@/state/canvasView";

export function RegionCard({ region }: { region: Region }) {
  const { t } = useTranslation();
  const title =
    region.kind === "group"
      ? t("panel.group_title", { defaultValue: "Group settings" })
      : t("panel.frame_title", { defaultValue: "Frame settings" });
  const close = t("panel.close", { defaultValue: "Close the panel" });
  return (
    // `nokey`: React Flow must not delete anything on Backspace pressed in here.
    <section
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          useCanvasView.getState().select(null);
        }
      }}
      className="nokey bg-surface shadow-float pointer-events-auto absolute inset-x-0 bottom-14 @max-md/canvas:bottom-24 z-(--z-panel) mx-auto flex max-h-[min(60%,30rem)] w-[min(100%-1.5rem,28rem)] flex-col rounded-lg border"
    >
      <header className="flex shrink-0 items-center gap-1 border-b py-1 pr-1 pl-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h2>
        <button
          type="button"
          aria-label={close}
          title={close}
          onClick={() => {
            useCanvasView.getState().select(null);
          }}
          className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 cursor-pointer items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <X aria-hidden size={16} />
        </button>
      </header>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-3">
        <RegionPanel region={region} />
      </div>
    </section>
  );
}
