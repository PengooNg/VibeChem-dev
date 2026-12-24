// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/PopoutShell.tsx — the content of a pop-out window: the Data or Results tab, or
// the Block panel, on a copy of the main window's state (popoutLink.ts).
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { DataTab } from "@/drawer/DataTab";
import { ResultsTab } from "@/drawer/ResultsTab";
import i18n, { initialLanguage } from "@/i18n";
import { flushThemeRedraws } from "@/plots/palette";
import { startTheme } from "@/settings/theme";

import { BlockPanel } from "./BlockPanel";
import { usePanel } from "./panelState";
import { connectPopout, type PopoutLink, type PopoutTarget } from "./popoutLink";
import { useJobSize } from "./useJobSize";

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

  const jobSize = useJobSize(usePanel((s) => s.nodeId));

  const { kind } = target;
  const title =
    kind === "data"
      ? t("right_drawer.tab.data", { defaultValue: "Data" })
      : kind === "results"
        ? t("right_drawer.tab.results", { defaultValue: "Results" })
        : t("panel.window_title", { defaultValue: "Block settings" });
  useEffect(() => {
    document.title = `${title} – VibeChem`;
  }, [title]);

  return (
    <main aria-label={title} className="bg-surface text-foreground h-screen overflow-y-auto">
      {!ready ? (
        <p role="status" className="text-muted-foreground p-4 text-xs">
          {t("panel.window_waiting", { defaultValue: "Waiting for the main window…" })}
        </p>
      ) : kind === "panel" ? (
        <BlockPanel
          windowed
          jobSize={jobSize}
          prepare={() => link.current?.flush() ?? Promise.resolve()}
          onOpenDocs={(blockId) => {
            link.current?.openDocs(blockId);
          }}
        />
      ) : (
        <div className="p-4">{kind === "data" ? <DataTab /> : <ResultsTab />}</div>
      )}
    </main>
  );
}
