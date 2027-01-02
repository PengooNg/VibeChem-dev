// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/BlockLibrary.tsx — block library panel (UI_GUIDE.md §5, §7; F-01, F-08).
//
// Entries come from `GET /blocks`, grouped by class and searchable. An entry is dragged onto the
// canvas, or added with a click or Enter. Hover or focus shows what it does. Each class is a
// card of its own that folds, under a header in the colour of the class, and so are the groups that
// try blocks out (`groupEntries.ts`) and the favourites above them. The tests of a
// Validation block are listed with it (`hiddenBlocks.ts`). Recently used blocks drop down from the
// search box while it has the focus. In the box Enter adds the first match, ↓ goes to the matches and
// Esc clears the text.
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  ArrowRightLeft,
  Calculator,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Compass,
  Database,
  FileOutput,
  Group,
  History,
  Image,
  ListChecks,
  type LucideIcon,
  Scissors,
  ShieldCheck,
  Sigma,
  SlidersHorizontal,
  Star,
} from "lucide-react";
import { AnimatePresence, motion, type Transition } from "motion/react";
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { BlockGlyph } from "@/canvas/glyphs/Glyph";
import { EXEC_KINDS } from "@/canvas/selectionActions";
import { LearnPopover } from "@/learn/LearnPopover";
import { hasLearnContent } from "@/learn/registry";
import { useLearn } from "@/learn/state";
import { useLibraryPrefs } from "@/state/libraryPrefs";
import { TEST_BLOCKS, VALIDATION_BLOCK } from "@/state/pipeline";
import { Button } from "@/ui/Button";
import { EASE_OUT, INSTANT_TRANSITION } from "@/ui/motion";
import { useEffectiveReducedMotion } from "@/ui/useEffectiveReducedMotion";
import { useOutsidePointerDown } from "@/ui/useOutsidePointerDown";

import { BLOCK_DRAG_TYPE, LIBRARY_SEARCH_ID } from "./dragType";
import { groupBlocks, GROUPS_SECTION, type LibraryGroup, type LibraryItem } from "./groupBlocks";
import { addGroup, GROUP_ICONS, groupEntryId, groupKindOf } from "./groupEntries";
import { listedBlocks, TEST_ENTRIES, testEntryId, testTypeOf } from "./hiddenBlocks";
import { useBlocks } from "./useBlocks";

/** UI_GUIDE.md §7: tooltips open after 400 ms of hover (at once on keyboard focus). */
const TIP_DELAY_MS = 400;
/** After one tooltip was open, the next row's opens at once within this time. */
const TIP_SKIP_DELAY_MS = 150;

/** The header colour of a section (`ui/tokens.css`); one without its own has that of Data. */
const sectionColor = (blockClass: string) =>
  `var(--banner-${blockClass === "validate" ? "validation" : blockClass}, var(--banner-data))`;

/** The favourites are a section too; its id is kept with those of the block classes. */
const FAVORITES_SECTION = "favorites";

/** What tells the sections apart besides their colour; none looks like the glyph of a block. */
const SECTION_ICONS: Readonly<Partial<Record<string, LucideIcon>>> = {
  [FAVORITES_SECTION]: Star,
  data: Database,
  explore: Compass,
  preprocess: SlidersHorizontal,
  split: Scissors,
  validate: ShieldCheck,
  select: ListChecks,
  model: Calculator,
  [GROUPS_SECTION]: Group,
  transfer: ArrowRightLeft,
  stats: Sigma,
  imaging: Image,
  deploy: FileOutput,
  plot: ChartNoAxesCombined,
};
/** The icons of the headings and the 20 px glyphs of the rows share one column. */
const ICON_BOX = "inline-flex w-5 shrink-0 justify-center";

/** The Learn card of an entry, which is drawn outside the list but belongs to it. */
const LEARN_CARD: RefObject<Element | null> = {
  get current() {
    return document.querySelector("[data-learn-popover]");
  },
};

/** Dynamic variants, because an exiting element only sees the latest transition through `custom`. */
const SECTION_VARIANTS = {
  open: (transition: Transition) => ({ height: "auto", transition }),
  collapsed: (transition: Transition) => ({ height: 0, transition }),
};

/** A fold of many rows: a spring of the panels would still creep after twice this time. */
const GLIDE: Transition = { duration: 0.24, ease: EASE_OUT };

const NO_IDS: readonly string[] = [];

