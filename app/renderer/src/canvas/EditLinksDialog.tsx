// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/EditLinksDialog.tsx — "Edit links": every wire between two blocks at once,
// opened with a double-click on one of them (the idea is Orange's and Quasar's link editor).
//
// Outputs of the first block on the left, inputs of the second on the right, a line per wire. A port
// and then one on the other side connects or disconnects the two; a press on a line disconnects it.
// Nothing changes on the canvas until "Done", which is one undo entry.
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { blockName } from "@/drawer/nodes";
import type { BlockSummary } from "@/library/useBlocks";
import { usePipeline } from "@/state/pipeline";
import { Button } from "@/ui/Button";
import { cn } from "@/ui/utils";

import { type Compatibility, outputPorts, portLabel, refusalText, typeLabel } from "./connection";
import { BlockGlyph } from "./glyphs/Glyph";
import {
  defaultLinks,
  type Ends,
  type Link,
  linkRefusal,
  linksBetween,
  sameLink,
  saveLinks,
  toggleLink,
} from "./links";

type Side = "source" | "target";
type Port = BlockSummary["outputs"][number];

/** Height of a port, rem: the lines are drawn from it, so nothing has to be measured. */
const ROW_REM = 2.75;
/** The same in units of the drawing, which is stretched over the rows. */
const ROW = 100;

const linePath = (from: number, to: number) => {
  const [y1, y2] = [(from + 0.5) * ROW, (to + 0.5) * ROW];
  return `M 0 ${String(y1)} C 50 ${String(y1)}, 50 ${String(y2)}, 100 ${String(y2)}`;
};

