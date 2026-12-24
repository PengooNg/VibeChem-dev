// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/validation/GroupSettingsEditor.tsx — which combinations a "Best of" or "One of"
// group stands for (plan_phase7.md §6.7). An "All of" group has nothing to set.
import { useTranslation } from "react-i18next";

import { OptionCheck } from "@/plots/PlotOptions";
import { usePipeline } from "@/state/pipeline";

type Flag = "allow_skip" | "scaling_last" | "allow_none";

export interface GroupSettingsEditorProps {
  groupId: string;
  /** The text of each option in the language of the app. */
  labels: Readonly<Record<Flag, string>>;
  /** After a change: what depends on the group is out of date. */
  onChanged?: () => void;
}

export function GroupSettingsEditor({ groupId, labels, onChanged }: GroupSettingsEditorProps) {
  const { t } = useTranslation();
  const group = usePipeline((s) => s.execGroups.find((g) => g.group_id === groupId));
  if (group === undefined || group.kind === "all_of") return null;
  // A file without a flag means its default (DATA_MODEL.md §6.3).
  const flags: Partial<Record<Flag, boolean>> =
    group.kind === "best_of"
      ? { allow_skip: group.allow_skip ?? true, scaling_last: group.scaling_last ?? true }
      : { allow_none: group.allow_none ?? false };
  return (
    <div
      role="group"
      aria-label={t("panel.group_title", { defaultValue: "Group settings" })}
      className="flex min-w-0 flex-col"
    >
      {(Object.keys(flags) as Flag[]).map((flag) => (
        <OptionCheck
          key={flag}
          label={labels[flag]}
          checked={flags[flag] === true}
          onChange={(on) => {
            usePipeline.getState().setExecGroupSettings(groupId, { [flag]: on });
            onChanged?.();
          }}
        />
      ))}
    </div>
  );
}
