// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/settings/update.ts — the page's view of the update check. The check itself runs
// in the main process (main/update.ts); the page only shows its answer and switches it on or off.
import { create } from "zustand";

interface UpdateState {
  /** null until the main process answers, and always in a plain browser. */
  status: { enabled: boolean; newVersion: string | null } | null;
  dismissed: boolean;
  failed: "save" | "open" | null;
}

export const useUpdate = create<UpdateState>()(() => ({
  status: null,
  dismissed: false,
  failed: null,
}));

export async function loadUpdate(): Promise<void> {
  try {
    const status = await window.vibechem?.updateStatus?.();
    if (status !== undefined) useUpdate.setState({ status });
  } catch (error) {
    console.error("[update] no status", error); // no notice and no dialog (F-82)
  }
}

export async function setUpdateCheck(enabled: boolean): Promise<void> {
  const before = useUpdate.getState().status;
  // Shown at once: switching on waits for the answer from GitHub, up to 10 s.
  useUpdate.setState({ failed: null, status: before && { ...before, enabled } });
  try {
    const status = await window.vibechem?.setUpdateCheck?.(enabled);
    if (status !== undefined) useUpdate.setState({ status });
  } catch (error) {
    console.error("[update] setting not saved", error);
    useUpdate.setState({ failed: "save", status: before });
  }
}

export async function openDownloadPage(): Promise<void> {
  useUpdate.setState({ failed: null });
  try {
    await window.vibechem?.openDownloadPage?.();
  } catch (error) {
    console.error("[update] download page not opened", error);
    useUpdate.setState({ failed: "open" });
  }
}
