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

import { groupBlocks } from "@/library/groupBlocks";
import type { BlockSummary } from "@/library/useBlocks";
import { cn } from "@/ui/utils";

import { Glyph } from "./glyphs/Glyph";
import { GLYPHS } from "./glyphs/glyphs";

/** A palette command other than adding a block. */
export interface PaletteCommand {
  id: string;
  label: string;
  run: () => void;
}

interface BlockPickerProps {
  /** Accessible name of the picker ("Add block", "Command palette"). */
  label: string;
  /** The blocks offered, already filtered by the caller (compatible ports). */
  blocks: readonly BlockSummary[];
  commands?: readonly PaletteCommand[];
  onPick: (blockId: string) => void;
  onClose: () => void;
  /** Where it opens, in the canvas box. */
  style: CSSProperties;
}

const ITEM =
  "flex min-h-8 cursor-default items-center gap-2 rounded-sm px-2 py-1 text-[13px] break-words data-[selected=true]:bg-surface-2";
const HEADING =
  "[&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-semibold";

export function BlockPicker({ label, blocks, commands, onPick, onClose, style }: BlockPickerProps) {
  const { t, i18n } = useTranslation();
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

  const groups = groupBlocks(
    blocks.map((block) => ({
      blockId: block.block_id,
      blockClass: block.block_class,
      classLabel: t(`library.class.${block.block_class}`, { defaultValue: block.block_class }),
      title: t(block.title_key),
      tip: t(block.tooltip_key),
      aliases: t(block.search_key, { defaultValue: "" }),
    })),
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
          placeholder={t("picker.search")}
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
                  <span
                    className="shrink-0"
                    style={{ color: `var(--block-${GLYPHS[item.blockId]?.cls ?? "data"})` }}
                  >
                    <Glyph name={item.blockId} size={20} />
                  </span>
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
