# VibeChem — Skills, Plugins and Tools

> v0.8 · 2026-12-20 · Phase 7 lean harness reset: pruned 13 redundant/conflicting skills, vendored MIT `taste-skill` (hooks stripped per D1), kept Emil Kowalski's 4 UI skills + `audit-ui` + `ponytail*` + `block-template`, and moved to a two-tier evaluation scheme.
> All items below are **development tools only**. They never become app/engine dependencies (`CLAUDE.md` hard rules).

## 1. Active Roster
| Tool | Kind | Source | Licence | Location |
|---|---|---|---|---|
| `/phase`, `/step`, `/resume`, `/status`, `/bug`, `/mock-test` | workflow commands | ours | GPL-3.0-or-later | `.claude/skills/` & `.agents/skills/` |
| `step-runner` | subagent | ours | GPL-3.0-or-later | `.claude/agents/step-runner.md` |
| `ponytail`, `ponytail-review` | daily core skills (model-invocable) | `DietrichGebert/ponytail` (`THIRD_PARTY.md`) | MIT | `.claude/skills/ponytail*/` |
| `ponytail-audit`, `ponytail-debt` | phase-gate skills (`disable-model-invocation: true`) | same | MIT | `.claude/skills/ponytail-{audit,debt}/` |
| `block-template` | Python block authoring template | ours | GPL-3.0-or-later | `.claude/skills/block-template/` |
| `silent-failure-hunter`, `cpp-reviewer`, `mle-reviewer` | read-only reviewer agents (section audits & gates) | `affaan-m/ECC` (`THIRD_PARTY.md`) | MIT | `.claude/agents/` |
| `audit-ui` | deterministic UI probe (`probe.js`) + `@axe-core/playwright` + Step 5 critique runner | ours | GPL-3.0-or-later | `.claude/skills/audit-ui/` |
| `taste-skill` | UI critique skill (`disable-model-invocation: true`; hooks stripped per D1) | `Leonxlnx/taste-skill` (`THIRD_PARTY.md`) | MIT | `.claude/skills/taste-skill/` |
| `break-ui`, `prototype`, `review-animations`, `animation-performance` | Emil Kowalski's 4 UI skills (`disable-model-invocation: true`) | `emilkowalski/skills` (`THIRD_PARTY.md`) | MIT | `.claude/skills/` |
| `playwright-cli` | browser automation CLI (`disable-model-invocation: true`) | `@playwright/cli` | Apache-2.0 | `.claude/skills/playwright-cli/` |
| Playwright Test + `@axe-core/playwright` | e2e tests & WCAG AA scans | npm devDeps in `app/` | Apache-2.0 / MPL-2.0 | `app/e2e/` |
| Context7 | MCP (library API docs at pinned versions) | `.mcp.json` / Antigravity | — | `context7` / `context7_context7` |
| Permission gate + quiet-test hook | PreToolUse hooks | ours | GPL-3.0-or-later | `scripts/permission_gate.py`, `.agents/hooks/agy_gate.py` |

**Not used (pruned or rejected):**
| Tool | Why dropped |
|---|---|
| `impeccable`, `ui-ux-pro-max` | Replaced in Phase 7 by **Taste Skill** + **Emil Kowalski's 4 skills** + deterministic `audit-ui` (`probe.js` + `@axe-core/playwright`). |
| `caveman` | Retired to avoid style drift and prompt overhead; chat stays concise plain prose (or ASD-STE100 on request). |
| `intent-driven-development`, `loop-design-check`, `product-capability`, `production-audit`, `council` | Redundant prose rituals over modern models; Master writes crisp AC bullets and recommendations directly. |
| `accessibility-review`, `ux-copy`, `testing-strategy`, `architecture`, `documentation` | Replaced by `@axe-core/playwright`, `UI_GUIDE.md` §1.3, `QA.md`, and direct model judgment. |
| `superpowers` plugin | Retired (v0.7); remove `"superpowers@claude-plugins-official": true` from `.claude/settings.json` (Quan-only). |
| `gstack`, `code-review` plugin, `debug`, `deploy-checklist`, Playwright MCP, GitHub MCP | Previously retired (v0.3–v0.5); `playwright-cli` and `gh` cover automation. |

