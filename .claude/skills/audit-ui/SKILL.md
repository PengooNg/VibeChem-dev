---
name: audit-ui
description: Audit the running VibeChem UI against the craft rules in docs/UI_GUIDE.md §0 (C1–C16) and Impeccable's anti-slop bans, with Playwright CLI — a deterministic probe for hit areas, radii, tabular numbers, shadows, colours, motion, cursors, layers, focus and layout shift, Impeccable detect on every run, scripted interaction checks and (full) Impeccable critique + audit. Use when Quan types /audit-ui, on 👁 steps, at phase gates, or when asked whether the UI follows the design philosophy. Read-only.
argument-hint: "[quick|full] [contact-sheet|app] [screen or component…]"
allowed-tools: Bash(pnpm --dir app *) Bash(playwright-cli *) Bash(.claude/skills/impeccable/scripts/impeccable detect *) Bash(npx impeccable detect *) Bash(mkdir *) Bash(date *) Read Grep Glob Write
---

# audit-ui — is the UI following UI_GUIDE.md §0?

Read first: `docs/UI_GUIDE.md` §0 (craft rules C1–C16) and only the other sections the scope touches, plus `.claude/skills/impeccable/reference/craft-floor.md` ("Refuse" list = the AI-slop bans). **UI_GUIDE.md is the only design spec**, with one exception (UI_GUIDE §10): an Impeccable ban hit is always reported, even where UI_GUIDE allows the pattern — as a *proposed UI_GUIDE change* for Quan, never silently accepted.

Read-only: this skill changes no code, docs or app data. Fixing happens in the step that owns the component.

## Modes
- `quick` (default; any `app/` step): probe + Impeccable `detect` (deterministic, cheap) + interaction checks on the screens in scope. No Impeccable critique/audit, no break-ui (R4).
- `full` (👁 steps, phase gates): `quick` + Step 5 judgment pass.
- Target `contact-sheet` (default when the scope is the block widget or glyphs; no engine needed) or `app` (everything else).

Every `playwright-cli …` below means `pnpm --dir app exec playwright-cli …` (the permission gate allows `pnpm`; the CLI is an `app/` dev dependency).

## Step 1 · Start the target
Output folder: `.playwright-cli/audit-ui/<YYMMDD-HHMM>/` (git-ignored; never commit screenshots).
- **contact-sheet:** `pnpm --dir app exec vite --config e2e/vite.renderer.config.ts --port 5179 --strictPort` (background), then `pnpm --dir app exec playwright-cli open http://localhost:5179/contact-sheet.html`. Dark: add `?theme=dark`.
- **app:** `pnpm --dir app dev:cdp` (background), then `pnpm --dir app exec playwright-cli attach --cdp=http://localhost:9339` (app/README.md "visual check").
- Either fails to start → stop `MISSING_INPUT` with the error line. Never audit a mock instead.

## Step 2 · Probe every screen × state × theme in scope
Viewports: `resize 1280 800` and `resize 1920 1080` (desktop app; never mobile emulation).
States to visit when the scope has them: empty · loading · normal · error · long JA/VI labels (switch language in the app) · running (start a run, probe **while it runs** so C16 measures the ticking timer) · dark.

For each: `playwright-cli screenshot --filename=<folder>/<screen>-<state>-<theme>-<w>.png`, then
```bash
pnpm --dir app exec playwright-cli --raw run-code --filename=.claude/skills/audit-ui/probe.js > <folder>/<screen>-<state>-<theme>-<w>.json
```
The probe returns pass/warn/fail per rule (C1, C1b, C2, C3, C4, C5, C7a, C7b, C9, C10, C13, C16). `warn` = heuristic: look at the screenshot before calling it a defect. Also run `playwright-cli console error` once per screen; any error is a finding.

**Impeccable detect (anti-slop, every mode)** — once per target and theme, at 1280×800:
- app: `.claude/skills/impeccable/scripts/impeccable detect --cdp 9339 --target localhost --json > <folder>/detect-app-<theme>.json` (keep the window on screen; contrast reads need pixels)
- contact sheet: `.claude/skills/impeccable/scripts/impeccable detect --json http://localhost:5179/contact-sheet.html --viewport 1280x800 > <folder>/detect-sheet-<theme>.json`
- sources of the scope: `.claude/skills/impeccable/scripts/impeccable detect --json app/renderer/src/<scope dir>`
Exit 0 = no findings, 2 = findings. If the launcher has no binary (Impeccable not installed yet: T4.06r step 0), try `npx impeccable detect …`; if both fail, write "deterministic slop scan unavailable" in the report — never "clean". An empty result means "no detector hits", not "good design". Never `live`, `live-server`, `install`, hooks or telemetry (the gate denies them).

