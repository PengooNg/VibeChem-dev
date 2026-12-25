// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CanvasMenu.tsx — right-click menus of the canvas (UI_GUIDE.md §8).
//
// On a block of the drawn pipeline: Run to here, auto-run, Rename, Block settings, Change data
// source (a Dataset block), Duplicate, Documentation, Delete. On the empty canvas: Add block…, Fit,
// Tidy up. Elsewhere (edges, minimap, controls) no menu opens.
// Non-modal (§0 C11), on the menu layer (§0 C10).
import * as ContextMenu from "@radix-ui/react-context-menu";
import type { XYPosition } from "@xyflow/react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

type Target = { kind: "block"; id: string } | { kind: "canvas"; at: XYPosition };

interface CanvasMenuProps {
  children: ReactNode;
  /** Whether a node id belongs to the drawn (editable) pipeline. */
  isDrawn: (id: string) => boolean;
  /** Whether a drawn block is currently set to auto-run (for right-click toggle, T4.09b). */
  autoRunFor?: (id: string) => boolean;
  onToggleAutoRun?: (id: string) => void;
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
}

const ITEM =
  "flex min-h-8 cursor-default items-center rounded-sm px-2 text-[13px] break-words outline-none data-[highlighted]:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

export function CanvasMenu({
  children,
  isDrawn,
  autoRunFor,
  onToggleAutoRun,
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
}: CanvasMenuProps) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<Target | null>(null);
  // R127 (b): when the menu closes by a choice or Esc, focus goes back to the element that opened
  // it, else to the canvas pane — never `body`. Exceptions: what "Add block…", "Rename block" and
  // "Change data source…" open takes the focus itself.
  const opener = useRef<HTMLElement | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const focusMoves = useRef(false);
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
          aria-label={t(target?.kind === "block" ? "menu.block" : "menu.canvas")}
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
              {onToggleAutoRun !== undefined && autoRunFor !== undefined && (
                <>
                  <ContextMenu.Item
                    className={ITEM}
                    onSelect={() => {
                      onToggleAutoRun(target.id);
                    }}
                  >
                    {autoRunFor(target.id) ? t("menu.auto_run_wait") : t("menu.auto_run_enable")}
                  </ContextMenu.Item>
                  <ContextMenu.Separator className="bg-border my-1 h-px" />
                </>
              )}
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
              <ContextMenu.Item className={ITEM} onSelect={onFit}>
                {t("menu.fit")}
              </ContextMenu.Item>
              <ContextMenu.Item className={ITEM} onSelect={onAutoLayout}>
                {t("canvas.tidy")}
              </ContextMenu.Item>
            </>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