## 2. What Each Active Tool Does
| Tool | When to use |
|---|---|
| **ponytail** / **ponytail-review** | Every code change and section diff review: smallest clean fix, root-cause callers, failing test first. |
| **block-template** | Writing or reviewing files under `packages/core/src/vibechem_core/blocks/`. |
| **silent-failure-hunter** / **cpp-reviewer** / **mle-reviewer** | Once-per-section Claude audit and phase gates (`docs/QA.md#reviewer-tiers`). |
| **ponytail-audit** / **ponytail-debt** | Phase gates only. |
| **audit-ui** | Deterministic `probe.js` + `@axe-core/playwright` (`quick` on UI edits, `full` on section audits & gates). |
| **taste-skill** | Phase 7 UI/UX critique (`references/{craft,interactions,motion,writing,copy-tells}.md`) for visual hierarchy, 60-30-10 color balance, and plain wording. `docs/UI_GUIDE.md` wins on conflicts. |
| **Emil Kowalski's 4 skills** | `break-ui` (worst-case stress data), `review-animations` & `animation-performance` (motion critique), `prototype` (comparing UI options for Quan). |
| **Context7** | Query APIs at the **version pinned in `docs/TECH_STACK.md` §1**, never "latest". |

## 3. Step Map
Every code change uses **ponytail** + fast proxy check inside workers + **tiered review once per section (`docs/QA.md#reviewer-tiers`)**.
| Work type | Active tools |
|---|---|
| Python `blocks/` | `block-template` + Context7 (pinned version) + independent reference test |
| Core / engine / native / scripts | `ponytail-review` + `silent-failure-hunter` (+ `cpp-reviewer` on `packages/native/`, `mle-reviewer` on leakage/splits/metrics) |
| Security-sensitive (🔒) | Manual diff security audit (`127.0.0.1`, token, Origin/CORS, no pickle, path safety, IPC, CSP, size caps) |
| UI/UX (`app/renderer/`, 👁) | `audit-ui` (`probe.js` + `@axe-core/playwright`) + **Taste Skill** + **Emil Kowalski's 4 skills** + Playwright CLI screenshots |
| Phase 7 intake & gate (`T7.99`) | `openpyxl` triage + `layout-stress.spec.ts` + `/audit-ui full` + `mle-reviewer` + `ponytail-audit` + `ponytail-debt` + `check.py --fast` |

## 4. Missing Tools
If a tool is absent, note it and continue with official docs and repo tests. Never guess APIs.

## 5. Rules for the Tools
### 5.1 Visual check by step type
- **Worker micro-task (`app/`):** Fast proxy check (`vitest <file>` + `tsc`). No full 8-minute check inside micro-tasks.
- **Section audit / 👁 / phase gate:** Run `/audit-ui full` (`probe.js` + `@axe-core/playwright` + **Taste Skill** + Emil `break-ui` + `review-animations`/`animation-performance` when motion changes) across `800×600`, `1280×800`, and `1920×1080`, light & dark themes, and active locales. Screenshots live in `.playwright-cli/` (git-ignored, never committed).

### 5.2 Permission gate
Every tool call passes through `scripts/permission_gate.py` (Claude) or `.agents/hooks/agy_gate.py` (Antigravity). Rules are allow or deny only; a deny is final. Protected files (`.claude/settings*.json`, `scripts/permission_gate.py`, `.agents/hooks*`) are Quan-only.

## 6. Dual-platform setup
| Item | Path | Purpose |
|---|---|---|
| Claude instructions | `CLAUDE.md` | Master rules (`Sonnet 5.5` UI/review/default, `Opus 5.5` hard math/architecture/security) |
| Antigravity & OpenCode entry | `AGENTS.md` | Master rules (`Gemini 4 Neon` orchestrator, `Hydrogen` visual sweeps) + Worker override |
| Worker contract | `docs/rules/WORKER.md` | Lean one-page brief + `deepseek-v4.1-flash`-only swarm + 7-field short report |
| Shared skill mount | `.agents/skills.json` | Mounts active `.claude/skills/` onto Antigravity |

### 6.1 Phase 7 Two-Tier Evaluation Scheme
1. **Tier 1 — Fast worker proxy (10–20 s):** Each `deepseek-v4.1-flash` worker runs only targeted tests, lint, typecheck, or micro-benchmarks in an isolated worktree and returns a 7-field report.
2. **Tier 2 — Cleanroom section gate (once per section):** Master integrates disjoint worker branches onto `t7-phase7-work` (PR #232), runs full `uv run python scripts/check.py --fast` + Playwright visual/a11y suite + one Claude Sonnet/Opus audit, fixes defects, and pushes one checkpoint.