## Step 3 · Interaction checks (playwright-cli, app target)
Do only the ones the scope has; record pass/fail with the evidence.
| Rule | Check |
|---|---|
| C8 hover intent | Sweep the pointer over 5 library entries at ~60 ms each → no popover opens. Rest 450 ms on one → it opens. Move diagonally into it → it stays. Leave both → closed within ~250 ms. `Esc` closes. Start a drag on an entry → no popover. Keyboard focus on an entry → it opens at once. |
| C9 cursor | During a wire drag: compatible port highlights, incompatible dims, cursor over an incompatible port is `not-allowed`. Space+drag shows `grabbing`. |
| C12 keyboard | `/` focuses library search · `F` fits all · `Shift+F` fits selection · `Ctrl/⌘+Z` / `Ctrl/⌘+Shift+Z` undo/redo a move · `Esc` cancels a wire · `Del` inside a text field deletes text, not the block · shortcuts do nothing while a JA IME composition is open (type with `keyboard.insertText` inside a field and check no canvas action fired). |
| C10/C11 layers | Open a tooltip, then a dialog: the tooltip closes and never sits above the dialog. Docs/Learn panel open → canvas viewport, zoom and selection unchanged (compare `getViewport()` before/after). |
| C16 progress | While running: the pill's numbers come from `run.progress` / `node.progress` events; a node without progress events shows an indeterminate bar, never a made-up percentage. No Pause control exists (Quan: not wanted). Execution toolbar buttons are icon-only: each shows a hover/focus label and has an accessible name. |

## Step 4 · Trace each failure to code
For every `fail` (and each `warn` you confirm on the screenshot): find the component with Grep (class names, aria-label, i18n key from the probe's description) and name `file:line`. Group duplicates: one finding per root cause, not per element.

## Step 5 · Judgment pass (`full` only)
Things no probe decides: C6 colour = meaning, C11 non-modal first, C14 optical alignment, C15 scientific display (axis units, axis direction label, illustrative data labelled, significant figures), hierarchy and density (UI_GUIDE §1).
- Impeccable `critique` on the screens in scope (Assessment A first, then the detector results from Step 2 as Assessment B — keep them separate, as `critique.md` requires; skip its live-server/overlay part) and Impeccable `audit` on the components with findings. Key question from `critique.md`: could an unrelated product use this screen unchanged? If yes, that is a finding. Never `live`, `init`, `document`, `extract`.
- `ui-ux-pro-max` as a checklist for missing states (hover, active, focus, disabled, loading, error, empty).
- `accessibility-review` once over the screens in scope.
- Not used: Taste Skill (not installed: TOOLS.md §1, "not used" table), Impeccable `bolder`/`delight`/`overdrive`.

## Step 6 · Report
Write `<folder>/report.md` (normal prose, not caveman):
1. Scope, mode, target, viewports, themes, commit SHA.
2. Table: rule · status · evidence (screenshot/json file) · `file:line` · fix (one line) · in scope of the current step? (yes/no).
2b. **Slop table** (Impeccable `detect` + craft-floor bans): pattern · where · `file:line` · ban or default · fix or "needs Quan (UI_GUIDE allows it)".
3. Proposed UI_GUIDE changes (only when a rule itself looks wrong; quote the rule).
4. Not checked and why (e.g. "no running state: engine not started").

Then in chat (caveman, per CLAUDE.md voice): counts `fail / warn / pass` and slop hits, the top 5 fixes, the report path. On a step: in-scope fails are fixed by the step before ready; the rest go to the PR's *Known issues*; at a phase gate, to `docs/RISKS.md`.

## Never
- Never claim an interaction was checked from code reading alone: say "static only".
- Never change thresholds in `probe.js` to make a result pass; a threshold change is a UI_GUIDE §0 change first (Quan).
- Never commit screenshots, probe JSON or the report; attach them to the PR.
- Never use the Playwright MCP server, and never browse outside `localhost`.
