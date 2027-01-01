// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/drawer/RightDrawer.tsx — the floating Right drawer (UI_GUIDE.md §5, plan_phase7.md §9):
// a strip of four icons on the right edge of the canvas, or a card with Data, Results, Docs and
// Problems. It lies over the canvas, inside its `relative` box, and never moves the graph.
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  BookOpen,
  ChartLine,
  Database,
  ExternalLink,
  type LucideIcon,
  TriangleAlert,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  type KeyboardEvent,
  lazy,
  type ReactNode,
  type RefObject,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { isEmptyDatasetId } from "@/data/importData";
import { markUsed } from "@/hints/hintsState";
import { usePopOutHint } from "@/hints/useHintTriggers";
import { useLearn } from "@/learn/state";
import { usePipeline } from "@/state/pipeline";
import { useRun } from "@/state/run";
import { Button } from "@/ui/Button";
import { CrashGuard } from "@/ui/CrashGuard";
import { SidebarToggle } from "@/ui/SidebarToggle";
import {
  DUR_DRAWER_IN,
  DUR_DRAWER_OUT,
  EASE_DRAWER,
  INSTANT_TRANSITION,
  SPRING_GLIDE,
} from "@/ui/motion";

import { DataTab } from "./DataTab";
import {
  AUTO_MAX_HEIGHT_PCT,
  clampHeightPct,
  DEFAULT_HEIGHT_PCT,
  DRAWER_TABS,
  type DrawerTab,
  MAX_HEIGHT_PCT,
  MIN_HEIGHT_PCT,
  type PopOutTab,
  useDrawer,
} from "./drawerState";
import { useSelectedNode } from "./nodes";
import { ProblemsTab } from "./ProblemsTab";
import { ResultsTab } from "./ResultsTab";
import { useProblems } from "./useProblems";

const LearnPanel = lazy(() => import("@/learn/LearnPanel"));

const TAB: Record<DrawerTab, { icon: LucideIcon; label: string }> = {
  data: { icon: Database, label: "Data" },
  results: { icon: ChartLine, label: "Results" },
  docs: { icon: BookOpen, label: "Docs" },
  problems: { icon: TriangleAlert, label: "Problems" },
};
const PANEL_ID = "right-drawer-panel";
const tabId = (tab: DrawerTab) => `right-drawer-tab-${tab}`;
/** One arrow-key step of the resize handle, percent of the canvas. */
const KEY_STEP = 5;
const TIP_DELAY_MS = 400;
const ICON_BUTTON =
  "text-muted-foreground hover:text-foreground hover:bg-hover focus-visible:outline-focus relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2";

/** Data lists some result or dataset, or Results shows the selected block's: worth a window. */
function useHasResult(tab: DrawerTab): boolean {
  const selected = useSelectedNode()?.id;
  const hasDataset = usePipeline((s) =>
    s.nodes.some(
      (n) => n.data.blockId === "data.dataset" && !isEmptyDatasetId(n.data.params?.["dataset_id"]),
    ),
  );
  return useRun((s) => {
    const ran = (run: (typeof s.nodes)[string] | undefined) =>
      run?.state === "done" || run?.stored === true;
    if (tab === "data") return hasDataset || Object.values(s.nodes).some(ran);
    return tab === "results" && selected !== undefined && ran(s.nodes[selected]);
  });
}

/**
 * A tab picked with the mouse morphs the card from its old height to the new one. Keys, code and
 * reduced motion switch at once (UI_GUIDE §1.3).
 */
function useHeightMorph(card: RefObject<HTMLElement | null>, tab: DrawerTab) {
  const from = useRef<number | null>(null);
  useLayoutEffect(() => {
    const before = from.current;
    from.current = null;
    const element = card.current;
    if (before === null || element === null) return;
    const after = element.offsetHeight;
    if (before === after) return;
    element.animate?.([{ height: `${String(before)}px` }, { height: `${String(after)}px` }], {
      duration: DUR_DRAWER_OUT * 1000,
      easing: `cubic-bezier(${EASE_DRAWER.join()})`,
    });
  }, [card, tab]);
  return () => {
    from.current = card.current?.offsetHeight ?? null;
  };
}

/** The block Docs shows: the last one selected, or asked for by a "Learn more" link. */
function useDocsBlock(): [string | null, (blockId: string) => void] {
  const node = useSelectedNode();
  const asked = useLearn((s) => s.blockId);
  const signal = useLearn((s) => s.openSignal);
  const nodeId = node?.id;
  const [seen, setSeen] = useState({ nodeId, signal, blockId: node?.data.blockId ?? asked });
  if (seen.nodeId !== nodeId || seen.signal !== signal) {
    const blockId = seen.signal !== signal ? asked : (node?.data.blockId ?? seen.blockId);
    setSeen({ nodeId, signal, blockId });
  }
  return [
    seen.blockId,
    (blockId) => {
      setSeen((s) => ({ ...s, blockId }));
    },
  ];
}

