// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/data/ImportPanel.tsx — where App.tsx mounts the import window (ImportModal.tsx).
import type { Pending } from "./importData";
import { ImportModal } from "./ImportModal";

export function ImportPanel({ pending }: { pending: Pending }) {
  return <ImportModal pending={pending} />;
}
