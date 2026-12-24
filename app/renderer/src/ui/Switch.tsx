// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from UIArc Switch (https://uiarc.dev, MIT licence).
// app/renderer/src/ui/Switch.tsx — the on/off toggle pill of the app (DC-14), on Radix Switch.
//
// The button is the 32 px hit area (C1); the pill inside it is what is drawn. Name it with a
// `<label>` around it or an `aria-label`.
import * as RadixSwitch from "@radix-ui/react-switch";
import { motion, useReducedMotion } from "motion/react";
import { type ComponentProps, useState } from "react";

import { INSTANT_TRANSITION, SPRING_PRESS } from "./motion";
import { cn } from "./utils";

/** Drawn sizes in px: the pill inside its 1 px border, the thumb, and the thumb while pressed. */
const TRACK = 34;
const THUMB = 14;
const PRESSED = 18;
const PAD = 2;

export interface SwitchProps extends Omit<
  ComponentProps<typeof RadixSwitch.Root>,
  "checked" | "defaultChecked" | "asChild" | "children"
> {
  checked: boolean;
}

export function Switch({ checked, className, disabled, ...rest }: SwitchProps) {
  const reduced = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  const width = pressed && disabled !== true ? PRESSED : THUMB;
  const release = () => {
    setPressed(false);
  };
  return (
    <span
      className="inline-flex shrink-0"
      onPointerDown={() => {
        setPressed(true);
      }}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
    >
      <RadixSwitch.Root
        checked={checked}
        disabled={disabled}
        className={cn(
          "group inline-flex h-8 min-w-9 cursor-pointer items-center justify-center rounded-full",
          "focus-visible:outline-focus focus-visible:outline-2 focus-visible:outline-offset-2",
          "disabled:cursor-not-allowed disabled:opacity-45 disabled:saturate-50",
          className,
        )}
        {...rest}
      >
        <span
          aria-hidden
          className="bg-surface-2 border-node-border group-data-[state=checked]:border-primary group-data-[state=checked]:bg-primary inline-flex h-5 w-9 items-center rounded-full border transition-colors duration-(--dur-1) ease-(--ease-out) motion-reduce:transition-none"
        >
          <RadixSwitch.Thumb asChild>
            <motion.span
              className="bg-muted-foreground data-[state=checked]:bg-primary-foreground block h-3.5 rounded-full"
              initial={false}
              animate={{ x: checked ? TRACK - PAD - width : PAD, width }}
              transition={reduced === true ? INSTANT_TRANSITION : SPRING_PRESS}
            />
          </RadixSwitch.Thumb>
        </span>
      </RadixSwitch.Root>
    </span>
  );
}
