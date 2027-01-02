# Never Lose Anything Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every edit leaves the version before it behind, a reply always says what really happened, and Vault keeps its Markdown files in step with the database by itself.

**Architecture:** A database trigger stores the old text, so no code path and no older Vault process can skip it. Every change to a memory goes through one function that puts record, tags, log and a file job in one transaction. The file job runs after it and brings the file's place and text in line with the record. A daily check uses the same file code to repair what no longer matches.

**Tech Stack:** TypeScript (ESM, strict), better-sqlite3, drizzle, gray-matter, zod 4, MCP SDK 1.32, React, vitest.

**Spec:** `docs/superpowers/specs/2027-01-01-never-lose-anything-design.md`, approved with option C: files are only copies, and only Vault writes them.

## Global Constraints

- It has failed if any way of changing a memory leaves no old version, a call reports an error after making its change, or the file check removes text that nobody can get back.
- Nothing for the user to click: the check repairs, and the log says what it did.
- v0.7.0 must keep working with an upgraded vault. New tables and triggers may use nothing it can't run, such as functions registered by the app.
- No new dependencies. Stored paths aren't converted.
- The message format `Updated: field, field` in the activity log stays. The promotion repair reads it.
- Repo style: `.js` imports, 2 spaces, single quotes, tests next to the code. Tests come first and must fail for the right reason.
- Never run `pnpm build`: its last step writes outside the repo. Use `pnpm build:packages`.
- The 11 Windows-path tests that fail on Linux before this work are not part of it. Commits are left to the user.

## Review Focus

- A version whose full text was empty: putting it back empties the text again, and isn't taken for "unchanged" (Task 1).
- Two processes change the same memory: the file ends up with the text of the record, not of whoever wrote last (Task 2).
- An exact repeat after AI added tags to the first save: that isn't reported as a difference (Task 3).
- A file whose header can't be read, or that isn't Vault's: it stays untouched and never becomes a memory (Task 4).
- A project that no longer exists, for a file without a memory: the file stays, the log names it, and the next day's check doesn't repeat it (Task 4).

---

### Task 1: Old versions

**Files:** Create `core/src/services/memory-history.service.ts` and test. Modify `database/connection.ts`, `database/schema.ts`, `types/index.ts`.

**Interfaces — Produces:**
- Table `memory_versions`: `id`, `item_uid`, `replaced_at`, `replaced_by` (null: unknown), and one column for each of title, subject, summary, content, next steps, keywords, tags, related files. Null means "didn't change then". An empty `content` means there was none.
- Triggers `memory_items_keep_version` (before update, when one of the eight really changes) and `memory_items_forget_versions` (after delete).
- `listMemoryVersions(db, itemUid): MemoryVersionSummary[]`, newest first: `{ versionId, replacedAt, replacedBy, changed }`.
- `getMemoryVersion(db, itemUid, versionId): MemoryVersion | null`: the summary plus the whole text as it was.
- `countMemoryVersions(db, itemUid): number`, `signLatestVersion(db, itemUid, after, by)`.

- [ ] Tests: each of the eight fields leaves a version with only what changed. Status, priority, use and an unchanged value leave none. Raw SQL, as an old process would run it, leaves one signed by nobody. A version in the middle is rebuilt in full, also with an empty `content`. Deleting removes them. A v0.7.0 schema gets table and triggers when opened.
- [ ] Run, see them fail, implement, run again.

### Task 2: One way to write

**Files:** Create `services/memory-path.ts`, `services/memory-write.service.ts`, `services/memory-update.service.ts`, `services/loop-resolution.service.ts`, each with a test. Modify `memory-file-queue.service.ts`, `file.service.ts`, `memory-record.ts`, `save.service.ts`, `retrieve.service.ts` (everything that writes moves out), `promotion.service.ts`, `promotion-repair.service.ts`, `project-merge.service.ts`, `memory-deletion.service.ts`, `agent-duties.service.ts`, `log.service.ts`, `connection.ts`, `vault.ts`.

**Interfaces — Produces:**
- `locateMemoryFile(stored: string): string`: the stored path, or the same file in the vault that is open. `mapMemoryRow` uses it, so `item.vaultPath` is always real.
- `placeOfMemory(row): string`: folder from project, type and status, name from the title. A name Vault didn't make stays.
- `renderMemoryFile(item): string`, with `outcome` in the header. `replaceFile(path, text)`: a temporary file, then a rename.
- `FileJob`: `{ kind: 'write', itemUid }` replaces `follow`; `remove` stays. A job that an older build saved as `follow` runs as `write`.
- `writeMemories<T>(db, work: (changed: (itemUid) => void) => T): { result: T; filePending: boolean }`: one immediate transaction, then the files. Nothing after the commit can throw.
- `changeMemory(db, logsPath, row, values, { by, log })`, for use inside `work`: updates, signs the version, and logs status, priority and outcome before and after.
- `updateMemory`, `archiveMemory`, `promoteMemory`, `resolveLoop` return `WrittenMemory = MemoryItem & { filePending: boolean }` and take `by`, which the log records.
- `synchronous = FULL`.

