// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/TemplateMenu.tsx — the `▾` attached to the tab bar's `+`: start a new
// pipeline from a template (TASKS.md T6.15, plan_phase7.md §2.3). The cards only show on a canvas
// with no block, so once a block exists this menu is the way to a template.
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { errorText } from "@/api/errorText";
import { newFromTemplate } from "@/state/tabs";
import { Button } from "@/ui/Button";

import { SkippedTemplates } from "./TemplateCards";
import { type TemplateEntry, templateTitle, useTemplates } from "./templates";

/** Steps drawn for each kind of template, as block class colours: data, preprocess, then … */
const FLOW = {
  exploration: ["--block-data", "--block-preprocess", "--block-explore"],
  regression: ["--block-data", "--block-preprocess", "--block-model", "--block-split"],
  classification: ["--block-data", "--block-preprocess", "--block-model", "--block-split"],
} as const;
/** The question each kind of template answers. */
const ANSWER = {
  exploration: "Do my samples form groups or outliers?",
  regression: "How well do spectra predict a measured value?",
  classification: "Can spectra tell my classes apart?",
} as const;
const STEP = 15;

/** A tiny pipeline: rounded nodes joined by wires. Of a user's template only its size is known. */
function MiniPipeline({ entry }: { entry: TemplateEntry }) {
  const steps =
    entry.task === null
      ? Array.from({ length: Math.min(4, Math.max(1, entry.n_nodes)) }, () => "--text-muted")
      : FLOW[entry.task];
  return (
    <svg aria-hidden width={56} height={16} viewBox="0 0 56 16" className="mt-0.5 shrink-0">
      <path d={`M5 8H${String(5 + (steps.length - 1) * STEP)}`} stroke="var(--node-border)" />
      {steps.map((color, i) => (
        <rect
          key={i}
          x={0.5 + i * STEP}
          y={3.5}
          width={10}
          height={9}
          rx={2.5}
          fill="var(--surface)"
          stroke={`var(${color})`}
          strokeWidth={1.5}
        />
      ))}
    </svg>
  );
}

function Item({ entry }: { entry: TemplateEntry }) {
  const { t } = useTranslation();
  const title = templateTitle(entry, t);
  return (
    <DropdownMenu.Item
      textValue={title}
      onSelect={() => void newFromTemplate(entry.template_id, title)}
      className="data-[highlighted]:bg-surface-2 focus-visible:outline-focus flex min-h-8 cursor-pointer items-start gap-3 rounded-sm px-2 py-1.5 text-[13px] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2"
    >
      <MiniPipeline entry={entry} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium break-words">{title}</span>
        <span className="text-muted-foreground text-xs break-words">
          {entry.task === null
            ? t("templates.nodes", { count: entry.n_nodes })
            : t(`templates.answer.${entry.task}`, { defaultValue: ANSWER[entry.task] })}
        </span>
      </span>
    </DropdownMenu.Item>
  );
}

/** The list; mounted only while open, so the templates are fetched fresh on each opening. */
function List() {
  const { t } = useTranslation();
  const { templates, warnings, error } = useTemplates();
  return (
    <>
      {error !== null && (
        <p role="alert" className="text-state-error px-2 py-1 text-xs">
          {errorText(error, t)}
        </p>
      )}
      {warnings.length > 0 && (
        <div className="p-1">
          <SkippedTemplates files={warnings} />
        </div>
      )}
      {templates?.map((entry) => (
        <Item key={entry.template_id} entry={entry} />
      ))}
    </>
  );
}

export function TemplateMenu() {
  const { t } = useTranslation();
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button
          aria-label={t("templates.new")}
          title={t("templates.new")}
          className="group w-8 justify-center rounded-l-none border-0 px-0 focus-visible:z-10"
        >
          <ChevronDown
            aria-hidden
            size={14}
            className="transition-transform duration-(--dur-2) ease-(--ease-out) group-data-[state=open]:rotate-180 motion-reduce:transition-none"
          />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          data-layer="float"
          className="menu-pop bg-surface text-foreground shadow-float z-(--z-popover) max-h-(--radix-dropdown-menu-content-available-height) w-96 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border p-1"
        >
          <List />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
