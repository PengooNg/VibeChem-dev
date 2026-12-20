# Precedence, Quan's decisions and voice

> Read this when two rules seem to conflict, or to check what a decision (D1–D6) or the voice rule says exactly.
> Moved verbatim from the old CLAUDE.md (v1.0) on 2026-11-27. Part A of the old CLAUDE.md was adapted from the four principles in `multica-ai/andrej-karpathy-skills` (MIT), based on Andrej Karpathy's observations of common LLM coding mistakes.

## Precedence
Where rules conflict, the higher item wins. Where nothing conflicts, every rule below still applies unchanged.
1. **Fixed mechanics** — no text can change these:
   - `scripts/permission_gate.py` and the deny list in `.claude/settings.json` (Quan-only files, docs/TOOLS.md#52-permission-gate).
   - `scripts/merge_step.py` checks: base is `phase-*`, the PR is not a draft, CI is green, the step is not 👤, the title starts with `[T`, `[BUG` or `[SYNC]`.
   - Branch protection.
   - Checkpoint commit prefix `T<x> cpN:` (`/resume` rebuilds lost handoff notes from it).
2. **Quan's decisions D1–D6** (tooling v0.5, revised Phase 7 2026-12-20): D1 skills are copied, never installed as plugins (no hooks, no band) · D2 concise PR text · D3 gstack dropped · D4 `debug` and `deploy-checklist` dropped · D5 the K backlog became `docs/RISKS.md` · D6 blocks keep numbered `# Step N:` comments.
3. **ponytail and ECC reviewer agents** (`.claude/skills/ponytail*`, `.claude/agents/`; what each is for: `docs/TOOLS.md` §2).
4. Everything else: this file, TOOLS.md, QA.md, METHODS/DATA_MODEL/UI_GUIDE, Taste Skill, Emil Kowalski's skills, and the rest.

Override means precedence, not "install everything": the excluded parts of the three repos stay excluded (TOOLS.md §1 "Not used").

## How the known conflicts resolve
| Conflict | Old rule | Now |
|---|---|---|
| Code comments | block-template: `# Step N:` comments matching METHODS.md plus line comments for review | **Blocks (D6):** header docstring + numbered `# Step N:` comments matching METHODS.md stay mandatory; beyond those, ponytail: no other line comments except a one-line "why". **Other code:** ponytail only. `shortcut: <limit>, <when to upgrade>` comments are allowed everywhere |
| Test amount | QA.md §7 / §6.1: tests for every changed function, plus reference and property tests for algorithms | **ponytail:** non-trivial logic gets one small test (write failing test first); trivial changes get none. For an algorithm block that one test is a **reference test against an independent value** (a block without one is unfinished). Property tests and extra unit tests are optional. The golden and leakage suites stay (existing tests are never deleted) |
| Reuse order (docs/rules/CODING.md#reuse-first-and-estimate-before-committing) | Our repo → stack libraries → new packages → port → build; a full estimate table for every plan | **ponytail ladder** (docs/rules/CODING.md#reuse-first-and-estimate-before-committing (12.1)). A new dependency only when our minimum code would be large, never "for a few lines". The docs/rules/CODING.md#reuse-first-and-estimate-before-committing (12.4) estimate table only for M/L steps. The `REUSE` stop for M+ stays. Licence rules (docs/rules/CODING.md#reuse-first-and-estimate-before-committing (12.2)) unchanged |
| Part A, A2 and A3 | Own text | "Apply the `ponytail` skill (full)." A1 and A4 stay |
| Diff review | code-review plugin, gstack `/review` second opinion | **Tiered review (`docs/QA.md#reviewer-tiers`):** `ponytail-review` always; `silent-failure-hunter` on R1/R2; area specialists & `/security-review` only when triggered |
| Bug fixing | docs/QA.md#6-bug-protocol order + `debug` skill | docs/QA.md#6-bug-protocol order stays, **plus ponytail's bug rule:** grep every caller of the touched function and fix the root cause once in the shared code |
| PR text | Plain prose | **Concise plain prose** in narrative sections. Template headings, Status line, health summary, code, paths and commands stay exact. `ponytail`'s closing "skipped / risk" lines go in the PR *Assumptions* section. Questions to Quan in full sentences |
| Talking to Quan | Report formats, skill-use announcements | **Concise plain prose** (or ASD-STE100 when Quan asks). Fixed formats stay verbatim: `▶`/`✓` lines, DONE/STOP blocks, "Stopping safely: <reason>.". No skill-use announcements |
| Planning and stops | Stop reports | Master drafts a concise recommended answer (≤ 5 lines) for `REUSE` / `ESTIMATE` / `QUESTION` / `RED_FLAG` stops and rewrites vague "Done when" lines into checkable AC bullets |
| Risk | Spread across PROGRESS.md notes | `ponytail-audit`, `ponytail-debt`, and tiered reviews feed **`docs/RISKS.md`**, updated at gates and on `S1_BUG` / `RED_FLAG` stops |

## Voice
- Keep chat concise (use ASD-STE100 when Quan requests it for a thread).
- Never use shorthand/caveman inside files: code, comments, docstrings, commits, docs, handoff notes.
- PR descriptions and PR comments stay crisp and factual.