/** `text` with the parts the search found marked. */
function Marked({ text, query }: { text: string; query: string }) {
  const lower = text.toLowerCase();
  const words = query.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
  // A letter that changes its length in lower case would move the marks.
  if (words.length === 0 || lower.length !== text.length) return text;
  const hit = new Array<boolean>(text.length).fill(false);
  for (const word of words) {
    for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + word.length)) {
      hit.fill(true, at, at + word.length);
    }
  }
  const parts: { from: number; to: number; marked: boolean }[] = [];
  hit.forEach((marked, i) => {
    const last = parts.at(-1);
    if (last?.marked === marked) last.to = i + 1;
    else parts.push({ from: i, to: i + 1, marked });
  });
  return parts.map(({ from, to, marked }) =>
    marked ? (
      <mark key={from} className="bg-primary/20 rounded-xs text-inherit">
        {text.slice(from, to)}
      </mark>
    ) : (
      text.slice(from, to)
    ),
  );
}

/**
 * A tooltip text: lines that start with "•" are a list under the line that says what the node is
 * for, so a node with several methods is read at a glance.
 */
function TipText({ text }: { text: string }) {
  const parts: (string | string[])[] = [];
  for (const line of text.split("\n").map((l) => l.trim())) {
    const last = parts.at(-1);
    if (line === "") continue;
    if (!line.startsWith("•")) parts.push(line);
    else if (Array.isArray(last)) last.push(line.slice(1).trim());
    else parts.push([line.slice(1).trim()]);
  }
  return parts.map((part, i) =>
    Array.isArray(part) ? (
      <ul key={i} className="text-muted-foreground mt-1.5 list-disc space-y-0.5 pl-4">
        {part.map((item, j) => (
          <li key={j}>{item}</li>
        ))}
      </ul>
    ) : (
      <p key={i} className={parts.length > 1 && i === 0 ? "font-semibold" : "mt-1.5 first:mt-0"}>
        {part}
      </p>
    ),
  );
}

const Entry = memo(function Entry({
  item,
  query,
  onAdd,
  onLearnMore,
}: {
  item: LibraryItem;
  query: string;
  onAdd: (blockId: string) => void;
  onLearnMore: (blockId: string) => void;
}) {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState(false);
  const isFav = useLibraryPrefs((s) => s.favorites.includes(item.blockId));
  const groupKind = groupKindOf(item.blockId);
  const GroupIcon = groupKind === null ? null : GROUP_ICONS[groupKind];
  // A test has the glyph and the documentation of the block with its settings.
  const shownBlock = TEST_BLOCKS[testTypeOf(item.blockId) ?? ""] ?? item.blockId;
  // "PLSR" is not in "PLS regression": show the name that was found.
  const typed = query.trim().toLowerCase();
  const byShortTitle =
    typed !== "" &&
    !item.title.toLowerCase().includes(typed) &&
    item.shortTitle?.toLowerCase().includes(typed) === true;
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
      className="focus-visible:ring-ring flex min-h-8 min-w-0 flex-1 cursor-grab items-center gap-2 rounded-md py-1.5 pl-2 text-left text-xs focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
    >
      {GroupIcon === null ? (
        <BlockGlyph blockId={shownBlock} size={20} />
      ) : (
        <GroupIcon
          aria-hidden
          size={20}
          strokeWidth={1.5}
          className="shrink-0 text-(--block-groups)"
        />
      )}
      <span className="min-w-0 text-balance break-words">
        <Marked text={item.title} query={query} />
        {byShortTitle && (
          <span className="text-muted-foreground">
            {" · "}
            <Marked text={item.shortTitle ?? ""} query={query} />
          </span>
        )}
      </span>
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
      className={`focus-visible:ring-ring inline-flex min-h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center rounded-md transition-opacity duration-(--dur-1) focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none ${
        isFav
          ? "opacity-100"
          : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
      }`}
    >
      <Star
        aria-hidden
        size={16}
        fill={isFav ? "currentColor" : "none"}
        className={isFav ? "text-primary" : "text-muted-foreground hover:text-foreground"}
      />
    </button>
  );

  const entry = hasLearnContent(shownBlock) ? (
    <LearnPopover
      blockId={shownBlock}
      title={item.title}
      classLabel={item.classLabel}
      suppressed={dragging}
      onLearnMore={onLearnMore}
    >
      {button}
    </LearnPopover>
  ) : (
    <Tooltip.Root {...(dragging ? { open: false } : {})}>
      <Tooltip.Trigger asChild>{button}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="right"
          sideOffset={8}
          collisionPadding={8}
          className="bg-surface z-(--z-tooltip) max-w-[280px] rounded-lg border px-3 py-2 text-xs break-words shadow-float"
        >
          <TipText text={item.tip} />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );

  return (
    <div className="group hover:bg-hover has-[:focus-visible]:bg-hover flex items-center rounded-md">
      {entry}
      {star}
    </div>
  );
});

