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
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    void loadProfiles();
  }, []);
  if (list === null) return null;
  const active = list.profiles.find((p) => p.id === list.activeId);
  const first = list.profiles.length === 0;
  return (
    <div className="flex flex-col gap-2">
      {first && <p className="text-muted-foreground">{t("profile.about")}</p>}
      {!first && (
        <label className="text-muted-foreground flex items-center justify-between gap-2">
          {t("profile.active")}
          <select
            value={active?.id ?? ""}
            onChange={(event) => {
              const id = event.target.value === "" ? null : event.target.value;
              setRemoving(null);
              void withProfiles((bridge) => bridge.switchTo(id));
            }}
            className="bg-surface text-foreground focus-visible:outline-focus min-h-8 w-auto max-w-[60%] min-w-[9rem] cursor-pointer rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <option value="">{t("profile.none")}</option>
            {list.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {(first || creating) && (
        <CreateProfileForm
          onDone={() => {
            setCreating(false);
          }}
        />
      )}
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
              {t("profile.remove_named", { name: active.name })}
            </span>
          </Button>
          <Button
            onClick={() => {
              setRemoving(null);
            }}
          >
            {t("profile.cancel")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {!first && !creating && (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              {t("profile.new")}
            </Button>
          )}
          <Button
            onClick={() => {
              void withProfiles((bridge) => bridge.importProfile());
            }}
          >
            {t("profile.import")}
          </Button>
          {active !== undefined && (
            <>
              <Button
                onClick={() => {
                  void withProfiles(async (bridge) => {
                    await bridge.exportProfile(active.id);
                    return null;
                  });
                }}
              >
                {t("profile.export")}
              </Button>
              <Button
                onClick={() => {
                  setRemoving(active.id);
                }}
              >
                {t("profile.remove")}
              </Button>
            </>
          )}
        </div>
      )}
      {failed && (
        <p role="alert" className="text-state-error">
          {t("profile.failed")}
        </p>
      )}
    </div>
  );
}

/** Only there while there is something to bring back, so a click shows that it worked. */
export function ShowHintsAgain() {
  const { t } = useTranslation();
  const nothing = useHints(
    (s) => s.seenHints.length === 0 && Object.keys(s.ignoredCount).length === 0,
  );
  if (nothing) return null;
  return (
    <Button onClick={resetHints} className="self-start">
      {t("hints.show_again")}
    </Button>
  );
}
