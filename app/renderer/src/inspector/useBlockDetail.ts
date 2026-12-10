// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/useBlockDetail.ts — `GET /blocks/{block_id}` (DATA_MODEL.md §2.3, §5).
import { useQuery } from "@tanstack/react-query";

import { getEngineConnection, request } from "@/api/client";

import type { BlockDetail } from "./schema";

export function useBlockDetail(blockId: string | null) {
  return useQuery({
    queryKey: ["block", blockId],
    enabled: blockId !== null,
    queryFn: async (): Promise<BlockDetail> =>
      request(await getEngineConnection(), "get", "/api/v1/blocks/{block_id}", {
        path: { block_id: blockId ?? "" },
      }),
    staleTime: Infinity, // block schemas are fixed while the engine runs
  });
}
