// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/PreviewView.tsx — draws one live preview (DATA_MODEL.md §2.8) with the shared
// result viewers; only the train/test bar is the panel's own.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Schemas } from "@/api/client";
import { ResultViewer } from "@/viewers/ResultViewer";

import { previewPayloads } from "./previewPayloads";
import type { LivePreviewResponse } from "./useLivePreview";

function SplitBar({ counts }: { counts: Schemas["SplitPreview"] }) {
  const { t } = useTranslation();
  const parts = [
    {
      id: "train",
      n: counts.n_train,
      name: t("panel.preview.train", { defaultValue: "Training" }),
      colour: "var(--primary)",
    },
    {
      id: "test",
      n: counts.n_test,
      name: t("panel.preview.test", { defaultValue: "Test" }),
      colour: "var(--block-split)",
    },
  ];
  const total = Math.max(1, counts.n_train + counts.n_test);
  return (
    <div className="flex flex-col gap-3">
      <div aria-hidden className="flex h-8 gap-px overflow-hidden rounded-md">
        {parts.map((p) => (
          <div key={p.id} data-part={p.id} style={{ flexGrow: p.n, background: p.colour }} />
        ))}
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 text-sm">
        {parts.map((p) => (
          <div key={p.id} className="contents">
            <span aria-hidden className="size-3 rounded-sm" style={{ background: p.colour }} />
            <dt>{p.name}</dt>
            <dd className="text-right font-mono tabular-nums">
              {t("panel.preview.samples", { n: p.n, defaultValue: "{{n, number}} samples" })}
            </dd>
            <dd className="text-muted-foreground text-right font-mono tabular-nums">
              {t("panel.preview.percent", {
                n: Math.round((p.n / total) * 100),
                defaultValue: "{{n, number}} %",
              })}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function PreviewView({
  preview,
  sameSamples = true,
}: {
  preview: LivePreviewResponse;
  /** Spectrum n after the block is spectrum n before it. */
  sameSamples?: boolean;
}) {
  const { t } = useTranslation();
  const { payloads, lines } = useMemo(
    () => previewPayloads(preview, sameSamples, t),
    [preview, sameSamples, t],
  );
  const counts = preview.kind === "split" ? preview.split_counts : null;
  if (payloads.length === 0 && counts == null) {
    return (
      <p className="text-muted-foreground text-xs">
        {t("panel.preview.empty", { defaultValue: "There is nothing to show for these settings." })}
      </p>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {counts != null && <SplitBar counts={counts} />}
      <ResultViewer payload={payloads} />
      {lines !== null && (
        <p className="text-muted-foreground text-xs">
          {t("panel.preview.lines", {
            ...lines,
            defaultValue: "{{shown, number}} of {{total, number}} spectra drawn",
          })}
        </p>
      )}
    </div>
  );
}
