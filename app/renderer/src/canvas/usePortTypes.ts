// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/canvas/usePortTypes.ts — port types and conversions of `GET /port-types` (DATA_MODEL.md §2.3).
import { useQuery } from "@tanstack/react-query";

import { getEngineConnection, request } from "@/api/client";

export function usePortTypes() {
  return useQuery({
    queryKey: ["port-types"],
    queryFn: async () => request(await getEngineConnection(), "get", "/api/v1/port-types"),
    staleTime: Infinity, // fixed while the engine runs
  });
}
