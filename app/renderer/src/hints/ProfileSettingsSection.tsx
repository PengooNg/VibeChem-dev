// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/ProfileSettingsSection.tsx — Settings → Profile (switch, create, rename,
// export, import, remove) and Settings → General → "Show hints again" (plan_phase7.md §3.2, §3.3).
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { Button } from "@/ui/Button";

import { resetHints, useHints } from "./hintsState";
import { CreateProfileForm } from "./ProfileMenu";
import { loadProfiles, profilesBridge, useProfiles, withProfiles } from "./profilesState";

export function ProfileSettingsSection() {
  const { t } = useTranslation();
  const { list, failed } = useProfiles();
  /** The profile whose removal waits for a second click. */
  const [removing, setRemoving] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  /** The profile whose name is being changed. */
  const [renaming, setRenaming] = useState<string | null>(null);
  useEffect(() => {
    void loadProfiles();
  }, []);
  if (list === null) return null;
  const active = list.profiles.find((p) => p.id === list.activeId);
  const first = list.profiles.length === 0;
  const importProfile = () =>
    withProfiles(async (bridge) => {
      const next = await bridge.importProfile();
      const added = next?.profiles.find((p) => !list.profiles.some((had) => had.id === p.id));
      if (added !== undefined) {
        toast.success(t("profile.imported", { defaultValue: "Profile imported" }), {
          description: added.name,
          action: {
            label: t("profile.switch_now", { defaultValue: "Switch now" }),
            onClick: () => void withProfiles((b) => b.switchTo(added.id)),
          },
        });
      }
      return next;
    });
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
              setRenaming(null);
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
      {active !== undefined && renaming === active.id && (
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <CreateProfileForm
              key={active.id}
              rename={active}
              onDone={() => {
                setRenaming(null);
              }}
            />
          </div>
          <Button
            onClick={() => {
              setRenaming(null);
            }}
          >
            {t("profile.cancel")}
          </Button>
        </div>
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
              void importProfile();
            }}
          >
            {t("profile.import")}
          </Button>
          {active !== undefined && (
            <>
              {profilesBridge()?.rename !== undefined && renaming !== active.id && (
                <Button
                  onClick={() => {
                    setRenaming(active.id);
                  }}
                >
                  {t("profile.rename", { defaultValue: "Rename…" })}
                </Button>
              )}
              <Button
                onClick={() => {
                  void withProfiles(async (bridge) => {
                    if ((await bridge.exportProfile(active.id)) !== false) {
                      toast.success(t("profile.exported", { defaultValue: "Profile exported" }));
                    }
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
