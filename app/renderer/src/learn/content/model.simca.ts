// SPDX-License-Identifier: GPL-3.0-or-later
// app/renderer/src/learn/content/model.simca.ts — SIMCA (DD-SIMCA) Learn content (TASKS.md T6.18b).
// Matches docs/METHODS.md#simca and the block's references metadata.
import type { LearnContent } from "../types";

const simcaLearn: LearnContent = {
  blockId: "model.simca",
  intro: {
    summaryKey: "blocks.model.simca.summary",
    overviewKey: "blocks.model.simca.overview",
    intuitionKey: "blocks.model.simca.intuition",
    popoverUseKey: "blocks.model.simca.popover_use",
  },
  math: [
    {
      tex: String.raw`h_i^{g} = \sum_{a=1}^{A^{g}} \frac{t_{i,a}^{2}}{\lambda_a}, \qquad q_i^{g} = \left\|\mathbf{x}_{0,i} - \mathbf{t}_i \mathbf{P}^{\top}\right\|^2`,
      display: true,
      symbols: [
        {
          symbol: String.raw`h_i^{g}`,
          meaningKey: "blocks.model.simca.sym.h_i_g",
        },
        {
          symbol: String.raw`A^{g}`,
          meaningKey: "blocks.model.simca.sym.A_g",
        },
        {
          symbol: String.raw`a`,
          meaningKey: "blocks.model.simca.sym.a",
        },
        {
          symbol: String.raw`t_{i,a}`,
          meaningKey: "blocks.model.simca.sym.t_ia",
        },
        {
          symbol: String.raw`\lambda_a`,
          meaningKey: "blocks.model.simca.sym.lambda_a",
        },
        {
          symbol: String.raw`q_i^{g}`,
          meaningKey: "blocks.model.simca.sym.q_i_g",
        },
        {
          symbol: String.raw`\mathbf{x}_{0,i}`,
          meaningKey: "blocks.model.simca.sym.x0_i",
        },
        {
          symbol: String.raw`\mathbf{t}_i`,
          meaningKey: "blocks.model.simca.sym.t_i",
        },
        {
          symbol: String.raw`\mathbf{P}`,
          meaningKey: "blocks.model.simca.sym.P",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.simca.sym.g",
        },
      ],
    },
    {
      tex: String.raw`h_0^{g} = \operatorname{mean}(h^{g}), \quad N_h^{g} = \operatorname{clip}\!\left(\operatorname{round}\!\left(\frac{2\,(h_0^{g})^2}{\operatorname{var}(h^{g})}\right), 1, 250\right), \quad q_0^{g} = \operatorname{mean}(q^{g}), \quad N_q^{g} = \operatorname{clip}\!\left(\operatorname{round}\!\left(\frac{2\,(q_0^{g})^2}{\operatorname{var}(q^{g})}\right), 1, 250\right)`,
      display: true,
      symbols: [
        {
          symbol: String.raw`h_0^{g}`,
          meaningKey: "blocks.model.simca.sym.h0_g",
        },
        {
          symbol: String.raw`h^{g}`,
          meaningKey: "blocks.model.simca.sym.h_g",
        },
        {
          symbol: String.raw`N_h^{g}`,
          meaningKey: "blocks.model.simca.sym.N_h_g",
        },
        {
          symbol: String.raw`q_0^{g}`,
          meaningKey: "blocks.model.simca.sym.q0_g",
        },
        {
          symbol: String.raw`q^{g}`,
          meaningKey: "blocks.model.simca.sym.q_g",
        },
        {
          symbol: String.raw`N_q^{g}`,
          meaningKey: "blocks.model.simca.sym.N_q_g",
        },
        {
          symbol: String.raw`\operatorname{mean}, \operatorname{var}`,
          meaningKey: "blocks.model.simca.sym.mean_var",
        },
        {
          symbol: String.raw`\operatorname{clip}(\cdot, 1, 250), \operatorname{round}`,
          meaningKey: "blocks.model.simca.sym.clip_round",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.simca.sym.g",
        },
      ],
    },
    {
      tex: String.raw`f^{g}(\mathbf{x}) = N_h^{g}\frac{h^{g}(\mathbf{x})}{h_0^{g}} + N_q^{g}\frac{q^{g}(\mathbf{x})}{q_0^{g}}, \qquad f_{\mathrm{crit}}^{g} = \chi^2_{1-\alpha}(N_h^{g} + N_q^{g}), \qquad d^{g}(\mathbf{x}) = \frac{f^{g}(\mathbf{x})}{f_{\mathrm{crit}}^{g}}`,
      display: true,
      symbols: [
        {
          symbol: String.raw`f^{g}(\mathbf{x})`,
          meaningKey: "blocks.model.simca.sym.f_g",
        },
        {
          symbol: String.raw`\mathbf{x}`,
          meaningKey: "blocks.model.simca.sym.x",
        },
        {
          symbol: String.raw`N_h^{g}`,
          meaningKey: "blocks.model.simca.sym.N_h_g",
        },
        {
          symbol: String.raw`h^{g}(\mathbf{x}), q^{g}(\mathbf{x})`,
          meaningKey: "blocks.model.simca.sym.h_q_x",
        },
        {
          symbol: String.raw`h_0^{g}`,
          meaningKey: "blocks.model.simca.sym.h0_g",
        },
        {
          symbol: String.raw`N_q^{g}`,
          meaningKey: "blocks.model.simca.sym.N_q_g",
        },
        {
          symbol: String.raw`q_0^{g}`,
          meaningKey: "blocks.model.simca.sym.q0_g",
        },
        {
          symbol: String.raw`f_{\mathrm{crit}}^{g}`,
          meaningKey: "blocks.model.simca.sym.f_crit_g",
        },
        {
          symbol: String.raw`\chi^2_{1-\alpha}`,
          meaningKey: "blocks.model.simca.sym.chi2",
        },
        {
          symbol: String.raw`\alpha`,
          meaningKey: "blocks.model.simca.sym.alpha",
        },
        {
          symbol: String.raw`d^{g}(\mathbf{x})`,
          meaningKey: "blocks.model.simca.sym.d_g",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.simca.sym.g",
        },
      ],
    },
    {
      tex: String.raw`d_{\mathrm{classic}}^{g}(\mathbf{x}) = \max\!\left(\frac{T^{2,g}(\mathbf{x})}{T_{\mathrm{lim},g}^{2}}, \frac{Q^{g}(\mathbf{x})}{Q_{\mathrm{lim},g}}\right), \qquad \mathrm{member}^{g}(\mathbf{x}) \Leftrightarrow d^{g}(\mathbf{x}) < 1, \qquad s^{g}(\mathbf{x}) = 1 - d^{g}(\mathbf{x})`,
      display: true,
      symbols: [
        {
          symbol: String.raw`d_{\mathrm{classic}}^{g}(\mathbf{x})`,
          meaningKey: "blocks.model.simca.sym.d_classic",
        },
        {
          symbol: String.raw`T^{2,g}(\mathbf{x})`,
          meaningKey: "blocks.model.simca.sym.T2_g",
        },
        {
          symbol: String.raw`T_{\mathrm{lim},g}^{2}`,
          meaningKey: "blocks.model.simca.sym.T2_lim",
        },
        {
          symbol: String.raw`Q^{g}(\mathbf{x})`,
          meaningKey: "blocks.model.simca.sym.Q_g",
        },
        {
          symbol: String.raw`Q_{\mathrm{lim},g}`,
          meaningKey: "blocks.model.simca.sym.Q_lim",
        },
        {
          symbol: String.raw`\mathrm{member}^{g}(\mathbf{x})`,
          meaningKey: "blocks.model.simca.sym.member",
        },
        {
          symbol: String.raw`d^{g}(\mathbf{x})`,
          meaningKey: "blocks.model.simca.sym.d_g",
        },
        {
          symbol: String.raw`s^{g}(\mathbf{x})`,
          meaningKey: "blocks.model.simca.sym.s_g",
        },
        {
          symbol: String.raw`\mathbf{x}`,
          meaningKey: "blocks.model.simca.sym.x",
        },
        {
          symbol: String.raw`g`,
          meaningKey: "blocks.model.simca.sym.g",
        },
      ],
    },
  ],
  params: [
    {
      paramId: "n_components",
      labelKey: "blocks.model.simca.params.n_components",
      defaultText: "3",
      rangeKey: "blocks.model.simca.param_n_components_range",
      effectKey: "blocks.model.simca.param_n_components_effect",
    },
    {
      paramId: "acceptance",
      labelKey: "blocks.model.simca.params.acceptance",
      defaultText: "dd_simca",
      rangeKey: "blocks.model.simca.param_acceptance_range",
      effectKey: "blocks.model.simca.param_acceptance_effect",
    },
    {
      paramId: "alpha",
      labelKey: "blocks.model.simca.params.alpha",
      defaultText: "0.05",
      rangeKey: "blocks.model.simca.param_alpha_range",
      effectKey: "blocks.model.simca.param_alpha_effect",
    },
  ],
  uses: [
    { modality: "NIR", textKey: "blocks.model.simca.use_nir" },
    { modality: "IR", textKey: "blocks.model.simca.use_ir" },
    { modality: "Raman", textKey: "blocks.model.simca.use_raman" },
  ],
  limits: [
    "blocks.model.simca.limit_small_class",
    "blocks.model.simca.limit_fitted",
    "blocks.model.simca.limit_components",
    "blocks.model.simca.limit_acceptance",
  ],
  refs: [
    "wold1976simca",
    "pomerantsev2008ddsimca",
    "kucheryavskiy2024ddsimca",
    "jackson1979q",
    "tracy1992t2",
  ],
};

export default simcaLearn;
