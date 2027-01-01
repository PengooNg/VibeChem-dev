// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/PortPickerPopover.tsx — "what should this wire carry?": the port pairs two
// blocks can be connected by, best first (`compatiblePorts`). Opens where a new wire was let go on a
// block with more than one match; the wires already there are edited in `EditLinksDialog`.
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { XYPosition } from "@xyflow/react";
import { ArrowRight, Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useDatasets } from "@/drawer/useDatasets";

import { type PortPair, portHoverDetail, portLabel, withRange } from "./connection";

interface PortPickerPopoverProps {
  /** Where it opens, in px of the nearest positioned ancestor (the canvas). */
  at: XYPosition;
  pairs: readonly PortPair[];
  /** Optional block ids for node-specific semantic port labels (falls back to `pair.*BlockId`). */
  sourceBlockId?: string;
  targetBlockId?: string;
  /** The pair an existing wire uses now. */
  current?: PortPair;
  onPick: (pair: PortPair) => void;
  /** Called after a pick as well as on `Esc` or a click elsewhere. */
  onClose: () => void;
}

const keyOf = (p: PortPair) => `${p.sourcePort.port_id}>${p.targetPort.port_id}`;

export function PortPickerPopover({
  at,
  pairs,
  sourceBlockId,
  targetBlockId,
  current,
  onPick,
  onClose,
}: PortPickerPopoverProps) {
  const { t } = useTranslation();
  const { data: datasets } = useDatasets();
  const sourceOf = (p: PortPair) => withRange(p.sourcePort, p.datasetId, datasets);
  const label = t("canvas.port_picker", { defaultValue: "Choose what to connect" });
  // The ports of a side, each once, so equal ones are told apart by name.
  const sources = [...new Map(pairs.map((p) => [p.sourcePort.port_id, sourceOf(p)])).values()];
  const targets = [...new Map(pairs.map((p) => [p.targetPort.port_id, p.targetPort])).values()];
  return (
    <DropdownMenu.Root
      open
      modal={false}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DropdownMenu.Trigger asChild>
        <span aria-hidden className="absolute size-0" style={{ left: at.x, top: at.y }} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          aria-label={label}
          // Radix names a menu after its trigger, which here is only a point.
          aria-labelledby={undefined}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          data-layer="float"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
          }}
          className="menu-pop bg-surface text-foreground shadow-float z-(--z-popover) max-w-80 min-w-48 rounded-lg border p-1"
        >
          <DropdownMenu.Label className="text-muted-foreground px-2 py-1 text-xs">
            {label}
          </DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={current === undefined ? "" : keyOf(current)}>
            {pairs.map((pair) => {
              const srcBlock = pair.sourceBlockId ?? sourceBlockId;
              const tgtBlock = pair.targetBlockId ?? targetBlockId;
              const srcPort = sourceOf(pair);
              const detail =
                portHoverDetail(pair.targetPort, tgtBlock, t) ??
                portHoverDetail(srcPort, srcBlock, t);
              return (
                <DropdownMenu.RadioItem
                  key={keyOf(pair)}
                  value={keyOf(pair)}
                  title={detail}
                  onSelect={() => {
                    onPick(pair);
                  }}
                  className="data-[highlighted]:bg-hover focus-visible:outline-focus flex min-h-8 cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1 text-[13px] focus-visible:outline-2 focus-visible:-outline-offset-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span>{portLabel(srcPort, sources, t, srcBlock)}</span>
                      <ArrowRight
                        aria-hidden
                        size={14}
                        className="text-muted-foreground shrink-0"
                      />
                      <span className="min-w-0 flex-1 break-words">
                        {portLabel(pair.targetPort, targets, t, tgtBlock)}
                      </span>
                    </span>
                    {detail !== undefined && (
                      <span className="text-muted-foreground mt-0.5 block text-[11px] leading-snug">
                        {detail}
                      </span>
                    )}
                  </span>
                  <DropdownMenu.ItemIndicator>
                    <Check aria-hidden size={14} className="shrink-0" />
                  </DropdownMenu.ItemIndicator>
                </DropdownMenu.RadioItem>
              );
            })}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
