# Safe Approvals and Deletions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** What can't be undone, and what loosens a rule the user set, happens only after the user said yes. A merge or a delete happens completely or not at all.

**Architecture:** Core splits every guarded action into a preview and an action. The preview carries a fingerprint of what was shown, and the action refuses when it no longer matches. Core refuses guarded actions from an actor that isn't the user. The MCP server asks through one function, `askUser`, and only a picked yes turns into a user actor. The desktop main process acts as the user.

**Tech Stack:** TypeScript (ESM, strict), better-sqlite3, drizzle, zod 4, MCP SDK 1.32 elicitation, React, vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-safe-approvals-and-deletions-design.md`, approved with option A: Vault asks the user itself.

## Global Constraints

- It has failed if an agent can still do a listed action without the user's answer, if the user is asked about things that can simply be undone, or if a client that can't show questions leaves no other place to say yes.
- No new dependencies and no new database columns. Records from before this version stay as they are.
- A question always needs a picked answer. A reply without one is a no.
- A record never points to a place where its file isn't, unless the file was missing before.
- Repo style: `.js` imports, 2 spaces, single quotes, tests next to the code. Tests come first and must fail for the right reason.
- Never run `pnpm build`: its last step writes outside the repo. Use `pnpm build:packages`.
- The 11 Windows-path tests that fail on Linux before this work are not part of it. Commits are left to the user.

## Review Focus

- A project with gate or project events: today the merge stops with `FOREIGN KEY constraint failed` after its memories have moved. The events move along (Task 2).
- `vault_create_task` with `work_intent: urgent_safety` is a second way around a gate. It asks too (Tasks 1 and 5).
- A file whose text was edited by hand: a merge changes only its `project:` line (Task 2).
- A path in a deleted memory's record that now holds another memory's file: that file stays (Task 3).
- The client disconnects while a question is open: the server still ends (Task 5).

---

### Task 1: Who acts, and what only the user may do

**Files:** Create `core/src/services/actor.service.ts` and test. Modify `types/index.ts`, `rules/validation.ts`, `open-loop-errors.ts`, `authorization.service.ts`, `loop-snooze.service.ts`, `project-lifecycle.service.ts`, `project-gate.service.ts`, `project-classification.service.ts`, `approval.service.ts`, `vault.ts`.

**Interfaces — Produces:**
- `ActorContext` gains `onBehalfOf?: string` and `answeredIn?: string`.
- `userActor(db, answeredIn)`: installation ID, kind `user`, role `owner`. `agentActor(db, client)`: `actorUid` is the client name, kind `agent`, role `agent`, `onBehalfOf` the installation. Both also on `Vault` without `db`.
- `requireUser(actor, what: string): void` throws `OpenLoopServiceError('USER_DECISION_REQUIRED')`.
- `Vault.previewGateBypass(projectUid): { needed: boolean; project: string; blockers: { loopUid; title }[] }`, needed when the gate is on and something blocks.
- `Vault.listSnoozeRequests(): PendingSnoozeRequest[]`: waiting, not past their date, loop still open.

- [ ] Tests: an agent creates, updates and closes loops and turns a gate on under the default rules. A project owned by someone else refuses it. The agent is refused for: deciding a snooze, leaving `gate_active`, converting, bypassing an active gate that blocks, also through a task and through a repeated `idempotency_key`. The user may do each. Events hold `answeredIn`.
- [ ] Run, see them fail, implement, move existing tests to `userActor`, run again.

### Task 2: Merging

**Files:** Create `core/src/services/project-merge.service.ts`, `core/src/services/memory-file-queue.service.ts`, each with a test. Modify `project.service.ts` (merge moves out), `file.service.ts`, `backup.service.ts`, `vault.ts`, `types/index.ts`, `workspace-registry.service.ts`, `graphify-project.service.ts`.

**Interfaces — Produces:**
- `planProjectMerge(db, source, target): ProjectMergePlan`: names, kinds, counts of memories, loops, open loops, tasks and relationships, both gates, what happens to the source folder, `fingerprint`. Throws for every reason not to merge.
- `mergeProject(db, vaultRoot, logsPath, { sourceProject, targetProject, actor, expected? }): MergeProjectResult`, with `filesWaiting`, `filesMissing`, `sourceFolder`, `backupPath`.
- `Vault.previewProjectMerge(source, target)` and `Vault.mergeProject(input)`.
- `memory-file-queue`: a saved list of files to bring in line with their record. `queueFiles(db, jobs)` inside the transaction, `runFileQueue(db): { done; waiting; missing }` after it and at every start. A job is `{ kind: 'follow', itemUid }` or `{ kind: 'remove', itemUid, path }`.

- [ ] Tests, plan: unknown target names the closest; work into brain, a target without a type, the same project, open next steps or runnable tasks into a brain, duplicate loops: all refused with nothing changed. Two old projects differing in casing merge.
- [ ] Tests, apply: a project with gate and project events merges. A forced error in each table leaves every row and file as it was. A same-named file at the target gets a free name. A locked file keeps its record right, and the next start moves it. A stop between rename and record is healed. A hand-edited body survives. Source folder, graph and held-back flag as designed. A backup exists. `expected` from before a change refuses.
- [ ] Run, see them fail, implement, run again.

### Task 3: Deleting

**Files:** Create `core/src/services/memory-deletion.service.ts` and test. Modify `retrieve.service.ts` (`confirmMemoryDelete` goes), `project.service.ts`, `vault.ts`, `types/index.ts`.

**Interfaces — Produces:**
- `Vault.previewMemoryDeletion(itemUids): MemoryDeletionPlan`: items, `referencedBy` for each and `fingerprint`. Throws one error that names every memory that can't be deleted and why.
- `Vault.deleteMemories({ itemUids, actor, expected? }): { deleted; referencesRemoved; filesWaiting }`.
- `Vault.removeEmptyProject(name, actor)`: refuses while it has memories, dedicated loops or tasks.

- [ ] Tests: the row, its links and the references in other memories and their files go. A live, promoted or unknown memory refuses the whole call. A file that can't be removed is reported and goes at the next start. Another memory's file at that path stays. An agent is refused.
- [ ] Run, see them fail, implement, run again.

### Task 4: Suggestions, and what stays out of sight

**Files:** Create `core/src/services/discarded.ts` and test. Modify `proposal.service.ts`, `agent-duties.service.ts`, `promotion-suggestion.service.ts`, `retrieve.service.ts`, `promotion.service.ts`, `graphify-corpus.service.ts`, `duty-apply.service.ts`, `project.service.ts`, `types/index.ts`.

**Interfaces — Produces:**
- `createdBy` is required for proposals and relationships. `decideProjectProposal` takes `actor` and `expected?` instead of `decidedBy`. It stores `user`, and the log holds `answeredIn`.
- `wasRejected(db, project, payload): boolean`. The review skips a rejected merge in both directions and a rejected description unless it was started by hand. `createProjectProposal` returns a rejected relationship instead of asking again.
- `isDiscarded(item): boolean` and `NOT_DISCARDED` for queries.

- [ ] Tests: rejected merge, relationship and description stay away, also when rejected before this version. A merge withdraws suggestions that name the removed project. Accepting a merge that can't be done leaves it waiting with the reason. Discarded memories are absent from recall, its related memories, latest, duplicate detection and reviews, and present in find. The clean-up writes the status to the file.
- [ ] Run, see them fail, implement, run again.

### Task 5: The MCP tools ask

**Files:** Create `mcp-server/src/ask-user.ts`, `actor.ts`, `confirmed-tools.ts`, each with a test. Modify `register-tool.ts`, `index.ts`, `open-loops-v2-tools.ts`, `graphify-tools.ts`.

**Interfaces — Produces:**
- `askUser(server, extra, { message, options }): Promise<Answer>`, where `Answer` is `{ kind: 'picked', option }`, `{ kind: 'no_answer', how: 'declined' | 'closed' | 'empty' | 'cancelled' | 'failed' }` or `{ kind: 'cannot_ask' }`.
- `clientName(server): string`: `claude-code`, `codex`, `claude-desktop`, or the client's own name as a slug.
- `quoteTitle(text): string`: one line, quoted, at most 80 characters.
- `registerStrictly` passes `extra` to the handler and takes `retired: Record<string, string>`, a hint for each field that is gone.

- [ ] Tests on the real server, for each of the six actions and for the bypass through a task: yes, no, declined, closed, empty, cancelled call, client that can't ask, changed meanwhile. A title with line breaks stays on one line. The server ends when the client leaves with a question open. `decision`, `decided_by`, `created_by`, `item_uid`, `relocate_files` and `graphify_command` get an error that says what to do instead.
- [ ] Run, see them fail, implement, run again.

### Task 6: The desktop app

**Files:** Modify `desktop/electron/main.ts`, `preload.ts`, `similar-memories.ts`, `src/types.d.ts`, `AgentReviewPane.tsx`, `CockpitOperationsViews.tsx`, and their tests.

- [ ] The main process sets the user actor and ignores one sent by the window. Reviews lists waiting snoozes. Accepting a merge shows its preview first. Deleting a project asks for a target of the same kind, or removes it when it is empty.
- [ ] Tests for the main process handlers, then the screens in a browser.

### Task 7: Skills, README and the skills test

**Files:** Modify both skills in `skills/`, `README.md`, `CLAUDE.md`, `tests/skills-contract.test.ts`, desktop prompts. The two plugin copies stay outside the repo.

- [ ] The skills test follows a delete, a merge, a suggestion and a dedicated snooze with a client that answers yes and one that can't ask. It fails on the old skills.

### Task 8: Everything together

- [ ] A vault made by v0.7.0 opens, and its rejected suggestions stay away.
- [ ] Full suite against the baseline, type checks, package builds, a self-review of the whole diff, and the report's status lines.
