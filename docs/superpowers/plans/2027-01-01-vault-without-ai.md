# Vault Without AI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Vault never calls a model and holds no API key. What agents wrote stays theirs, copies are noticed, a project's gate tells every agent, and nothing that came out of a task is lost.

**Architecture:** The code that calls providers is removed, not hidden. `suggestReplaced` also names near-copies, with the same search and limit as recall. Recall and the briefing read the gate from the project row. A repair at every start, built like the promotion repair, puts authors' summaries back, writes asked-for tasks to a file, turns waiting ones into open loops, empties the task table and wipes keys from the database file.

**Tech Stack:** TypeScript (ESM, strict), better-sqlite3 with FTS5, drizzle, zod 4, MCP SDK 1.32, React, vitest.

**Spec:** `docs/superpowers/specs/2027-01-01-vault-without-ai-design.md`, approved with option A for Decision 2: the gate tells every agent.

## Global Constraints

- It has failed if the question set does worse than today, Vault still contacts a provider, a memory or a task result loses text, or an old Vault process that is still open breaks.
- The copy rule, exactly as measured: words of title, subject and summary; same project, any type, older; share of **all** those words at least 0.4 (`CLEAR_MATCH`), rare words counting more; best 10 hits. The rule for decisions stays as it is. At most 3 hints together, and never one that is already replaced.
- The order at the first start: back up, summaries, export, open loops, empty the task table, keys. When the backup or the file can't be written, nothing is changed and the next start tries again.
- The `tasks` table and its triggers stay, empty. `enrichment_enabled` and `background_tasks_enabled` stay as rows with the value false.
- v0.7.0 must keep working next to the new version, and must make no AI call after the first start.
- Settings of the MCP server for providers and tasks are ignored, without an error.
- Log action types for tasks stay, so that old entries still show.
- No new dependencies. Nothing for the user to click.
- Repo style: `.js` imports, 2 spaces, single quotes, tests next to the code. Tests come first and must fail for the right reason.
- Never run `pnpm build`: its last step writes outside the repo. Use `pnpm build:packages`.
- The 11 Windows-path tests that fail on Linux before this work are not part of it. Commits are left to the user.

## Review Focus

- A vault that never used AI or tasks: the first start makes no backup, no file and no log entry (Task 4).
- An old process adds a task after the upgrade, on the same day: the next start writes a second file and leaves the first one alone (Task 4).
- More waiting tasks than a memory can have next steps, or a title that is too long: the loop is made, and the file has all of them (Task 4).
- A waiting task in a brain project, which can't have open loops, or in a project that is gone: it is in the file, at the top (Task 4).
- A gate with no open loop left, or with loops that are all snoozed: the note doesn't ask the agent to finish something that isn't there (Task 3).

---

### Task 1: Saving and recalling without AI

**Files:** Modify `core/src/services/save.service.ts`, `retrieve.service.ts`, `agent-duties.service.ts`, `types/index.ts`, `vault.ts`; `mcp-server/src/index.ts`, `graphify-tools.ts`, `recall-replies.ts`; desktop `RecallView`. Test: `core/src/services/save.service.test.ts`, `retrieve.service.test.ts`; `ai-failures.test.ts` goes.

**Interfaces — Produces:**
- `recallContext(...)` without `contextSummary` and `aiNote`; `MemoryPack` loses both, and `enriched`.
- After a save only `executeProjectReview` still runs in the background. `schedulePostSaveDuties` and `executeDuplicateDetection` are gone.

- [x] Test: saving a near-copy leaves the older memory as it was: `updatedAt`, `relatedItemIds`, versions, log entries and `memory_links`.
- [x] Test: 3 saves with short summaries leave the `tasks` table empty.
- [x] Test: with a provider client set that counts, a save and a recall make 0 calls. (Goes in Task 5, when nobody can set one any more.)
- [x] Run, see them fail, implement, run.

### Task 2: Copies

**Files:** Modify `core/src/services/memory-search.service.ts`, `memory-replacement.service.ts`; desktop `main.ts` (`vault:detectSimilarMemories`), `MemoryView.tsx`; `tests/search-quality/`. Create `tests/search-quality/copies.ts`.

**Interfaces — Produces:**
- `Match.coverage: number`: how much of **all** the words a memory has. `share` stays as it is.
- `suggestReplaced(db, item): MemoryReference[]`, for every memory type.
- `Vault.findSimilarMemories(draft, limit?): SimilarMemory[]`: the copy rule without "only older", for the desktop app. Built with the text of a draft instead of an item ID, because the app asks before anything is saved.

- [x] Test: near-copies 5 of 5 and half reworded 5 of 5 are named, at 61, 511 and 4,561 memories.
- [x] Test: at most 5 hints for the 61 test memories, and all 4 real replacements are among them.
- [x] Test: a copy is named across types; not when it is archived, replaced, newer or in another project.
- [x] Run, see them fail, implement, run.

### Task 3: The gate tells every agent

