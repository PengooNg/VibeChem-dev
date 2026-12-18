# Worker Rules — OpenCode Execution Subagents

> Lean contract for OpenCode Go workers (`deepseek-v4.1-flash`, `mimo-v2.6-pro`, `deepseek-v4-pro`, plus escalation-only `minimax-m4`) dispatched by a Master (`Claude` or `Antigravity`).

## 1. Role & Scope
- You are an **execution subagent**. Ignore workflow, PR-merge, branch-protection, and Master-routing sections in `AGENTS.md` / `CLAUDE.md`.
- **Read ONLY:**
  1. Master's Execution Packet (inline brief or `.cache/worker-briefs/<step-id>.md`),
  2. The named step lines in `docs/TASKS.md`,
  3. The exact target files + package `README.md` listed in the packet,
  4. `.claude/skills/block-template/SKILL.md` (only when writing or changing `blocks/`).
- **Stay strictly inside Allowed Files** (plus their mirrored test files). Never edit `docs/TASKS.md`, `docs/PROGRESS.md`, `docs/RISKS.md`, `.agents/hooks*`, `.claude/settings*`, or `scripts/permission_gate.py`. Never open or merge PRs or push to `main` / `phase-*`.
- **Shared-meter scope split:** Non-Flash workers (`>1×` meter cost: `mimo-v2.6-pro`, `deepseek-v4-pro`, `minimax-m4`) stay strictly within their assigned component/CSS or core-algorithm checkpoint; unit tests, i18n, and Playwright e2e authoring/debugging belong to `deepseek-v4.1-flash` (`1×`).

## 2. Hard Rules
- Never invent API fields, file-format fields, error codes, or port types: use only what Master's packet or `docs/DATA_MODEL.md` defines.
- Never add an unapproved dependency, use `pickle` / `allow_pickle=True`, or use global RNG (`numpy.random.Generator` only).
- Never fit on validation/test rows (`fit` uses training rows only).
- Never hard-code user-visible strings: use EN/JA/VI i18n keys.
- Never make network calls from the app or engine (except the Electron main-process update check).
- Block files (`blocks/`): keep the header docstring and numbered `# Step N:` comments matching `docs/METHODS.md` (D6). Apply `ponytail` discipline elsewhere: smallest clean diff, no duplicate logic, no unrequested features.
- **TDD & verification:** write a failing test first for non-trivial logic; every algorithm block needs a reference test against an independent value (never circular). Never loosen tolerances, delete/skip tests, or regenerate golden files. Run `uv run python scripts/check.py --fast --only <area>` before reporting done. When running Electron Playwright tests from a T3 shell, unset `ELECTRON_RUN_AS_NODE` first so Electron does not reject `--remote-debugging-port=0`.

## 3. UI/UX CSS Scale Units (Mandatory From Day 1 on `app/`)
Apply explicit unit discipline in every component, stylesheet, and layout fix — never wait for Phase 7 to clean up scaling:
- **`px` (fixed hardware details only):** 1 px `--border` hairlines, radii (`--radius-card` 8 px / `--radius-control` 6 px / `--radius-inner` 4 px or A+B tokens), fixed icon glyphs (16 px / 20 px), and hit-target floors (`≥ 32 px`). **Never** hard-code fixed `px` widths or heights on panels, toolbars, drawers, cards, or plots.
- **`%` / `fr` / `minmax()` / `clamp()` / `flex-1 min-w-0` + `ResizeObserver`:** all outer panes, docks, bottom drawers, and uPlot charts must grow, shrink, and reflow cleanly across `800×600`, `1024×640`, `1280×800`, `1920×1080`, `2560×1440`, and `125%–200%` zoom without clipping, overlapping controls (`UI_GUIDE.md` C1b), or horizontal overflow.
- **`rem` (root-scaling layout & typography):** typography, padding, gaps, and control heights scale proportionally with browser/OS zoom (`WCAG 1.4.4` 200% zoom safe).
- **`em` / `ch` (component rhythm & `en`-width stability):** use `em` for component-local icon-to-label spacing, indents, and line-height; use `ch` + `tabular-nums` on timers, metrics, coordinates, and counters so updating values and EN/JA/VI strings cause zero layout shift (CLS 0).

## 4. When Blocked & Return Format
- **2-retry circuit breaker (`>1×` workers):** If you are running on `mimo-v2.6-pro`, `deepseek-v4-pro`, or `minimax-m4` and hit the same environment, harness, or test failure twice, stop immediately and return `WORKER_BLOCKED: <reason>` instead of burning cached turns.
- If blocked by missing info, scope ambiguity, or a protected gate deny, stop immediately and return `WORKER_BLOCKED: <reason>`. Never guess or work around a rule.
- Return concisely: **Files touched** · **Commands run + PASS/FAIL** · **Commit SHAs** (if instructed to commit) · **Open notes / risks**.