function Tip({ text, children }: { text: string; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="left"
          sideOffset={8}
          collisionPadding={8}
          className="bg-surface text-foreground shadow-float z-(--z-tooltip) rounded-lg border px-3 py-2 text-xs"
        >
          {text}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** Drag, or ArrowUp / ArrowDown, sets the height of the card. */
function ResizeHandle({ cardRef }: { cardRef: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation();
  const heightPct = useDrawer((s) => s.heightPct);
  const setHeightPct = useDrawer((s) => s.setHeightPct);
  /** `to`: the height drawn by the drag, in the store only once the pointer is let go. */
  const drag = useRef<{ y: number; pct: number; canvas: number; to?: number } | null>(null);

  /** The height on screen, which follows the content until the user sets one. */
  const measure = () => {
    const canvas = cardRef.current?.parentElement?.clientHeight ?? 0;
    const own = cardRef.current?.offsetHeight ?? 0;
    return { canvas, pct: canvas > 0 && own > 0 ? (own / canvas) * 100 : heightPct };
  };
  const stop = () => {
    const to = drag.current?.to;
    drag.current = null;
    if (to !== undefined) setHeightPct(to);
  };
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={t("right_drawer.resize", { defaultValue: "Resize the panel" })}
      aria-valuemin={MIN_HEIGHT_PCT}
      aria-valuemax={MAX_HEIGHT_PCT}
      aria-valuenow={heightPct}
      tabIndex={0}
      onPointerDown={(event) => {
        event.preventDefault();
        // jsdom has no pointer capture; the drag still tracks on this element.
        event.currentTarget.setPointerCapture?.(event.pointerId);
        drag.current = { y: event.clientY, ...measure() };
      }}
      onPointerMove={(event) => {
        const from = drag.current;
        const element = cardRef.current;
        if (from === null || from.canvas === 0 || element === null) return;
        // Straight to the element: through the store every pixel would draw the plots again.
        from.to = clampHeightPct(from.pct + ((event.clientY - from.y) / from.canvas) * 100);
        element.style.minHeight = "";
        element.style.maxHeight = "";
        element.style.height = `${String(from.to)}%`;
        event.currentTarget.setAttribute("aria-valuenow", String(from.to));
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onKeyDown={(event) => {
        const step = event.key === "ArrowDown" ? KEY_STEP : event.key === "ArrowUp" ? -KEY_STEP : 0;
        if (step === 0) return;
        event.preventDefault();
        setHeightPct(measure().pct + step);
      }}
      // 12 px drawn, 32 px to hit: the zone reaches into the panel's padding and below the card.
      className="group focus-visible:outline-focus relative flex h-3 shrink-0 cursor-ns-resize touch-none items-center justify-center rounded-b-[5px] after:absolute after:inset-x-0 after:-inset-y-2.5 after:content-[''] focus-visible:outline-2 focus-visible:-outline-offset-2"
    >
      <span
        aria-hidden
        className="bg-node-border group-hover:bg-focus h-1 w-8 rounded-full transition-colors duration-(--dur-1)"
      />
    </div>
  );
}

export interface RightDrawerProps {
  /**
   * Open a window for this tab. The host calls `markPoppedOut` once the window is open and
   * `returnPoppedOut` when it closes. Without it there is no Pop out button.
   */
  onPopOut?: (tab: PopOutTab) => void;
  /** "Dock back" was pressed and the tab is back here: close its window. */
  onBringBack?: (tab: PopOutTab) => void;
  /** Draw nothing (focus mode); the drawer keeps its state. */
  hidden?: boolean;
}

export function RightDrawer({ onPopOut, onBringBack, hidden = false }: RightDrawerProps) {
  const { t } = useTranslation();
  const selectedId = useSelectedNode()?.id;
  const open = useDrawer((s) => s.open);
  const tab = useDrawer((s) => s.tab);
  const heightPct = useDrawer((s) => s.heightPct);
  const resized = useDrawer((s) => s.resized);
  const poppedOut = useDrawer((s) => s.poppedOut);
  const { openTab, close, returnPoppedOut } = useDrawer.getState();
  const reducedMotion = useReducedMotion() === true;
  const problems = useProblems();
  const [docsBlock, setDocsBlock] = useDocsBlock();
  const card = useRef<HTMLElement>(null);
  /** The drawer's own button was used: it is gone or moved, so the focus goes to the tab. */
  const moveFocus = useRef(false);
  /** Slide in only for a mouse click; the keyboard and code get the card at once (UI_GUIDE §1.3). */
  const [slide, setSlide] = useState(false);
  /** The tab the mouse switched to: its indicator glides and its content fades in. */
  const [picked, setPicked] = useState<DrawerTab | null>(null);
  /** The tab that was open when a mouse click closed the card, while the card leaves. */
  const [leaving, setLeaving] = useState<DrawerTab | null>(null);
  const measureHeight = useHeightMorph(card, tab);
  // A close or a tab from elsewhere ends what a click began: the next open starts clean.
  if (picked !== null && !open) setPicked(null);
  if (leaving !== null && (!open || leaving !== tab)) setLeaving(null);
  const popOutButton = useRef<HTMLButtonElement>(null);
  const hasResult = useHasResult(tab);
  usePopOutHint(
    popOutButton,
    open && !hidden && !poppedOut.includes(tab as PopOutTab) && hasResult,
  );

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    const active = document.activeElement;
    // If the user already focused another control during the closing slide (for example clicking
    // the top-bar ResourceMeter), do not steal focus back to the drawer rail.
    if (
      !open &&
      active !== null &&
      active !== document.body &&
      active !== document.documentElement &&
      !card.current?.contains(active)
    ) {
      return;
    }
    document.getElementById(tabId(tab))?.focus();
  }, [open, tab]);

  const title = t("right_drawer.title", { defaultValue: "Data and results" });
  const label = (id: DrawerTab) => t(`right_drawer.tab.${id}`, { defaultValue: TAB[id].label });
  const badge = problems.length > 99 ? "99+" : String(problems.length);
  /** Holds the badge as it is drawn, so what is seen can also be said (WCAG 2.5.3). */
  const name = (id: DrawerTab) =>
    id === "problems" && problems.length > 0
      ? t("right_drawer.problems.label", { defaultValue: "Problems {{n}}", n: badge })
      : label(id);
  const worst = problems[0]?.severity; // errors come first

  if (hidden) return null;

  // Another tab asked for while the card leaves keeps it open.
  const closing = open && leaving === tab;
  const glide = picked === tab && !reducedMotion;

  if (!open) {
    return (
      <Tooltip.Provider delayDuration={TIP_DELAY_MS}>
        <aside
          aria-label={title}
          // `nokey`: React Flow must not delete the selected block on Backspace pressed in here.
          className="nokey border-border bg-surface shadow-float absolute top-3 right-3 z-(--z-panel) flex flex-col gap-1 rounded-lg border p-1"
        >
          <SidebarToggle
            side="right"
            open={false}
            label={t("right_drawer.open", { defaultValue: "Open the panel" })}
            className="rounded-sm"
            onClick={(event) => {
              moveFocus.current = true;
              setSlide(event.detail > 0 && !reducedMotion);
              setPicked(null);
              openTab(tab);
            }}
          />
          {DRAWER_TABS.map((id) => {
            const Icon = TAB[id].icon;
            return (
              <Tip key={id} text={name(id)}>
                <button
                  id={tabId(id)}
                  type="button"
                  aria-label={name(id)}
                  aria-expanded={false}
                  onClick={(event) => {
                    moveFocus.current = true;
                    setSlide(event.detail > 0 && !reducedMotion);
                    setPicked(null);
                    openTab(id);
                  }}
                  className={ICON_BUTTON}
                >
                  <Icon aria-hidden size={16} />
                  {id === "problems" && worst !== undefined && (
                    <span
                      aria-hidden
                      data-severity={worst}
                      className={`text-surface absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-center text-xs leading-4 font-semibold tabular-nums ${
                        worst === "error" ? "bg-state-error" : "bg-state-warning"
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              </Tip>
            );
          })}
        </aside>
      </Tooltip.Provider>
    );
  }

  const canPopOut = tab === "data" || tab === "results" ? tab : null;
  const popOutText = t("right_drawer.pop_out", { defaultValue: "Pop out" });
  const closeText = t("right_drawer.close", { defaultValue: "Close the panel" });

  const onTabKey = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const count = DRAWER_TABS.length;
    const next = DRAWER_TABS[(DRAWER_TABS.indexOf(tab) + step + count) % count];
    if (step === 0 || next === undefined) return;
    event.preventDefault();
    moveFocus.current = true;
    setPicked(null);
    openTab(next);
  };

  const content = () => {
    if (canPopOut !== null && poppedOut.includes(canPopOut)) {
      return (
        <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
          <p>{t("right_drawer.popped_out", { defaultValue: "Open in a separate window" })}</p>
          <Button
            className="text-xs"
            onClick={() => {
              // This button goes away; the focus stays in the drawer.
              document.getElementById(tabId(canPopOut))?.focus();
              returnPoppedOut(canPopOut);
              onBringBack?.(canPopOut);
            }}
          >
            {t("right_drawer.bring_back", { defaultValue: "Dock back" })}
          </Button>
        </div>
      );
    }
    switch (tab) {
      case "data":
        return <DataTab />;
      case "results":
        return <ResultsTab />;
      case "docs":
        return (
          <Suspense
            fallback={<p className="text-muted-foreground text-xs">{t("library.loading")}</p>}
          >
            <LearnPanel blockId={docsBlock} onSelectBlock={setDocsBlock} />
          </Suspense>
        );
      case "problems":
        return <ProblemsTab problems={problems} />;
    }
  };

  return (
    <motion.aside
      ref={card}
      aria-label={title}
      initial={slide ? { opacity: 0, x: 16 } : false}
      animate={closing ? { opacity: 0, x: 16 } : { opacity: 1, x: 0 }}
      transition={{ duration: closing ? DUR_DRAWER_OUT : DUR_DRAWER_IN, ease: EASE_DRAWER }}
      onAnimationComplete={() => {
        if (!closing) return;
        setLeaving(null);
        close();
      }}
      inert={closing}
      style={
        resized
          ? { height: `${String(heightPct)}%` }
          : {
              minHeight: `${String(DEFAULT_HEIGHT_PCT)}%`,
              maxHeight: `${String(AUTO_MAX_HEIGHT_PCT)}%`,
            }
      }
      // rem, not px, so the card grows with the root font (UI_GUIDE.md §0.1): 340 / 380 / 464 px at 100 %.
      className="nokey border-border bg-surface shadow-float absolute top-3 right-3 z-(--z-panel) flex min-h-40 rounded-lg border w-[21.25rem] max-w-[calc(100%-1.5rem)] flex-col sm:w-[23.75rem] lg:w-[29rem]"
    >
      <div className="border-border bg-surface-2 flex h-10 shrink-0 items-center gap-1 rounded-t-[5px] border-b px-1.5">
        <div
          role="tablist"
          aria-label={title}
          onKeyDown={onTabKey}
          className="flex h-full min-w-0 flex-1 items-center"
        >
          {DRAWER_TABS.map((id) => {
            const active = id === tab;
            return (
              <button
                key={id}
                id={tabId(id)}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={active ? PANEL_ID : undefined}
                tabIndex={active ? 0 : -1}
                onClick={(event) => {
                  const byMouse = event.detail > 0 && !reducedMotion;
                  setPicked(byMouse && !active ? id : null);
                  if (byMouse && !active && !resized) measureHeight();
                  openTab(id);
                }}
                className={`focus-visible:outline-focus relative inline-flex h-full min-w-0 cursor-pointer items-center gap-1 px-2 text-xs font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 ${
                  active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {/* The space is for the spoken name; between flex items it is not drawn. */}
                <span className="truncate">{label(id)}</span>{" "}
                {id === "problems" && worst !== undefined && (
                  <span
                    className={`tabular-nums ${worst === "error" ? "text-state-error" : "text-state-warning"}`}
                  >
                    {problems.length}
                  </span>
                )}
                {active && (
                  // One indicator for all tabs: it slides from the tab it leaves.
                  <motion.span
                    aria-hidden
                    data-tab-indicator
                    layoutId="right-drawer-indicator"
                    layoutDependency={tab}
                    transition={glide ? SPRING_GLIDE : INSTANT_TRANSITION}
                    className="bg-primary absolute inset-x-0 bottom-0 h-0.5"
                  />
                )}
              </button>
            );
          })}
        </div>
        {canPopOut !== null && !poppedOut.includes(canPopOut) && onPopOut !== undefined && (
          <button
            ref={popOutButton}
            type="button"
            aria-label={popOutText}
            title={popOutText}
            onClick={() => {
              markUsed("drag_plot_out");
              onPopOut(canPopOut);
            }}
            className={ICON_BUTTON}
          >
            <ExternalLink aria-hidden size={16} />
          </button>
        )}
        <SidebarToggle
          side="right"
          open={true}
          aria-label={closeText}
          title={closeText}
          onClick={(event) => {
            moveFocus.current = true;
            setSlide(false);
            if (event.detail > 0 && !reducedMotion) setLeaving(tab);
            else close();
          }}
        />
      </div>
      <motion.div
        key={tab}
        initial={glide ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: DUR_DRAWER_OUT, ease: EASE_DRAWER }}
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={tabId(tab)}
        tabIndex={0}
        className="focus-visible:outline-focus min-h-0 flex-1 overflow-y-auto p-3 focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        <CrashGuard message={t("state.part_failed")} resetKey={`${tab}/${selectedId ?? ""}`}>
          {content()}
        </CrashGuard>
      </motion.div>
      <ResizeHandle cardRef={card} />
    </motion.aside>
  );
}
