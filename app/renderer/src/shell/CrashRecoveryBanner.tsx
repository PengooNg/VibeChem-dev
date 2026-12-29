// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/shell/CrashRecoveryBanner.tsx — the offer to restore work after a crash, and the
// block that was running when the engine stopped (plan_phase7.md §12.6).
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/Button";

/** What the main process offers to restore (main/crashRecovery.ts). */
export interface RecoveryInfo {
  lastProjectPath: string | null;
  lastPipelineId: string | null;
  autosaveSnapshotPath: string | null;
  crashedAt: string | null;
  /** True after a window crash: restore without asking. */
  automatic: boolean;
}

/** The block the engine was running when it stopped (main/engine.ts). */
export interface EngineCrash {
  crashedNodeId: string;
  crashedBlockName: string;
  crashCountForNode: number;
  locked: boolean;
}

interface RecoveryBridge {
  recoveryStatus?(): Promise<unknown>;
  dismissRecovery?(): Promise<unknown>;
}
const bridge = () => window.vibechem as unknown as RecoveryBridge | undefined;

const BAR =
  "bg-surface flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-4 py-1.5 text-xs";

type Phase = "offer" | "restoring" | "restored" | "failed";

export function CrashRecoveryBanner({
  onRestore,
}: {
  /** Opens the project and pipeline of `info` again; rejects when it cannot. */
  onRestore: (info: RecoveryInfo) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<RecoveryInfo | null>(null);
  const [phase, setPhase] = useState<Phase>("offer");
  const latestRestore = useRef(onRestore);
  useEffect(() => {
    latestRestore.current = onRestore;
  });

  const forget = () => {
    bridge()
      ?.dismissRecovery?.()
      .catch((error: unknown) => {
        console.error("[recovery] not dismissed", error);
      });
  };

  const restore = async (offer: RecoveryInfo) => {
    setPhase("restoring");
    try {
      await latestRestore.current(offer);
    } catch (error) {
      console.error("[recovery] not restored", error);
      setPhase("failed");
      return;
    }
    forget();
    setPhase("restored");
  };

  useEffect(() => {
    let cancelled = false;
    bridge()
      ?.recoveryStatus?.()
      .then(
        (answer) => {
          if (cancelled || typeof answer !== "object" || answer === null) return;
          const offer = answer as RecoveryInfo;
          setInfo(offer);
          if (offer.automatic) void restore(offer);
        },
        (error: unknown) => {
          console.error("[recovery] status not read", error);
        },
      );
    return () => {
      cancelled = true;
    };
    // Once per page load: `restore` only uses setters and the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (info === null) return null;
  // After "Restore" the bar goes away; a reloaded window that restored by itself says so.
  const restored = phase === "restored";
  if (restored && !info.automatic) return null;
  return (
    <div role="status" className={BAR}>
      {phase === "failed" ? (
        <span role="alert" className="text-state-error">
          {t("recovery.failed")}
        </span>
      ) : (
        <span>{t(restored ? "recovery.restored" : "recovery.prompt")}</span>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!restored && (
          <Button
            variant="primary"
            disabled={phase === "restoring"}
            onClick={() => void restore(info)}
          >
            {t("recovery.restore")}
          </Button>
        )}
        <Button
          disabled={phase === "restoring"}
          onClick={() => {
            if (!restored) forget();
            setInfo(null);
          }}
        >
          {t("recovery.dismiss")}
        </Button>
      </div>
    </div>
  );
}

export function EngineCrashNotice({
  crash,
  onRunAgain,
  onDismiss,
}: {
  crash: EngineCrash | null;
  onRunAgain: (nodeId: string) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  if (crash === null) return null;
  const block = crash.crashedBlockName;
  return (
    <div role="alert" className={BAR}>
      <span className="min-w-0 break-words">
        {crash.locked
          ? t("engine_crash.locked", {
              block,
            })
          : t("engine_crash.named", {
              block,
            })}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {!crash.locked && (
          <Button
            variant="primary"
            onClick={() => {
              onRunAgain(crash.crashedNodeId);
            }}
          >
            {t("engine_crash.run_again")}
          </Button>
        )}
        <Button onClick={onDismiss}>{t("engine_crash.dismiss")}</Button>
      </div>
    </div>
  );
}
