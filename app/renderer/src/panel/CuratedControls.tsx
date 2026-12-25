// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/CuratedControls.tsx — the Block panel's own parameter controls, picked by
// the `control` hint of DATA_MODEL.md §5.1 (plan_phase7.md §8, Stage 6.3).
//
// A control that moves (slider, range edge) calls `onPreview` for every value on the way and
// `onCommit` once at the end, also when it ends where it began. The others only commit.
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { fieldErrorText, fieldIssueText } from "@/api/errorText";
import { type Issue, type ParamValues, sameValue, validateParam } from "@/inspector/schema";

import { FieldRow } from "./FieldRow";
import { NumberRow, SegmentedControl } from "./NumberControls";
import type { InputFacts } from "./numberRanges";
import { controlOf, type UiParam } from "./paramUi";
import { SettingPicker } from "./pickers/SettingPicker";
import { pickerOf } from "./pickers/settingKinds";
import type { SpectrumGuide } from "./spectraPath";

/** The axis and height of the spectrum at the block, which an earlier block may have changed. */
function factsOfSpectrum({ axis, signal, unit }: SpectrumGuide): InputFacts {
  const [a, b] = [axis[0], axis.at(-1)];
  const heights = signal.filter((v) => v !== null);
  return {
    unit,
    ...(a === undefined || b === undefined ? {} : { axis: [Math.min(a, b), Math.max(a, b)] }),
    ...(heights.length === 0 ? {} : { signal: Math.max(...heights) - Math.min(...heights) }),
  };
}

export interface CuratedFieldProps {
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

/** One curated parameter: its name, its control, "Reset to default" and what is wrong with it. */
export function CuratedField({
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
        <SegmentedControl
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
  return (
    <FieldRow
      param={param}
      labelId={labelId}
      htmlFor={controlOf(param) === "segmented" ? undefined : id}
      isDefault={sameValue(value, param.default)}
      onReset={onReset}
      errors={errors}
      warnings={warnings}
    >
      {control()}
    </FieldRow>
  );
}
