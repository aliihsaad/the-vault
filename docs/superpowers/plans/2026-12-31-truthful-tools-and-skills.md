# Truthful Tools and Skills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Vault tool does what it was asked or says why not, "open loop" means one thing everywhere, and every instruction in the skills works when followed.

**Architecture:** One reader in core decides what an open loop is, for memories and dedicated loops alike. The `Vault` class resolves project names and dates at its boundary, so the MCP server, CLI and desktop app share the rules. The MCP server registers every tool through one place that closes its schemas and words its errors. A test starts the real server and checks every tool call written in the skills, README and desktop prompts.

**Tech Stack:** TypeScript (ESM, strict), better-sqlite3, drizzle, zod 4, MCP SDK, React, vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-truthful-tools-and-skills-design.md`, approved with option A: one list, nothing converted.

## Global Constraints

- No tool is removed or renamed, and no reply field disappears. No new database columns. No new dependencies.
- The rules for closing a dedicated loop, and the project gate itself, don't change.
- It has failed if an unfinished loop visible today disappears without the reply saying so, a working client can no longer save, or a dedicated loop can be closed with less proof.
- Dates are stored in UTC. `YYYY-MM-DD` means that whole day in local time.
- Repo style: `.js` imports, 2 spaces, single quotes, tests next to the code. Tests come first and must fail for the right reason.
- Never run `pnpm build`: its last step writes outside the repo. Use `pnpm build:packages`.
- The 11 Windows-path tests that fail on Linux before this work are not part of it. Commits are left to the user.

## Review Focus

- A project name without Latin letters, such as `مشروع`: its slug falls back to `memory`, so it must match by name, never by slug (Task 1).
- A stored snooze that is unreadable or carries another time zone: compared as a moment, and shown when unreadable (Task 2).
- A brain that still holds next steps, for example after a merge: they stay visible (Task 2).
- `status: active` on a closed memory with next steps in a brain: refused, not silently hidden (Task 3).
- An open field such as `source_context`, meant to take any key: still takes any key (Task 5).

---

### Task 1: One helper each for names and dates

**Files:** Create `packages/core/src/utils/closest-match.ts`, `utils/date-input.ts`, `services/project-lookup.service.ts`, each with a test. Modify `services/project-similarity.ts`, `project.service.ts`, `project-classification.service.ts`, `project-lifecycle.service.ts`, `project-gate.service.ts`, `open-loop.service.ts`, `loop-snooze.service.ts`, `open-loop-migration.service.ts`, `index.ts`.

**Interfaces — Produces:**
- `closestMatches(input: string, candidates: readonly string[], limit = 3): string[]`, best first; `levenshtein` moves here.
- `startOfInput(value: string, field: string): string`, `endOfInput(value, field): string`, `futureMoment(value, field): string`. All return UTC ISO or throw `InvalidDateError`, which names the field and the two accepted forms.
- `findProjectRow(db, identifier): ProjectRow | null` by exact name, then ID, then name ignoring case, then slug when the input has one.
- `requireProjectRow(db, identifier): ProjectRow` throws `OpenLoopServiceError('PROJECT_NOT_FOUND', …, { project, closest })`.
- `requireProject(db, identifier): Project` in `project.service.ts` replaces the five private copies.

- [x] Tests: `Shpo` suggests `Shop`; `snoozedUntil` suggests `snoozed_until`; nothing close suggests nothing. `2026-12-31` starts at local midnight and ends at 23:59:59.999; an offset is converted; `yesterday`, `2026-02-31` and an empty text throw. `futureMoment` refuses the past and today's date. `shop`, `SHOP` and the ID find `Shop`; two Arabic names stay two projects; an unknown name throws with the closest.
- [x] Run, see them fail, implement, run again.

### Task 2: One list of open loops

**Files:** Create `services/open-loop-reader.service.ts` and test. Modify `retrieve.service.ts` (its three readers go), `types/index.ts`, `rules/validation.ts`, `vault.ts`, `open-loop-migration.service.ts`, `project-classification.service.ts`, `project-lifecycle.service.ts`, `agent-duties.service.ts`, `index.ts`.

**Interfaces — Produces:**
- `OpenLoopKind = 'memory' | 'dedicated'`; `OpenLoopReason = 'next_steps' | 'debugging' | 'commitment'`.
- `OpenLoop` and `OpenLoopListItem` gain `kind`, `reason`, `state`, `version: number | null`, `snoozedUntil`; `memoryType` becomes `MemoryType | null`. `itemUid` holds the `vl_…` ID for a dedicated loop.
- `openLoopReason(item: { status; nextSteps; routineType }, projectType): 'next_steps' | 'debugging' | null` is the one definition for memories.
- `listOpenLoops(db, input)` and `countOpenLoops(db, input)` gain `includeSnoozed` and return `snoozed`; the count adds `byKind`. `rankOpenLoops(db, project?)` returns `{ loops: OpenLoop[]; snoozed: number }`.
- `countOpenNextSteps(db, projectName): number`, used by classification, lifecycle and telemetry.
- `MemoryPack` gains `openLoopTotal: number`, `snoozedLoops: number`.

- [x] Tests on one vault with every kind: recall, list, count and ranked agree on the same IDs; stale next steps are open; active debugging is open, stale debugging and debugging in a brain are not; snoozed are counted, and shown with `includeSnoozed`; a dedicated loop shows with its next action and version; resolved ones don't show; tags leave out dedicated loops; paging covers both kinds once each. An unreadable snooze shows. Leftover next steps in a brain show.
- [x] Test: the clean-up leaves every open loop alone and still ages the rest. A brain with only closed next steps can be classified. Telemetry counts memory loops as before.
- [x] Run, see them fail, implement, run again.

### Task 3: Closing and snoozing

**Files:** Create `services/dedicated-loop-closure.service.ts` and test. Modify `retrieve.service.ts` (`updateMemory`, `resolveLoop`, `resolveLoopBatch`), `save.service.ts`, `rules/validation.ts` (`RequestLoopSnoozeInputSchema`), `open-loop-errors.ts`, `open-loop.service.ts`, `types/index.ts`.

**Interfaces — Produces:**
- `describeLoopClosure(db, loopUid, outcome): DedicatedLoopClosure` with `loopUid`, `title`, `state`, `version`, `closureCriteria`, `needsVerification: boolean`, `missingEvidence: string | null`, `resumeAfterSnooze: boolean`.
- Reason codes `DEDICATED_LOOP_NEEDS_EVIDENCE` and batch reason `dedicated_loop`.
- `SaveMemoryResult.openLoop: 'next_steps' | 'debugging' | null`.

- [x] Tests: `resolveLoop` on `vl_…` throws with state, version and missing evidence, and changes nothing; the batch reports it and closes the rest; stale and debugging loops close in a batch. A snooze with `+14:00` is stored in UTC and ends on time, for both kinds; a past or unreadable one is refused; `null` clears it. Reactivating a closed memory with next steps in a brain is refused.
- [x] Run, see them fail, implement, run again.

### Task 4: The Vault boundary, briefings and old projects

**Files:** Modify `vault.ts`, `retrieve.service.ts` (`recallContext`), `agent-duties.service.ts`, `project.service.ts` (`addProjectRelationship`), `rules/validation.ts`, `types/index.ts`, `packages/cli/src/index.ts`. Create `vault-boundary.test.ts`.

**Interfaces — Produces:**
- `findMemory`, `getLatest`, `listOpenLoops`, `countOpenLoops`, `getOpenLoops`, `findTasks`, `listProjectProposals`, `getProjectBriefing`, `requestClusterSummary`, `suggestSavePath`, `inventoryLegacyLoopCandidates` resolve the project or throw.
- `MemoryPack.unknownProject?: { name: string; closest: string[] }`.
- `ProjectBriefing` gains `keyKnowledge: MemoryItem[]` and `totals: Record<BriefingSection, number>`.
- `OpenLoopShadowTelemetry.gateEnforced: boolean`, true when the project's state is `gate_active`.

- [x] Tests: each method finds `Shop` as `shop` and refuses `Shpo`; recall on `Shpo` answers with `unknownProject`. A date-only `dateTo` includes today. A brain's briefing holds its canonical memory first, then the others, and says how many there are. Items waiting for deletion stay out. The CLI prints the error and exits with 1.
- [x] Run, see them fail, implement, run again.

### Task 5: Strict, truthful tools

**Files:** Create `packages/mcp-server/src/register-tool.ts`, `tool-errors.ts`, `loop-replies.ts` and tests `strict-tools.test.ts`, `truthful-tools.test.ts`. Modify `index.ts`, `open-loops-v2-tools.ts`, `graphify-tools.ts`, `project-admission.ts`, `startup.ts`.

**Interfaces — Produces:**
- `registerStrictly(server, prepare)`: every later `server.tool(…)` gets closed schemas, the shared error text, and `prepare` before its handler. It replaces `runBeforeEveryTool`.
- `describeError(error): string` turns zod issues into the tool's own field names.
- `toolError(error)` for the catch blocks of `index.ts`.

- [x] Tests through the real server: all 54 tools refuse `not_a_field` and publish `additionalProperties: false`, also in nested objects; `snoozedUntil` is answered with `snoozed_until`; `source_context` takes any key; missing project fields are named `canonical_root` and `memory_purpose`.
- [x] Tests through the real server: every row of the design's table; the refusal for a dedicated loop, its steps followed to the end; the refusal for an old project, followed; snooze set, shown and cleared; the save reply for debugging work and for next steps in a `gate_active` project.
- [x] Run, see them fail, implement, run again.

### Task 6: Desktop app

**Files:** Create `packages/desktop/src/setup-prompts.ts`, `src/project-classification.ts`, `electron/skill-status.ts` with tests. Modify `electron/main.ts`, `electron/preload.ts`, `src/types.d.ts`, `src/open-loop-ui.ts`, `src/cockpit-metrics.ts`, `CockpitOperationsViews.tsx`, `DashboardView.tsx`, `SettingsView.tsx`, `ConnectPanel.tsx`, `app.css`.

**Interfaces — Produces:**
- `SkillState = 'missing' | 'outdated' | 'current'`; `compareSkill(installed: string | null, shipped: string | null): SkillState`; `compareSkillReference(agentsFile: string | null, heading: string, skillPath: string): SkillState`.
- `buildClassifyInput(project, form)` returns the IPC input or the missing field.
- `PROMPT_SNIPPETS` and `SKILL_ENTRIES` move to `setup-prompts.ts`.

- [x] Tests: the three skill states, with Windows line endings ignored; a dedicated loop offers no one-click close or snooze; an unclassified project is labelled `Unclassified` and its form names the missing field; the gate note says what is true.
- [x] Run, see them fail, implement, look at the screens in a browser, run again.

### Task 7: Skills, README and the test that guards them

**Files:** Create `tests/skills-contract.test.ts`, `tests/support/tool-calls.ts`, `tests/fixtures/vault-collab-tools.json`. Modify the four files in `skills/`, `README.md`, `packages/desktop/src/setup-prompts.ts`, `CHANGELOG.md`, `CLAUDE.md`.

- [x] Tests: every `vault_…({ … })` call names a real tool, real fields and allowed values, and has its required fields; every `vault_…` name exists; every tool is explained in both memory skills or on the exclusion list; the Collab list matches the pinned commit; putting `snoozedUntil` back makes the check fail.
- [x] Test through the real server: brain setup, new project, classify, snooze and close, taken from the skill's text.
- [x] Run, see them fail on today's skills, correct the skills, run again.

### Task 8: Whole-branch check

- [x] Full suite, type check of every package, `pnpm build:packages`. Compare failures with the 11 known ones.
- [x] Self-review of the whole diff against the design, then one fix pass.
- [x] New plugin copies for the user to upload, keeping their personal section. Not in the repo.
