// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/library/useBlocks.ts — the block list of `GET /blocks` (DATA_MODEL.md §2.3).
import { useQuery } from "@tanstack/react-query";

import { getEngineConnection, request, type Schemas } from "@/api/client";

export type BlockSummary = Schemas["BlockSummary"];

export function useBlocks() {
  return useQuery({
    queryKey: ["blocks"],
    queryFn: async (): Promise<BlockSummary[]> =>
      (await request(await getEngineConnection(), "get", "/api/v1/blocks")).blocks,
    staleTime: Infinity, // the registry is fixed while the engine runs
  });
}
