// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/BlockLibrary.tsx — block library panel (UI_GUIDE.md §5, §7; F-01, F-08).
//
// Entries come from `GET /blocks`, grouped by class and searchable. An entry is dragged onto the
// canvas, or added with a click or Enter. Hover or focus shows its student tooltip.
import * as Tooltip from "@radix-ui/react-tooltip";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { Glyph } from "@/canvas/glyphs/Glyph";
import { GLYPHS } from "@/canvas/glyphs/glyphs";
import { LearnPopover } from "@/learn/LearnPopover";
import { hasLearnContent } from "@/learn/registry";
import { useLearn } from "@/learn/state";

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
  const [dragging, setDragging] = useState(false);
  const button = (
    <button
      type="button"
      draggable
      onDragStart={(event) => {
        setDragging(true);
        event.dataTransfer.setData(BLOCK_DRAG_TYPE, item.blockId);
        event.dataTransfer.effectAllowed = "copy";
      }}
      onDragEnd={() => {
        setDragging(false);
      }}
      onClick={() => {
        onAdd(item.blockId);
      }}
      className="hover:bg-surface-2 focus-visible:ring-ring flex w-full cursor-grab items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] focus-visible:ring-2 focus-visible:outline-none"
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

  if (hasLearnContent(item.blockId)) {
    return (
      <LearnPopover
        blockId={item.blockId}
        title={item.title}
        classLabel={item.classLabel}
        suppressed={dragging}
        onLearnMore={onLearnMore}
      >
        {button}
      </LearnPopover>
    );
  }

  return (
    <Tooltip.Root {...(dragging ? { open: false } : {})}>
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
}

export function BlockLibrary({ onAdd }: { onAdd: (blockId: string) => void }) {
  const { t, i18n } = useTranslation();
  const blocks = useBlocks();
  const openLearn = useLearn((s) => s.openLearn);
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

  return (
    <aside
      aria-label={t("library.title")}
      className="bg-surface flex min-h-0 w-60 shrink-0 flex-col border-r"
    >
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
          {groups.map((group) => (
            <section key={group.blockClass} aria-label={group.classLabel} className="mb-3">
              <h3 className="text-muted-foreground px-2 pb-1 text-xs font-semibold break-words">
                {group.classLabel}
              </h3>
              <ul>
                {group.items.map((item) => (
                  <li key={item.blockId}>
                    <Entry item={item} onAdd={onAdd} onLearnMore={openLearn} />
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
