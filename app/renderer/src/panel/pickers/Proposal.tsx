// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/panel/pickers/Proposal.tsx — a value that fits the data, for a setting nobody has
// chosen yet. It is only offered: opening a block must never change the project.
import { useTranslation } from "react-i18next";

import { cn } from "@/ui/utils";

import { LINK_BUTTON } from "./styles";

export function Proposal({ name, onUse }: { name: string; onUse: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={onUse} className={cn(LINK_BUTTON, "self-start text-left")}>
      {t("panel.validation.use_named", { name })}
    </button>
  );
}
