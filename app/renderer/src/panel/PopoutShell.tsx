// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/PopoutShell.tsx — the content of a pop-out window: crisp top header with
// explicit Dock back + Close controls, hosting the Data or Results tab or the Block panel on a
// bidirectionally synchronized copy of the main window's stores (popoutLink.ts).
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { DataTab } from "@/drawer/DataTab";
import { ResultsTab } from "@/drawer/ResultsTab";
import i18n, { initialLanguage } from "@/i18n";
import { flushThemeRedraws } from "@/plots/palette";
import { startTheme } from "@/settings/theme";
import { useViewState } from "@/state/viewState";

import { BlockPanel } from "./BlockPanel";
import { connectPopout, popoutFocusKey, type PopoutLink, type PopoutTarget } from "./popoutLink";

const FOCUS_RING =
  "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2";

/** The theme and the language chosen in the main window; both are kept in this machine's storage. */
function useSharedSettings(): void {
  useEffect(() => {
    const onStorage = ({ key, newValue }: StorageEvent) => {
      if (key === "vibechem.theme") {
        startTheme();
        flushThemeRedraws(); // canvases do not follow CSS
      } else if (key === "vibechem.language") {
        void i18n.changeLanguage(initialLanguage("", newValue));
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  }, []);
}

export function PopoutShell({ target }: { target: PopoutTarget }) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const [ready, setReady] = useState(false);
  const link = useRef<PopoutLink | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useSharedSettings();
  useEffect(() => {
    const opened = connectPopout(target, queries, () => {
      setReady(true);
    });
    link.current = opened;
    return () => {
      opened.close();
    };
  }, [target, queries]);

  const { kind } = target;
  const focusEntry = useViewState((s) => s.views[popoutFocusKey(kind)]);
  const focusTitle = typeof focusEntry?.["title"] === "string" ? focusEntry["title"] : undefined;
  const focusElementKey =
    typeof focusEntry?.["elementKey"] === "string" ? focusEntry["elementKey"] : undefined;

  const baseTitle =
    kind === "data"
      ? t("right_drawer.tab.data", { defaultValue: "Data" })
      : kind === "results"
        ? t("right_drawer.tab.results", { defaultValue: "Results" })
        : t("panel.window_title", { defaultValue: "Node settings" });
  const title = focusTitle && focusTitle.trim() !== "" ? focusTitle : baseTitle;

  useEffect(() => {
    document.title = `${title} – VibeChem`;
  }, [title]);

  // When popped out from an individual element, bring that element smoothly into view once rendered.
  useEffect(() => {
    if (!ready || !focusElementKey) return;
    const frame = requestAnimationFrame(() => {
      const targetEl = bodyRef.current?.querySelector<HTMLElement>(
        `[data-element-key="${CSS.escape(focusElementKey)}"]`,
      );
      targetEl?.scrollIntoView?.({ block: "nearest" });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [ready, focusElementKey]);

  const dockBackLabel = t("popout.dock_back", { defaultValue: "Dock back" });
  const dockBackHint = t("popout.dock_back_hint", { defaultValue: "Return to the main window" });
  const closeWindowLabel = t("popout.close_window", { defaultValue: "Close window" });

  return (
    <main
      aria-label={title}
      className="bg-surface text-foreground flex h-screen flex-col overflow-hidden"
    >
      <header className="bg-chrome-bg border-border flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5">
        <h1 className="text-foreground min-w-0 truncate text-xs font-semibold">{title}</h1>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            title={dockBackHint}
            onClick={() => {
              link.current?.dockBack();
            }}
            className={`text-foreground bg-surface border-border hover:bg-hover inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors duration-(--dur-1) ${FOCUS_RING}`}
          >
            <ArrowDownLeft aria-hidden size={14} />
            <span>{dockBackLabel}</span>
          </button>
          <button
            type="button"
            aria-label={closeWindowLabel}
            title={closeWindowLabel}
            onClick={() => {
              link.current?.dismiss();
            }}
            className={`text-muted-foreground hover:text-foreground hover:bg-hover inline-flex size-7 cursor-pointer items-center justify-center rounded-md transition-colors duration-(--dur-1) ${FOCUS_RING}`}
          >
            <X aria-hidden size={15} />
          </button>
        </div>
      </header>
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto">
        {!ready ? (
          <p role="status" className="text-muted-foreground p-4 text-xs">
            {t("panel.window_waiting", { defaultValue: "Waiting for the main window…" })}
          </p>
        ) : kind === "panel" ? (
          <BlockPanel
            windowed
            prepare={() => link.current?.flush() ?? Promise.resolve()}
            onOpenDocs={(blockId) => {
              link.current?.openDocs(blockId);
            }}
          />
        ) : (
          <div className="p-4">{kind === "data" ? <DataTab /> : <ResultsTab />}</div>
        )}
      </div>
    </main>
  );
}
