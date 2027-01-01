// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/BlockPicker.tsx — the one block picker of quick insert and the command
// palette (UI_GUIDE.md §8).
//
// cmdk gives the combobox roles and the arrow/Enter keys; the search itself is the library's
// (`groupBlocks`: aliases, abbreviations, class order), so both find the same blocks. Non-modal
// (§0 C11): `Esc` or a press outside closes it.
import { Command } from "cmdk";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { groupBlocks, GROUPS_SECTION, type LibraryItem } from "@/library/groupBlocks";
import { GROUP_ICONS, groupEntryId, groupKindOf } from "@/library/groupEntries";
import type { BlockSummary } from "@/library/useBlocks";
import { cn } from "@/ui/utils";

import { BlockGlyph } from "./glyphs/Glyph";
import { EXEC_KINDS } from "./selectionActions";
import { useReturnFocus } from "./shortcuts";

/** A palette command other than adding a block. */
export interface PaletteCommand {
  id: string;
  label: string;
  run: () => void;
}

interface BlockPickerProps {
  /** Accessible name of the picker ("Add block", "Find a block or action"). */
  label: string;
  /** The blocks offered, already filtered by the caller (compatible ports). */
  blocks: readonly BlockSummary[];
  commands?: readonly PaletteCommand[];
  /** Offer the "Best of", "One of" and "All of" groups as well. */
  withGroups?: boolean;
  /** Gets the id of the block, or of the library entry of a group (`groupEntryId`). */
  onPick: (entryId: string) => void;
  onClose: () => void;
  /** Where it opens, in the canvas box. */
  style: CSSProperties;
}

const ITEM =
  "flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-[13px] break-words data-[selected=true]:bg-hover";
const HEADING =
  "[&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold";

function EntryIcon({ id }: { id: string }) {
  const kind = groupKindOf(id);
  if (kind === null) return <BlockGlyph blockId={id} size={20} />;
  const Icon = GROUP_ICONS[kind];
  return (
    <Icon aria-hidden size={20} strokeWidth={1.5} className="shrink-0 text-(--block-groups)" />
  );
}

export function BlockPicker({
  label,
  blocks,
  commands,
  withGroups = false,
  onPick,
  onClose,
  style,
}: BlockPickerProps) {
  const { t, i18n } = useTranslation();
  useReturnFocus();
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !box.current?.contains(event.target)) onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [onClose]);

  const entries = blocks.map((block): LibraryItem => {
    // The name on the card, such as PLSR, finds the block too.
    const shortKey = `${block.title_key.replace(/\.title$/, "")}.short_title`;
    return {
      blockId: block.block_id,
      blockClass: block.block_class,
      classLabel: t(`library.class.${block.block_class}`, { defaultValue: block.block_class }),
      title: t(block.title_key),
      ...(i18n.exists(shortKey) ? { shortTitle: t(shortKey) } : {}),
      tip: t(block.tooltip_key),
      aliases: t(block.search_key, { defaultValue: "" }),
    };
  });
  const groupEntries = EXEC_KINDS.map((kind): LibraryItem => ({
    blockId: groupEntryId(kind),
    blockClass: GROUPS_SECTION,
    classLabel: t("library.groups"),
    title: t(`canvas.exec_group.${kind}`),
    tip: t(`library.group_tip.${kind}`),
    aliases: "",
  }));
  const groups = groupBlocks(
    withGroups ? [...entries, ...groupEntries] : entries,
    query,
    i18n.language,
  );
  const words = query.toLocaleLowerCase(i18n.language).trim();
  const shown = (commands ?? []).filter((c) =>
    c.label.toLocaleLowerCase(i18n.language).includes(words),
  );

  return (
    <div
      ref={box}
      style={style}
      data-layer="float"
      className="bg-surface absolute z-(--z-popover) flex max-h-80 w-72 flex-col rounded-lg border shadow-float"
    >
      <Command
        label={label}
        shouldFilter={false}
        loop
        className="flex min-h-0 flex-col"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation(); // the canvas must not also clear its selection
          onClose();
        }}
      >
        <Command.Input
          autoFocus
          value={query}
          onValueChange={setQuery}
          placeholder={t(commands === undefined ? "library.search" : "picker.search")}
          className="placeholder:text-muted-foreground h-9 w-full shrink-0 border-b bg-transparent px-3 text-[13px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
        />
        <Command.List className={cn("min-h-0 overflow-y-auto p-1", HEADING)}>
          <Command.Empty className="text-muted-foreground px-2 py-3 text-[13px] break-words">
            {t("picker.empty")}
          </Command.Empty>
          {shown.length > 0 && (
            <Command.Group heading={t("picker.commands")}>
              {shown.map((c) => (
                <Command.Item
                  key={c.id}
                  value={`command:${c.id}`}
                  onSelect={() => {
                    onClose();
                    c.run();
                  }}
                  className={ITEM}
                >
                  {c.label}
                </Command.Item>
              ))}
            </Command.Group>
          )}
          {groups.map((group) => (
            <Command.Group key={group.blockClass} heading={group.classLabel}>
              {group.items.map((item) => (
                <Command.Item
                  key={item.blockId}
                  value={item.blockId}
                  onSelect={() => {
                    onClose();
                    onPick(item.blockId);
                  }}
                  className={ITEM}
                >
                  <EntryIcon id={item.blockId} />
                  <span className="min-w-0">{item.title}</span>
                </Command.Item>
              ))}
            </Command.Group>
          ))}
        </Command.List>
      </Command>
    </div>
  );
}
