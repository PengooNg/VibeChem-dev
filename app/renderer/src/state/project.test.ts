// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/state/project.test.ts — "New project" in a chosen folder (plan_phase7.md §3.1).
import { afterEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/api/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineConnection: () => Promise.resolve({ port: 1, token: "t" }),
  request,
}));

import { newProject, useProject } from "./project";

afterEach(() => {
  delete window.vibechem;
  useProject.setState({ project: null, save: null, error: null, checked: null });
  request.mockReset();
});

describe("newProject", () => {
  it("asks for a new subfolder when the chosen folder has files", async () => {
    Object.assign(window, {
      vibechem: { pickFolder: () => Promise.resolve("C:\\data\\gasoline") },
    });
    const made = { project_id: "prj_1", name: "gasoline", path: "C:\\data\\gasoline\\gasoline" };
    request.mockResolvedValueOnce(made).mockResolvedValueOnce({ pipeline_id: "ppl_1" });

    await newProject("New project");

    expect(request.mock.calls[0]?.slice(1)).toEqual([
      "post",
      "/api/v1/projects",
      { body: { path: "C:\\data\\gasoline", name: "gasoline", create_subfolder: true } },
    ]);
    expect(useProject.getState().project).toEqual(made); // the engine's path, not the chosen one
  });
});
