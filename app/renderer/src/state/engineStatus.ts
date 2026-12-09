// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/engineStatus.ts — what the user is told when the engine crashes and is
// restarted by the main process (F-84, ARCHITECTURE.md §3.6; TASKS.md T4.11).
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { create } from "zustand";

import { interruptRuns } from "./run";
import { reopenAfterRestart } from "./project";

export type EngineNotice = "restarting" | "reopened" | "reopen_failed" | "failed";

interface EngineStatusState {
  notice: EngineNotice | null;
  /** Counts restarts, so the event socket is opened again on the new port. */
  generation: number;
}

export const useEngineStatus = create<EngineStatusState>()(() => ({ notice: null, generation: 0 }));

export function dismissEngineNotice(): void {
  useEngineStatus.setState({ notice: null });
}

/** React to one message of the main process; `refresh` drops cached engine answers. */
export async function handleEngineStatus(status: unknown, refresh: () => void): Promise<void> {
  if (status === "restarting") {
    interruptRuns();
    useEngineStatus.setState({ notice: "restarting" });
  } else if (status === "failed") {
    interruptRuns();
    useEngineStatus.setState({ notice: "failed" });
  } else if (status === "restarted") {
    useEngineStatus.setState((s) => ({ generation: s.generation + 1 }));
    try {
      await reopenAfterRestart();
      useEngineStatus.setState({ notice: "reopened" });
    } catch (error) {
      console.error("[engine] reopening the project failed", error);
      useEngineStatus.setState({ notice: "reopen_failed" });
    }
    refresh();
  }
}

/** Listen to the main process for engine restarts while the app runs. */
export function useEngineRecovery(): void {
  const queries = useQueryClient();
  useEffect(
    () =>
      window.vibechem?.onEngineStatus?.((status) => {
        void handleEngineStatus(status, () => void queries.invalidateQueries());
      }),
    [queries],
  );
}
