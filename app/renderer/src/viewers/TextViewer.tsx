// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/TextViewer.tsx — a finding in plain words; its tone is shown by icon and
// colour, never by colour alone (UI_GUIDE.md §0 C6).
import { CircleCheck, CircleX, Info, TriangleAlert, type LucideIcon } from "lucide-react";

import type { TextData } from "./types";

const TONE: Record<TextData["tone"], { icon: LucideIcon; className: string }> = {
  info: { icon: Info, className: "text-muted-foreground" },
  good: { icon: CircleCheck, className: "text-state-done" },
  warning: { icon: TriangleAlert, className: "text-state-warning" },
  error: { icon: CircleX, className: "text-state-error" },
};

export function TextViewer({ data }: { data: TextData }) {
  const { icon: Icon, className } = TONE[data.tone];
  return (
    <div
      data-tone={data.tone}
      className="bg-surface-2 flex items-start gap-2 rounded-md px-3 py-2 text-xs leading-relaxed"
    >
      <Icon aria-hidden size={16} className={`mt-0.5 shrink-0 ${className}`} />
      <div className="min-w-0 flex-1 break-words">
        <p className="text-foreground font-medium">{data.verdict}</p>
        {data.details?.map((line) => (
          <p key={line} className="text-muted-foreground mt-1">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
