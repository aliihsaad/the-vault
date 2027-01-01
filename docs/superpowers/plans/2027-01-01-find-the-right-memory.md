# Find the Right Memory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The memory that answers a question comes first, Vault says so when nothing fits, and a replaced decision never comes before the one that counts now.

**Architecture:** SQLite keeps a full-text index of `memory_items` with triggers, so no code path and no older Vault process can skip it. One function turns a question into ranked memories with the share of the question each one has. Recall, other projects, `may_replace` and `recall-check` all use it. Which memory replaces which is a `supersedes` link, and every reader asks the same small class what counts now.

**Tech Stack:** TypeScript (ESM, strict), better-sqlite3 with FTS5, drizzle, zod 4, MCP SDK 1.32, React, vitest.

**Spec:** `docs/superpowers/specs/2027-01-01-find-the-right-memory-design.md`, approved with option A: the agent adds other words, no AI model.

## Global Constraints

- It has failed if the question set does worse than the design's numbers, a good result is hidden because Vault doubted it, or an older Vault process can make search wrong.
- The rules, exactly as measured: column weights title 4, subject 3, keywords 3, tags 2, summary 2, full text 1, next steps 1, related files 2. Best 30 by `bm25`, then at most +10% for promoted and +10% for new (falling to 0 over a year). A match is clear from a share of 0.4. At most 8 words are expected.
- v0.7.0 must keep working with an upgraded vault, and the index must stay right when it writes.
- No new dependencies. Nothing for the user to click.
- The label never filters. Nothing that was replaced changes its text or status.
- The question set in the repo holds only public and made-up text.
- Repo style: `.js` imports, 2 spaces, single quotes, tests next to the code. Tests come first and must fail for the right reason.
- Never run `pnpm build`: its last step writes outside the repo. Use `pnpm build:packages`.
- The 11 Windows-path tests that fail on Linux before this work are not part of it. Commits are left to the user.

## Review Focus

- A question of only common words ("what was that about"): it isn't a question Vault can search for, so it gets the session-start list and a note that says so, not "nothing saved" (Task 3).
- A chain whose middle is archived or deleted: the oldest decision doesn't come back while the newest one counts (Task 2).
- The words are only in the replaced decision ("why MySQL"): the current one takes its place and the match is still clear (Task 3).
- A whole document pasted as the question: recall stays fast and still uses the agent's keywords (Task 1).
- A vault restored from a backup, where the files know a replacement that the database doesn't: the file check brings it back (Task 2).

---

### Task 1: The index and the search

**Files:** Create `core/src/services/memory-search.service.ts` and test. Modify `database/connection.ts`, `services/memory-file-check.service.ts`, `types/index.ts`, `vault.ts`.

**Interfaces — Produces:**
- Table `memory_search` (FTS5, external content `memory_items`, `porter unicode61`) and triggers `memory_items_index_new`, `memory_items_index_changed`, `memory_items_index_deleted`. Made and filled at the first start, by one process.
- `toSearchWords(...texts): string[]`: lower case, no accents, no memory IDs, no common English words, each once, at most 100.
- `searchMemories(db, words, { project?, notProject?, memoryType?, before? }, limit = 30): SearchHit[]` with `SearchHit = { itemUid, rank, share, matchedWords }`, best first. Discarded memories are never in it.
- `measureMatch(db, words, itemUids): Map<string, { share, matchedWords }>`, `CLEAR_MATCH = 0.4`, `findUnknownWords(db, words, project?): string[]`, `countMatches(db, words, scope): number`.
- `repairSearchIndex(): boolean`: true when it had to build it again. `FileCheckResult` gains `searchRepaired`.

- [ ] Tests: every column is found, word forms, "out" doesn't find "checkout", title before full text, a promoted memory doesn't beat a better match. Save, edit, delete, raw SQL. Quotation marks, `AND`, `*`, `NEAR`, a file path, accents, Cyrillic, Arabic, emoji, an empty question, 50 keywords, a whole document. An old vault without the index, and two processes that open it at once. A damaged index is built again by the check.
- [ ] Run, see them fail, implement, run again.

### Task 2: What replaces what

**Files:** Create `services/memory-replacement.service.ts` and test. Modify `save.service.ts`, `memory-update.service.ts`, `memory-deletion.service.ts`, `agent-duties.service.ts` (briefing, proactive), `file.service.ts`, `memory-file-check.service.ts`, `memory-file-queue.service.ts`, `rules/validation.ts`, `types/index.ts`.

