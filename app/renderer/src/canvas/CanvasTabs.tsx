// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from beUI MorphingTabs (https://beui.dev/components/blocks/morphing-tabs, MIT licence).
// app/renderer/src/canvas/CanvasTabs.tsx — one tab per pipeline above the canvas (UI_GUIDE.md §5,
// plan_phase7.md §2.3).
//
// The active tab sits in a notch that flows into the canvas and glides to the next active tab.
// Click shows a pipeline; double-click, F2 or the menu renames it; a drag or Alt+←/→ moves it; × or
// a middle click removes it (asked first unless it is empty). ←, →, Home and End move the focus
// only, because showing a pipeline saves and loads: Enter or Space shows it. Tabs shrink from 176 to 96 px; those
// that still do not fit go to the menu at the end. A tab whose run is running or failed carries a
// small mark (UI_GUIDE.md §2.3 colours).
import * as ContextMenu from "@radix-ui/react-context-menu";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, Pencil, Plus, X } from "lucide-react";
import { motion } from "motion/react";
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { useProject } from "@/state/project";
import { useRun } from "@/state/run";
import {
  activate,
  close,
  duplicate,
  isTabEmpty,
  newTab,
  rename,
  reorderTabs,
  saveAsTemplate,
  type Tab,
  type TabMark,
  tabMark,
  useTabs,
} from "@/state/tabs";
import { Button } from "@/ui/Button";
import { INSTANT_TRANSITION, SPRING_GLIDE } from "@/ui/motion";
import { useEffectiveReducedMotion } from "@/ui/useEffectiveReducedMotion";

import { TemplateMenu } from "./TemplateMenu";
import { truncateMiddle } from "./truncateMiddle";

/** Sizes in px. A tab narrower than `MIN_TAB` has no readable label left (U03). */
const MIN_TAB = 96;
const MAX_TAB = 176;
/** A tab is never narrower than its close button with some of its name. */
const CLOSE_WIDTH = 48;
const BAR_HEIGHT = 40;
/** Radius of the notch's corners and of the fillets that join it to the canvas. */
const NOTCH_R = 8;
/** Room kept for `+` and `▾` (with the gap before them), and for the overflow button. */
const NEW_WIDTH = 72;
const MORE_WIDTH = 56;
/** Bar width until it is measured. */
const UNMEASURED = 1024;
const DRAG_THRESHOLD = 5;

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus";
const ITEM = `flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-xs break-words data-[highlighted]:bg-hover ${FOCUS}`;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const tabElementId = (id: string) => `canvas-tab-${id}`;

/**
 * Which tabs fit in a bar `width` px wide, and how wide each is; the active one always shows. In a
 * bar too narrow for even one readable tab it is cut, not the buttons after it.
 */
function fitTabs(open: readonly string[], active: string | null, width: number) {
  const room = width - NEW_WIDTH;
  const all = open.length <= 1 || open.length * MIN_TAB <= room;
  const rail = all ? room : room - MORE_WIDTH;
  const count = all ? open.length : Math.max(1, Math.floor(rail / MIN_TAB));
  let visible = open.slice(0, count);
  if (active !== null && open.includes(active) && !visible.includes(active))
    visible = [...visible.slice(0, -1), active];
  const least = clamp(Math.floor(rail), CLOSE_WIDTH, MIN_TAB);
  return { visible, tabWidth: clamp(Math.floor(rail / visible.length), least, MAX_TAB) };
}

/** The number that tells two names apart (`Pipeline 10`). */
const NUMBER = /^(.*\S)(\s\d{1,4})$/;

/** A tab's name: one too long for it keeps its end; the full name is still read out. */
function TabName({ name, width }: { name: string; width: number }) {
  const [, text, number] = NUMBER.exec(name) ?? [];
  if (text !== undefined && number !== undefined) {
    return (
      <span className="min-w-0 flex-1 overflow-hidden text-left whitespace-nowrap">
        <span
          className="inline-block truncate align-bottom"
          style={{ maxWidth: `calc(100% - ${String(number.length - 0.5)}ch)` }}
        >
          {text}
        </span>
        {number}
      </span>
    );
  }
  return (
    <span className="min-w-0 flex-1 overflow-hidden [mask-image:linear-gradient(to_right,black_calc(100%-8px),transparent)] text-left whitespace-nowrap">
      <ShortName name={name} width={width} />
    </span>
  );
}

