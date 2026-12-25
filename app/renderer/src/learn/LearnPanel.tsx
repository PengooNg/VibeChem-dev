// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/LearnPanel.tsx — the lazy-loaded documentation browser in the right drawer
// (UI_GUIDE.md §5, §7; plan_phase7.md §11.1): Back/Forward (also Alt+arrows), a search that is
// always there and leads to the index of all pages, family overview pages and one page per method.
import { ChevronLeft, ChevronRight, List } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { BlockPage } from "./BlockPage";
import { DocsIndex } from "./DocsIndex";
import { OverviewPage } from "./OverviewPage";
import { OVERVIEWS } from "./overviews";
import { ensureLearnI18n, hasLearnContent } from "./registry";
import { canBack, canForward, HOME_PAGE, useLearn } from "./state";

const NAV_BUTTON =
  "text-muted-foreground enabled:hover:text-foreground enabled:hover:bg-surface-2 focus-visible:outline-focus inline-flex h-8 min-w-8 cursor-pointer items-center justify-center gap-1 rounded-md text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-default disabled:opacity-40";

export interface LearnPanelProps {
  /** Block the host asks for (selection or "Learn more"); the index when null. */
  blockId: string | null;
  onSelectBlock: (blockId: string) => void;
}

export default function LearnPanel({ blockId, onSelectBlock }: LearnPanelProps) {
  const { t: tCommon } = useTranslation("common");
  const { t } = useTranslation("learn");
  const [i18nReady, setI18nReady] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const openSignal = useLearn((s) => s.openSignal);
  const request = useLearn((s) => s.request);
  const current = useLearn((s) => s.history[s.historyIndex]);
  const back = useLearn(canBack);
  const forward = useLearn(canForward);
  const query = useLearn((s) => s.query);
  const { visit, goBack, goForward, setQuery, syncRequest } = useLearn.getState();

  // A new block, or "Learn more" on the same one, wins over the page being read.
  const asked = `${blockId ?? ""}|${String(openSignal)}`;
  const target = blockId ?? HOME_PAGE;
  const page = request === asked ? (current ?? HOME_PAGE) : target;

  useEffect(() => {
    syncRequest(asked, target);
  }, [asked, target, syncRequest]);

  useEffect(() => {
    let cancelled = false;
    void ensureLearnI18n().then(() => {
      if (!cancelled) setI18nReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const scroller = root.current?.closest('[role="tabpanel"]');
    if (scroller) scroller.scrollTop = 0;
  }, [page]);

  if (!i18nReady) {
    return <p className="text-muted-foreground text-xs">{tCommon("library.loading")}</p>;
  }

  /** The button that was used may be gone: keep the focus, and Alt+arrows, in the docs. */
  const keepFocus = () => {
    root.current?.focus({ preventScroll: true });
  };
  const open = (next: string) => {
    visit(next);
    keepFocus();
    if (hasLearnContent(next)) onSelectBlock(next);
  };
  const step = (move: () => void) => {
    move();
    const { history, historyIndex } = useLearn.getState();
    const shown = history[historyIndex] ?? HOME_PAGE;
    if (hasLearnContent(shown)) onSelectBlock(shown); // else choosing that block again does nothing
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    event.stopPropagation();
    keepFocus();
    step(event.key === "ArrowLeft" ? goBack : goForward);
  };

  const overview = OVERVIEWS.find((o) => `overview:${o.id}` === page);
  const backText = t("panel.nav.back", { defaultValue: "Back" });
  const forwardText = t("panel.nav.forward", { defaultValue: "Forward" });

  const searchText = t("panel.search", { defaultValue: "Search the documentation" });

  let body;
  if (page !== HOME_PAGE && hasLearnContent(page)) {
    body = <BlockPage key={page} blockId={page} />;
  } else if (overview !== undefined) {
    body = <OverviewPage overview={overview} onOpen={open} />;
  } else {
    const unavailable = page !== HOME_PAGE;
    body = (
      <div className="flex flex-col gap-2" data-learn-panel={unavailable ? "unavailable" : "empty"}>
        {unavailable && (
          <p className="text-muted-foreground text-xs leading-relaxed">{t("panel.unavailable")}</p>
        )}
        <DocsIndex onOpen={open} />
      </div>
    );
  }

  return (
    // Focusable so a click on the text keeps Alt+arrows working.
    <div
      ref={root}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-2 outline-none"
    >
      <nav
        aria-label={t("panel.nav.label", { defaultValue: "Documentation" })}
        className="flex items-center gap-1"
      >
        <button
          type="button"
          aria-label={backText}
          title={`${backText} (Alt+←)`}
          disabled={!back}
          onClick={() => {
            step(goBack);
            if (!canBack(useLearn.getState())) keepFocus(); // a disabled button loses the focus
          }}
          className={NAV_BUTTON}
        >
          <ChevronLeft aria-hidden size={16} />
        </button>
        <button
          type="button"
          aria-label={forwardText}
          title={`${forwardText} (Alt+→)`}
          disabled={!forward}
          onClick={() => {
            step(goForward);
            if (!canForward(useLearn.getState())) keepFocus();
          }}
          className={NAV_BUTTON}
        >
          <ChevronRight aria-hidden size={16} />
        </button>
        <input
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            visit(HOME_PAGE);
          }}
          aria-label={searchText}
          placeholder={searchText}
          className="bg-surface text-foreground placeholder:text-muted-foreground focus-visible:outline-focus h-8 min-w-0 flex-1 rounded-md border px-2 text-[13px] focus-visible:outline-2 focus-visible:-outline-offset-2"
        />
        <button
          type="button"
          disabled={page === HOME_PAGE}
          onClick={() => {
            open(HOME_PAGE);
          }}
          className={`${NAV_BUTTON} shrink-0 px-2`}
        >
          <List aria-hidden size={16} />
          {t("panel.nav.all", { defaultValue: "All pages" })}
        </button>
      </nav>
      {body}
    </div>
  );
}
