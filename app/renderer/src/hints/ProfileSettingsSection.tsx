// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/ProfileSettingsSection.tsx — Settings → Profile (switch, create, export,
// import, remove) and Settings → General → "Show hints again" (plan_phase7.md §3.2, §3.3).
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";

import { resetHints, useHints } from "./hintsState";
import { CreateProfileForm } from "./ProfileMenu";
import { loadProfiles, useProfiles, withProfiles } from "./profilesState";

export function ProfileSettingsSection() {
  const { t } = useTranslation();
  const { list, failed } = useProfiles();
  /** The profile whose removal waits for a second click. */
  const [removing, setRemoving] = useState<string | null>(null);
  useEffect(() => {
    void loadProfiles();
  }, []);
  if (list === null) return null;
  const active = list.profiles.find((p) => p.id === list.activeId);
  return (
    <div className="flex flex-col gap-2">
      <label className="text-muted-foreground flex items-center justify-between gap-2">
        {t("profile.active", { defaultValue: "Active profile" })}
        <select
          value={active?.id ?? ""}
          onChange={(event) => {
            const id = event.target.value === "" ? null : event.target.value;
            setRemoving(null);
            void withProfiles((bridge) => bridge.switchTo(id));
          }}
          className="bg-surface text-foreground focus-visible:outline-focus h-8 w-36 min-w-0 cursor-default rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <option value="">{t("profile.none", { defaultValue: "No profile" })}</option>
          {list.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <CreateProfileForm />
      {active !== undefined && removing === active.id ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="text-state-error max-w-full min-w-0"
            onClick={() => {
              setRemoving(null);
              void withProfiles((bridge) => bridge.remove(active.id));
            }}
          >
            <span className="min-w-0 truncate">
              {t("profile.remove_named", { defaultValue: "Remove {{name}}", name: active.name })}
            </span>
          </Button>
          <Button
            onClick={() => {
              setRemoving(null);
            }}
          >
            {t("profile.cancel", { defaultValue: "Cancel" })}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => {
              void withProfiles((bridge) => bridge.importProfile());
            }}
          >
            {t("profile.import", { defaultValue: "Import" })}
          </Button>
          <Button
            disabled={active === undefined}
            onClick={() => {
              void withProfiles(async (bridge) => {
                if (active !== undefined) await bridge.exportProfile(active.id);
                return null;
              });
            }}
          >
            {t("profile.export", { defaultValue: "Export" })}
          </Button>
          <Button
            disabled={active === undefined}
            onClick={() => {
              setRemoving(active?.id ?? null);
            }}
          >
            {t("profile.remove", { defaultValue: "Remove" })}
          </Button>
        </div>
      )}
      {failed && (
        <p role="alert" className="text-state-error">
          {t("profile.failed", { defaultValue: "The profile could not be saved or read." })}
        </p>
      )}
    </div>
  );
}

/** Off while there is nothing to bring back, so a click shows that it worked. */
export function ShowHintsAgain() {
  const { t } = useTranslation();
  const nothing = useHints(
    (s) => s.seenHints.length === 0 && Object.keys(s.ignoredCount).length === 0,
  );
  return (
    <Button disabled={nothing} onClick={resetHints} className="self-start">
      {t("hints.show_again", { defaultValue: "Show hints again" })}
    </Button>
  );
}
