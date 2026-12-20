# VibeChem — Quality Assurance & Testing

> Status: v0.4 · Last updated: 2026-11-26 · Owner: Quan (scientific correctness and test infrastructure; agent lenses per docs/QA.md#8-review-checklists)
> v0.4 (tooling v0.5): ponytail's test-amount rule (docs/rules/PRECEDENCE.md); ponytail-review replaces code-review; K removed; risks in `docs/RISKS.md`.
> v0.3: phase mode — step PRs merge automatically into `phase-N` when every check passes, so the automated checks and red-flag stops carry more weight; Quan's full review moves to the phase gate. Nightly also runs on the active phase branch. DoD aligned with docs/QA.md#7-per-step-duties.
> Purpose: (1) tell Quan, without deep coding knowledge, whether the project is healthy; (2) let Claude Code find and fix bugs inside a small area of the code.

## 1. What QA protects (in priority order)
1. **Correct numbers** — every algorithm (ours or reused) matches its definition (METHODS.md) and a reference implementation.
2. **No leakage** — validation results are never optimistic because of the pipeline design.
3. **Reproducibility** — same input + seed → same result, on any core count and OS (within tolerance).
4. **Stability** — the app never loses work; crashes are contained.
5. **Installability** — installers work on clean Windows, macOS, Linux.
6. **Usability** — measured in the user-research studies (owner's project plan).

## 2. Quality levels (when each check runs)
| Level | When | What runs | Who looks |
|---|---|---|---|
| **L1a Checkpoint** | After each checkpoint, before its commit | `check.py --fast --only <area>` | Claude Code |
| **L1b Ready** | Before a step PR is marked ready | Full `check.py --fast`: format, lint, types, boundaries, unit/property/reference/leakage tests, golden pipeline, app unit tests; tiered review per docs/QA.md#reviewer-tiers (`ponytail-review`, plus `silent-failure-hunter` / specialists / `/security-review` / visual check when triggered) | Active runner (must be all PASS) |
| **L2 Step PR CI** | Every push to a step PR (base `phase-N`) | `ci.yml` on Windows, macOS, Linux + native wheels + sanitizer; `installers.yml` when packaging paths change. `merge_step.py` merges only when all are green | Automatic |
| **L2b Phase PR CI** | Every merge into `phase-N` | `ci.yml` on the phase branch (the phase PR shows it) | Quan glances at the phase PR |
| **L3 Nightly** | Every night on `main` and the active `phase-*` branch | Slow tests, nested-CV benchmark, determinism (1 vs N cores), e2e app tests, installers incl. macOS Intel | Failure opens an `S2` issue automatically |
| **L4 Phase gate** | End of each phase | Gate report (docs/rules/WORKFLOW.md#phase-end), manual checklist (§9.1), spot-review of algorithms, risk review (`docs/RISKS.md`: ponytail-audit, ponytail-debt, mle-reviewer, production-audit from Phase 5, infrastructure checklist §8), council go/no-go note, estimate review | Quan |
| **L5 Release** | Before each release | Release checklist (§9.2) on clean machines | Quan |

## 3. Test types
| Type | Purpose | Location | Example |
|---|---|---|---|
| Unit | One function behaves as specified | `packages/*/tests/` mirroring `src/` | SNV of a known 3-point spectrum |
| Property | Invariants hold for random inputs (hypothesis) | same | SNV rows have mean 0, std 1 |
| Reference | Matches an independent implementation or published values within METHODS.md tolerance — **also for wrapped libraries** | `.../tests/reference/` | PLS RMSECV on the public dataset |
| Equivalence | C++ kernel = Python reference | `packages/native/tests/python/` | Kennard–Stone selections identical |
| Leakage | Pipeline design cannot inflate scores | `packages/engine/tests/leakage/` | Random-noise X: nested CV R² ≈ 0 |
| Golden pipeline | End-to-end regression sentinel | `packages/engine/tests/golden/` + `testdata/expected/` | Every node's output hash and final metrics unchanged |
| Determinism | Same results for 1 and N workers | nightly | Nested CV on 1 vs 8 workers |
| API contract | Engine responses match DATA_MODEL.md / OpenAPI | `packages/engine/tests/api/` | `/blocks` schema validation |
| UI unit | Components behave | `app/renderer/src/**/*.test.tsx` | Inspector renders int param with min/max |
| End-to-end | Real user flows in the desktop app (`@playwright/test`, from T0.10) | `app/e2e/` | Import CSV → build PLS → run → see metrics |
| Visual check | Changed screens look right (👁 steps: in all states and with worst-case data) | PR screenshots (not committed) | docs/TOOLS.md#51-visual-check-by-step-type: Playwright CLI screenshots + e2e for new flows; 👁 steps and phase gates add Impeccable critique/audit, break-ui, accessibility-review |
| Installer smoke | App starts after install | `installers.yml`, nightly | Install, launch, `/health` = ready, quit |
| Performance | No speed regressions | `scripts/bench.py`, nightly | Preview < 300 ms; speed-up ≥ 4× on 8 cores |

**Reference tests for reused code:** when a block wraps a library (e.g. chemotools, pybaselines, scikit-learn), the reference value must come from somewhere *other* than that same library — a published value, a hand calculation, or a second implementation — otherwise the test only proves the library agrees with itself.

**Helpers** (`vibechem_core.testing`, T0.07): `assert_close(actual, expected, rtol=, atol=)` for every numeric comparison (tolerances always explicit, from METHODS.md); `assert_reference(method=, dataset=, actual=, expected=, rtol=, atol=, source=)` for reference tests — each call becomes a row of `reports/reference_report.md`; `node_hash` + `check_golden(data_regression, hashes, path)` for golden node snapshots (pytest-regressions; `--force-regen` rewrites them, a red flag in §4); `load_hypothesis_profile()` in each package's `tests/conftest.py` (`ci` profile: derandomized, 200 examples). Package boundaries are import-linter contracts in the root `pyproject.toml`.

**Coverage targets** (enforced by `check.py` from T0.07; line coverage, floored to whole percent): `vibechem_core` ≥ 90 % · `vibechem_engine` ≥ 85 % · renderer ≥ 70 % · every block has ≥ 1 **reference test against an independent value** (mandatory, regardless of coverage; property tests are optional).

**How many tests** (ponytail, docs/rules/PRECEDENCE.md): non-trivial logic (a branch, a loop, a parser, numbers, security, data writes, a bug fix) gets one small test that fails when it breaks; trivial changes get none. For an algorithm block that one test is the reference test above. The golden and leakage suites and every existing test stay. The coverage floors above are still enforced by `check.py`.

## 4. Health signals and red flags
`scripts/check.py` prints this summary; Claude Code pastes it into every step PR and the gate report:
```
VibeChem health summary
format/lint ........ PASS
types .............. PASS
boundaries ......... PASS
tests .............. PASS  (412 passed, 0 failed)
reference report ... PASS  (23/23 within tolerance)
leakage suite ...... PASS
golden pipeline .... PASS  (no node changed)
coverage ........... core 93% | engine 87% | app 74%
```
The **reference report** (`reports/reference_report.md`, regenerated by every check) lists: method · dataset · expected value · VibeChem value · difference · tolerance · source of expected value · PASS/FAIL. If a number looks wrong to Quan, it is a bug even if it says PASS.

**Red flags** — in phase mode each one is a stop (`RED_FLAG`, docs/rules/WORKFLOW.md#stop-conditions) unless the step's own text requires it:
- A tolerance in a test or METHODS.md was loosened.
- A test was deleted, skipped, or marked "expected failure".
- The golden pipeline expected values were regenerated.
- Files outside the step's listed files were changed (beyond tests, docs, CHANGELOG, TASKS.md, PROGRESS.md).
- Something was built from scratch although the step's Reuse line or TECH_STACK.md §11 listed a candidate, without an options table.
- A new dependency appears without a TECH_STACK.md row.
- Coverage of a package dropped.

## 5. Designed so bugs are easy to locate
| Mechanism | How it narrows the search |
|---|---|
| **Mirror test layout** | `src/vibechem_core/blocks/preprocess/snv.py` ↔ `tests/blocks/preprocess/test_snv.py`. A failing test names the module |
| **Package boundaries** (import-linter) | A bug in `core` can only come from `core`; engine bugs can't hide in blocks |
| **External libraries only inside block files** | A bug from a reused library is always in one wrapped block (TECH_STACK.md §3.1) |
| **Package READMEs** | Each package states purpose, public API and dependencies — Claude Code reads one README, not the whole repo |
| **Error codes** | Every error carries a code (DATA_MODEL.md §7) defined in exactly one module; search for the code → origin |
| **Trace IDs + structured logs** | Each run/node/task logs `run_id`, `node_id`, `block_id`; a failing node points to one block file |
| **Golden node snapshots** | The golden test stores each node's output hash; on failure it reports the **first node whose output changed** |
| **Small steps, squash-merged** | One TASKS.md step = one commit on the phase branch; if the phase branch turns red, the cause is the last squash commit |
| **Last green commit** | Nightly records the last green commit; `git bisect` between it and the failing commit finds the exact change |

## 6. Bug protocol
Read this when you fix a bug (`/bug <issue>`). A4 applied (docs/rules/CODING.md#a4-goal-driven-execution).
**ponytail's bug rule applies on top:** before editing, grep every caller of the function you touch, and fix the root cause once in the shared code.
1. **Reproduce**: write the smallest failing test that shows the bug; commit it first. This test is the success criterion.
2. **Locate**, in this order, and stop at the first that points somewhere:
   failing test path (tests mirror source paths) → error code origin (DATA_MODEL.md §7 lists the defining module) → `node_id`/`block_id`/`trace_id` in logs → golden test's first divergent node → `git bisect` between the last green commit and now.
3. **Read only** that module, its package README, its tests and the relevant METHODS.md / DATA_MODEL.md section. If the failure involves a library call, check its documented behaviour for our pinned version with Context7 before assuming a bug.
4. **Explain** the root cause in 2–3 sentences in the PR before changing code. If the cause is inside a reused library, say so; prefer pinning a version, a documented workaround or an upstream issue over patching vendored code.
5. **Fix** in the smallest scope (ponytail); no unrelated refactoring.
6. **Verify**: the new test passes, then the module's tests, then `check.py --fast`. The new test stays as a regression test.
7. **Report** in the PR: Root cause · Fix · Test added · Possibly affected areas. Bug PR title: `[BUG #<issue>] <short description>`; base = the current phase branch.
- A bug found **during** a step that is inside the step's scope: fix it in the step. Outside the scope: open an issue, note it in PROGRESS.md, continue the step.
- A suspected **S1** (silent wrong number, leakage) anywhere: stop (`S1_BUG`) — Quan decides before any further feature work.
- A bug in your own step that CI keeps showing red: up to **2 fix attempts**, then stop (`CI_RED`).

Additional rules:
- Bug fixes branch from and merge into the **active phase branch**. A bug that must reach `main` before the gate (e.g. it breaks the last released build) → Quan decides; Claude Code stops with `QUESTION`.
- If the cause is in a reused library: pin a working version, work around it in our wrapper, and draft an upstream issue for Quan to post — don't patch the library's code inside our repo unless it is vendored.
- Scientific logic → Quan; engine/infra/C++/packaging → Quan, with silent-failure-hunter / cpp-reviewer; an open concern → `docs/RISKS.md` row.

**User bug reports** use the GitHub issue form: steps to reproduce, expected vs actual, "Copy diagnostics" output (versions, OS, last errors, run/node IDs — no user data), and optionally the pipeline file.

## 7. Per-step duties
Quality duties before merging a step (the Definition of Done for every TASKS.md step). Read this when you finish a step.
1. Tests follow ponytail (Precedence table): non-trivial logic gets one small test in the mirrored test file; trivial changes get none. Every algorithm block (including wrapped libraries) has a **reference test against an independent value**. Bugs get a regression test.
2. Run the **full** `uv run python scripts/check.py --fast` until everything is PASS.
3. Regenerate `reports/reference_report.md` (done by `check.py`) and check that new methods appear in it.
4. Paste the **health summary** printed by `check.py` into the PR description.
5. Fill every section of the PR template: TASKS step, files changed, tests added, docs updated, **plan as executed**, **reuse decision** (docs/rules/CODING.md#reuse-first-and-estimate-before-committing), **tools used** (docs/TOOLS.md#5-rules-for-the-tools), estimate vs actual checkpoints, assumptions, anything you were unsure about (including ponytail's "skipped / risk" lines), unrelated issues noticed but not touched.
6. **Diff self-review (tiered):** run the review tier from docs/QA.md#reviewer-tiers (**R0** small low-risk `Size S`, diff ≤ 150 lines → `ponytail-review` only; **R1** standard `Size M`, diff > 150 lines, or error/IO/async boundaries → `ponytail-review` + `silent-failure-hunter`, plus `cpp-reviewer` on `packages/native/**` or `/audit-ui quick` on `app/renderer/**`; **R2** `HARD_PATHS`, `Size L`, 🔒, 👁, `S1_BUG`, T2.05, gates → full specialists + `/security-review` on 🔒 + full visual check on 👁 + cross-platform review). Fix what is in scope and list the rest. Then check the red flags in §4. Any red flag you cannot undo → stop (`RED_FLAG`).
7. If a dependency was added: update TECH_STACK.md §1 and §11 and `THIRD_PARTY.md` (if code was copied) in the same PR. Update `CHANGELOG.md` if behaviour changed.
8. Tick the step in `docs/TASKS.md` (status overview) in the same PR.
9. **Update `docs/PROGRESS.md`** in the same PR: "Now" table and one Step-log row. If a review finding, dependency or ADR leaves a risk open, add a row to **`docs/RISKS.md`**.
10. Delete `docs/handoff/<step-id>.md`, set the Status line to `Status: complete — merging`, remove `in-progress`/`paused` labels, mark the PR **ready for review**.
11. Done also means: only the step's files (plus tests, docs, CHANGELOG, TASKS.md tick, PROGRESS.md) changed; CI green on 3 OS; merged with `merge_step.py` (👤 steps: Quan merges).

## 8. Review checklists
### Reviewer tiers
Review depth scales with **risk, step cost, and diff size** so small, low-risk changes do not pay multi-agent overhead while risky changes keep full multi-lens scrutiny:

| Tier | Trigger | Required review |
|---|---|---|
| **R0 — Small / Low-risk** | `Size S`, diff ≤ 150 changed lines (excluding lockfiles/generated schemas), no `HARD_PATHS`, not 🔒/👁/`S1_BUG`, no error-handling/I/O/async/subprocess changes | **`ponytail-review` only** (single pass on `git diff origin/<phase-branch>...HEAD`). Skip `silent-failure-hunter` and specialist agents. |
| **R1 — Standard** | `Size M`, OR diff > 150 changed lines, OR touches error-handling/I/O/async/subprocess boundaries in `packages/` or `scripts/`, OR `app/` non-👁 UI change | **`ponytail-review` + `silent-failure-hunter`** (for `packages/` or `scripts/`). Add `cpp-reviewer` only if `packages/native/**` C++/CMake changed; add `/audit-ui quick` + screenshots only if `app/renderer/**` changed. |
| **R2 — High-risk** | `HARD_PATHS` (`pick_model.py --check-diff` lists matched paths), `Size L`, `⚑opus`, 🔒, 👁, `S1_BUG`, T2.05, or phase gate | **Full touched-area stack:** `ponytail-review` + `silent-failure-hunter` + area specialists (`cpp-reviewer` on `packages/native/**`, `mle-reviewer` on leakage/splits/metrics/gates, `/security-review` on 🔒, `/audit-ui full` + `break-ui` + `taste-skill` on 👁 + `Hydrogen` multi-viewport/theme/locale sweep). Worker implementation + Master review satisfies author ≠ judge; separate Neon `/review-pr` is optional on demand. |

*Phase 7 batching (`t7-phase7-work`, PR #232):* Workers run fast 10–20 s area proxy checks inside each micro-task; Master runs full `scripts/check.py --fast` plus one Claude Sonnet/Opus audit and `/audit-ui full` once per completed **section** before pushing one checkpoint to PR #232.

**Who reviews what**
Quan is the only human reviewer: everything goes to him (CODEOWNERS), and he spot-checks merged steps and reviews fully at the phase gate. The agent lenses above cover what a second reviewer would; open findings from any tier go into `docs/RISKS.md`.

**Quan — algorithm spot-check (at the phase gate, or any time on a merged step PR)**
1. Do the `# Step N:` comments match the method in the cited paper / METHODS.md?
2. If a library is wrapped: does its definition match METHODS.md (e.g. MSC reference = mean spectrum, SG edge mode)?
3. Are defaults sensible for NIR/Raman/FTIR?
4. Does the reference test use a trusted expected value from an independent source?
5. Is the block marked `fitted` correctly (does it learn anything from data)?
6. Edge cases: constant spectra, one sample per group, missing values, tiny datasets?
A problem found after merge → open an issue (`S1` if a number is wrong) and `/bug` it.

**Infrastructure checklist (Quan at phase gates, with cpp-reviewer and silent-failure-hunter; open items → `docs/RISKS.md`)**
1. Does the change respect package boundaries and the block contract?
2. Error handling: typed errors with codes; no silent failures?
3. Resource safety: memory, threads, file handles, GIL release in C++?
4. API/format changes reflected in DATA_MODEL.md with migrations?
5. Cross-platform: paths, line endings, Windows spawn behaviour, frozen-bundle behaviour?
6. New dependency: licence, maintenance, wheels for all OS on Python 3.14, size impact; was reuse actually considered?

## 9. Manual QA checklists
### 9.1 Phase gate
_(≈ 30 minutes, on Quan's own machine)_
Use the items that exist at that phase:
| Item | From phase |
|---|---|
| 1. Install from the latest CI installer artifact of the phase branch; app starts within 5 s | 0 (skeleton) |
| 2. Run the skeleton/reference pipeline; result matches the reference report | 0 (skeleton), 2 (CLI) |
| 3. Run with 1 core and with all cores; same metrics | 2 |
| 4. Try a leaky pipeline; it is blocked with a clear message | 2 |
| 5. Import the reference CSV; roles suggested correctly ("Import data" in the top bar; e2e: `app/e2e/qa-5-import.spec.ts`, through that screen) | 4 |
| 6. Change one parameter; only downstream blocks re-run (e2e: `app/e2e/qa-6-rerun.spec.ts`) | 4 |
| 7. Cancel a long run; app stays responsive (e2e: `app/e2e/qa-7-cancel.spec.ts`) | 4 |
| 8. Close and reopen the project; everything is restored (e2e: `app/e2e/qa-8-reopen.spec.ts`; results come back from the cache on the next Run) | 4 |
| 9. Switch language EN → JA → VI; no missing strings (e2e: `app/e2e/qa-9-language.spec.ts`; missing keys: `pnpm check:i18n`) | 4 |
| 10. Export a report; numbers and references are correct (e2e: `app/e2e/export.spec.ts` exports the HTML report and the PDF; numbers and references: `packages/engine/tests/api/test_exports_report.py`) | 6 |
UI review at the gate (every phase that changed `app/`): `/audit-ui full` (Emil Kowalski's skills + Taste Skill + `@axe-core/playwright`) over every screen changed in the phase; findings → `docs/RISKS.md` or new steps (docs/TOOLS.md#51-visual-check-by-step-type).
Write findings as GitHub issues labelled `qa-gate`. S1/S2 findings block the phase merge. `docs/RISKS.md` updated (new rows from the gate audits; reviewed rows get a new "Last reviewed" date).

### 9.2 Release (on clean machines/VMs for each OS)
All §9.1 items, plus: first-launch guide works (unsigned app warnings), update check shows the new version, uninstall leaves no running processes, checksums match, macOS Intel and Apple Silicon both tested.

## 10. Severity and triage
| Severity | Definition | Response |
|---|---|---|
| **S1 — Silent wrong result** | Numbers wrong without an error, or leakage | Stop all feature work (`S1_BUG`); fix first; add reference/leakage test; note in release notes |
| **S2 — Crash / data loss** | App or engine crash, project not restorable, nightly red | Fix before the next step in the phase |
| **S3 — Broken feature** | Feature fails with an error | Fix within the current phase |
| **S4 — Cosmetic / UX** | Layout, wording, minor annoyance | Backlog; batch with UI work |

## 11. Health metrics tracked per phase (in the gate report)
Tests passing on 3 OS · coverage per package · blocks with reference tests / total blocks · open S1/S2 bugs (target 0) · nightly pass rate · speed-up on 8 cores · installer size · **estimate accuracy** (planned vs actual checkpoints per step) · reuse ratio (steps that reused/wrapped vs built) · stops per phase by code · **harness & resource signals** (summary of `docs/PROGRESS.md#harness-feedback`: compactions, quota switches, retry loops, false gate denies, review noise).
