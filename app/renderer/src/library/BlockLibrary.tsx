// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/BlockLibrary.tsx — block library panel (UI_GUIDE.md §5, §7; F-01, F-08).
//
// Entries come from `GET /blocks`, grouped by class and searchable. An entry is dragged onto the
// canvas, or added with a click or Enter. Hover or focus shows its student tooltip. Each class is a
// collapsible section under a solid colour banner (DC-15). Favourites are listed above the
// sections; recently used blocks drop down from the search box while it has the focus.
import * as Tooltip from "@radix-ui/react-tooltip";
import type { TFunction } from "i18next";
import { ArrowRight, ChevronDown, GitFork, Shuffle, Star } from "lucide-react";
import { AnimatePresence, motion, type Transition, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { LearnPopover } from "@/learn/LearnPopover";
import { hasLearnContent } from "@/learn/registry";
import { useLearn } from "@/learn/state";
import { useShowTips } from "@/settings/appSettings";
import { useLibraryPrefs } from "@/state/libraryPrefs";
import { type ExecGroup, usePipeline, VALIDATION_BLOCK } from "@/state/pipeline";
import { INSTANT_TRANSITION, SPRING_PANEL } from "@/ui/motion";

import { BLOCK_DRAG_TYPE, LIBRARY_SEARCH_ID } from "./dragType";
import { groupBlocks, type LibraryGroup, type LibraryItem } from "./groupBlocks";
import { useBlocks } from "./useBlocks";

/** UI_GUIDE.md §7: tooltips open after 400 ms of hover (at once on keyboard focus). */
const TIP_DELAY_MS = 400;
/** After one tooltip was open, the next row's opens at once within this time. */
const TIP_SKIP_DELAY_MS = 150;

/** Banner colour of a block class (`ui/tokens.css`); a class without its own token uses Data's. */
const bannerColor = (blockClass: string) =>
  `var(--banner-${blockClass === "validate" ? "validation" : blockClass}, var(--banner-data))`;

/** The Validation block merges the other blocks of its class; these two are not tests of it. */
const VALIDATE_LISTED = new Set([VALIDATION_BLOCK, "validate.iso12099", "validate.compare"]);
/** `preprocess.scale` does what each of these did, and is found by their names. */
const OLD_SCALING = new Set(
  ["mean_centre", "autoscale", "pareto", "range_scale", "shift_scale"].map(
    (name) => `preprocess.${name}`,
  ),
);

/** Dynamic variants, because an exiting element only sees the latest transition through `custom`. */
const SECTION_VARIANTS = {
  open: (transition: Transition) => ({ height: "auto", transition }),
  collapsed: (transition: Transition) => ({ height: 0, transition }),
};

function Entry({
  item,
  onAdd,
  onLearnMore,
}: {
  item: LibraryItem;
  onAdd: (blockId: string) => void;
  onLearnMore: (blockId: string) => void;
}) {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState(false);
  const tips = useShowTips((s) => s.showStudentTips);
  const isFav = useLibraryPrefs((s) => s.favorites.includes(item.blockId));
  const starLabel = t(isFav ? "library.star_remove" : "library.star_add", { name: item.title });
  const button = (
    <button
      type="button"
      draggable
      onDragStart={(event) => {
        setDragging(true);
        useLibraryPrefs.getState().recordRecent(item.blockId);
        event.dataTransfer.setData(BLOCK_DRAG_TYPE, item.blockId);
        event.dataTransfer.effectAllowed = "copy";
      }}
      onDragEnd={() => {
        setDragging(false);
      }}
      onClick={() => {
        useLibraryPrefs.getState().recordRecent(item.blockId);
        onAdd(item.blockId);
      }}
      className="hover:bg-surface-2 focus-visible:ring-ring flex min-h-8 min-w-0 flex-1 cursor-grab items-center rounded-md px-2 py-1.5 text-left text-[13px] focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
    >
      <span className="min-w-0 break-words">{item.title}</span>
    </button>
  );
  // The star is a sibling of the entry button: it toggles the favourite without adding the
  // block or breaking the drag (UI_GUIDE.md §0 C1 keeps its hit area at 32 × 32 px). An unset star
  // shows only while its row is hovered or has the focus.
  const star = (
    <button
      type="button"
      aria-pressed={isFav}
      aria-label={starLabel}
      title={starLabel}
      onClick={() => {
        useLibraryPrefs.getState().toggleFavorite(item.blockId);
      }}
      className={`hover:bg-surface-2 focus-visible:ring-ring inline-flex min-h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition-opacity duration-(--dur-1) focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none ${
        isFav
          ? "opacity-100"
          : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
      }`}
    >
      <Star
        aria-hidden
        size={16}
        fill={isFav ? "currentColor" : "none"}
        className={isFav ? "text-primary" : "text-muted-foreground"}
      />
    </button>
  );

  const entry = hasLearnContent(item.blockId) ? (
    <LearnPopover
      blockId={item.blockId}
      title={item.title}
      classLabel={item.classLabel}
      // Blocks with Learn content show the explanatory hover card, which is a student tip too.
      suppressed={dragging || !tips}
      onLearnMore={onLearnMore}
    >
      {button}
    </LearnPopover>
  ) : (
    // The student tip is a teaching tooltip: it never opens while the tips are switched off.
    <Tooltip.Root key={String(tips)} {...(dragging || !tips ? { open: false } : {})}>
      <Tooltip.Trigger asChild>{button}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          sideOffset={8}
          collisionPadding={8}
          className="bg-surface z-(--z-tooltip) max-w-[280px] rounded-lg border px-3 py-2 text-xs break-words shadow-float"
        >
          {item.tip}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );

  return (
    <div className="group flex items-center gap-1">
      {entry}
      {star}
    </div>
  );
}

interface EntryListProps {
  items: readonly LibraryItem[];
  onAdd: (blockId: string) => void;
  onLearnMore: (blockId: string) => void;
}

function EntryList({ items, onAdd, onLearnMore }: EntryListProps) {
  return (
    <ul>
      {items.map((item) => (
        <li key={item.blockId}>
          <Entry item={item} onAdd={onAdd} onLearnMore={onLearnMore} />
        </li>
      ))}
    </ul>
  );
}

/** The Favourites or Recent rows under a plain heading (TASKS.md T6.17a). */
function PrefSection({ label, ...list }: EntryListProps & { label: string }) {
  return (
    <section aria-label={label}>
      <h2 className="text-muted-foreground px-2 pb-1 text-xs font-semibold break-words">{label}</h2>
      <EntryList {...list} />
    </section>
  );
}

const GROUP_ICONS = { best_of: Shuffle, one_of: GitFork, all_of: ArrowRight } as const;

interface GroupEntry {
  kind: ExecGroup["kind"];
  name: string;
  tip: string;
}

/** The executable groups whose name, or that of their section, has the query in it. */
function groupEntries(query: string, label: string, t: TFunction): GroupEntry[] {
  const all: GroupEntry[] = [
    {
      kind: "best_of",
      name: t("canvas.exec_group.best_of", { defaultValue: "Best of" }),
      tip: t("library.group_tip.best_of", {
        defaultValue: "Tries the steps in any order, and without some of them.",
      }),
    },
    {
      kind: "one_of",
      name: t("canvas.exec_group.one_of", { defaultValue: "One of" }),
      tip: t("library.group_tip.one_of", { defaultValue: "Tries each block and uses one." }),
    },
    {
      kind: "all_of",
      name: t("canvas.exec_group.all_of", { defaultValue: "All of" }),
      tip: t("library.group_tip.all_of", {
        defaultValue: "Keeps the steps together, in this order.",
      }),
    },
  ];
  const wanted = query.trim().toLowerCase();
  return all.filter(({ name }) => `${label} ${name}`.toLowerCase().includes(wanted));
}

/** A group goes round the selected blocks, or is an empty frame to fill. */
function GroupSection({
  label,
  entries,
  onAdd,
}: {
  label: string;
  entries: readonly GroupEntry[];
  onAdd: (entry: GroupEntry) => void;
}) {
  return (
    <div role="group" aria-label={label} className="mb-3">
      <p aria-hidden className="text-muted-foreground px-2 pb-1 text-xs font-semibold break-words">
        {label}
      </p>
      <div className="grid grid-cols-3 gap-1">
        {entries.map((entry) => {
          const { kind, name, tip } = entry;
          const Icon = GROUP_ICONS[kind];
          return (
            <button
              key={kind}
              type="button"
              title={tip}
              onClick={() => {
                onAdd(entry);
              }}
              className="hover:bg-surface-2 focus-visible:ring-ring flex min-h-12 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-md border px-1 py-1.5 text-xs focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
            >
              <Icon aria-hidden size={16} className="text-(--block-split)" />
              <span className="max-w-full text-center break-words">{name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** One block class: a solid colour banner that folds its rows away (DC-15). */
function ClassSection({
  group,
  searching,
  transition,
  onToggle,
  ...list
}: Omit<EntryListProps, "items"> & {
  group: LibraryGroup;
  /** A search opens every section, so no hit hides behind a folded banner. */
  searching: boolean;
  transition: Transition;
  onToggle: (id: string, byPointer: boolean) => void;
}) {
  const folded = useLibraryPrefs((s) => s.collapsedSections.includes(group.blockClass));
  const collapsed = folded && !searching;
  return (
    <section aria-label={group.classLabel} className="mb-1.5">
      <h2>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-disabled={searching}
          onClick={(event) => {
            // `detail` counts pointer clicks; Enter and Space give 0.
            if (!searching) onToggle(group.blockClass, event.detail > 0);
          }}
          style={{ backgroundColor: bannerColor(group.blockClass) }}
          className="focus-visible:outline-focus flex min-h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:cursor-default"
        >
          <span className="min-w-0 break-words">{group.classLabel}</span>
          <motion.span
            aria-hidden
            className="inline-flex shrink-0"
            initial={false}
            animate={{ rotate: collapsed ? -90 : 0 }}
            transition={transition}
          >
            <ChevronDown size={14} />
          </motion.span>
        </button>
      </h2>
      <AnimatePresence initial={false} custom={transition}>
        {!collapsed && (
          <motion.div
            key="rows"
            className="overflow-hidden"
            custom={transition}
            variants={SECTION_VARIANTS}
            initial="collapsed"
            animate="open"
            exit="collapsed"
          >
            <EntryList items={group.items} {...list} />
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

export function BlockLibrary({ onAdd }: { onAdd: (blockId: string) => void }) {
  const { t, i18n } = useTranslation();
  const blocks = useBlocks();
  const openLearn = useLearn((s) => s.openLearn);
  const favorites = useLibraryPrefs((s) => s.favorites);
  const recent = useLibraryPrefs((s) => s.recent);
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const [recentOpen, setRecentOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const suppressRecentOnFocus = useRef(false);
  // Sections glide only after a pointer click on a banner; the keyboard and searching are instant.
  const [glide, setGlide] = useState(false);
  const reducedMotion = useReducedMotion();
  const transition = glide && reducedMotion !== true ? SPRING_PANEL : INSTANT_TRANSITION;
  const items = (blocks.data ?? []).map((block) => ({
    blockId: block.block_id,
    blockClass: block.block_class,
    classLabel: t(`library.class.${block.block_class}`, { defaultValue: block.block_class }),
    title: t(block.title_key),
    tip: t(block.tooltip_key),
    aliases: t(block.search_key, { defaultValue: "" }),
  }));
  // Not listed: the single tests of the Validation block (DC-15) and the old scaling blocks. They
  // stay in quick insert, the palette and saved pipelines.
  const merged = items.some((item) => item.blockId === VALIDATION_BLOCK);
  const listed = items.filter(
    (item) =>
      !OLD_SCALING.has(item.blockId) &&
      (!merged || item.blockClass !== "validate" || VALIDATE_LISTED.has(item.blockId)),
  );
  const groups = groupBlocks(listed, query, i18n.language);
  // Favourites and Recent only complement an unfiltered list (TASKS.md T6.17a).
  const byId = new Map(listed.map((item) => [item.blockId, item]));
  const saved = (ids: readonly string[]) =>
    ids.map((id) => byId.get(id)).filter((item): item is LibraryItem => item !== undefined);
  const showPrefs = !searching && blocks.isSuccess;
  const favItems = showPrefs ? saved(favorites) : [];
  const recentItems = showPrefs && recentOpen ? saved(recent) : [];

  // R88 (e): one polite live region says what was added, replaced by the next add and cleared.
  const [announcement, setAnnouncement] = useState("");
  const announceTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    },
    [],
  );
  const announce = (name: string | undefined) => {
    setAnnouncement(name === undefined ? "" : t("library.added", { name }));
    if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    announceTimer.current = window.setTimeout(() => {
      setAnnouncement("");
    }, 1000);
  };
  const addFromLibrary = (blockId: string) => {
    announce(byId.get(blockId)?.title);
    onAdd(blockId);
  };
  const groupsLabel = t("library.groups", { defaultValue: "Groups" });
  const execGroups = items.length === 0 ? [] : groupEntries(query, groupsLabel, t);
  const addGroup = ({ kind, name }: GroupEntry) => {
    announce(name);
    const { nodes, addExecGroup } = usePipeline.getState();
    addExecGroup(
      kind,
      nodes.filter((n) => n.selected === true).map((n) => n.id),
    );
  };

  return (
    <aside
      aria-label={t("library.title")}
      className="bg-surface flex min-h-0 w-60 shrink-0 flex-col border-r"
    >
      <span
        data-testid="library-announce"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement}
      </span>
      <Tooltip.Provider delayDuration={TIP_DELAY_MS} skipDelayDuration={TIP_SKIP_DELAY_MS}>
        <div
          className="relative border-b p-3"
          onFocus={() => {
            if (suppressRecentOnFocus.current) {
              suppressRecentOnFocus.current = false;
              return;
            }
            setRecentOpen(true);
          }}
          onBlur={(event) => {
            // The focus may move on to a recent block, or into the Learn card a recent block opened.
            const next = event.relatedTarget;
            const stays =
              next instanceof Element &&
              (event.currentTarget.contains(next) || next.closest("[data-learn-popover]") !== null);
            if (!stays) setRecentOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              if (document.activeElement !== searchInputRef.current) {
                suppressRecentOnFocus.current = true;
                searchInputRef.current?.focus();
              }
              setRecentOpen(false);
            }
          }}
        >
          <input
            ref={searchInputRef}
            id={LIBRARY_SEARCH_ID}
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setRecentOpen(true);
              setGlide(false);
            }}
            aria-label={t("library.search")}
            placeholder={t("library.search_short", { defaultValue: "Search (/)" })}
            className="bg-surface-2 focus-visible:ring-ring h-8 w-full rounded-md border px-2 text-[13px] focus-visible:ring-2 focus-visible:outline-none"
          />
          {/* Floats over the list: pushing the rows down would move them away under a click that
              takes the focus from the search box. */}
          {recentItems.length > 0 && (
            <div className="bg-surface absolute inset-x-2 top-full z-(--z-popover) -mt-1 max-h-72 overflow-y-auto rounded-lg border p-1 pt-2 shadow-float">
              <PrefSection
                label={t("library.recent")}
                items={recentItems}
                onAdd={addFromLibrary}
                onLearnMore={(blockId) => {
                  setRecentOpen(false);
                  openLearn(blockId);
                }}
              />
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {blocks.isPending && (
            <p role="status" className="text-muted-foreground p-2">
              {t("library.loading")}
            </p>
          )}
          {blocks.isError && (
            <div className="flex flex-col items-start gap-2 p-2">
              <p role="alert" className="text-state-error">
                {errorText(blocks.error, t)}
              </p>
              <button
                type="button"
                onClick={() => {
                  void blocks.refetch();
                }}
                className="hover:bg-surface-2 focus-visible:ring-ring h-8 rounded-md border px-3 focus-visible:ring-2 focus-visible:outline-none"
              >
                {t("library.retry")}
              </button>
            </div>
          )}
          {blocks.isSuccess && groups.length + execGroups.length === 0 && (
            <p role="status" className="text-muted-foreground p-2 break-words">
              {items.length === 0 ? t("library.empty") : t("library.no_match", { query })}
            </p>
          )}
          {favItems.length > 0 && (
            <div className="mb-3">
              <PrefSection
                label={t("library.favorites")}
                items={favItems}
                onAdd={addFromLibrary}
                onLearnMore={openLearn}
              />
            </div>
          )}
          {execGroups.length > 0 && (
            <GroupSection label={groupsLabel} entries={execGroups} onAdd={addGroup} />
          )}
          {groups.map((group) => (
            <ClassSection
              key={group.blockClass}
              group={group}
              searching={searching}
              transition={transition}
              onToggle={(id, byPointer) => {
                setGlide(byPointer);
                useLibraryPrefs.getState().toggleSection(id);
              }}
              onAdd={addFromLibrary}
              onLearnMore={openLearn}
            />
          ))}
        </div>
      </Tooltip.Provider>
    </aside>
  );
}
