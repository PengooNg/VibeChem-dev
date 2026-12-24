// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/RenameBlockDialog.tsx — Block → Rename block (plan_phase7.md §2.1): the
// block's own name (`label`, DATA_MODEL.md §2.6), as one undo entry. A blank name brings the block's
// usual name back. It never changes what a run computes.
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";

import { useBlocks } from "@/library/useBlocks";
import { usePipeline } from "@/state/pipeline";
import { Button } from "@/ui/Button";

import { renameBlock, useRenameBlock } from "./renameBlock";

/** Longest name the field takes; a longer one does not fit on a card or a tooltip. */
const NAME_MAX = 80;

export function RenameBlockDialog() {
  const { t } = useTranslation();
  const blocks = useBlocks().data;
  const id = useRenameBlock((s) => s.id);
  const node = usePipeline((s) => s.nodes.find((n) => n.id === id));
  if (id === null || node === undefined) return null;
  const close = () => {
    useRenameBlock.setState({ id: null });
  };
  const titleKey = blocks?.find((b) => b.block_id === node.data.blockId)?.title_key;
  const usual = t(titleKey ?? node.data.blockId);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-(--z-modal) grid place-items-center bg-black/40 p-4">
          <Dialog.Content
            aria-modal="true"
            aria-describedby={undefined}
            // Keys typed here are never the canvas's (Delete, Enter).
            onKeyDown={(event) => {
              event.stopPropagation();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)?.focus();
            }}
            className="bg-surface text-foreground shadow-float flex w-full max-w-md flex-col gap-3 rounded-lg border p-5 outline-none"
          >
            <Dialog.Title className="text-sm font-semibold">
              {t("app_menu.rename_block")}
            </Dialog.Title>
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const name = String(new FormData(event.currentTarget).get("name"));
                renameBlock(id, name === usual ? "" : name);
                close();
              }}
            >
              <input
                name="name"
                autoFocus
                autoComplete="off"
                maxLength={NAME_MAX}
                aria-label={t("app_menu.rename_block")}
                defaultValue={node.data.label ?? usual}
                onFocus={(event) => {
                  event.target.select();
                }}
                onKeyDown={(event) => {
                  // JA: Enter confirms the composition, not the form.
                  if (event.nativeEvent.isComposing && event.key === "Enter")
                    event.preventDefault();
                }}
                className="bg-background focus-visible:outline-focus h-8 min-w-0 rounded-md border px-2 text-[13px] outline-none focus-visible:outline-2"
              />
              <div className="flex justify-end gap-2">
                <Button type="button" onClick={close}>
                  {t("tabs.confirm.cancel")}
                </Button>
                <Button type="submit" variant="primary">
                  {t("tabs.rename")}
                </Button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
