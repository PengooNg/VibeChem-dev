// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/CanvasMenu.tsx — right-click menus of the canvas (UI_GUIDE.md §8).
//
// On a block of the drawn pipeline: Run to here, when it runs by itself, Rename, Block settings,
// Change data source (a Dataset block), Duplicate, Documentation, Delete. On the frame of an
// executable group: Run, Fold, its kind, Group settings, Duplicate, Ungroup. On a wire: Edit links,
// Disconnect. On the empty canvas: Add block…, Fit, Tidy up. Elsewhere (minimap, controls) no menu
// opens.
// Non-modal (§0 C11), on the menu layer (§0 C10).
import * as ContextMenu from "@radix-ui/react-context-menu";
import type { XYPosition } from "@xyflow/react";
import { Check } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { type CommandContext, type CommandId, dispatchCommand } from "@/state/commands";
import { type ExecGroup, usePipeline } from "@/state/pipeline";

import { EXEC_KINDS } from "./selectionActions";

type Target =
  | { kind: "block"; id: string }
  | { kind: "group"; id: string }
  | { kind: "wire"; id: string }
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

type GroupKind = ExecGroup["kind"];
/** What the menu of a group shows and does; what is left out cannot be done now. */
export interface GroupMenu {
  kind: GroupKind;
  folded: boolean;
  /** The kinds its blocks may stand in. */
  kinds: readonly GroupKind[];
  onRun?: () => void;
  onFold: () => void;
  onKind: (kind: GroupKind) => void;
  onSettings?: () => void;
  onDuplicate: () => void;
  /** Take the frame away; its blocks stay. */
  onUngroup: () => void;
}

