// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/ui/SidebarToggle.tsx — Gemini-style sidebar toggle button: rounded-square panel
// icon at rest, smoothly swapping to a directional chevron-in-panel icon on hover or focus-visible.
import {
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "./utils";

const ICON_SWAP =
  "pointer-events-none absolute inset-0 flex items-center justify-center " +
  "transition-opacity duration-(--dur-1) ease-(--ease-out) " +
  "motion-reduce:transition-none in-data-[motion=reduced]:transition-none";

export interface SidebarToggleProps extends Omit<ComponentProps<"button">, "children"> {
  /** Whether the sidebar is currently open. */
  open: boolean;
  /** Which edge the sidebar sits on. Defaults to `"right"`. */
  side?: "left" | "right";
  /** Optional accessible label and tooltip override. */
  label?: string;
  /** Icon size in pixels. Defaults to `16`. */
  iconSize?: number;
}

export function SidebarToggle({
  open,
  side = "right",
  label,
  iconSize = 16,
  className,
  title,
  type = "button",
  "aria-label": ariaLabel,
  ...rest
}: SidebarToggleProps) {
  const { t } = useTranslation();
  const defaultLabel = open
    ? t("sidebar.close", { defaultValue: "Close sidebar" })
    : t("sidebar.open", { defaultValue: "Open sidebar" });
  const resolvedLabel = ariaLabel ?? label ?? defaultLabel;

  const RestIcon = side === "left" ? PanelLeft : PanelRight;
  const HoverIcon =
    side === "left"
      ? open
        ? PanelLeftClose
        : PanelLeftOpen
      : open
        ? PanelRightClose
        : PanelRightOpen;

  return (
    <button
      type={type}
      aria-expanded={open}
      aria-label={resolvedLabel}
      title={title ?? resolvedLabel}
      className={cn(
        "group text-muted-foreground hover:text-foreground hover:bg-hover relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md",
        "transition-[background-color,color,scale] duration-(--dur-1) ease-(--ease-out) active:scale-95",
        "motion-reduce:transition-none motion-reduce:active:scale-100 in-data-[motion=reduced]:transition-none in-data-[motion=reduced]:active:scale-100",
        "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2",
        "disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100",
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden
        data-icon="rest"
        className={cn(ICON_SWAP, "opacity-100 group-hover:opacity-0 group-focus-visible:opacity-0")}
      >
        <RestIcon size={iconSize} />
      </span>
      <span
        aria-hidden
        data-icon="hover"
        className={cn(
          ICON_SWAP,
          "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
        )}
      >
        <HoverIcon size={iconSize} />
      </span>
    </button>
  );
}
