// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/ElementActions.tsx — uniform Copy (a picture or TSV) and
// Pop-out / Dock-back toolbar for every image, figure, plot, table, and numbers viewer.
import { ArrowDownLeft, Check, Copy, ExternalLink, X } from "lucide-react";
import { createContext, type RefObject, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { PopoutKind } from "@/api/client";
import { isPopoutWindow, popOut, requestDockBack } from "@/panel/popoutLink";
import { cn } from "@/ui/utils";

import { captureElementPng } from "./capture";
import { copyText } from "./format";

/** Feedback duration for the Copy button (ms). */
export const COPIED_MS = 1500;

export interface PopoutElementTarget {
  kind: PopoutKind;
  nodeId?: string | undefined;
}

/** Identifies which pop-out window kind hosts viewers rendered in the current subtree. */
// eslint-disable-next-line react-refresh/only-export-components -- context paired with ElementActions
export const PopoutElementContext = createContext<PopoutElementTarget | null>(null);

function dataUrlToBlob(dataUrl: string): Blob {
  const [header = "data:image/png;base64", base64 = ""] = dataUrl.split(",");
  const mime = /data:([^;]+)/.exec(header)?.[1] ?? "image/png";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Copy a PNG data URL to the clipboard via Electron IPC with graceful Web Clipboard fallback. */
// eslint-disable-next-line react-refresh/only-export-components -- clipboard helper paired with ElementActions
export async function copyImageDataUrl(dataUrl: string): Promise<boolean> {
  if (window.vibechem?.writeClipboardImage !== undefined) {
    try {
      await window.vibechem.writeClipboardImage(dataUrl);
      return true;
    } catch {
      return false;
    }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard?.write !== undefined) {
    try {
      const ClipboardItemCtor = globalThis.ClipboardItem;
      if (ClipboardItemCtor === undefined) return false;
      const blob = dataUrlToBlob(dataUrl);
      await navigator.clipboard.write([new ClipboardItemCtor({ "image/png": blob })]);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export interface ElementActionsProps {
  /** Container holding the chart/figure/image to rasterize as 2× PNG. */
  targetRef?: RefObject<HTMLElement | null> | undefined;
  /** Returns clean TSV text for tables or key numbers. */
  getTsv?: (() => string) | undefined;
  /** Accessible label for the Copy button. */
  copyLabel?: string | undefined;
  /** Tooltip for the Copy button. */
  copyHint?: string | undefined;
  /** Stable key identifying this element for pop-out focus. */
  elementKey?: string | undefined;
  /** Optional title shown in the pop-out header when popped out from this element. */
  title?: string | undefined;
  /** Optional explicit pop-out callback override. */
  onPopOut?: (() => void) | undefined;
  /** Hide the pop-out / dock-back button. */
  hidePopOut?: boolean | undefined;
  className?: string | undefined;
}

const ACTION_BTN =
  "text-muted-foreground hover:text-foreground hover:bg-hover focus-visible:outline-focus inline-flex h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 text-xs font-medium transition-colors duration-(--dur-1) focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40";

export function ElementActions({
  targetRef,
  getTsv,
  copyLabel,
  copyHint,
  elementKey,
  title,
  onPopOut,
  hidePopOut = false,
  className,
}: ElementActionsProps) {
  const { t } = useTranslation();
  const context = useContext(PopoutElementContext);
  const [status, setStatus] = useState<"done" | "failed" | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const flash = (next: "done" | "failed") => {
    setStatus(next);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setStatus(null);
    }, COPIED_MS);
  };

  const hasCopy = getTsv !== undefined || targetRef !== undefined;
  const inPopout = isPopoutWindow();
  const canPopOut =
    !hidePopOut &&
    (inPopout ||
      onPopOut !== undefined ||
      (context !== null && window.vibechem?.openPopout !== undefined));

  if (!hasCopy && !canPopOut) return null;

  const isTsv = getTsv !== undefined;
  const resolvedCopyLabel =
    copyLabel ??
    (isTsv
      ? t("viewers.table.copy", { defaultValue: "Copy" })
      : t("viewers.actions.copy_image", { defaultValue: "Copy image" }));
  const resolvedCopyHint =
    copyHint ??
    (isTsv
      ? t("viewers.table.copy_hint", { defaultValue: "Copy these rows for a spreadsheet" })
      : t("viewers.actions.copy_image", { defaultValue: "Copy image" }));

  const copiedText = t("viewers.table.copied", { defaultValue: "Copied" });
  const failedText = t("viewers.table.copy_failed", { defaultValue: "Could not copy" });

  const handleCopy = async () => {
    if (getTsv !== undefined) {
      const ok = copyText(getTsv());
      flash(ok ? "done" : "failed");
      return;
    }
    const element = targetRef?.current ?? null;
    if (element === null) {
      flash("failed");
      return;
    }
    const dataUrl = await captureElementPng(element);
    if (dataUrl === null) {
      flash("failed");
      return;
    }
    const ok = await copyImageDataUrl(dataUrl);
    flash(ok ? "done" : "failed");
  };

  const handlePopOut = () => {
    if (inPopout) {
      requestDockBack();
      return;
    }
    if (onPopOut !== undefined) {
      onPopOut();
      return;
    }
    if (context !== null) {
      const focus =
        elementKey !== undefined
          ? { elementKey, ...(title === undefined ? {} : { title }) }
          : undefined;
      void popOut(context.kind, context.nodeId, focus);
    }
  };

  const popLabel = inPopout
    ? t("popout.dock_back", { defaultValue: "Dock back" })
    : t("viewers.actions.pop_out", { defaultValue: "Pop out" });
  const popTitle = inPopout
    ? t("popout.dock_back_hint", { defaultValue: "Return to the main window" })
    : t("viewers.actions.pop_out_hint", { defaultValue: "Open in a separate window" });

  return (
    <div className={cn("inline-flex shrink-0 items-center gap-0.5", className)}>
      {hasCopy && (
        <button
          type="button"
          aria-label={
            status === "done" ? copiedText : status === "failed" ? failedText : resolvedCopyLabel
          }
          title={
            status === "done" ? copiedText : status === "failed" ? failedText : resolvedCopyHint
          }
          onClick={() => {
            void handleCopy();
          }}
          className={cn(ACTION_BTN, status === "done" && "text-foreground")}
        >
          {status === "done" ? (
            <Check aria-hidden size={14} />
          ) : status === "failed" ? (
            <X aria-hidden size={14} />
          ) : (
            <Copy aria-hidden size={14} />
          )}
          <span className="sr-only" aria-live="polite">
            {status === "done" ? copiedText : status === "failed" ? failedText : ""}
          </span>
        </button>
      )}
      {canPopOut && (
        <button
          type="button"
          aria-label={popLabel}
          title={popTitle}
          onClick={handlePopOut}
          className={ACTION_BTN}
        >
          {inPopout ? (
            <ArrowDownLeft aria-hidden size={15} />
          ) : (
            <ExternalLink aria-hidden size={14} />
          )}
        </button>
      )}
    </div>
  );
}