interface CanvasMenuProps {
  children: ReactNode;
  /** Whether a node id belongs to the drawn (editable) pipeline. */
  isDrawn: (id: string) => boolean;
  /** The menu of an executable group; `null` for any other node id. */
  groupMenu: (id: string) => GroupMenu | null;
  /** Change or take away the wire with this id. */
  onEditLinks: (edgeId: string) => void;
  onDisconnect: (edgeId: string) => void;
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
  "flex min-h-8 cursor-pointer items-center rounded-sm px-2 text-xs break-words data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45 data-[highlighted]:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

export function CanvasMenu({
  children,
  isDrawn,
  groupMenu,
  onEditLinks,
  onDisconnect,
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
  // it, else to the canvas pane — never `body`. Exceptions: what "Add block…", "Rename block",
  // "Change data source…" and "Edit links…" open takes the focus itself.
  const opener = useRef<HTMLElement | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const focusMoves = useRef(false);
  const autoRun = target?.kind === "block" ? autoRunFor(target.id) : undefined;
  const group = target?.kind === "group" ? groupMenu(target.id) : null;
  const label = {
    block: t("menu.block"),
    group: t("menu.group", { defaultValue: "Group actions" }),
    wire: t("menu.wire", { defaultValue: "Connection actions" }),
    canvas: t("menu.canvas"),
  }[target?.kind ?? "canvas"];
  const separator = <ContextMenu.Separator className="bg-border my-1 h-px" />;
  /** Run a canvas command; when it cannot run now, the target's own action does it. */
  const runCommand = (id: CommandId, fallback: () => void, context?: CommandContext): void => {
    if (!dispatchCommand(id, context)) fallback();
  };
  /**
   * Commands act on the canvas selection. Use the canonical command when the right-clicked block is
   * part of it; otherwise the callback does the same for that block alone.
   */
  const runForBlock = (id: string, command: CommandId, fallback: () => void): void => {
    const selected = usePipeline.getState().nodes.find((node) => node.id === id)?.selected === true;
    if (!selected || !dispatchCommand(command)) fallback();
  };
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>
        <div
          ref={pane}
          tabIndex={-1}
          className="h-full outline-none"
          onContextMenu={(event) => {
            const active = document.activeElement;
            opener.current =
              active instanceof HTMLElement && active !== document.body ? active : null;
            const el = event.target instanceof Element ? event.target : null;
            const id = el?.closest(".react-flow__node")?.getAttribute("data-id") ?? null;
            const wire = el?.closest(".react-flow__edge")?.getAttribute("data-id") ?? null;
            if (id !== null && isDrawn(id)) setTarget({ kind: "block", id });
            else if (id !== null && groupMenu(id) !== null) setTarget({ kind: "group", id });
            else if (wire !== null) setTarget({ kind: "wire", id: wire });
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
          aria-label={label}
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
                <ContextMenu.Label className="text-muted-foreground px-2 pt-1 pb-0.5 text-xs">
                  {t("app_menu.auto_run")}
                </ContextMenu.Label>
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
                  runForBlock(target.id, "block.rename", () => {
                    onRename(target.id);
                  });
                }}
              >
                {t("app_menu.rename_block")}
              </ContextMenu.Item>
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  runForBlock(target.id, "block.open_settings", () => {
                    onSettings(target.id);
                  });
                }}
              >
                {t("app_menu.block_settings")}
              </ContextMenu.Item>
              {onChangeSource !== undefined && hasSource?.(target.id) === true && (
                <ContextMenu.Item
                  className={ITEM}
                  onSelect={() => {
                    focusMoves.current = true;
                    runForBlock(target.id, "block.change_source", () => {
                      onChangeSource(target.id);
                    });
                  }}
                >
                  {t("app_menu.change_source")}
                </ContextMenu.Item>
              )}
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  runForBlock(target.id, "edit.duplicate", () => {
                    onDuplicate(target.id);
                  });
                }}
              >
                {t("menu.duplicate")}
              </ContextMenu.Item>
              {onLearn !== undefined && (
                <ContextMenu.Item
                  className={ITEM}
                  onSelect={() => {
                    runForBlock(target.id, "block.docs", () => {
                      onLearn(target.id);
                    });
                  }}
                >
                  {t("app_menu.block_docs")}
                </ContextMenu.Item>
              )}
              <ContextMenu.Separator className="bg-border my-1 h-px" />
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  runForBlock(target.id, "edit.delete", () => {
                    onDelete(target.id);
                  });
                }}
              >
                {t("menu.delete")}
              </ContextMenu.Item>
            </>
          )}
          {group !== null && (
            <>
              <ContextMenu.Item
                className={ITEM}
                disabled={group.onRun === undefined}
                onSelect={group.onRun}
              >
                {t("menu.run_group", { defaultValue: "Run group" })}
              </ContextMenu.Item>
              <ContextMenu.Item className={ITEM} onSelect={group.onFold}>
                {group.folded
                  ? t("menu.unfold_group", { defaultValue: "Unfold" })
                  : t("menu.fold_group", { defaultValue: "Fold" })}
              </ContextMenu.Item>
              {separator}
              <ContextMenu.RadioGroup
                aria-label={t("menu.group_kind", { defaultValue: "Kind of group" })}
                value={group.kind}
              >
                {EXEC_KINDS.map((kind) => (
                  <ContextMenu.RadioItem
                    key={kind}
                    value={kind}
                    title={t(`library.group_tip.${kind}`)}
                    disabled={!group.kinds.includes(kind)}
                    className={`${ITEM} gap-2`}
                    onSelect={() => {
                      group.onKind(kind);
                    }}
                  >
                    <span className="min-w-0 flex-1">{t(`canvas.exec_group.${kind}`)}</span>
                    <ContextMenu.ItemIndicator>
                      <Check aria-hidden size={14} />
                    </ContextMenu.ItemIndicator>
                  </ContextMenu.RadioItem>
                ))}
              </ContextMenu.RadioGroup>
              {separator}
              <ContextMenu.Item
                className={ITEM}
                disabled={group.onSettings === undefined}
                onSelect={group.onSettings}
              >
                {t("panel.group_title", { defaultValue: "Group settings" })}
              </ContextMenu.Item>
              <ContextMenu.Item className={ITEM} onSelect={group.onDuplicate}>
                {t("menu.duplicate_group", { defaultValue: "Duplicate group" })}
              </ContextMenu.Item>
              <ContextMenu.Item className={ITEM} onSelect={group.onUngroup}>
                {t("menu.ungroup", { defaultValue: "Ungroup" })}
              </ContextMenu.Item>
            </>
          )}
          {target?.kind === "wire" && (
            <>
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  focusMoves.current = true;
                  onEditLinks(target.id);
                }}
              >
                {t("menu.edit_links", { defaultValue: "Edit links…" })}
              </ContextMenu.Item>
              <ContextMenu.Item
                className={ITEM}
                onSelect={() => {
                  onDisconnect(target.id);
                }}
              >
                {t("menu.disconnect", { defaultValue: "Disconnect" })}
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
              <ContextMenu.Item
                className={ITEM}
                disabled={isEmpty}
                onSelect={() => {
                  runCommand("view.fit", onFit);
                }}
              >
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
