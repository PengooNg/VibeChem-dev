// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/ElementActions.tsx — uniform Copy (2× high-DPI PNG or TSV) and
// Pop-out / Dock-back toolbar for every image, figure, plot, table, and numbers viewer.
import { ArrowDownLeft, Check, Copy, ExternalLink, X } from "lucide-react";
import { createContext, type RefObject, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { PopoutKind } from "@/api/client";
import { isPopoutWindow, popOut, requestDockBack } from "@/panel/popoutLink";
import { cn } from "@/ui/utils";

import { copyText } from "./format";

/** Feedback duration for the Copy button (ms). */
export const COPIED_MS = 1500;
/** High-DPI export scale factor for PNG clipboard captures. */
const EXPORT_SCALE = 2;

export interface PopoutElementTarget {
  kind: PopoutKind;
  nodeId?: string | undefined;
}

/** Identifies which pop-out window kind hosts viewers rendered in the current subtree. */
// eslint-disable-next-line react-refresh/only-export-components -- context paired with ElementActions
export const PopoutElementContext = createContext<PopoutElementTarget | null>(null);

function resolveCssVars(raw: string, rootStyle: CSSStyleDeclaration): string {
  return raw.replace(
    /var\((--[^,)\s]+)(?:,\s*([^)]+))?\)/g,
    (_match, name: string, fallback?: string) => {
      const resolved = rootStyle.getPropertyValue(name).trim();
      return resolved !== "" ? resolved : (fallback?.trim() ?? "#000000");
    },
  );
}

function surfaceBackground(rootStyle: CSSStyleDeclaration): string {
  const token = rootStyle.getPropertyValue("--surface").trim();
  return token !== "" ? token : "#ffffff";
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve(img);
    };
    img.onerror = (err) => {
      reject(err instanceof Error ? err : new Error("image load failed"));
    };
    img.src = src;
  });
}

function serializeSvg(
  svg: SVGSVGElement,
  width: number,
  height: number,
  rootStyle: CSSStyleDeclaration,
): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  if (!clone.hasAttribute("viewBox")) {
    clone.setAttribute("viewBox", `0 0 ${String(width)} ${String(height)}`);
  }
  const attrs = ["stroke", "fill", "color", "stop-color", "style"] as const;
  for (const node of [clone, ...clone.querySelectorAll("*")]) {
    for (const attr of attrs) {
      const value = node.getAttribute(attr);
      if (value !== null && value.includes("var(")) {
        node.setAttribute(attr, resolveCssVars(value, rootStyle));
      }
    }
  }
  return new XMLSerializer().serializeToString(clone);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header = "data:image/png;base64", base64 = ""] = dataUrl.split(",");
  const mime = /data:([^;]+)/.exec(header)?.[1] ?? "image/png";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * Render the chart, figure, canvas, SVG, or image inside `root` onto a 2× high-DPI offscreen
 * canvas filled with the active theme's solid `--surface` background.
 */
// eslint-disable-next-line react-refresh/only-export-components -- capture helper paired with ElementActions
export async function captureElementPng(root: HTMLElement): Promise<string | null> {
  const rootStyle = getComputedStyle(document.documentElement);
  const bg = surfaceBackground(rootStyle);
  const rootRect = root.getBoundingClientRect();

  const canvases = [...root.querySelectorAll("canvas")].filter((c) => c.width > 0 && c.height > 0);
  if (canvases.length > 0) {
    const first = canvases[0] as HTMLCanvasElement;
    const w = Math.max(1, Math.round(rootRect.width || first.clientWidth || first.width));
    const h = Math.max(1, Math.round(rootRect.height || first.clientHeight || first.height));
    const out = document.createElement("canvas");
    out.width = w * EXPORT_SCALE;
    out.height = h * EXPORT_SCALE;
    const ctx = out.getContext("2d");
    if (ctx === null) return null;
    ctx.scale(EXPORT_SCALE, EXPORT_SCALE);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    for (const canvas of canvases) {
      const rect = canvas.getBoundingClientRect();
      const dx = rootRect.width > 0 ? rect.left - rootRect.left : 0;
      const dy = rootRect.height > 0 ? rect.top - rootRect.top : 0;
      const dw = rect.width > 0 ? rect.width : w;
      const dh = rect.height > 0 ? rect.height : h;
      ctx.drawImage(canvas, dx, dy, dw, dh);
    }
    return out.toDataURL("image/png");
  }

  const svg =
    root instanceof SVGSVGElement
      ? root
      : (root.querySelector("svg[role='img']") ?? root.querySelector("svg"));
  if (svg instanceof SVGSVGElement) {
    const rect = svg.getBoundingClientRect();
    const viewBox = svg.viewBox?.baseVal;
    const w = Math.max(1, Math.round(rect.width || viewBox?.width || 600));
    const h = Math.max(1, Math.round(rect.height || viewBox?.height || 300));
    const xml = serializeSvg(svg, w, h, rootStyle);
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
    const out = document.createElement("canvas");
    out.width = w * EXPORT_SCALE;
    out.height = h * EXPORT_SCALE;
    const ctx = out.getContext("2d");
    if (ctx === null) return null;
    ctx.scale(EXPORT_SCALE, EXPORT_SCALE);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    try {
      const img = await loadImage(svgUrl);
      ctx.drawImage(img, 0, 0, w, h);
    } catch {
      return null;
    }
    return out.toDataURL("image/png");
  }

  const img = root instanceof HTMLImageElement ? root : root.querySelector("img");
  if (img instanceof HTMLImageElement && (img.naturalWidth > 0 || img.width > 0)) {
    const w = Math.max(1, Math.round(img.naturalWidth || img.width));
    const h = Math.max(1, Math.round(img.naturalHeight || img.height));
    const out = document.createElement("canvas");
    out.width = w * EXPORT_SCALE;
    out.height = h * EXPORT_SCALE;
    const ctx = out.getContext("2d");
    if (ctx === null) return null;
    ctx.scale(EXPORT_SCALE, EXPORT_SCALE);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return out.toDataURL("image/png");
  }

  return null;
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
  /** Render the label text next to the Copy icon (e.g. table toolbar). */
  showCopyText?: boolean | undefined;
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
  showCopyText = false,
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
            showCopyText
              ? undefined
              : status === "done"
                ? copiedText
                : status === "failed"
                  ? failedText
                  : resolvedCopyLabel
          }
          title={
            status === "done" ? copiedText : status === "failed" ? failedText : resolvedCopyHint
          }
          onClick={() => {
            void handleCopy();
          }}
          className={cn(
            ACTION_BTN,
            showCopyText && "border-border bg-surface border px-2 text-foreground",
            status === "done" && "text-foreground",
          )}
        >
          {status === "done" ? (
            <Check aria-hidden size={14} />
          ) : status === "failed" ? (
            <X aria-hidden size={14} />
          ) : (
            <Copy aria-hidden size={14} />
          )}
          {showCopyText && (
            <span aria-live="polite">
              {status === "done"
                ? copiedText
                : status === "failed"
                  ? failedText
                  : resolvedCopyLabel}
            </span>
          )}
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
