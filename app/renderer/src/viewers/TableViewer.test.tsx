// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/viewers/TableViewer.test.tsx — a table's search stays reachable when the table
// becomes short, so a typed filter can always be seen and cleared.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import "@/i18n";

import type { TableData } from "./types";
import { TableViewer } from "./TableViewer";

const table = (count: number): TableData => ({
  columns: [{ id: "sample", label: "Sample" }],
  rows: Array.from({ length: count }, (_, i) => [`S${String(i + 1)}`]),
});

afterEach(cleanup);

describe("TableViewer search", () => {
  it("stays visible when the table shrinks below the short-table limit with a search typed", () => {
    const { rerender } = render(<TableViewer data={table(12)} />);
    const search = screen.getByRole<HTMLInputElement>("searchbox", { name: "Search the table" });
    fireEvent.change(search, { target: { value: "S1" } });
    expect(screen.getByText("S1")).toBeTruthy();
    rerender(<TableViewer data={table(2)} />);
    const stillThere = screen.getByRole<HTMLInputElement>("searchbox", {
      name: "Search the table",
    });
    expect(stillThere.value).toBe("S1");
    fireEvent.change(stillThere, { target: { value: "" } });
    expect(screen.getByText("S2")).toBeTruthy();
  });
});