function ShortName({ name, width }: { name: string; width: number }) {
  // About 7 px a character, after the padding and the close button.
  const short = truncateMiddle(name, Math.floor((width - 44) / 7));
  if (short === name) return name;
  return (
    <>
      <span aria-hidden>{short}</span>
      <span className="sr-only">{name}</span>
    </>
  );
}

/** `ids` with `id` at index `to`. */
function moved(ids: readonly string[], id: string, to: number): string[] {
  const rest = ids.filter((x) => x !== id);
  rest.splice(to, 0, id);
  return rest;
}

/** Width of an element, followed as it changes: a ref for it and the width in px. */
function useWidth(): [(element: HTMLElement | null) => (() => void) | undefined, number] {
  const [width, setWidth] = useState(UNMEASURED);
  const ref = useCallback((element: HTMLElement | null) => {
    if (element === null || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => {
      // 0 while hidden: keep the last width.
      if (entry !== undefined && entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, width];
}

/** Whether the last input was a key: what a key starts is never animated (ui/motion.ts). */
function useKeyboardInput(): boolean {
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const onKey = () => {
      setKeyboard(true);
    };
    const onPointer = () => {
      setKeyboard(false);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);
  return keyboard;
}

/** The active tab's outline: rounded on top, flowing into the canvas below through two fillets. */
function Notch({ width }: { width: number }) {
  const r = NOTCH_R;
  const arc = (sweep: 0 | 1, dx: number, dy: number) =>
    `a${String(r)} ${String(r)} 0 0 ${String(sweep)} ${String(dx)} ${String(dy)}`;
  const side = BAR_HEIGHT - 5 - 2 * r; // straight part of each side
  const outline = [
    `M0.5 ${String(BAR_HEIGHT - 0.5)}`,
    arc(0, r, -r),
    `v${String(-side)}`,
    arc(1, r, -r),
    `h${String(width - 2 * r - 1)}`,
    arc(1, r, r),
    `v${String(side)}`,
    arc(0, r, r),
  ].join("");
  return (
    <svg
      aria-hidden
      data-testid="tab-notch"
      width={width + 2 * r}
      height={BAR_HEIGHT}
      className="pointer-events-none absolute top-0"
      style={{ left: -r }}
    >
      {/* The fill also covers the bar's bottom hairline, so tab and canvas are one surface. */}
      <path d={`${outline}v0.5H0.5z`} className="fill-background" />
      <path d={outline} className="fill-none stroke-(--chrome-divider)" />
    </svg>
  );
}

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
        state === "running" ? "bg-primary" : "bg-state-error"
      }`}
    />
  );
}

function Rename({ tab, onDone }: { tab: Tab; onDone: (byKey: boolean) => void }) {
  const { t } = useTranslation();
  /** Enter or Esc ended it: the tab gets the focus back. */
  const byKey = useRef(false);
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
        onDone(byKey.current);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return; // JA: Enter confirms the composition
        event.stopPropagation(); // no key typed here is a shortcut
        if (event.key !== "Enter" && event.key !== "Escape") return;
        byKey.current = true;
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.currentTarget.value = tab.name; // blur then writes the old name: no change
          event.currentTarget.blur();
        }
      }}
      className="bg-background focus-visible:outline-focus mx-1 h-8 min-w-0 flex-1 rounded-md border px-2 text-xs focus-visible:outline-2"
    />
  );
}

/** Asks before a pipeline with blocks goes; Cancel has the focus, Esc cancels. */
function CloseDialog({
  tab,
  running,
  onCancel,
  onConfirm,
}: {
  tab: Tab;
  /** A calculation of this pipeline is still under way. */
  running: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-(--z-modal) grid place-items-center bg-black/40 p-4 transition-opacity duration-200 ease-(--ease-out) motion-reduce:transition-none starting:opacity-0">
          <Dialog.Content
            aria-modal="true"
            onKeyDown={(event) => {
              event.stopPropagation();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              focusTab(tab.pipeline_id);
            }}
            className="bg-surface text-foreground shadow-float flex w-full max-w-md origin-center flex-col gap-3 rounded-lg border p-5 transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <Dialog.Title className="text-sm font-semibold">
              {t("tabs.confirm.title", { name: tab.name })}
            </Dialog.Title>
            <Dialog.Description className="text-xs break-words">
              {t("tabs.confirm.message")}
              {running && (
                <strong className="mt-2 block font-semibold">
                  {t("tabs.confirm.running", {
                    defaultValue: "A calculation is still running in it. Closing stops it.",
                  })}
                </strong>
              )}
            </Dialog.Description>
            <div className="mt-2 flex justify-end gap-2">
              <Button onClick={onCancel}>
                {t("tabs.confirm.cancel", { defaultValue: "Cancel" })}
              </Button>
              {/* Night's red is light: dark text there keeps the contrast (WCAG AA). */}
              <Button
                onClick={onConfirm}
                className="bg-state-error hover:bg-state-error dark:text-background border-transparent text-white hover:border-transparent hover:opacity-90"
              >
                {t("tabs.close_item")}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Focus tab `id`, or the active one when it is gone. */
function focusTab(id: string): void {
  const active = useTabs.getState().active ?? "";
  (
    document.getElementById(tabElementId(id)) ?? document.getElementById(tabElementId(active))
  )?.focus();
}

const ITEM_BUTTON = `text-muted-foreground flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm data-[highlighted]:bg-hover data-[highlighted]:text-foreground ${FOCUS}`;

/**
 * The tabs that do not fit; picking one shows it, which also brings it into the bar. Beside each
 * name are its own Rename and Close.
 */
function MoreTabs({
  tabs,
  onRename,
  onClose,
}: {
  tabs: readonly Tab[];
  onRename: (tab: Tab) => void;
  onClose: (tab: Tab) => void;
}) {
  const { t } = useTranslation();
  const jobs = useRun((s) => s.jobs);
  /** Rename and Close put the focus in a field or a dialog: the closing menu must not take it. */
  const movesFocus = useRef(false);
  const label = t("tabs.more", { n: tabs.length, defaultValue: "More pipelines: {{n}}" });
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button
          aria-label={label}
          title={label}
          className="ml-2 w-12 shrink-0 justify-center gap-0.5 border-0 bg-transparent px-0 shadow-none"
        >
          <ChevronDown aria-hidden size={16} />
          <span className="tabular-nums">{`+${String(tabs.length)}`}</span>
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            if (movesFocus.current) event.preventDefault();
            movesFocus.current = false;
          }}
          data-layer="float"
          className="menu-pop bg-surface text-foreground shadow-float z-(--z-popover) max-h-(--radix-dropdown-menu-content-available-height) max-w-80 min-w-44 overflow-y-auto rounded-lg border p-1"
        >
          {tabs.map((tab) => (
            <DropdownMenu.Group key={tab.pipeline_id} aria-label={tab.name} className="flex">
              <DropdownMenu.Item
                textValue={tab.name}
                onSelect={() => void activate(tab.pipeline_id)}
                className={`${ITEM} min-w-0 flex-1`}
              >
                <Mark state={tabMark(jobs, tab.pipeline_id)} />
                <span className="min-w-0 break-words">{tab.name}</span>
              </DropdownMenu.Item>
              {/* `textValue`: typing a letter finds the names, not these. */}
              <DropdownMenu.Item
                textValue=" "
                aria-label={t("tabs.rename_named", {
                  name: tab.name,
                  defaultValue: "Rename {{name}}",
                })}
                title={t("tabs.rename")}
                onSelect={() => {
                  movesFocus.current = true;
                  onRename(tab);
                }}
                className={ITEM_BUTTON}
              >
                <Pencil aria-hidden size={14} />
              </DropdownMenu.Item>
              <DropdownMenu.Item
                textValue=" "
                aria-label={t("tabs.close", { name: tab.name })}
                title={t("tabs.close_item")}
                onSelect={() => {
                  movesFocus.current = true;
                  onClose(tab);
                }}
                className={ITEM_BUTTON}
              >
                <X aria-hidden size={14} />
              </DropdownMenu.Item>
            </DropdownMenu.Group>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function CanvasTabs() {
  const { t } = useTranslation();
  const { all, open, active } = useTabs();
  const jobs = useRun((s) => s.jobs);
  const project = useProject((s) => s.project);
  const reduced = useEffectiveReducedMotion();
  const keyboard = useKeyboardInput();
  const [bar, barWidth] = useWidth();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [closing, setClosing] = useState<Tab | null>(null);
  /** The tab the arrows went to; Tab stops at it, else at the active one. */
  const [focused, setFocused] = useState<string | null>(null);
  /** The tab renamed with the keyboard, which gets the focus once it is drawn again. */
  const renamed = useRef<string | null>(null);
  useEffect(() => {
    if (renaming !== null || renamed.current === null) return;
    focusTab(renamed.current);
    renamed.current = null;
  }, [renaming]);
  /** The tab being dragged and how far, in px. */
  const [drag, setDrag] = useState<{ id: string; dx: number } | null>(null);
  /** Whether the current press became a drag: its click must not show the tab. */
  const dragged = useRef(false);
  /** Set when a tab is closed: if that took the focus away, the active tab gets it. */
  const refocus = useRef(false);
  useEffect(() => {
    if (refocus.current && document.activeElement === document.body) focusTab("");
    refocus.current = false;
  }, [open]);
  if (project === null) return null;

  const { visible, tabWidth } = fitTabs(open, active, barWidth);
  const tabOf = (id: string) => all.filter((tab) => tab.pipeline_id === id);
  const hidden = open.filter((id) => !visible.includes(id)).flatMap(tabOf);
  /** Where tab `id` lands when dragged `dx` px. */
  const target = (id: string, dx: number) =>
    clamp(visible.indexOf(id) + Math.round(dx / tabWidth), 0, visible.length - 1);
  const order = drag === null ? visible : moved(visible, drag.id, target(drag.id, drag.dx));
  /** Position of tab `id` in tab widths, so that a resize moves tabs without animating them. */
  const place = (id: string) =>
    id === drag?.id
      ? clamp(visible.indexOf(id) + drag.dx / tabWidth, 0, visible.length - 1)
      : order.indexOf(id);
  const motionOf = (id: string) => ({
    initial: false,
    animate: { x: `${String(place(id) * 100)}%` },
    transition: reduced || keyboard || id === drag?.id ? INSTANT_TRANSITION : SPRING_GLIDE,
  });

  const startDrag = (event: ReactPointerEvent, id: string) => {
    dragged.current = false;
    if (event.button !== 0 || visible.length < 2) return;
    const from = event.clientX;
    const stop = new AbortController();
    const end = () => {
      stop.abort();
      setDrag(null);
    };
    const { signal } = stop;
    window.addEventListener(
      "pointermove",
      (move) => {
        const dx = move.clientX - from;
        if (!dragged.current && Math.abs(dx) < DRAG_THRESHOLD) return;
        dragged.current = true;
        setDrag({ id, dx });
      },
      { signal },
    );
    window.addEventListener(
      "pointerup",
      (up) => {
        if (dragged.current) reorderTabs(moved(visible, id, target(id, up.clientX - from)));
        end();
      },
      { signal },
    );
    window.addEventListener("pointercancel", end, { signal });
  };
  const closeNow = (id: string) => {
    refocus.current = true;
    void close(id);
  };
  const isRunning = (id: string) => tabMark(jobs, id) === "running";
  const requestClose = (tab: Tab) => {
    if (all.length <= 1) return;
    if (isTabEmpty(tab.pipeline_id) && !isRunning(tab.pipeline_id)) closeNow(tab.pipeline_id);
    else setClosing(tab);
  };

  const showAndRename = (id: string) => {
    void activate(id).then(() => {
      setRenaming(id);
    });
  };
  const tabStop = [focused, active].find((id) => id !== null && visible.includes(id)) ?? visible[0];
  /** The tab that ←, →, Home or End goes to from tab `id`, round the ends. */
  const keyTarget = (key: string, id: string): string | undefined => {
    const at = visible.indexOf(id);
    if (key === "ArrowLeft") return visible.at(at - 1);
    if (key === "ArrowRight") return visible[(at + 1) % visible.length];
    if (key === "Home") return visible[0];
    return key === "End" ? visible.at(-1) : undefined;
  };

  return (
    <div ref={bar} className="bg-chrome-bg relative flex h-10 min-w-0 shrink-0 items-center pl-2">
      <div aria-hidden className="absolute inset-x-0 bottom-0 h-px bg-(--chrome-divider)" />
      <div className="relative h-10 shrink-0" style={{ width: visible.length * tabWidth }}>
        {active !== null && visible.includes(active) && (
          <motion.div
            {...motionOf(active)}
            className={`pointer-events-none absolute inset-y-0 left-0 ${
              drag?.id === active ? "z-[5]" : "z-[2]"
            }`}
            style={{ width: tabWidth }}
          >
            <Notch width={tabWidth} />
          </motion.div>
        )}
        <div
          role="tablist"
          aria-label={t("tabs.label")}
          className="relative h-10"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
          }}
        >
          {visible.flatMap(tabOf).map((tab) => {
            const id = tab.pipeline_id;
            const selected = id === active;
            const dragging = drag?.id === id;
            const closable = all.length > 1 && renaming !== id;
            return (
              <ContextMenu.Root key={id} modal={false}>
                <ContextMenu.Trigger asChild>
                  <motion.div
                    {...motionOf(id)}
                    data-testid="canvas-tab"
                    onMouseDown={(event) => {
                      if (event.button === 1) event.preventDefault(); // no autoscroll
                    }}
                    onAuxClick={(event) => {
                      if (event.button === 1) requestClose(tab);
                    }}
                    className={`absolute bottom-0 left-0 flex h-9 items-center select-none ${
                      dragging
                        ? selected
                          ? "z-[6]"
                          : "z-[4] border border-border bg-surface rounded-md shadow-float"
                        : selected
                          ? "z-[3]"
                          : "z-[1]"
                    }`}
                    style={{ width: tabWidth }}
                  >
                    {renaming === id ? (
                      <Rename
                        tab={tab}
                        onDone={(byKey) => {
                          if (byKey) renamed.current = id;
                          setRenaming(null);
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        role="tab"
                        id={tabElementId(id)}
                        aria-selected={selected}
                        tabIndex={id === tabStop ? 0 : -1}
                        onFocus={() => {
                          setFocused(id);
                        }}
                        title={tab.name}
                        onPointerDown={(event) => {
                          startDrag(event, id);
                        }}
                        onClick={(event) => {
                          // `detail` is 0 for a key press, which is never the end of a drag.
                          if (dragged.current && event.detail > 0) return;
                          void activate(id);
                        }}
                        onDoubleClick={() => {
                          setRenaming(id);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Delete") {
                            event.preventDefault();
                            event.stopPropagation();
                            requestClose(tab);
                            return;
                          }
                          if (event.ctrlKey || event.metaKey || event.shiftKey) return;
                          if (event.key === "F2" && !event.altKey) {
                            event.preventDefault();
                            event.stopPropagation();
                            setRenaming(id);
                            return;
                          }
                          if (!event.altKey) {
                            const to = keyTarget(event.key, id);
                            if (to === undefined) return;
                            event.preventDefault();
                            event.stopPropagation(); // the canvas moves its blocks with these
                            document.getElementById(tabElementId(to))?.focus();
                            return;
                          }
                          const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
                          if (by === undefined) return;
                          event.preventDefault();
                          reorderTabs(moved(visible, id, target(id, by * tabWidth)));
                        }}
                        className={`flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md pl-2.5 text-xs font-medium ${
                          closable ? "pr-8" : "pr-2.5"
                        } ${FOCUS} ${selected ? "" : "text-muted-foreground hover:bg-hover"}`}
                      >
                        <Mark state={tabMark(jobs, id)} />
                        <TabName name={tab.name} width={tabWidth} />
                      </button>
                    )}
                  </motion.div>
                </ContextMenu.Trigger>
                <ContextMenu.Portal>
                  <ContextMenu.Content
                    aria-label={t("tabs.menu", { name: tab.name })}
                    collisionPadding={8}
                    className="bg-surface shadow-float z-(--z-popover) max-w-72 min-w-44 rounded-lg border p-1"
                  >
                    <ContextMenu.Item
                      className={ITEM}
                      onSelect={() => {
                        showAndRename(id);
                      }}
                    >
                      {t("tabs.rename")}
                    </ContextMenu.Item>
                    <ContextMenu.Item className={ITEM} onSelect={() => void duplicate(id)}>
                      {t("tabs.duplicate")}
                    </ContextMenu.Item>
                    <ContextMenu.Item
                      className={ITEM}
                      onSelect={() => {
                        void saveAsTemplate(id).then((saved) => {
                          if (!saved) return; // the app bar says why
                          toast.success(
                            t("tabs.template_saved", {
                              name: tab.name,
                              defaultValue: "“{{name}}” is saved as a template.",
                            }),
                          );
                        });
                      }}
                    >
                      {t("tabs.save_as_template")}
                    </ContextMenu.Item>
                    {all.length > 1 && (
                      <>
                        <ContextMenu.Separator className="bg-border my-1 h-px" />
                        <ContextMenu.Item
                          className={`${ITEM} text-state-error`}
                          onSelect={() => {
                            requestClose(tab);
                          }}
                        >
                          {t("tabs.close_item")}
                        </ContextMenu.Item>
                      </>
                    )}
                  </ContextMenu.Content>
                </ContextMenu.Portal>
              </ContextMenu.Root>
            );
          })}
        </div>
        {all.length > 1 && (
          <div className="pointer-events-none absolute inset-0">
            {visible.flatMap(tabOf).map((tab) => {
              const id = tab.pipeline_id;
              if (renaming === id) return null;
              return (
                <motion.div
                  key={id}
                  {...motionOf(id)}
                  className={`pointer-events-none absolute bottom-0 left-0 flex h-9 items-center justify-end pr-0.5 ${
                    drag?.id === id ? "z-[7]" : id === active ? "z-[4]" : "z-[2]"
                  }`}
                  style={{ width: tabWidth }}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={t("tabs.close", { name: tab.name })}
                    onMouseDown={(event) => {
                      if (event.button === 1) event.preventDefault();
                    }}
                    onAuxClick={(event) => {
                      if (event.button === 1) requestClose(tab);
                    }}
                    onClick={() => {
                      requestClose(tab);
                    }}
                    className={`hover:bg-hover text-muted-foreground pointer-events-auto inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md ${FOCUS}`}
                  >
                    <X aria-hidden size={14} />
                  </button>
                </motion.div>
              );
            })}
          </div>
        )}
      </div>
      {hidden.length > 0 && (
        <MoreTabs
          tabs={hidden}
          onRename={(tab) => {
            showAndRename(tab.pipeline_id);
          }}
          onClose={requestClose}
        />
      )}
      <div className="ml-2 flex shrink-0 items-center">
        <Button
          aria-label={t("tabs.new")}
          title={t("tabs.new")}
          onClick={() => void newTab()}
          className="w-8 justify-center rounded-r-none border-0 bg-transparent px-0 shadow-none focus-visible:z-10"
        >
          <Plus aria-hidden size={16} />
        </Button>
        <TemplateMenu />
      </div>
      {closing !== null && (
        <CloseDialog
          tab={closing}
          running={isRunning(closing.pipeline_id)}
          onCancel={() => {
            setClosing(null);
          }}
          onConfirm={() => {
            setClosing(null);
            closeNow(closing.pipeline_id);
          }}
        />
      )}
    </div>
  );
}
