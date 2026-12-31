# Honest Promotion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A memory is promoted only by an explicit decision, promoting never hides open work, and vaults the old logic affected are repaired.

**Architecture:** `promoted` becomes a flag next to the status, enforced by the types. One service owns promoting and counting use; a second turns heavy use into proposals for the existing review queue. A repair runs at start-up in one transaction, decides from the activity log, and leaves Markdown files to a background pass.

**Tech Stack:** TypeScript (ESM, strict), better-sqlite3, drizzle, zod 4, MCP SDK, React, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-honest-promotion-design.md`

## Global Constraints

- Suggest at 10 uses or 3 declared references. At most 10 suggestions wait at once.
- A use is a memory opened in full, or a question relevance of 20 or more.
- `status: "promoted"` stays valid input for save, find and update. No MCP tool is removed or renamed.
- The repair never changes `updated_at`, never deletes, and backs up the database before its first change.
- No new dependencies. Repo style: `.js` imports, 2 spaces, single quotes, tests next to the code.
- Tests come first and must fail for the right reason. The 11 Windows-path tests that fail on Linux before this work are not part of it.
- Commits are left to the user.

## Review Focus

- A closed loop edited or merged after closing, then promoted: it stays closed when the log shows the status was only passed along (Task 5).
- Two Vault processes starting at once on an old vault: one repair, one backup of the old state (Task 5).
- A memory file that is missing, locked, or on another machine's path: the repair continues and creates no stray file (Task 5).
- A suggestion whose memory was archived, deleted or promoted meanwhile: gone from the queue at once (Task 4).
- An un-promoted memory with few uses that others refer to: not archived (Task 3).

---

### Task 1: One place that maps memory rows

**Files:** Create `packages/core/src/services/memory-record.ts`. Modify `retrieve.service.ts`, `agent-duties.service.ts`.

**Interfaces — Produces:** `MemoryRow`, `mapMemoryRow(row): MemoryItem`, `lifetimeUses(item): number`, `persistMemoryFile(item: MemoryItem): void`.

- [x] Move the two identical row mappers and `persistMemoryFile` there. No behaviour change: the existing suite is the test.

### Task 2: Promoted is a flag

**Files:** Create `services/promotion.service.ts` and `.test.ts`. Modify `rules/controlled-values.ts`, `rules/validation.ts`, `types/index.ts`, `retrieve.service.ts`, `save.service.ts`, `agent-duties.service.ts` (merge), `enrichment.service.ts`, `vault.ts`, `index.ts`.

**Interfaces — Produces:**
- `STATUS_VALUES` without `promoted`; `STATUS_INPUT_VALUES = [...STATUS_VALUES, 'promoted']`; type `StatusInput`.
- `MemoryUpdates = Omit<Partial<MemoryItem>, 'status'> & { status?: StatusInput }`.
- `resolvePromotion(row, updates: MemoryUpdates): Pick<Partial<MemoryItem>, 'status' | 'promoted' | 'outcome'>`.
- `promoteMemory(db, logsPath, itemUid): MemoryItem | null`.
- `ACTION_TYPES` gains `demote`.

- [x] Tests: a promoted loop stays in `listOpenLoops`, `countOpenLoops` and `getOpenLoops`, and closes alone and in a batch; `resolved` and `draft` stay as they are; `stale`, `archived`, `pending_delete` become `active`, or `resolved` with an outcome; reopening clears the outcome; `status: 'promoted'` works in save, find and update; an explicit status or `promoted: false` wins over the shorthand; merging keeps the kept memory's status; demoting logs `demote`; saving with AI on never promotes and asks no promotion question.
- [x] Run, see them fail, implement, run again.

### Task 3: Count only real use

**Files:** Create `services/memory-references.ts` and `services/memory-use.test.ts`. Modify `database/schema.ts`, `database/connection.ts`, `types/index.ts`, `promotion.service.ts`, `ranking.service.ts`, `retrieve.service.ts`, `agent-duties.service.ts`, `vault.ts`.

**Interfaces — Produces:** `MemoryItem.useCount: number`; column `use_count INTEGER NOT NULL DEFAULT 0`; `recordUse(db, itemUids: string[]): void`; `MANY_REFERENCES = 3`; `countReferences(db)` and `countDeclaredReferences(db)`, both `Map<string, number>`; `REAL_MATCH_MIN_RELEVANCE = 20`; `getMemoryDetail(db, itemUid, { countUse = true })`.

- [x] Tests: twelve recalls that match nothing count nothing and leave `lastAccessedAt` alone; a real match counts once per recall; linked extras and recalls without a question don't count; opening counts unless `countUse: false`; `accessCount` never grows; 3 lifetime uses or 3 references keep a memory from going stale; an old database gains the column.
- [x] Run, see them fail, implement, run again.

### Task 4: Suggestions

**Files:** Create `services/promotion-suggestion.service.ts` and `.test.ts`. Modify `controlled-values.ts` (`PROPOSAL_TYPES`), `types/index.ts`, `proposal.service.ts`, `promotion.service.ts`, `agent-duties.service.ts` (remove `executeAutoPromotion`), `task-executor.ts`, `vault.ts`, and the three tests that name `executeAutoPromotion`.

**Interfaces — Produces:** payload `{ type: 'promotion'; itemUid: string; title: string; useCount: number; referenceCount: number }`; `suggestPromotions(db, logsPath): ProjectProposal[]`, also `vault.suggestPromotions()`; `canBePromoted(row): boolean`. `listProjectProposals` and `decideProjectProposal` withdraw outdated suggestions themselves.

- [x] Tests: suggested at 10 uses or 3 references, never promoted; automatic links don't count; the 10 strongest wait; rejected, accepted-then-demoted and hand-demoted memories don't return; archiving, deleting or promoting withdraws at once; accepting promotes and leaves the loop open; the rationale reads "Used 14 times".
- [x] Run, see them fail, implement, run again.

### Task 5: Repair

**Files:** Create `services/promotion-repair.service.ts` and `.test.ts`. Modify `vault.ts` (`initialize`, `close`, `reset`).

**Interfaces — Produces:** `repairPromotions(db, dbPath, logsPath): boolean`; `listWaitingFiles(db): string[]`; `writeWaitingFiles(db, itemUids): void`.

- [x] Tests, on vaults written exactly as v0.7.0 wrote them: each row of the spec's table; closed→merged, closed→demoted and closed→"Marked stale: Deploy status page" titles; reopened; closed again; hand-promoted before and after the last automatic run; flag missing next to the status; `updated_at` unchanged; second run changes nothing; later automatic runs by an old process are handled at the next start; backup holds the old state; a failure rolls back and the vault still opens; files written in batches, resumed after an interruption, missing files not created.
- [x] Run, see them fail, implement, run again.

### Task 6: MCP tools, CLI and desktop

**Files:** Modify `mcp-server/src/index.ts`, `cli/src/index.ts`, `desktop/electron/main.ts`, `desktop/electron/preload.ts`, `desktop/src/types.d.ts`, `MemoryView.tsx`, `CockpitOperationsViews.tsx`, `AgentReviewPane.tsx`, `VaultAgentView.tsx`. Create `mcp-server/src/promotion-tools.test.ts`.

- [x] Test through the real server: promote, see the loop still listed, undo with `promoted: false`; list a suggestion, accept one, reject one; `status: "promoted"` in save, find and update; an old vault is repaired on the first call.
- [x] Desktop: `promoted` leaves the status editors, stays in both filters and matches the flag; Demote sends only the flag; Restore keeps closed loops closed; suggestions get their own preview; automatic loads don't count as use.

### Task 7: Skills and docs

**Files:** Modify both files in `skills/`, `README.md`, `docs/protocol-spec.md`, `CLAUDE.md`, `CHANGELOG.md`. Outside the repo: an updated copy of the `vault-memory` plugin.

- [x] Apply section 6 of the spec to all three skill copies. Keep the personal section of the plugin.

### Task 8: Verify

- [x] Full suite against the baseline, type check, package and web builds, the report's original experiments before and after, a repair on a large generated vault for timing, three processes starting at once, the desktop screens with sample data, and a review of the whole diff.
