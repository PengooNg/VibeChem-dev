// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/SelectionBar.tsx — floating bar for two or more selected blocks (UI_GUIDE.md §8).
//
// Fixed at the bottom centre of the canvas on the overlay layer (§0 C10); the canvas unmounts it
// below two selected blocks. Delete sits apart behind a divider (§0 C1b).
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  Copy,
  Frame,
  Group,
  type LucideIcon,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";

import type { Arrange } from "./arrange";

/** UI_GUIDE.md §0 C8: tooltips open after 400 ms of rest. */
const TIP_DELAY_MS = 400;

function Action({
  label,
  icon: Icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <Button
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          className="rounded-sm border-0 px-2"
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
  count: number;
  canGroup: boolean;
  onGroup: () => void;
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

export function SelectionBar({
  count,
  canGroup,
  onGroup,
  onFrame,
  onArrange,
  onDuplicate,
  onDelete,
}: SelectionBarProps) {
  const { t } = useTranslation();
  return (
    <Tooltip.Provider delayDuration={TIP_DELAY_MS}>
      <div
        role="toolbar"
        data-layer="float"
        aria-label={t("selection.label")}
        className="bg-surface absolute bottom-3 left-1/2 z-(--z-overlay) flex -translate-x-1/2 items-center gap-1 rounded-lg border p-1 shadow-float"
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
        <Action
          label={canGroup ? t("selection.group") : t("selection.group_disabled")}
          icon={Group}
          disabled={!canGroup}
          onClick={onGroup}
        />
        <Action label={t("selection.frame")} icon={Frame} onClick={onFrame} />
        <span aria-hidden className="bg-border mx-1 h-5 w-px" />
        <Action label={t("selection.delete")} icon={Trash2} onClick={onDelete} />
      </div>
    </Tooltip.Provider>
  );
}
