// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/PreviewView.tsx — draws one live preview (DATA_MODEL.md §2.8) with the shared
// result viewers; only the train/test bar is the panel's own.
import { Shuffle } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Schemas } from "@/api/client";
import { Button } from "@/ui/Button";
import { ElementActions } from "@/viewers/ElementActions";
import { toTsv } from "@/viewers/format";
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
  const getTsv = () =>
    toTsv(
      [
        { id: "split", label: t("panel.preview.split", { defaultValue: "Split" }) },
        { id: "samples", label: t("panel.preview.samples_col", { defaultValue: "Samples" }) },
        { id: "percent", label: "%" },
      ],
      parts.map((p) => [p.name, p.n, Math.round((p.n / total) * 100)]),
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-end">
        <ElementActions
          getTsv={getTsv}
          copyLabel={t("viewers.numbers.copy", { defaultValue: "Copy numbers" })}
          title={t("panel.preview.title", { defaultValue: "Preview" })}
        />
      </div>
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
  /** Which samples are drawn when there are too many; it stays while the settings change. */
  const [shuffleSeed, setShuffleSeed] = useState(0);
  const { payloads, lines } = useMemo(
    () => previewPayloads(preview, sameSamples, shuffleSeed, t),
    [preview, sameSamples, shuffleSeed, t],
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
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="text-muted-foreground text-xs italic">
            {t("panel.preview.showing", {
              shown: lines.shown,
              total: lines.total,
              defaultValue: "Showing {{shown, number}} of {{total, number}} samples for speed",
            })}
          </p>
          <Button
            title={t("panel.preview.shuffle_hint", { defaultValue: "Draw other samples" })}
            disabled={!lines.more}
            onClick={() => {
              setShuffleSeed(shuffleSeed + 1);
            }}
            // 28 px drawn, 32 px to hit (C1).
            className="relative h-7 gap-1 px-2 text-xs after:absolute after:inset-x-0 after:-inset-y-0.5"
          >
            <Shuffle aria-hidden size={14} />
            {t("panel.preview.shuffle", { defaultValue: "Shuffle" })}
          </Button>
        </div>
      )}
    </div>
  );
}
