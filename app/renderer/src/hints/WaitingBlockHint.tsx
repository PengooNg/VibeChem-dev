// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/hints/WaitingBlockHint.tsx — the `block_waiting` hint of a canvas block
// (plan_phase7.md §3.4). `ranManually` (hintsState.ts) ends it when that block is run.
import { useEffect, useRef } from "react";

import { watchWaitingBlock } from "./hintsState";
import { showSoon } from "./useHintTriggers";

/** Drawn inside a block that waits because it is over the auto-run limit. */
export function WaitingBlockHint({ nodeId }: { nodeId: string }) {
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const unwatch = watchWaitingBlock(nodeId);
    const stop = showSoon(
      "block_waiting",
      () => mark.current?.closest(".react-flow__node") ?? mark.current?.parentElement,
    );
    return () => {
      stop();
      unwatch();
    };
  }, [nodeId]);
  return <span ref={mark} hidden />;
}