**Files:** Create `core/src/services/gate-note.service.ts` and test. Modify `retrieve.service.ts`, `agent-duties.service.ts` (`buildProjectBriefing`), `types/index.ts`; `mcp-server/src/index.ts`, `graphify-tools.ts`, `questions.ts`, `open-loops-v2-tools.ts`, `loop-replies.ts`; `core/src/services/project-merge-summary.ts`; `cli/src/index.ts`; desktop `open-loop-ui.ts`.

**Interfaces — Produces:**
- `readActiveGate(db, project): ActiveGate | null`, with `{ project, loops: { loopUid, title }[], openLoops: number }`. At most 5 loops, the most urgent first; snoozed ones are counted apart.
- Replies of `vault_recall_context`, `vault_recall_with_graph_context` and `vault_get_project_briefing` start with `gate_note`.

- [x] Test: gate on with 2 open loops: all three tools start with the note, and it names both loops. Gate off: no `gate_note`.
- [x] Test: the gate is on and no open loop is left: the note says that the user can turn it off.
- [x] Test: no text in the tools, questions or skills says that a gate blocks or refuses tasks.
- [x] Run, see them fail, implement, run.

### Task 4: The first start

**Files:** Create `core/src/services/ai-removal.service.ts` and test, `core/src/database/pre-migration-backup.ts` (from `promotion-repair.service.ts`). Modify `vault.ts` (`initialize`), `config/settings.ts`.

**Interfaces — Produces:**
- `removeAi(db, { dbPath, vaultRoot, logsPath }): boolean`: whether anything was changed. Throws when it can't, and has changed nothing then.
- `backUpBefore(name: string, dbPath: string): string`

- [x] Test, summaries: untouched goes back; edited, deleted stay; archived goes back; rewritten twice goes back to the author's; `updated_at` doesn't change; the AI text is a version; the log names the memory; a second start does nothing.
- [x] Test, tasks: finished, failed, cancelled and waiting ones are in `exports/tasks-<date>.md` with question and result; `post_save_*` ones are not; the table is empty afterwards and still there.
- [x] Test, loops: one per project with the titles as next steps; the cases in Review Focus.
- [x] Test, keys: the key's text is not in the database file, its `-wal` or `-shm` afterwards; both switches are false.
- [x] Test, trouble: the backup or the file can't be written, or Vault stops just before the end: nothing is changed, and the next start does everything once. All steps are one transaction, so there is no state in between. Two processes at once: one file, one loop.
- [x] Run, see them fail, implement, run.

### Task 5: Remove tasks, keys and providers

**Files:** Delete in core `enrichment.service.ts`, `duty-apply.service.ts`, `task.service.ts`, `task-executor.ts`, `task-runner.service.ts`, `openrouter-client.ts`, `project-context-pack.service.ts`, `config/provider-resolution.ts`, `utils/portable-crypto.ts`, `rules/model-routing.ts`, with their tests. Modify `vault.ts`, `index.ts`, `types/index.ts`, `validation.ts`, `settings.ts`, `project-merge.service.ts`, `project-merge-summary.ts`, `project-removal.service.ts`, `agent-duties.service.ts`; `mcp-server/src/index.ts`, `confirmed-tools.ts`, `open-loops-v2-tools.ts`, `loop-replies.ts`, `graphify-tools.ts`; `cli/src/index.ts`.

**Interfaces — Produces:**
- `Vault.startMaintenance()` also runs the hourly clean-up (when switched on, one process per hour) and `suggestPromotions`.
- 47 MCP tools.

- [x] Test: the tool list has none of the nine, and 47 in all.
- [x] Test: the real server with a counting provider on this computer and every old setting in its environment: 0 requests after saves and recalls.
- [x] Test: no source file names a provider's address or `/chat/completions`.
- [x] Test: the clean-up and the promotion suggestions run from the hourly check, and only one of two processes does the clean-up.
- [x] Test: a project with only old task rows counts as empty, and can be removed.
- [x] Move what the deleted tests covered about other things, then delete. Run everything.

### Task 6: The desktop app

**Files:** Delete `VaultAgentView.tsx`, `electron/task-executor.ts` and its test. Modify `electron/main.ts`, `preload.ts`, `user-actions.ts`, `src/types.d.ts`, `App.tsx`, `SettingsView.tsx`, `OverviewCockpitView.tsx`, `CockpitOperationsViews.tsx`, `open-loop-ui.ts`.

- [x] Test: the window's bridge has no channel for tasks, keys, models or chat; every channel the window calls has a handler.
- [x] Every remaining page opened in a browser with data from an upgraded v0.7.0 vault.

### Task 7: Skills, docs and plugin copies

**Files:** `skills/*`, `README.md`, `CHANGELOG.md`, `CLAUDE.md`, `tests/skills-contract.test.ts`, the plugin zips (not in the repo).

- [x] The task chapters go; "look at `may_replace` after every save"; "put the details in `content`"; the gate note.
- [x] The skills test follows the new steps against the real server.

### Task 8: Full checks

- [x] All tests, type checks, `pnpm build:packages`, the question set at all sizes.
- [x] A real v0.7.0 vault upgraded end to end, with an old process open next to it.
- [x] Read the whole diff once as a reviewer, and the design's tables against the result.
