// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/SelectionBar.tsx — floating bar for two or more selected blocks (UI_GUIDE.md §8).
//
// Floats just above the box around the selected blocks, or under it when there is no room above, kept
// inside the canvas, on the panel layer (§0 C10): over the canvas controls and the minimap. The canvas unmounts it below two selected blocks. Delete sits apart behind a divider (§0 C1b).
// Group opens the kinds: Best of, One of, All of (§6.7), or a plain canvas group. With a model
// selected, one press adds a Validation block for the models (§6.3).
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { type Rect, useStore, useViewport } from "@xyflow/react";
import {
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  Copy,
  Frame,
  Group,
  type LucideIcon,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { GROUP_ICONS } from "@/library/groupEntries";
import type { ExecGroup } from "@/state/pipeline";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import type { Arrange } from "./arrange";
import { EXEC_KINDS } from "./selectionActions";

/** UI_GUIDE.md §0 C8: tooltips open after 400 ms of rest. */
export const TIP_DELAY_MS = 400;
/** Space between the bar and the blocks, and between the bar and the canvas edge, px. */
const GAP = 8;
/** The bar in one row: 32 px buttons, padding and border. */
const BAR_HEIGHT = 42;

/** An icon button of a canvas bar with its name as tooltip (needs a `Tooltip.Provider`). */
export function Action({
  label,
  icon: Icon,
  className,
  ...button
}: { label: string; icon: LucideIcon } & ComponentProps<"button">) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <Button
          aria-label={label}
          className={cn("rounded-sm border-0 px-2", className)}
          {...button}
        >
          <Icon aria-hidden size={16} />
        </Button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="top"
          sideOffset={8}
          collisionPadding={8}
          className="bg-surface z-(--z-tooltip) max-w-[240px] rounded-lg border px-3 py-2 text-xs break-words shadow-float"
        >
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

interface SelectionBarProps {
  /** The box around the selected blocks, canvas px. */
  bounds: Rect;
  count: number;
  canGroup: boolean;
  onGroup: () => void;
  /** Whether enough selected blocks may stand in a group of this kind. */
  canExecGroup: (kind: ExecGroup["kind"]) => boolean;
  onExecGroup: (kind: ExecGroup["kind"]) => void;
  /** Given while a model is selected. */
  onValidate?: () => void;
  onFrame: () => void;
  onArrange: (how: Arrange) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const ARRANGE: [Arrange, string, LucideIcon][] = [
  ["align-left", "selection.align_left", AlignStartVertical],
  ["align-top", "selection.align_top", AlignStartHorizontal],
  ["distribute-h", "selection.distribute_h", AlignHorizontalDistributeCenter],
  ["distribute-v", "selection.distribute_v", AlignVerticalDistributeCenter],
];

const ITEM =
  "flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-[13px] break-words outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45 data-[highlighted]:bg-surface-2";

/** The Group button and its kinds. */
function GroupMenu({
  canGroup,
  onGroup,
  canExecGroup,
  onExecGroup,
}: Pick<SelectionBarProps, "canGroup" | "onGroup" | "canExecGroup" | "onExecGroup">) {
  const { t } = useTranslation();
  const label = t("library.groups");
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button aria-label={label} title={label} className="rounded-sm border-0 px-2">
          <Group aria-hidden size={16} />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="bottom"
          sideOffset={4}
          collisionPadding={8}
          data-layer="float"
          // Keys in the menu are never the canvas's.
          onKeyDown={(event) => {
            event.stopPropagation();
          }}
          className="menu-pop bg-surface text-foreground shadow-float z-(--z-popover) min-w-44 rounded-lg border p-1"
        >
          {EXEC_KINDS.map((kind) => {
            const Icon = GROUP_ICONS[kind];
            return (
              <DropdownMenu.Item
                key={kind}
                className={ITEM}
                title={t(`library.group_tip.${kind}`)}
                disabled={!canExecGroup(kind)}
                onSelect={() => {
                  onExecGroup(kind);
                }}
              >
                <Icon aria-hidden size={16} className="shrink-0 text-(--block-split)" />
                {t(`canvas.exec_group.${kind}`)}
              </DropdownMenu.Item>
            );
          })}
          <DropdownMenu.Separator className="bg-border my-1 h-px" />
          <DropdownMenu.Item className={ITEM} disabled={!canGroup} onSelect={onGroup}>
            <Group aria-hidden size={16} className="text-muted-foreground shrink-0" />
            {canGroup ? t("selection.group") : t("selection.group_disabled")}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function SelectionBar({
  bounds,
  count,
  canGroup,
  onGroup,
  canExecGroup,
  onExecGroup,
  onValidate,
  onFrame,
  onArrange,
  onDuplicate,
  onDelete,
}: SelectionBarProps) {
  const { t } = useTranslation();
  const { x, y, zoom } = useViewport();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const middle = (bounds.x + bounds.width / 2) * zoom + x;
  const top = bounds.y * zoom + y;
  const bottom = (bounds.y + bounds.height) * zoom + y;
  const needs = BAR_HEIGHT + 2 * GAP;
  // Without room above, the clamp would put the bar on the selected blocks.
  const isBelow = top < needs && bottom + needs <= height;
  // In `translate`, 100 % is the bar's own size: no need to measure it.
  const inside = (want: string, room: number) =>
    `clamp(${String(GAP)}px, calc(${want}), calc(${String(room - GAP)}px - 100%))`;
  return (
    <Tooltip.Provider delayDuration={TIP_DELAY_MS}>
      <div
        role="toolbar"
        data-layer="float"
        aria-label={t("selection.label")}
        style={{
          translate: `${inside(`${String(middle)}px - 50%`, width)} ${inside(isBelow ? `${String(bottom + GAP)}px` : `${String(top - GAP)}px - 100%`, height)}`,
        }}
        className="bg-surface absolute top-0 left-0 z-(--z-panel) flex w-max max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 rounded-lg border p-1 shadow-float"
      >
        {ARRANGE.map(([how, key, icon]) => (
          <Action
            key={how}
            label={t(key)}
            icon={icon}
            // Distributing two blocks changes nothing: it needs a third between them.
            disabled={how.startsWith("distribute") && count < 3}
            onClick={() => {
              onArrange(how);
            }}
          />
        ))}
        <Action label={t("selection.duplicate")} icon={Copy} onClick={onDuplicate} />
        <GroupMenu
          canGroup={canGroup}
          onGroup={onGroup}
          canExecGroup={canExecGroup}
          onExecGroup={onExecGroup}
        />
        {onValidate !== undefined && (
          <Action
            label={t("blocks.validate.validation.title")}
            icon={ShieldCheck}
            onClick={onValidate}
          />
        )}
        <Action label={t("selection.frame")} icon={Frame} onClick={onFrame} />
        <span aria-hidden className="bg-border mx-1 h-5 w-px" />
        <Action label={t("selection.delete")} icon={Trash2} onClick={onDelete} />
      </div>
    </Tooltip.Provider>
  );
}
