// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CanvasMenu.tsx — right-click menus of the canvas (UI_GUIDE.md §8).
//
// On a block of the drawn pipeline: Run to here, when it runs by itself, Rename, Block settings,
// Change data source (a Dataset block), Duplicate, Documentation, Delete. On the frame of an
// executable group: Ungroup. On the empty canvas: Add block…, Fit, Tidy up. Elsewhere (edges,
// minimap, controls) no menu opens.
// Non-modal (§0 C11), on the menu layer (§0 C10).
import * as ContextMenu from "@radix-ui/react-context-menu";
import type { XYPosition } from "@xyflow/react";
import { Check } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

type Target =
  | { kind: "block"; id: string }
  | { kind: "group"; id: string }
  | { kind: "canvas"; at: XYPosition };

/** When a block runs by itself: `null` leaves it to the app (its size and the limits). */
type AutoRun = boolean | null;
const AUTO_RUN: readonly { key: string; value: AutoRun; label: string; defaultLabel: string }[] = [
  { key: "auto", value: null, label: "menu.auto_run_default", defaultLabel: "Automatic" },
  {
    key: "always",
    value: true,
    label: "menu.auto_run_always",
    defaultLabel: "Always run automatically",
  },
  { key: "wait", value: false, label: "menu.auto_run_never", defaultLabel: "Always wait for Run" },
];

interface CanvasMenuProps {
  children: ReactNode;
  /** Whether a node id belongs to the drawn (editable) pipeline. */
  isDrawn: (id: string) => boolean;
  /** Whether a node id is the frame of an executable group. */
  isGroup: (id: string) => boolean;
  /** Take the frame away; its blocks stay. */
  onUngroup: (id: string) => void;
  /** What the blocks a menu acts on are set to; `undefined` when they differ. */
  autoRunFor: (id: string) => AutoRun | undefined;
  onSetAutoRun: (id: string, value: AutoRun) => void;
  /** Run the block with what it needs upstream (R106 (7)). */
  onRunToHere?: (id: string) => void;
  onLearn?: (id: string) => void;
  onRename: (id: string) => void;
  onSettings: (id: string) => void;
  /** Offered for the blocks `hasSource` names (Dataset blocks). */
  onChangeSource?: (id: string) => void;
  hasSource?: (id: string) => boolean;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  /** Open the block picker at a point in window px. */
  onAddBlock: (at: XYPosition) => void;
  onFit: () => void;
  /** Auto-layout the drawn pipeline (T6.17a). */
  onAutoLayout: () => void;
  /** Nothing is drawn: there is nothing to fit or tidy up. */
  isEmpty: boolean;
}

const ITEM =
  "flex min-h-8 cursor-pointer items-center rounded-sm px-2 text-[13px] break-words outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45 data-[highlighted]:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

