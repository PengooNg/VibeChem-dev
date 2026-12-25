// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/inspector/ModelExport.test.tsx — which model blocks offer "Save model".
import "@/i18n";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePipeline } from "@/state/pipeline";
import { useProject } from "@/state/project";

import { ModelExport } from "./ModelExport";

const save = vi.hoisted(() => vi.fn());
vi.mock("@/predict/predictData", async (original) => ({
  ...(await original<object>()),
  saveModelPackage: save,
}));

const show = (blockId: string) => {
  useProject.setState({ project: { project_id: "prj" } as never });
  usePipeline.setState({ meta: { pipeline_id: "ppl" } as never });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ModelExport blockId={blockId} nodeId="nd_1" suggestedName="model" />
    </QueryClientProvider>,
  );
};
const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Save model" });

afterEach(() => {
  cleanup();
  useProject.setState({ project: null });
  usePipeline.setState({ meta: null });
});

describe("ModelExport", () => {
  it.each(["model.pls", "model.pcr", "model.mlr", "model.plsda"])("can save %s", (blockId) => {
    show(blockId);
    expect(button().disabled).toBe(false);
  });

  it.each(["ridge", "lasso", "elastic_net", "lda", "qda", "pca_lda", "knn", "simca"])(
    "shows model.%s cannot be saved, and says so beside the button",
    (name) => {
      show(`model.${name}`);
      expect(button().disabled).toBe(true);
      const note = document.getElementById(button().getAttribute("aria-describedby") ?? "");
      expect(note?.textContent).toContain("it has no limits to check new spectra"); // DC-03
    },
  );

  it("saves the model of this block, and names the saved file", async () => {
    save.mockResolvedValue("C:\\models\\gasoline.vcm");
    show("model.pls");
    fireEvent.click(button());
    expect((await screen.findByRole("status")).textContent).toBe("Saved to gasoline.vcm");
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "prj", pipelineId: "ppl", nodeId: "nd_1" }),
    );
  });

  it("offers nothing for a block that is no model", () => {
    const { container } = show("preprocess.snv");
    expect(container.textContent).toBe("");
  });
});
