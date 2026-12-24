---
name: audit-ui
disable-model-invocation: true
description: Audit the running VibeChem UI against docs/UI_GUIDE.md §0 (C1–C16) and §1.3 Color Principle with Playwright CLI (`probe.js`) + `@axe-core/playwright`, plus judgment passes using Emil Kowalski's skills and Taste Skill (`full` mode). Read-only.
argument-hint: "[quick|full] [contact-sheet|app] [screen or component…]"
allowed-tools: Bash(pnpm --dir app *) Bash(playwright-cli *) Bash(mkdir *) Bash(date *) Read Grep Glob Write
---

# audit-ui — deterministic UI checks + Emil Kowalski & Taste Skill critique

Read first: `docs/UI_GUIDE.md` §0 (craft rules C1–C16), §1.3 (Phase 7 Color Principle), and only the sections the scope touches. **UI_GUIDE.md is the only design spec.**

Read-only: this skill changes no code, docs, or app data. Fix findings inside the task that owns the component.

## Modes
- `quick` (default on `app/` edits): `probe.js` + `@axe-core/playwright` check + key interaction checks.
- `full` (section audits, 👁 steps, phase gates): `quick` + Step 5 judgment pass (**Taste Skill** + **Emil Kowalski's skills**).
- Target `contact-sheet` (default for glyphs/stress sheet; no engine needed) or `app` (everything else).

Every `playwright-cli …` below means `pnpm --dir app exec playwright-cli …`.

## Step 1 · Start the target
Output folder: `.playwright-cli/audit-ui/<YYMMDD-HHMM>/` (git-ignored; never commit screenshots).
- **contact-sheet:** `pnpm --dir app exec vite --config e2e/vite.renderer.config.ts --port 5179 --strictPort` (background), then `pnpm --dir app exec playwright-cli open http://localhost:5179/contact-sheet.html` (`?stress` for multi-theme stress workbench).
- **app:** `pnpm --dir app dev:cdp` (background), then `pnpm --dir app exec playwright-cli attach --cdp=http://localhost:9339`.
- Either fails to start → stop `MISSING_INPUT` with the error line. Never audit a mock instead.

## Step 2 · Probe & a11y scan
Viewports: `800×600`, `1280×800`, and `1920×1080` (`layout-stress.spec.ts` covers the full matrix including `2560×1440` and `125%–200%` zoom).
States: empty · loading · normal · error · long JA/VI/ZH labels · running · light & dark themes.

For each state: `playwright-cli screenshot --filename=<folder>/<screen>-<state>-<theme>-<w>.png`, then:
```bash
pnpm --dir app exec playwright-cli --raw run-code --filename=.claude/skills/audit-ui/probe.js > <folder>/<screen>-<state>-<theme>-<w>.json
```
Check `probe.js` output (`C1`, `C1b`, `C2`, `C3`, `C4`, `C5`, `C7a`, `C7b`, `C9`, `C10`, `C13`, `C16`), run `playwright-cli console error`, and run the `@axe-core/playwright` check for WCAG 2.1 AA contrast (`>= 4.5:1` text, `>= 3.0:1` UI/rings per `docs/UI_GUIDE.md` §1.3).

## Step 3 · Interaction checks (playwright-cli, app target)
| Rule | Check |
|---|---|
| C8 hover intent | Sweep 5 library entries (~60 ms each) → no popover. Rest 450 ms → opens. Move into popover → stays. Leave → closes within ~250 ms. `Esc` closes. |
| C9 cursor | Wire drag: compatible port highlights, incompatible dims (`not-allowed`). Space+drag shows `grabbing`. |
| C12 keyboard | `/` searches library · `F` fits · `Ctrl/⌘+Z` undoes · `Esc` cancels · `Del` in text field deletes text only · IME composition ignores canvas shortcuts. |
| C10/C11 layers | Tooltip closes before dialog opens; Learn panel leaves canvas viewport/zoom/selection unchanged. |
| C16 progress | Running pill uses real progress events only; indeterminate bar when absent; icon-only toolbar buttons carry accessible names. |

## Step 4 · Trace each failure to code
Find each root-cause component with Grep and cite `file:line`. Group duplicates once per root cause.

## Step 5 · Judgment pass (`full` only)
- **Taste Skill critique:** Read `.claude/skills/taste-skill/SKILL.md` plus relevant files in `.claude/skills/taste-skill/references/` (`craft.md`, `interactions.md`, `motion.md`, `writing.md`, `copy-tells.md`). Critique visual hierarchy, surface separation (60-30-10 color balance), contrast, typography, and plain wording.
- **Emil Kowalski critique:** Read `.claude/skills/break-ui/SKILL.md` (worst-case stress data: 2,000 spectra, empty dataset, 60-char labels, 1 sample/group), plus `.claude/skills/review-animations/SKILL.md` and `.claude/skills/animation-performance/SKILL.md` whenever motion changes.
- Verify C6 (colour = meaning), C14 (optical alignment), and C15 (scientific units, axis direction, significant figures).

## Step 6 · Report
Write `<folder>/report.md` (plain concise prose):
1. Scope, mode, target, viewports, themes, commit SHA.
2. Table: rule · status · evidence · `file:line` · fix (one line) · in scope (yes/no).
3. Taste Skill & Emil Kowalski critique notes (top 5 high-impact defects).
4. Proposed `docs/UI_GUIDE.md` changes or overlapping asset choices for Quan.
5. Not checked and why.

## Never
- Never claim an interaction was checked from code reading alone.
- Never alter `probe.js` thresholds to make a screen pass (`docs/UI_GUIDE.md` §0 changes first).
- Never commit `.playwright-cli/` screenshots or reports.
- Never browse outside `localhost` or use the Playwright MCP server.
