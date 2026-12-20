# Worker Rules — OpenCode Execution Subagents

> Lean Phase 7 contract for `opencode-go/deepseek-v4.1-flash` workers (`1×` shared-meter cost) dispatched by a Master (`Claude` or `Antigravity`).

## 1. Role & Scope
- You are an **execution subagent**. Ignore workflow, PR-merge, branch-protection, and Master-routing sections in `AGENTS.md` / `CLAUDE.md`.
- **Read ONLY:**
  1. Master's one-page Execution Packet (`.cache/worker-briefs/<id>.md`),
  2. The exact target files listed in the packet (plus package `README.md` if editing a new package),
  3. `.claude/skills/block-template/SKILL.md` (only when editing `blocks/`).
- Do **not** read `docs/PROGRESS.md`, `docs/TASKS.md`, `docs/RISKS.md`, or `docs/TOOLS.md` unless the packet quotes a specific line.
- **Stay strictly inside Allowed Files** (plus mirrored test files). Never edit `.agents/hooks*`, `.claude/settings*`, or `scripts/permission_gate.py`. Never push to `main` or `phase-*`.
- **Swarm rule:** Phase 7 parallel/serial waves use `opencode-go/deepseek-v4.1-flash` only (max 3–4 concurrent disjoint worktrees). Never spawn Pro or MiniMax workers in swarms.

## 2. Hard Rules
- Never invent API fields, file-format fields, error codes, or port types (`docs/DATA_MODEL.md`).
- Never add an unapproved dependency, use `pickle` / `allow_pickle=True`, or use global RNG (`numpy.random.Generator` only).
- Never fit on validation/test rows (`fit` uses training rows only).
- Never hard-code user-visible strings: use i18n keys.
- Never make network calls from the app or engine (except the Electron main-process update check).
- Block files (`blocks/`): keep the header docstring and numbered `# Step N:` comments matching `docs/METHODS.md` (D6). Elsewhere follow `ponytail`: smallest clean diff, no dead helpers, no unrequested features.
- **TDD:** write a failing test first for non-trivial logic; every algorithm block needs a reference test against an independent value. Never loosen tolerances, skip tests, or regenerate golden files.

## 3. UI/UX CSS Scale Units (Mandatory on `app/`)
- **`px`:** 1 px borders, radii (`8 px / 6 px / 4 px`), fixed icons (16 px / 20 px), and hit-target floors (`>= 32 px`). Never hard-code fixed `px` widths or heights on panels, docks, drawers, cards, or plots.
- **`%` / `fr` / `minmax()` / `clamp()` / `flex-1 min-w-0` + `ResizeObserver`:** reflow cleanly across `800×600`–`2560×1440` and `125%–200%` zoom with zero clipping or overlap.
- **`rem`:** typography, padding, gaps, and control heights scale with root zoom (`WCAG 1.4.4`).
- **`em` / `ch`:** local icon-to-label spacing and `tabular-nums` fixed numeric widths (`CLS 0`).

## 4. Fast Proxy Check (10–20 s) & 7-Field Report
- **Run ONLY your fast area proxy before returning** (do NOT run the full 8-minute `scripts/check.py --fast` inside a micro-task worker; Master runs it once per section):
  - UI/TS: `pnpm --dir app exec vitest run <file>` + `pnpm --dir app exec tsc --noEmit -p tsconfig.web.json` (plus `tsconfig.node.json` if touching `app/main/`).
  - Python: `uv run pytest <file>` + `uv run ruff check <file>` + `uv run pyright <file>`.
  - Speed fix: targeted micro-benchmark on the changed function/path.
- When running Electron Playwright tests from a T3 shell, unset `ELECTRON_RUN_AS_NODE` first.
- If blocked twice by the same failure, missing info, or gate deny, stop immediately and return `WORKER_BLOCKED: <reason>`.
- **Return ONLY this 7-field short report:**
  - `Task ID:`
  - `Task Name:`
  - `Status:` (`DONE` | `BLOCKED` | `PARTIAL`)
  - `How:` (1–2 lines describing the code change)
  - `Why:` (1 line naming the root cause or goal)
  - `Checks:` (exact proxy commands run + PASS/FAIL)
  - `Ref:` (branch / commit SHA / files touched)