**Interfaces — Produces:**
- `readReplacements(db): Replacements` with `currentOf(itemUid): string` (itself when nothing replaced it) and `replacedBy(itemUid): string[]` (all it stands for now, newest first).
- `setSupersedes(db, itemUid, olderUids)`, inside a transaction. Refuses an unknown memory, itself, another project and a circle, and names the reason. An empty list undoes it.
- `suggestReplaced(db, item): MemoryItem[]`: up to 3 older decisions of the project that still count, by title and subject, with a clear match.
- `SaveMemoryInput.supersedes`, `MemoryUpdates.supersedes`, `SaveMemoryResult.mayReplace`. `MemoryItemDetail` gains `supersedes` and `replacedBy`. The file's header gains `supersedes`.
- `ProjectBriefing.replacedLeftOut: number`.

- [ ] Tests: a chain, two that replace the same one, a circle, another project, an unknown ID. The newer one archived, waiting for deletion, deleted, restored. The middle of a chain archived or deleted. Projects merged, memories merged. An open loop of a replaced memory stays listed. An exact repeat of a save with `supersedes` names it when it isn't there. `may_replace` for a decision, not for a summary. A restored backup.
- [ ] Run, see them fail, implement, run again.

### Task 3: Recall

**Files:** Create `services/recall-answer.service.ts` and test. Modify `retrieve.service.ts`, `ranking.service.ts`, `enrichment.service.ts`, `agent-duties.service.ts`, `promotion.service.ts` (only if the use rule needs it), `types/index.ts`, and the tests that describe the old behaviour.

**Interfaces — Produces:**
- `findAnswers(db, query): RecallAnswer` reads only: `{ matches, crossProject, match?, matchNote?, total }`. No AI, no log, no counting.
- `RecallMatch = { item, score, reasons, matchedWords, replaces }`; `signals` goes. `score` is the share from 0 to 100, or the session-start points without a question.
- `MemoryPack.match?: 'strong' | 'weak' | 'none'`, `MemoryPack.matchNote?: string`.
- `ranking.service.ts` keeps only what doesn't depend on a question.

- [ ] Tests: one for each row of the design's "Why" table. Strong, weak and none, with both notes word for word. The first result of a strong match counts as used, nothing else does. Linked memories only next to clear matches. Another project's clear match, and none for a weak one. A memory asked for by ID comes first. AI picks from 30, and can't change score or label. Session start and the briefing without replaced decisions.
- [ ] Run, see them fail, implement, run again.

### Task 4: Tools, command line and desktop app

**Files:** Modify `mcp-server/src/index.ts`, `graphify-tools.ts`, `core/src/services/graphify-recall.service.ts`, `cli/src/index.ts`, `desktop/electron/main.ts`, `desktop/src/types.d.ts` and the views that read recall, with tests.

**Interfaces — Produces:** the reply fields of the design's table, in the snake case the server uses. `decisions`, `plans`, `summaries` and `other` are lists of IDs. `find` filters tags exactly.

- [ ] Tests against the real server for each row of the table, and the size of a reply.
- [ ] Run, see them fail, implement, run again.

### Task 5: Keep measuring

**Files:** Create `tests/search-quality/memories.ts`, `questions.ts`, `noise.ts`, `search-quality.test.ts`; `core/src/services/recall-check.service.ts` and test. Modify `cli/src/index.ts`, `vault.ts`.

**Interfaces — Produces:** `Vault.checkRecall({ project?, limit? }): RecallCheck` with the number of questions, strong, weak, none, and the questions behind the last two. `vault recall-check [--project] [--limit]` prints it. It changes nothing.

- [ ] Tests: the question set at 61, 511 and 4,561 memories, question only and with extra words, against minimum scores. `recall-check` on a log written by v0.7.0 and by this version, each question once, without a trace.
- [ ] Run, see them fail, implement, run again.

### Task 6: Skills and docs

**Files:** Modify `skills/claude-vault-skill.md`, `skills/codex-vault-skill.md`, `tests/skills-contract.test.ts`, `README.md`, `CHANGELOG.md`, `CLAUDE.md`, the prompts in `SettingsView.tsx`.

- [ ] The skills test follows the new steps (extra words, a weak match, `supersedes`) on the real server and fails on today's skills.
- [ ] Write, run again, build the plugin copies.

### Task 7: Check everything

- [ ] Full suite, type checks of all packages, a v0.7.0 process on an upgraded vault, the built server and the command line, the Recall Console in a browser, a reading of the whole diff, the private report.
