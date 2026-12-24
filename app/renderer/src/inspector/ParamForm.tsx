// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ParamForm.tsx — auto-generated parameter form for any BlockDetail
// (DATA_MODEL.md §5; ADR-005): main parameters, collapsible "Advanced" section, `visible_if`,
// and focus-first-field support for double-clicking a block.
import { ChevronDown, ChevronRight, Pin, PinOff } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ParamField } from "./ParamField";
import {
  type BlockDetail,
  type Issue,
  issuesForField,
  isVisible,
  type ParamSpec,
  type ParamValues,
  resolvedValues,
} from "./schema";

export interface ParamFormProps {
  nodeId: string;
  detail: BlockDetail;
  storedParams: ParamValues | undefined;
  issues: readonly Issue[];
  onChange: (paramId: string, value: unknown) => void;
  onReset: (paramId: string) => void;
  /** Monotonic counter incremented when the user double-clicks a block to focus its first field. */
  focusSignal?: number;
  /** The block is in a group: parameters can be promoted to the group (T4.13b). */
  promote?: { isPromoted: (paramId: string) => boolean; toggle: (paramId: string) => void };
}

/**
 * The last double-click a form answered. Kept outside the component: the form also appears after
 * the double-click (the Docs tab was open, or the block's detail was loading) and must still answer.
 */
let answeredFocus = 0;

export function ParamForm({
  nodeId,
  detail,
  storedParams,
  issues,
  onChange,
  onReset,
  focusSignal = 0,
  promote,
}: ParamFormProps) {
  const { t } = useTranslation();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const firstInputRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    // Only a new double-click takes the focus; picking another block never does (F-10).
    if (focusSignal === answeredFocus) return;
    answeredFocus = focusSignal;
    if (focusSignal > 0) firstInputRef.current?.focus();
  }, [focusSignal]);

  const values = resolvedValues(detail.params, storedParams);
  const visible = detail.params.filter((p) => isVisible(p, values, detail.params));
  // The essential settings (§5.1) come first and are never behind "Advanced".
  const basic = [
    ...visible.filter((p) => p.essential === true),
    ...visible.filter((p) => p.essential !== true && !p.advanced),
  ];
  const advanced = visible.filter((p) => p.essential !== true && p.advanced);

  if (detail.params.length === 0) {
    return <p className="text-muted-foreground text-xs">{t("inspector.no_params")}</p>;
  }

  const renderList = (list: readonly ParamSpec[], assignFirst: boolean) =>
    list.map((param, index) => {
      const { errors, warnings } = issuesForField(issues, nodeId, param.param_id);
      const field = (
        <ParamField
          key={`${nodeId}:${param.param_id}`}
          param={param}
          value={values[param.param_id]}
          allValues={values}
          engineErrors={errors}
          engineWarnings={warnings}
          onChange={(next) => {
            onChange(param.param_id, next);
          }}
          onReset={() => {
            onReset(param.param_id);
          }}
          firstInputRef={
            assignFirst && index === 0
              ? (firstInputRef as RefObject<HTMLElement | null>)
              : undefined
          }
        />
      );
      if (promote === undefined) return field;
      const on = promote.isPromoted(param.param_id);
      const label = t(on ? "inspector.unpin_param" : "inspector.pin_param", {
        name: t(param.label_key, { defaultValue: param.param_id }),
      });
      const Icon = on ? PinOff : Pin;
      return (
        <div key={`${nodeId}:${param.param_id}`} className="flex items-start gap-1">
          <div className="min-w-0 flex-1">{field}</div>
          <button
            type="button"
            aria-label={label}
            aria-pressed={on}
            title={label}
            onClick={() => {
              promote.toggle(param.param_id);
            }}
            className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus inline-flex size-8 shrink-0 cursor-default items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <Icon aria-hidden size={14} />
          </button>
        </div>
      );
    });

  return (
    <div className="flex flex-col gap-3">
      {renderList(basic, true)}
      {advanced.length > 0 && (
        <div className="border-t pt-2">
          <button
            type="button"
            aria-expanded={advancedOpen}
            onClick={() => {
              setAdvancedOpen((open) => !open);
            }}
            className="text-muted-foreground hover:text-foreground focus-visible:outline-focus flex h-8 w-full cursor-default items-center gap-1 rounded-md text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {advancedOpen ? (
              <ChevronDown aria-hidden size={14} />
            ) : (
              <ChevronRight aria-hidden size={14} />
            )}
            {t("inspector.advanced")}
          </button>
          {advancedOpen && (
            <div className="mt-2 flex flex-col gap-3">
              {renderList(advanced, basic.length === 0)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
