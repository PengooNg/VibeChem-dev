---
name: vibechem-review-pr
description: >-
  Independent read-only PR review and Layer 3 UX/UI audit on Antigravity (closing
  R18 judge=defendant). Use Gemini 4 Neon for diff/architecture/UX review and
  Gemini 4 Hydrogen for 4-theme x 3-locale screenshots, /audit-ui quick, and CI logs.
---

# VibeChem Independent PR Review & UX Audit (Read-Only)

Read first: docs/rules/MODELS.md, docs/QA.md#8-review-checklists, docs/TOOLS.md#6-dual-platform-setup, docs/UI_GUIDE.md#0-craft-rules-c1c16.

Read-only: never edit repository files or commit during Normal-mode reviews (write report output to chat or artifacts only).

## Procedure
1. **Quota Preflight (Step 0):** Verify weekly usage % for both Claude Code and Antigravity before starting.
2. **Inspect the PR diff:** Run `gh pr view <n>`, `gh pr diff <n>`, and `gh pr checks <n>` (if red, inspect `gh run view --log-failed` on Hydrogen).
3. **Deep code & spec review (Gemini 4 Neon):**
   - Run `.claude/skills/ponytail-review/SKILL.md` logic against the diff.
   - Cross-check against `docs/DATA_MODEL.md`, `docs/METHODS.md`, `docs/ARCHITECTURE.md`, and `CLAUDE.md` hard rules (no pickle, leakage safety, `Generator` instead of global RNG, i18n keys, package boundaries).
   - For touched areas matching the PR's tier (docs/QA.md#reviewer-tiers), apply `.claude/agents/silent-failure-hunter.md`, `.claude/agents/cpp-reviewer.md`, or `.claude/agents/mle-reviewer.md` sequentially, plus the `AGENTS.md` security checklist for 🔒 steps.
4. **Layer 3 UX/UI & visual review (when PR touches `app/`):**
   - **Hydrogen:** Inspect PR screenshots and run `.claude/skills/audit-ui/SKILL.md` (`quick`, or `full` on 👁 steps) across `daylight` / `golden-hour` / `moonlight` / `campfire` and `EN` / `JA` / `VI` at `1280×800` and `1920×1080`.
   - **Neon (+ Browser subagent if live app is running):** Audit live interaction friction, keyboard/IME safety (C12), hover intent (C8), error recovery, and compliance with `docs/UI_GUIDE.md`.
5. **Output:** Return a structured, actionable list grouped into **Must fix** (blocks merge), **Should fix**, and **Risks / follow-ups** (`docs/RISKS.md` candidates) with exact `file:line` references.
