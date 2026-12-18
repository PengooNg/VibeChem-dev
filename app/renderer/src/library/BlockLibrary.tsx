// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/BlockLibrary.tsx — block library panel (UI_GUIDE.md §5, §7; F-01, F-08).
//
// Entries come from `GET /blocks`, grouped by class and searchable. An entry is dragged onto the
// canvas, or added with a click or Enter. Hover or focus shows its student tooltip. Favourite and
// recently used blocks are listed above the class groups (TASKS.md T6.17a).
import * as Tooltip from "@radix-ui/react-tooltip";
import { Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { Glyph } from "@/canvas/glyphs/Glyph";
import { GLYPHS } from "@/canvas/glyphs/glyphs";
import { LearnPopover } from "@/learn/LearnPopover";
import { hasLearnContent } from "@/learn/registry";
import { useLearn } from "@/learn/state";
import { useShowTips } from "@/settings/appSettings";
import { useLibraryPrefs } from "@/state/libraryPrefs";

import { BLOCK_DRAG_TYPE, LIBRARY_SEARCH_ID } from "./dragType";
import { groupBlocks, type LibraryItem } from "./groupBlocks";
import { useBlocks } from "./useBlocks";

/** UI_GUIDE.md §7: tooltips open after 400 ms of hover (at once on keyboard focus). */
const TIP_DELAY_MS = 400;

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
      className="hover:bg-surface-2 focus-visible:ring-ring flex min-w-0 flex-1 cursor-grab items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] focus-visible:ring-2 focus-visible:outline-none"
    >
      <span
        className="shrink-0"
        style={{ color: `var(--block-${GLYPHS[item.blockId]?.cls ?? "data"})` }}
      >
        <Glyph name={item.blockId} size={20} />
      </span>
      <span className="min-w-0 break-words">{item.title}</span>
    </button>
  );
  // The star is a sibling of the entry button: it toggles the favourite without adding the
  // block or breaking the drag (UI_GUIDE.md §0 C1 keeps its hit area at 32 × 32 px).
  const star = (
    <button
      type="button"
      aria-pressed={isFav}
      aria-label={starLabel}
      title={starLabel}
      onClick={() => {
        useLibraryPrefs.getState().toggleFavorite(item.blockId);
      }}
      className="hover:bg-surface-2 focus-visible:ring-ring inline-flex min-h-8 min-w-8 shrink-0 cursor-default items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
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
    <div className="flex items-center gap-1">
      {entry}
      {star}
    </div>
  );
}

/** One Favourites/Recent row group above the class groups (TASKS.md T6.17a). */
function PrefSection({
  label,
  items,
  onAdd,
  onLearnMore,
}: {
  label: string;
  items: readonly LibraryItem[];
  onAdd: (blockId: string) => void;
  onLearnMore: (blockId: string) => void;
}) {
  return (
    <section aria-label={label} className="mb-3">
      <h3 className="text-muted-foreground px-2 pb-1 text-xs font-semibold break-words">{label}</h3>
      <ul>
        {items.map((item) => (
          <li key={item.blockId}>
            <Entry item={item} onAdd={onAdd} onLearnMore={onLearnMore} />
          </li>
        ))}
      </ul>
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
  const items = (blocks.data ?? []).map((block) => ({
    blockId: block.block_id,
    blockClass: block.block_class,
    classLabel: t(`library.class.${block.block_class}`, { defaultValue: block.block_class }),
    title: t(block.title_key),
    tip: t(block.tooltip_key),
    aliases: t(block.search_key, { defaultValue: "" }),
  }));
  const groups = groupBlocks(items, query, i18n.language);
  // Favourites and Recent sit above the class groups on an unfiltered list (TASKS.md T6.17a).
  const byId = new Map(items.map((item) => [item.blockId, item]));
  const saved = (ids: readonly string[]) =>
    ids.map((id) => byId.get(id)).filter((item): item is LibraryItem => item !== undefined);
  const showPrefs = query.trim() === "" && blocks.isSuccess;
  const favItems = showPrefs ? saved(favorites) : [];
  const recentItems = showPrefs ? saved(recent) : [];

  // R88 (e): one polite live region says what was added, replaced by the next add and cleared.
  const [announcement, setAnnouncement] = useState("");
  const announceTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    },
    [],
  );
  const addFromLibrary = (blockId: string) => {
    const item = byId.get(blockId);
    setAnnouncement(item === undefined ? "" : t("library.added", { name: item.title }));
    if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    announceTimer.current = window.setTimeout(() => {
      setAnnouncement("");
    }, 1000);
    onAdd(blockId);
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
      <div className="flex flex-col gap-2 border-b p-3">
        <h2 className="text-[13px] font-semibold">{t("library.title")}</h2>
        <input
          id={LIBRARY_SEARCH_ID}
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          aria-label={t("library.search")}
          placeholder={t("library.search")}
          className="bg-surface-2 focus-visible:ring-ring h-8 w-full rounded-md border px-2 text-[13px] focus-visible:ring-2 focus-visible:outline-none"
        />
        <p className="text-muted-foreground text-xs">{t("library.hint")}</p>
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
        {blocks.isSuccess && groups.length === 0 && (
          <p role="status" className="text-muted-foreground p-2 break-words">
            {items.length === 0 ? t("library.empty") : t("library.no_match", { query })}
          </p>
        )}
        <Tooltip.Provider delayDuration={TIP_DELAY_MS}>
          {favItems.length > 0 && (
            <PrefSection
              label={t("library.favorites")}
              items={favItems}
              onAdd={addFromLibrary}
              onLearnMore={openLearn}
            />
          )}
          {recentItems.length > 0 && (
            <PrefSection
              label={t("library.recent")}
              items={recentItems}
              onAdd={addFromLibrary}
              onLearnMore={openLearn}
            />
          )}
          {groups.map((group) => (
            <section key={group.blockClass} aria-label={group.classLabel} className="mb-3">
              <h3 className="text-muted-foreground px-2 pb-1 text-xs font-semibold break-words">
                {group.classLabel}
              </h3>
              <ul>
                {group.items.map((item) => (
                  <li key={item.blockId}>
                    <Entry item={item} onAdd={addFromLibrary} onLearnMore={openLearn} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </Tooltip.Provider>
      </div>
    </aside>
  );
}
