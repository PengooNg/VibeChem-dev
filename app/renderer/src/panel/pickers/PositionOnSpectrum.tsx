// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/PositionOnSpectrum.tsx — one position on the spectral axis: a click or
// drag on the average spectrum, or a number.
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { FOCUS } from "@/panel/FieldRow";
import { NumberField } from "@/panel/NumberControls";
import { roundOnAxis } from "@/panel/paramUi";
import type { SpectrumGuide } from "@/panel/spectraPath";
import { SliderThumb } from "@/ui/Slider";
import { useGlide } from "@/ui/useGlide";
import { cn } from "@/ui/utils";

import { axisView, nearestPoint } from "./axisView";
import { SpectrumStrip } from "./spectrumStrip";

export interface PositionOnSpectrumProps {
  id: string;
  labelId: string;
  value: number;
  spectrum: SpectrumGuide | null;
  hasError?: boolean;
  onPreview: (value: number) => void;
  onCommit: (value: number) => void;
}

export function PositionOnSpectrum({
  id,
  labelId,
  value,
  spectrum,
  hasError = false,
  onPreview,
  onCommit,
}: PositionOnSpectrumProps) {
  const { t } = useTranslation();
  const strip = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const [held, setHeld] = useState(false);
  const view = axisView(spectrum);
  const shown = dragged ?? value;
  const thumb = useRef<HTMLSpanElement>(null);
  /** A drag or a key moves the line now; a press or a typed number lets it glide. */
  const direct = useRef(false);
  const at = (view?.percent(shown) ?? 0) / 100;
  useGlide(strip, "--at", at, direct, thumb);
  const outside = view !== null && view.clamp(shown) !== shown;

  const move = (target: number) => {
    if (view === null || spectrum === null) return;
    const next = roundOnAxis(nearestPoint(spectrum, view.clamp(target)), view.span);
    setDragged(next);
    onPreview(next);
  };
  const follow = (event: ReactPointerEvent) => {
    const box = strip.current?.getBoundingClientRect();
    if (view !== null && box !== undefined && box.width > 0) move(view.at(event.clientX, box));
  };
  const release = () => {
    direct.current = false;
    setHeld(false);
    if (dragged === null) return;
    setDragged(null);
    onCommit(dragged);
  };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (view === null) return;
    const steps: Readonly<Record<string, number>> = {
      ArrowRight: 1,
      ArrowUp: 1,
      ArrowLeft: -1,
      ArrowDown: -1,
      PageUp: 10,
      PageDown: -10,
    };
    const by = steps[event.key];
    if (by === undefined && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    direct.current = true;
    const toRight = view.inverted ? -1 : 1;
    const left = view.inverted ? view.to : view.from;
    if (by === undefined) move(event.key === "Home" ? left : view.from + view.to - left);
    else move(view.clamp(shown) + (by * toRight * view.span) / 200);
  };

  return (
    <div className="flex flex-col gap-2">
      {view !== null && spectrum !== null && (
        <SpectrumStrip
          view={view}
          spectrum={spectrum}
          stripRef={strip}
          className="cursor-crosshair"
          style={{ "--at": at } as CSSProperties}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            direct.current = false;
            setHeld(true);
            follow(event);
          }}
          onPointerMove={(event) => {
            if (!held) return;
            direct.current = true;
            follow(event);
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
        >
          <div
            role="slider"
            tabIndex={0}
            aria-labelledby={labelId}
            aria-valuemin={view.from}
            aria-valuemax={view.to}
            aria-valuenow={view.clamp(shown)}
            aria-valuetext={view.text(view.clamp(shown))}
            onKeyDown={onKeyDown}
            onKeyUp={release}
            onBlur={release}
            data-dragging={held ? "" : undefined}
            style={{ left: "calc(var(--at) * 100%)" }}
            className={cn(
              "group/thumb absolute inset-y-0 flex w-8 -translate-x-1/2 cursor-ew-resize items-center justify-center rounded-sm",
              outside && "*:opacity-30",
              FOCUS,
            )}
          >
            <span aria-hidden className="bg-primary absolute inset-y-0 w-0.5" />
            <SliderThumb ref={thumb} className="relative" />
          </div>
        </SpectrumStrip>
      )}
      <NumberField
        id={id}
        aria-labelledby={labelId}
        value={shown}
        hasError={hasError}
        unit={view?.unit}
        className="w-[14ch]"
        onCommit={(next) => {
          if (next !== null) onCommit(next);
        }}
      />
      {outside && (
        <p role="status" className="text-state-warning text-xs">
          {t("panel.pick.outside", { from: view.text(view.from), to: view.text(view.to) })}
        </p>
      )}
    </div>
  );
}
