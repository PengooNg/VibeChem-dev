// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/stage7/StatusBadge.tsx — the round Locked, Wait for Run or Warning badge of
// a node, a pill or a group; its tooltip says why. Looks like the block card's (BlockWidget.tsx).
import * as Tooltip from "@radix-ui/react-tooltip";
import { Lock, Play, TriangleAlert } from "lucide-react";

import { cn } from "@/ui/utils";

import type { NodeStatus } from "./nodeStatus";

const LOOK = {
  locked: { Icon: Lock, look: "border-state-error text-state-error" },
  wait: { Icon: Play, look: "border-focus text-focus" },
  warning: { Icon: TriangleAlert, look: "border-state-warning text-state-warning" },
} as const;

const TIP_DELAY_MS = 400;

export function StatusBadge({ status, className }: { status: NodeStatus; className?: string }) {
  const { Icon, look } = LOOK[status.kind];
  return (
    <Tooltip.Provider delayDuration={TIP_DELAY_MS}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button
            type="button"
            data-badge={status.kind}
            aria-label={status.text}
            onClick={(event) => {
              event.stopPropagation();
              status.onTrigger?.();
            }}
            className={cn(
              "nodrag bg-surface focus-visible:outline-focus relative grid size-5 shrink-0 place-items-center rounded-full border-[1.5px] after:absolute after:top-1/2 after:left-1/2 after:size-8 after:-translate-x-1/2 after:-translate-y-1/2 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2",
              look,
              status.onTrigger === undefined ? "cursor-help" : "cursor-pointer",
              className,
            )}
          >
            <Icon
              aria-hidden
              size={11}
              strokeWidth={2.25}
              className={status.kind === "wait" ? "translate-x-px" : undefined}
            />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            sideOffset={8}
            collisionPadding={8}
            className="bg-surface text-foreground shadow-float z-(--z-tooltip) max-w-[280px] rounded-lg border px-3 py-2 text-xs break-words"
          >
            {status.text}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
