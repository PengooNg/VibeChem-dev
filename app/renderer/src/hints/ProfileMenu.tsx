// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/ProfileMenu.tsx — the start screen's one small line, "Shared computer?
// Create a profile." (plan_phase7.md §3.3) or the profile in use, and the name form it shares with
// Settings.
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAllSettings } from "@/settings/appSettings";
import { Button } from "@/ui/Button";

import { loadProfiles, type ProfilesBridge, useProfiles, withProfiles } from "./profilesState";

/** Asks for a name: of a new profile, or with `rename` the new one of that profile. */
export function CreateProfileForm({
  onDone,
  rename,
}: {
  onDone?: () => void;
  rename?: { id: string; name: string };
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(rename?.name ?? "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const save = (bridge: ProfilesBridge) =>
      rename === undefined
        ? bridge.create(name.trim())
        : (bridge.rename?.(rename.id, name.trim()) ?? Promise.reject(new Error("no rename")));
    void withProfiles(save).then(() => {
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
        autoFocus={rename !== undefined}
        aria-label={t("profile.name")}
        placeholder={t("profile.name")}
        className="bg-surface text-foreground focus-visible:outline-focus h-8 min-w-0 flex-1 rounded-md border px-2 focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      <Button type="submit" disabled={name.trim() === ""}>
        {rename === undefined
          ? t("profile.create")
          : t("profile.rename_save", { defaultValue: "Save name" })}
      </Button>
    </form>
  );
}

/** Without a profile the offer to create one, else which one is in use and the way to switch. */
export function ProfileMenu() {
  const { t } = useTranslation();
  const { list, failed } = useProfiles();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    void loadProfiles();
  }, []);
  if (list === null) return null;
  if (list.profiles.length > 0) {
    const name = list.profiles.find((p) => p.id === list.activeId)?.name ?? t("profile.none");
    const current = t("profile.current", { name, defaultValue: "Profile: {{name}}" });
    const switchTo = t("profile.switch", { defaultValue: "Switch" });
    return (
      <button
        type="button"
        title={name}
        aria-label={`${current} · ${switchTo}`}
        onClick={() => {
          useAllSettings.setState({ open: "profile" });
        }}
        className="text-muted-foreground hover:text-foreground hover:bg-surface-2 focus-visible:outline-focus flex h-8 max-w-72 cursor-pointer items-center self-center rounded-full border px-3 text-xs focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <span className="min-w-0 truncate">{current}</span>
        <span className="shrink-0 whitespace-pre">{` · ${switchTo}`}</span>
      </button>
    );
  }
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
          {t("profile.start_line")}
        </button>
      )}
      {failed && (
        <p role="alert" className="text-state-error">
          {t("profile.failed")}
        </p>
      )}
    </div>
  );
}
