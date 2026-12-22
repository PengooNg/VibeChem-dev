// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/SelectionBar.tsx — floating bar for two or more selected blocks (UI_GUIDE.md §8).
//
// Floats just above the box around the selected blocks, kept inside the canvas, on the overlay layer
// (§0 C10); the canvas unmounts it below two selected blocks. Delete sits apart behind a divider (§0 C1b).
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
  Trash2,
} from "lucide-react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import type { Arrange } from "./arrange";

/** UI_GUIDE.md §0 C8: tooltips open after 400 ms of rest. */
export const TIP_DELAY_MS = 400;
/** Space between the bar and the blocks, and between the bar and the canvas edge, px. */
const GAP = 8;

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
  bounds,
  count,
  canGroup,
  onGroup,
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
          translate: `${inside(`${String(middle)}px - 50%`, width)} ${inside(`${String(top - GAP)}px - 100%`, height)}`,
        }}
        className="bg-surface absolute top-0 left-0 z-(--z-overlay) flex w-max max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 rounded-lg border p-1 shadow-float"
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