/** One port: pressed while it waits for its other end. */
function PortButton(props: {
  side: Side;
  label: string;
  type: string;
  linked: boolean;
  armed: boolean;
  /** Why it cannot be chosen now. */
  refused: string | undefined;
  onPress: () => void;
}) {
  const { side, label, type } = props;
  return (
    <button
      type="button"
      data-side={side}
      data-linked={props.linked}
      aria-pressed={props.armed}
      disabled={props.refused !== undefined}
      title={props.refused}
      onClick={props.onPress}
      className={cn(
        "focus-visible:outline-focus hover:bg-surface-2 flex size-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent",
        side === "source" ? "text-right" : "flex-row-reverse text-left",
        props.armed && "bg-surface-2 outline-focus outline-2 -outline-offset-2",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px]">{label}</span>
        {type !== label && (
          <span className="text-muted-foreground block truncate text-xs">{type}</span>
        )}
      </span>
      <span
        aria-hidden
        className={cn(
          "size-2.5 shrink-0 rounded-full border-[1.5px]",
          props.armed ? "border-focus" : "border-muted-foreground",
          props.linked && (props.armed ? "bg-focus" : "bg-muted-foreground"),
        )}
      />
    </button>
  );
}

export function EditLinksDialog(props: {
  ends: Ends;
  blocks: readonly BlockSummary[];
  compatibility: readonly Compatibility[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { ends, blocks, compatibility, onClose } = props;
  const nodes = usePipeline((s) => s.nodes);
  const edges = usePipeline((s) => s.edges);
  const [links, setLinks] = useState<readonly Link[]>(() => linksBetween(edges, ends));
  /** The port that waits for its other end. */
  const [armed, setArmed] = useState<{ side: Side; id: string } | null>(null);

  const find = (id: string) => {
    const node = nodes.find((n) => n.id === id);
    const block = blocks.find((b) => b.block_id === node?.data.blockId);
    return node === undefined || block === undefined ? undefined : { node, block };
  };
  const [from, to] = [find(ends.source), find(ends.target)];
  if (from === undefined || to === undefined) return null;
  const outputs = outputPorts(from.block, from.node.data.params);
  const { inputs } = to.block;
  const names = { source: blockName(from.node, t), target: blockName(to.node, t) };

  const link = (side: Side, id: string, other: string): Link =>
    side === "source"
      ? { sourceHandle: id, targetHandle: other }
      : { sourceHandle: other, targetHandle: id };
  const whyNot = (l: Link) => linkRefusal(l, ends, { nodes, edges }, blocks, compatibility);
  /** Why a port cannot be chosen: it does not fit the waiting one, or nothing on the other side. */
  const refusedText = (side: Side, id: string): string | undefined => {
    if (armed !== null && armed.side !== side) {
      const l = link(side, id, armed.id);
      const why = links.some((other) => sameLink(other, l)) ? null : whyNot(l);
      return why === null ? undefined : refusalText(why, t);
    }
    const others: readonly Port[] = side === "source" ? inputs : outputs;
    return others.some((p) => whyNot(link(side, id, p.port_id)) === null)
      ? undefined
      : t("canvas.links.no_match", {
          name: names[side === "source" ? "target" : "source"],
          defaultValue: "Nothing in {{name}} fits this.",
        });
  };
  const press = (side: Side, id: string) => {
    if (armed === null || armed.side === side) {
      setArmed(armed?.side === side && armed.id === id ? null : { side, id });
      return;
    }
    const l = link(side, id, armed.id);
    const multiple = inputs.find((p) => p.port_id === l.targetHandle)?.multiple === true;
    setLinks(toggleLink(links, l, multiple));
    setArmed(null);
  };
  const change = (next: readonly Link[]) => {
    setLinks(next);
    setArmed(null);
  };

  const rows = Math.max(outputs.length, inputs.length);
  const column = (side: Side, ports: readonly Port[]) => (
    <ul aria-label={names[side]} className="min-w-0">
      {ports.map((port) => (
        <li key={port.port_id} style={{ height: `${String(ROW_REM)}rem` }} className="py-0.5">
          <PortButton
            side={side}
            label={portLabel(port, ports, t)}
            type={typeLabel(port, t)}
            linked={links.some(
              (l) => (side === "source" ? l.sourceHandle : l.targetHandle) === port.port_id,
            )}
            armed={armed?.side === side && armed.id === port.port_id}
            refused={refusedText(side, port.port_id)}
            onPress={() => {
              press(side, port.port_id);
            }}
          />
        </li>
      ))}
    </ul>
  );
  const lines = links.flatMap((l) => {
    const [i, j] = [
      outputs.findIndex((p) => p.port_id === l.sourceHandle),
      inputs.findIndex((p) => p.port_id === l.targetHandle),
    ];
    const [output, input] = [outputs[i], inputs[j]];
    // A wire on a port that is gone (another range of a dataset) has no line; the buttons end it.
    if (output === undefined || input === undefined) return [];
    const channel = `${portLabel(output, outputs, t)} → ${portLabel(input, inputs, t)}`;
    return [{ l, d: linePath(i, j), channel }];
  });

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-(--z-modal) grid place-items-center bg-black/40 p-4 transition-opacity duration-200 ease-(--ease-out) motion-reduce:transition-none starting:opacity-0">
          <Dialog.Content
            aria-modal="true"
            // Keys in here are never the canvas's: Delete would remove the wire itself.
            onKeyDown={(event) => {
              event.stopPropagation();
            }}
            className="bg-surface text-foreground shadow-float flex max-h-full w-full max-w-xl origin-center flex-col gap-3 rounded-lg border p-5 transition-[opacity,scale] duration-200 ease-(--ease-out) outline-none motion-reduce:transition-none starting:scale-[0.96] starting:opacity-0"
          >
            <header className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Dialog.Title className="text-sm font-semibold">
                  {t("canvas.links.title", { defaultValue: "Edit links" })}
                </Dialog.Title>
                <Dialog.Description className="text-muted-foreground mt-1 text-[13px]">
                  {armed === null
                    ? t("canvas.links.hint", {
                        defaultValue:
                          "Click a port, then one on the other side, to connect them. Click a line to disconnect it.",
                      })
                    : t("canvas.links.hint_armed", {
                        name: names[armed.side === "source" ? "target" : "source"],
                        defaultValue: "Now click a port of {{name}}.",
                      })}
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <Button
                  aria-label={t("tabs.confirm.cancel", { defaultValue: "Cancel" })}
                  title={t("tabs.confirm.cancel", { defaultValue: "Cancel" })}
                  className="shrink-0 border-0 px-2"
                >
                  <X aria-hidden size={16} />
                </Button>
              </Dialog.Close>
            </header>
            <div className="min-h-0 overflow-y-auto rounded-md border p-2">
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(3rem,6rem)_minmax(0,1fr)]">
                <p className="mb-1 flex min-w-0 items-center justify-end gap-2 px-2 text-[13px] font-semibold">
                  <span className="truncate">{names.source}</span>
                  <BlockGlyph blockId={from.block.block_id} size={20} />
                </p>
                <span />
                <p className="mb-1 flex min-w-0 items-center gap-2 px-2 text-[13px] font-semibold">
                  <BlockGlyph blockId={to.block.block_id} size={20} />
                  <span className="truncate">{names.target}</span>
                </p>
                {column("source", outputs)}
                <svg
                  viewBox={`0 0 100 ${String(rows * ROW)}`}
                  preserveAspectRatio="none"
                  className="w-full"
                  style={{ height: `${String(rows * ROW_REM)}rem` }}
                >
                  {lines.map(({ l, d, channel }) => {
                    const label = t("canvas.links.disconnect", {
                      channel,
                      defaultValue: "Disconnect {{channel}}",
                    });
                    const disconnect = () => {
                      change(links.filter((other) => !sameLink(other, l)));
                    };
                    return (
                      <g
                        key={`${l.sourceHandle}>${l.targetHandle}`}
                        role="button"
                        tabIndex={0}
                        aria-label={label}
                        onClick={disconnect}
                        onKeyDown={(event) => {
                          if (!["Enter", " ", "Delete", "Backspace"].includes(event.key)) return;
                          event.preventDefault();
                          disconnect();
                        }}
                        className="group/link cursor-pointer outline-none"
                      >
                        <title>{label}</title>
                        <path
                          d={d}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={16}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="stroke"
                        />
                        <path
                          d={d}
                          fill="none"
                          strokeWidth={2}
                          vectorEffect="non-scaling-stroke"
                          pointerEvents="none"
                          className="stroke-muted-foreground group-hover/link:stroke-state-error group-focus-visible/link:stroke-focus group-focus-visible/link:[stroke-width:4px]"
                        />
                      </g>
                    );
                  })}
                </svg>
                {column("target", inputs)}
              </div>
            </div>
            <footer className="flex flex-wrap items-center gap-2">
              <Button
                onClick={() => {
                  change(defaultLinks(ends, { nodes, edges }, blocks, compatibility));
                }}
              >
                {t("canvas.links.reset", { defaultValue: "Reset to default" })}
              </Button>
              <Button
                disabled={links.length === 0}
                onClick={() => {
                  change([]);
                }}
              >
                {t("canvas.links.disconnect_all", { defaultValue: "Disconnect all" })}
              </Button>
              <Button
                variant="primary"
                className="ml-auto"
                onClick={() => {
                  saveLinks(ends, links);
                  onClose();
                }}
              >
                {t("canvas.links.done", { defaultValue: "Done" })}
              </Button>
            </footer>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
