// SPDX-License-Identifier: GPL-3.0-or-later
// The leakage-safe badge under a validation block.
import "@/i18n";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useProject } from "@/state/project";

import { NodeMarkers } from "./NodeMarkers";

beforeEach(() => {
  useProject.setState({ checked: { leakageSafe: true, staleNodes: [], issues: [] } });
});
afterEach(cleanup);

describe("NodeMarkers", () => {
  it("shows the leakage badge on validation blocks only while validate says it is safe", () => {
    render(<NodeMarkers validates />);
    expect(screen.getByText("Leakage-safe").querySelector("svg")).not.toBeNull(); // drawn check
    cleanup();
    useProject.setState({ checked: { leakageSafe: false, staleNodes: [], issues: [] } });
    render(<NodeMarkers validates />);
    expect(screen.queryByText("Leakage-safe")).toBeNull();
  });

  it("puts nothing under any other block", () => {
    const { container } = render(<NodeMarkers validates={false} />);
    expect(container.childElementCount).toBe(0);
  });
});
