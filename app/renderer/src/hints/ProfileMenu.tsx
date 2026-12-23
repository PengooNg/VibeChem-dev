// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/ProfileMenu.tsx — the start screen's one small line, "Shared computer?
// Create a profile." (plan_phase7.md §3.3), and the name form it shares with Settings.
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";

import { loadProfiles, useProfiles, withProfiles } from "./profilesState";

export function CreateProfileForm({ onDone }: { onDone?: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void withProfiles((bridge) => bridge.create(name.trim())).then(() => {
      if (useProfiles.getState().failed) return;
      setName("");
      onDone?.();
    });
  };
  return (
    <form onSubmit={submit} className="flex min-w-0 items-center gap-2">
      <input
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
        maxLength={80}
        aria-label={t("profile.name", { defaultValue: "Profile name" })}
        placeholder={t("profile.name", { defaultValue: "Profile name" })}
        className="bg-surface text-foreground focus-visible:outline-focus h-8 min-w-0 flex-1 rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      <Button type="submit" disabled={name.trim() === ""}>
        {t("profile.create", { defaultValue: "Create" })}
      </Button>
    </form>
  );
}

/** Nothing once there is a profile: Settings and File ▸ Switch profile take over. */
export function ProfileMenu() {
  const { t } = useTranslation();
  const { list, failed } = useProfiles();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void loadProfiles();
  }, []);
  if (list === null || list.profiles.length > 0) return null;
  return (
    <div className="flex flex-col items-center gap-2 text-xs">
      {open ? (
        <CreateProfileForm />
      ) : (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
          }}
          className="text-muted-foreground hover:text-foreground focus-visible:outline-focus min-h-8 cursor-pointer rounded-md px-2 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {t("profile.start_line", { defaultValue: "Shared computer? Create a profile." })}
        </button>
      )}
      {failed && (
        <p role="alert" className="text-state-error">
          {t("profile.failed", { defaultValue: "The profile could not be saved or read." })}
        </p>
      )}
    </div>
  );
}