- [ ] Tests: for save, update, close, promote, archive and restore, a failure forced at each stage (database locked, trigger that refuses, log file that can't be written, memory file that can't be written). Reply, record and file agree, and a repeat changes nothing twice. The next start writes what waited.
- [ ] Tests: archive and restore move the file there and back. A vault opened from another folder, and one with Windows paths, find, rename, archive and delete their files and create nothing outside.
- [ ] Tests: an interleaved change by a second connection. AI tags are added to the tags of now. `mergeMemoryItems` is all or nothing.
- [ ] Run, see them fail, implement, run again.

### Task 3: Repeats

**Files:** Modify `save.service.ts`, `loop-resolution.service.ts`, `types/index.ts`, with tests.

**Interfaces — Produces:** `SaveMemoryResult` gains `alreadySaved: boolean`, `notApplied: string[]`, `filePending: boolean`.

- [ ] Tests: an exact repeat returns the first memory. Changed, closed or archived since: a new one. Different tags, keywords, files, related items, priority or routine are named, and only if the first one lacks them. Closing again with the same outcome and note changes nothing, also in a batch. With another note it adds that note.
- [ ] Run, see them fail, implement, run again.

### Task 4: The file check

**Files:** Create `services/memory-file-check.service.ts` and test. Modify `vault.ts`, `cli/src/index.ts`, `task-runner.service.ts` (claim).

**Interfaces — Produces:**
- `checkMemoryFiles(db, vaultRoot, logsPath): FileCheckResult` with `checked`, `found`, `written`, `setAside`, `takenIn`, `added`, `left`.
- `Vault.checkMemoryFiles()`, run once a day by one process after the backup. `vault verify` prints the result.
- Setting aside: the old file goes to `backups/replaced-files/<moment>-<name>`. The write job does the same when it meets text it doesn't know.

- [ ] Tests: one for each row of the design's table, one for each reason to leave a file alone, files written by v0.7.0 code, a restored backup with memories saved, edited, closed and deleted after it. A second run does nothing and logs nothing. Two processes: one runs it.
- [ ] Run, see them fail, implement, measure with 6,000 memories, run again.

### Task 5: When AI fails

**Files:** Modify `enrichment.service.ts`, `retrieve.service.ts`, `save.service.ts`, `types/index.ts`, with tests.

**Interfaces — Produces:** `MemoryPack.aiNote?: string`. `reRankWithLLM` and `generateContextSummary` say whether they ran and why not.

- [ ] Tests: a provider that fails gives one line and Vault's own order, and the log says AI wasn't used. AI that is off says nothing. A failed tag suggestion is logged and the save stands.
- [ ] Run, see them fail, implement, run again.

### Task 6: Tools

**Files:** Modify `mcp-server/src/index.ts`, `confirmed-tools.ts`. Create `mcp-server/src/history-tools.ts` and test.

**Interfaces — Produces:** `vault_get_memory_history { item_uid, version_id? }`, `vault_restore_memory_version { item_uid, version_id }`, `content` in `vault_update_memory`, and the reply fields from the design's table. Every change is signed with `clientName(server)`.

- [ ] Tests against the real server, for each row of the table.
- [ ] Run, see them fail, implement, run again.

### Task 7: The desktop app

**Files:** Create `desktop/src/components/MemoryHistory.tsx` and `desktop/src/memory-form.ts` with a test. Modify `MemoryView.tsx`, `VaultAgentView.tsx`, `electron/main.ts`, `preload.ts`, `user-actions.ts`, `types.d.ts`.

**Interfaces — Produces:** `changedFields(before, form): MemoryUpdates`. The main process signs changes as `user`.

- [ ] Tests: the form sends only what changed. An agent's correction and a closed loop survive saving one tag.
- [ ] Run, see them fail, implement, then look at the history in a browser.

### Task 8: Skills, docs, plugins, whole check

**Files:** Modify both skills, `README.md`, `CLAUDE.md`, `tests/skills-contract.test.ts` and its helpers. Rebuild the plugin zips.

- [ ] The skills test fails on the old skills for the new tools, then passes.
- [ ] Full suite, type checks and a v0.7.0 vault opened by the new code and then used by both.
- [ ] Self-review of the whole diff against the spec.