export function CanvasMenu({
  children,
  isDrawn,
  isGroup,
  onUngroup,
  autoRunFor,
  onSetAutoRun,
  onRunToHere,
  onLearn,
  onRename,
  onSettings,
  onChangeSource,
  hasSource,
  onDuplicate,
  onDelete,
  onAddBlock,
  onFit,
  onAutoLayout,
  isEmpty,
}: CanvasMenuProps) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<Target | null>(null);
  // R127 (b): when the menu closes by a choice or Esc, focus goes back to the element that opened
  // it, else to the canvas pane — never `body`. Exceptions: what "Add block…", "Rename block" and
  // "Change data source…" open takes the focus itself.
  const opener = useRef<HTMLElement | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const focusMoves = useRef(false);
  const autoRun = target?.kind === "block" ? autoRunFor(target.id) : undefined;
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>
        <div
          ref={pane}
          tabIndex={-1}
          className="h-full"
          onContextMenu={(event) => {
            const active = document.activeElement;
            opener.current =
              active instanceof HTMLElement && active !== document.body ? active : null;
            const el = event.target instanceof Element ? event.target : null;
            const id = el?.closest(".react-flow__node")?.getAttribute("data-id") ?? null;
            if (id !== null && isDrawn(id)) setTarget({ kind: "block", id });
            else if (id !== null && isGroup(id)) setTarget({ kind: "group", id });
            else if (el?.classList.contains("react-flow__pane") === true)
              setTarget({ kind: "canvas", at: { x: event.clientX, y: event.clientY } });
            else event.preventDefault(); // no menu here (and no browser menu)
          }}
        >
          {children}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          aria-label={
            target?.kind === "group"
              ? t("menu.group", { defaultValue: "Group actions" })
              : t(target?.kind === "block" ? "menu.block" : "menu.canvas")
          }
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!focusMoves.current) {
              // The opener may be gone with its node: then the pane takes the focus (R127 (b)).
              (opener.current?.isConnected === true ? opener.current : pane.current)?.focus();
            }
            focusMoves.current = false;
          }}
          className="bg-surface z-(--z-popover) min-w-44 max-w-72 rounded-lg border p-1 shadow-float"
        >
          {target?.kind === "block" && (
            <>
              {onRunToHere !== undefined && (
                <ContextMenu.Item
                  className={ITEM}
                  onSelect={() => {
                    onRunToHere(target.id);
                  }}
                >
                  {t("menu.run_to_here")}
                </ContextMenu.Item>
              )}
              <ContextMenu.Separator className="bg-border my-1 h-px" />
              <ContextMenu.RadioGroup
                aria-label={t("app_menu.auto_run")}
                value={AUTO_RUN.find(({ value }) => value === autoRun)?.key ?? ""}
              >
                {AUTO_RUN.map(({ key, value, label, defaultLabel }) => (
                  <ContextMenu.RadioItem
                    key={key}
                    value={key}
                    className={`${ITEM} gap-2`}
                    onSelect={() => {
                      onSetAutoRun(target.id, value);
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      {t(label, { defaultValue: defaultLabel })}
                    </span>
                    <ContextMenu.ItemIndicator>
                      <Check aria-hidden size={14} />
                    </ContextMenu.ItemIndicator>
                  </ContextMenu.RadioItem>
                ))}
              </ContextMenu.RadioGroup>
              <ContextMenu.Separator className="bg-border my-1 h-px" />
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  focusMoves.current = true;
                  onRename(target.id);
                }}
              >
                {t("app_menu.rename_block")}
              </ContextMenu.Item>
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  onSettings(target.id);
                }}
              >
                {t("app_menu.block_settings")}
              </ContextMenu.Item>
              {onChangeSource !== undefined && hasSource?.(target.id) === true && (
                <ContextMenu.Item
                  className={ITEM}
                  onSelect={() => {
                    focusMoves.current = true;
                    onChangeSource(target.id);
                  }}
                >
                  {t("app_menu.change_source")}
                </ContextMenu.Item>
              )}
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  onDuplicate(target.id);
                }}
              >
                {t("menu.duplicate")}
              </ContextMenu.Item>
              {onLearn !== undefined && (
                <ContextMenu.Item
                  className={ITEM}
                  onSelect={() => {
                    onLearn(target.id);
                  }}
                >
                  {t("app_menu.block_docs")}
                </ContextMenu.Item>
              )}
              <ContextMenu.Separator className="bg-border my-1 h-px" />
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  onDelete(target.id);
                }}
              >
                {t("menu.delete")}
              </ContextMenu.Item>
            </>
          )}
          {target?.kind === "group" && (
            <ContextMenu.Item
              className={ITEM}
              onSelect={() => {
                onUngroup(target.id);
              }}
            >
              {t("menu.ungroup", { defaultValue: "Ungroup" })}
            </ContextMenu.Item>
          )}
          {target?.kind === "canvas" && (
            <>
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  focusMoves.current = true; // the picker's search field takes the focus
                  onAddBlock(target.at);
                }}
              >
                {t("menu.add_block")}
              </ContextMenu.Item>
              <ContextMenu.Item className={ITEM} disabled={isEmpty} onSelect={onFit}>
                {t("menu.fit")}
              </ContextMenu.Item>
              <ContextMenu.Item className={ITEM} disabled={isEmpty} onSelect={onAutoLayout}>
                {t("canvas.tidy")}
              </ContextMenu.Item>
            </>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
