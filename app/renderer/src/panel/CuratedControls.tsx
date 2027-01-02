// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/CuratedControls.tsx — the Block panel's own parameter controls, picked by
// the `control` hint of DATA_MODEL.md §5.1 (plan_phase7.md §8, Stage 6.3).
//
// A control that moves (slider, range edge) calls `onPreview` for every value on the way and
// `onCommit` once at the end, also when it ends where it began. The others only commit.
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { fieldErrorText, fieldIssueText } from "@/api/errorText";
import { ChoiceSelect } from "@/inspector/ParamField";
import { type Issue, type ParamValues, sameValue, validateParam } from "@/inspector/schema";

import { FieldRow } from "./FieldRow";
import { NumberRow, SegmentedControl, type SegmentedControlProps } from "./NumberControls";
import { controlOf, optionText, type UiParam } from "./paramUi";
import { SettingPicker } from "./pickers/SettingPicker";
import { pickerOf } from "./pickers/settingKinds";
import type { SpectrumGuide } from "./spectraPath";
import { factsOfSpectrum } from "./useInputFacts";

export interface CuratedFieldProps {
  /** The block the setting belongs to. */
  nodeId: string | null;
  param: UiParam;
  value: unknown;
  allValues: ParamValues;
  engineErrors: readonly Issue[];
  engineWarnings: readonly Issue[];
  /** The spectrum positions are picked on, instead of the average one of the input. */
  spectrum: SpectrumGuide | null;
  onPreview: (value: unknown) => void;
  onCommit: (value: unknown) => void;
  onReset: () => void;
}

/**
 * The most the segments take, px: 12 px semibold text, CJK twice as wide, and the padding and the
 * divider of each. Rather too much than too little: what does not fit would be cut off.
 */
const rowWidth = (texts: readonly string[]) =>
  texts.reduce(
    (sum, text) => sum + 28 + [...text].reduce((w, char) => w + (char > "\u2e80" ? 12.5 : 7.6), 0),
    4,
  );

/** Two to four choices: side by side where the panel has room for them on one line, else a dropdown. */
function ShortChoice(props: SegmentedControlProps) {
  const { t } = useTranslation();
  const { param, value, hasError = false, labelId, onCommit } = props;
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const row = box.current?.closest<HTMLElement>("[data-param-id]");
    if (row == null) return undefined;
    const measure = () => {
      setRoom(row.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => {
      observer.disconnect();
    };
  }, []);
  const tooWide =
    param.type === "enum" &&
    room > 0 &&
    rowWidth(param.choices.map((choice) => optionText(param, choice, t))) > room;
  return (
    <div ref={box} className="flex max-w-full min-w-0">
      {tooWide ? (
        <ChoiceSelect
          aria-labelledby={labelId}
          param={param}
          value={value}
          hasError={hasError}
          onChange={onCommit}
        />
      ) : (
        <SegmentedControl {...props} />
      )}
    </div>
  );
}

/** One curated parameter: its name, its control and what is wrong with it. */
export function CuratedField({
  nodeId,
  param,
  value,
  allValues,
  engineErrors,
  engineWarnings,
  spectrum,
  onPreview,
  onCommit,
  onReset,
}: CuratedFieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const labelId = `${id}-label`;

  const text = (issue: Issue): string => fieldIssueText(issue, param, t);
  const local = validateParam(param, value, allValues);
  const errors = [
    ...new Set([
      ...engineErrors.map(text),
      ...(local === null ? [] : [fieldErrorText(local, param, t)]),
    ]),
  ];
  const warnings = engineWarnings.map(text);

  const control = () => {
    const kind = controlOf(param);
    if (kind === "segmented" && (param.type === "enum" || param.type === "int")) {
      return (
        <ShortChoice
          labelId={labelId}
          value={value}
          hasError={errors.length > 0}
          onCommit={onCommit}
          param={param}
        />
      );
    }
    return (
      <SettingPicker
        id={id}
        labelId={labelId}
        param={param}
        value={value}
        allValues={allValues}
        spectrum={spectrum}
        hasError={errors.length > 0}
        onPreview={onPreview}
        onCommit={onCommit}
      />
    );
  };

  const isNumber = param.type === "float" || param.type === "int";
  if (isNumber && pickerOf(param) === null && controlOf(param) !== "segmented") {
    return (
      <NumberRow
        nodeId={nodeId}
        param={param}
        value={value}
        allValues={allValues}
        facts={spectrum === null ? undefined : factsOfSpectrum(spectrum)}
        errors={errors}
        warnings={warnings}
        onPreview={onPreview}
        onCommit={onCommit}
        onReset={onReset}
      />
    );
  }
  // A row of a few buttons stands on the line of the name; one too long for it wraps below.
  const segmented = controlOf(param) === "segmented";
  return (
    <FieldRow
      param={param}
      labelId={labelId}
      htmlFor={segmented ? undefined : id}
      isDefault={sameValue(value, param.default)}
      onReset={onReset}
      errors={errors}
      warnings={warnings}
      aside={segmented ? control() : undefined}
    >
      {segmented ? undefined : control()}
    </FieldRow>
  );
}