interface EntryListProps {
  items: readonly LibraryItem[];
  /** The search text, to mark in the names. */
  query?: string;
  onAdd: (blockId: string) => void;
  onLearnMore: (blockId: string) => void;
}

const EntryList = memo(function EntryList({
  items,
  query = "",
  onAdd,
  onLearnMore,
}: EntryListProps) {
  return (
    <ul>
      {items.map((item) => (
        <li key={item.blockId}>
          <Entry item={item} query={query} onAdd={onAdd} onLearnMore={onLearnMore} />
        </li>
      ))}
    </ul>
  );
});

/** The Recent rows under a plain heading (TASKS.md T6.17a). */
const PrefSection = memo(function PrefSection({
  label,
  icon: Icon,
  ...list
}: EntryListProps & { label: string; icon: LucideIcon }) {
  return (
    <section aria-label={label}>
      <h2 className="text-muted-foreground flex min-h-8 items-center gap-2 px-2 text-xs font-semibold">
        <span aria-hidden className={ICON_BOX}>
          <Icon size={16} />
        </span>
        <span className="min-w-0 text-balance break-words">{label}</span>
      </h2>
      <EntryList {...list} />
    </section>
  );
});

/** One block class, or the favourites: a heading that folds its rows away (DC-15). */
const ClassSection = memo(function ClassSection({
  group,
  searching,
  transition,
  onToggle,
  ...list
}: Omit<EntryListProps, "items"> & {
  group: LibraryGroup;
  /** A search opens every section, so no hit hides behind a folded heading. */
  searching: boolean;
  transition: Transition;
  onToggle: (id: string, byPointer: boolean) => void;
}) {
  const folded = useLibraryPrefs((s) => s.collapsedSections.includes(group.blockClass));
  const collapsed = folded && !searching;
  const Icon = SECTION_ICONS[group.blockClass];
  return (
    <section
      aria-label={group.classLabel}
      className="border-border bg-surface shrink-0 overflow-hidden rounded-lg border shadow-(--shadow-card)"
    >
      <h2>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-disabled={searching}
          onClick={(event) => {
            // `detail` counts pointer clicks; Enter and Space give 0.
            if (!searching) onToggle(group.blockClass, event.detail > 0);
          }}
          style={{ "--section": sectionColor(group.blockClass) } as CSSProperties}
          // The ring is white: the focus colour does not show on every header.
          className="bg-(--section) not-aria-disabled:hover:bg-[color-mix(in_oklab,var(--section)_88%,black)] text-white flex min-h-8 w-full cursor-pointer items-center gap-2 px-2.5 py-1 text-left text-xs font-semibold tracking-normal transition-colors duration-(--dur-1) focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white aria-disabled:cursor-default motion-reduce:transition-none"
        >
          <span aria-hidden className={ICON_BOX}>
            {Icon !== undefined && <Icon size={16} />}
          </span>
          <span className="min-w-0 flex-1 break-words">{group.classLabel}</span>
          <span
            aria-hidden
            className="shrink-0 rounded-sm bg-black/20 px-1.5 font-mono text-xs leading-4 font-medium tracking-normal text-white tabular-nums"
          >
            {group.items.length}
          </span>
          <motion.span
            aria-hidden
            className="inline-flex shrink-0"
            initial={false}
            animate={{ rotate: collapsed ? -90 : 0 }}
            transition={transition}
          >
            <ChevronDown size={14} strokeWidth={2.5} />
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
            <div className="p-1">
              <EntryList items={group.items} {...list} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
});

/** `memo`: dragging on the canvas redraws its parent, not this list; `onAdd` must be stable. */
export const BlockLibrary = memo(function BlockLibrary({
  onAdd,
}: {
  onAdd: (blockId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const blocks = useBlocks();
  const openLearn = useLearn((s) => s.openLearn);
  const favorites = useLibraryPrefs((s) => s.favorites);
  const collapsedSections = useLibraryPrefs((s) => s.collapsedSections);
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const [recentOpen, setRecentOpen] = useState(false);
  const recent = useLibraryPrefs((s) => (recentOpen ? s.recent : NO_IDS));
  const searchInputRef = useRef<HTMLInputElement>(null);
  const suppressRecentOnFocus = useRef(false);
  // A press elsewhere closes the list even when no blur says so: a Learn card that goes away takes
  // the focus with it, and the canvas keeps the browser from moving the focus.
  const searchBox = useRef<HTMLDivElement>(null);
  useOutsidePointerDown(recentOpen, [searchBox, LEARN_CARD], () => {
    setRecentOpen(false);
  });
  // Sections glide only after a pointer click on a heading; the keyboard and searching are instant.
  const [glide, setGlide] = useState(false);
  const reducedMotion = useEffectiveReducedMotion();
  const transition = glide && !reducedMotion ? GLIDE : INSTANT_TRANSITION;
  const { listed, byId } = useMemo(() => {
    const filtered = listedBlocks(blocks.data ?? []).map((block): LibraryItem => ({
      blockId: block.block_id,
      blockClass: block.block_class,
      classLabel: t(`library.class.${block.block_class}`, { defaultValue: block.block_class }),
      title: t(block.title_key),
      shortTitle: t(`blocks.${block.block_id}.short_title`, { defaultValue: "" }),
      tip: t(block.tooltip_key),
      aliases: t(block.search_key, { defaultValue: "" }),
    }));
    const validation = filtered.find((item) => item.blockId === VALIDATION_BLOCK);
    if (validation !== undefined) {
      for (const [type, defaultValue] of TEST_ENTRIES) {
        const texts = `blocks.${TEST_BLOCKS[type] ?? ""}`;
        filtered.push({
          ...validation,
          blockId: testEntryId(type),
          title: t(`library.test.${type}`, { defaultValue }),
          shortTitle: t(`${texts}.title`), // its older name still finds it
          tip: t(`${texts}.tip`),
          aliases: t(`${texts}.search`, { defaultValue: "" }),
        });
      }
    }
    if (filtered.length > 0) {
      const classLabel = t("library.groups");
      const names = {
        best_of: t("canvas.exec_group.best_of"),
        one_of: t("canvas.exec_group.one_of"),
        all_of: t("canvas.exec_group.all_of"),
      };
      for (const kind of EXEC_KINDS) {
        filtered.push({
          blockId: groupEntryId(kind),
          blockClass: GROUPS_SECTION,
          classLabel,
          title: names[kind],
          tip: t(`library.group_tip.${kind}`),
          aliases: "",
        });
      }
    }
    return {
      listed: filtered,
      byId: new Map(filtered.map((item) => [item.blockId, item])),
    };
  }, [blocks.data, t]);
  const groups = useMemo(
    () => groupBlocks(listed, query, i18n.language),
    [listed, query, i18n.language],
  );
  // Favourites and Recent only complement an unfiltered list (TASKS.md T6.17a).
  const showPrefs = !searching && blocks.isSuccess;
  const favItems = useMemo(
    () =>
      showPrefs
        ? favorites
            .map((id) => byId.get(id))
            .filter((item): item is LibraryItem => item !== undefined)
        : [],
    [showPrefs, favorites, byId],
  );
  const recentItems = useMemo(
    () =>
      showPrefs && recentOpen
        ? recent.map((id) => byId.get(id)).filter((item): item is LibraryItem => item !== undefined)
        : [],
    [showPrefs, recentOpen, recent, byId],
  );

  // R88 (e): one polite live region says what was added, replaced by the next add and cleared.
  const [announcement, setAnnouncement] = useState("");
  const announceTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    },
    [],
  );
  const announce = useCallback(
    (name: string | undefined) => {
      setAnnouncement(name === undefined ? "" : t("library.added", { name }));
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
      announceTimer.current = window.setTimeout(() => {
        setAnnouncement("");
      }, 1000);
    },
    [t],
  );
  const addFromLibrary = useCallback(
    (blockId: string) => {
      announce(byId.get(blockId)?.title);
      const kind = groupKindOf(blockId);
      if (kind === null) onAdd(blockId);
      else addGroup(kind);
    },
    [announce, byId, onAdd],
  );
  const firstMatch = searching ? groups[0]?.items[0] : undefined;
  const list = useRef<HTMLDivElement>(null);
  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return; // JA: the keys belong to the composition
    if (event.key === "Enter" && firstMatch !== undefined) {
      useLibraryPrefs.getState().recordRecent(firstMatch.blockId);
      addFromLibrary(firstMatch.blockId);
    } else if (event.key === "ArrowDown") {
      const from = recentItems.length > 0 ? searchBox : list;
      (
        from.current?.querySelector<HTMLElement>("li button") ??
        list.current?.querySelector<HTMLElement>("h2 > button")
      )?.focus();
    } else if (event.key === "Escape" && query !== "") {
      setQuery("");
      event.stopPropagation(); // the next Esc closes Recent
    } else return;
    event.preventDefault();
  };
  const onToggleSection = useCallback((id: string, byPointer: boolean) => {
    setGlide(byPointer);
    useLibraryPrefs.getState().toggleSection(id);
  }, []);
  const visibleSectionIds = [
    ...(favItems.length > 0 ? [FAVORITES_SECTION] : []),
    ...groups.map((group) => group.blockClass),
  ];
  const allCollapsed =
    visibleSectionIds.length > 0 && visibleSectionIds.every((id) => collapsedSections.includes(id));
  const toggleLabel = allCollapsed
    ? t("library.expand_all", { defaultValue: "Expand all" })
    : t("library.collapse_all", { defaultValue: "Collapse all" });
  const ToggleIcon = allCollapsed ? ChevronsUpDown : ChevronsDownUp;

  return (
    <aside
      aria-label={t("library.title")}
      className="bg-chrome-bg flex min-h-0 w-[clamp(13rem,24vw,15.75rem)] shrink-0 flex-col border-r border-(--chrome-divider)"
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
          ref={searchBox}
          className="relative p-3 pb-1.5"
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
          <div className="flex items-center gap-2">
            <input
              ref={searchInputRef}
              id={LIBRARY_SEARCH_ID}
              type="search"
              value={query}
              // On the input alone: the button beside it must not open Recent.
              onFocus={() => {
                if (suppressRecentOnFocus.current) {
                  suppressRecentOnFocus.current = false;
                  return;
                }
                setRecentOpen(true);
              }}
              onClick={() => {
                setRecentOpen(true); // it may have the focus already
              }}
              onChange={(event) => {
                setQuery(event.target.value);
                setRecentOpen(true);
                setGlide(false);
              }}
              onKeyDown={onSearchKey}
              aria-label={t("library.search")}
              placeholder={t("library.search_short", { defaultValue: "Search (/)" })}
              className="border-border bg-surface focus-visible:outline-focus hover:border-node-border h-8 min-w-0 flex-1 rounded-md border px-2 shadow-(--shadow-control) transition-[border-color] duration-(--dur-1) motion-reduce:transition-none text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
            />
            <Button
              aria-label={toggleLabel}
              title={toggleLabel}
              disabled={searching || visibleSectionIds.length === 0}
              onClick={(event) => {
                setRecentOpen(false);
                setGlide(event.detail > 0);
                // Hidden sections (for example Favourites while empty) keep their own fold state.
                const collapsed = useLibraryPrefs.getState().collapsedSections;
                const hidden = collapsed.filter((id) => !visibleSectionIds.includes(id));
                useLibraryPrefs
                  .getState()
                  .setCollapsedSections(allCollapsed ? hidden : [...visibleSectionIds, ...hidden]);
              }}
              className="size-8 shrink-0 justify-center px-0"
            >
              <ToggleIcon aria-hidden size={16} />
            </Button>
          </div>
          {/* Floats over the list: pushing the rows down would move them away under a click that
              takes the focus from the search box. */}
          {recentItems.length > 0 && (
            <div className="bg-surface border-border shadow-float absolute inset-x-3 top-full z-(--z-popover) max-h-72 overflow-y-auto rounded-lg border p-1">
              <PrefSection
                label={t("library.recent")}
                icon={History}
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
        <div
          ref={list}
          className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3 pt-2 [scrollbar-gutter:stable]"
        >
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
              <Button
                onClick={() => {
                  void blocks.refetch();
                }}
              >
                {t("library.retry")}
              </Button>
            </div>
          )}
          {blocks.isSuccess && groups.length === 0 && (
            <p role="status" className="text-muted-foreground p-2 break-words">
              {listed.length === 0 ? t("library.empty") : t("library.no_match", { query })}
            </p>
          )}
          {favItems.length > 0 && (
            <ClassSection
              group={{
                blockClass: FAVORITES_SECTION,
                classLabel: t("library.favorites"),
                items: favItems,
              }}
              searching={false}
              transition={transition}
              onToggle={onToggleSection}
              onAdd={addFromLibrary}
              onLearnMore={openLearn}
            />
          )}
          {groups.map((group) => (
            <ClassSection
              key={group.blockClass}
              group={group}
              searching={searching}
              query={query}
              transition={transition}
              onToggle={onToggleSection}
              onAdd={addFromLibrary}
              onLearnMore={openLearn}
            />
          ))}
        </div>
      </Tooltip.Provider>
    </aside>
  );
});
