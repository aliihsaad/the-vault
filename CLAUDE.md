# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

Vault is a local-first AI memory operating system. It stores structured project memory (decisions, plans, sessions, handoffs, etc.) in a SQLite registry + Markdown files, and surfaces relevant past context when a new AI session starts. It exposes memory operations via MCP tools, a CLI, and an Electron desktop app.

## Commands

```bash
pnpm install                              # Install all workspace dependencies
pnpm build                                # Build every package (tsup for core/cli/mcp, vite+electron for desktop)
pnpm test                                 # Run Vitest once from repo root
pnpm test:watch                           # Run Vitest in watch mode
pnpm lint                                 # TypeScript type-check (tsc --noEmit)

# Per-package dev
pnpm --filter @the-vault/desktop dev      # Start desktop app (Vite + Electron)
pnpm --filter @the-vault/cli dev -- <cmd> # Run CLI directly (e.g. `-- status`, `-- save ...`)
pnpm --filter @the-vault/mcp-server dev   # Start MCP server over stdio
```

Tests go in `packages/*/src/**/*.test.ts` or `tests/**/*.test.ts`. `tests/skills-contract.test.ts` compares every tool call in `skills/`, the README and the desktop prompts with the real MCP server: when a tool changes, change the skills with it. `tests/search-quality/` asks 75 questions with known answers in vaults of up to 4,561 memories, and fails when fewer are answered than before: run it after every change to search or ranking.

## Architecture

### Monorepo layout (pnpm workspace)

- **`packages/core`** (`@the-vault/core`) — The engine. All domain logic lives here. Other packages are thin wrappers.
- **`packages/cli`** (`@the-vault/cli`) — Commander-based CLI test harness. Single file.
- **`packages/mcp-server`** (`@the-vault/mcp-server`) — MCP server over stdio. `index.ts` has the memory and project tools, `project-type-tools.ts` creating projects and their types, `loop-replies.ts` what the tools say about open loops, `graphify-tools.ts` the project graph, `history-tools.ts` the older versions of a memory, `recall-replies.ts` what a recall says about its results and a save about older memories, `confirmed-tools.ts` deleting, merging and answering suggestions, `report-tools.ts` what an agent reports about Vault itself. `failed-calls.ts` records every call that ends with an error. Every tool is registered through `register-tool.ts`, which rejects unknown fields. What only the user may decide goes through `user-decision.ts`: it asks them a question from `questions.ts` with MCP elicitation (`ask-user.ts`).
- **`packages/desktop`** (`@the-vault/desktop`) — Electron + React desktop app (Vite build).
- **`skills/`** — Claude and Codex skill Markdown files (behavioral instructions for how agents should use Vault).
- **`docs/`** — Planning and status docs. `plan.md` at root is the full master plan.

### Core package internals (`packages/core/src/`)

```
vault.ts              — Vault class, main entry point. Must call initialize() before use.
database/
  schema.ts           — Drizzle ORM table definitions (memory_items, projects, tags, memory_links, agent_reports, activity_logs, settings)
  connection.ts       — SQLite via better-sqlite3 + Drizzle. Singleton pattern. WAL mode.
  search-index.ts     — The full-text index (FTS5) over memory_items, and the triggers that keep it up to date. Rebuilds it when it is damaged
services/
  memory-write.service.ts — The one way to change a memory: record, tags, log and file job in one transaction, the file afterwards
  save.service.ts     — Validates and saves a new memory. An exact repeat returns the one that is there
  memory-update.service.ts — Editing, archiving, and putting an older version back
  loop-resolution.service.ts — Closing open loops, one or many
  loop-mark.ts        — When a memory may be marked as an open loop
  loop-hints.service.ts — Which open loops a later memory may have finished. Only hints: nothing closes one by itself
  loop-upgrade.service.ts — Runs at every start. Marks the loops of v0.7 once, and turns its dedicated loops into memories
  memory-history.service.ts — Reads the older versions. A trigger in connection.ts writes them, so no code can skip it
  retrieve.service.ts — findMemory (filter), recallContext (recall), getLatest, getMemoryDetail
  memory-search.service.ts — Finds the memories that have the words of a question, and how much of it each one has
  recall-answer.service.ts — Turns search results into an answer: strong, weak or no match, and the current memory in place of a replaced one
  memory-replacement.service.ts — Which memory takes the place of which (`supersedes` links), and older ones a new one may replace: decisions about the same thing, and near-copies
  recall-check.service.ts — Asks the questions from the activity log again and counts clear answers, and those that were reported as answered wrongly
  report.service.ts   — What went wrong for agents: one row per problem, counted. Only the user decides about it
  report-summary.ts   — Reports as text, for whoever fixes them
  promotion.service.ts — The promoted flag: what promoting does to a memory, and counting real use
  promotion-suggestion.service.ts — Proposes promoting memories in heavy use. Only an accepted proposal promotes
  promotion-repair.service.ts — Runs at every start. Restores what v0.7 and older did to promoted memories
  ranking.service.ts  — The order of results. With a question: how well the words fit, plus at most 10% each for promoted and recent. Without one: what matters most in a project
  file.service.ts     — What a memory's Markdown file says, and reading one back
  memory-path.ts      — Where a memory's file is, whatever computer its path was written on
  open-loop-reader.service.ts — The one list of open loops: memories that someone marked with `openLoop` and that are active or stale. Recall, lists, counts and the desktop app all read it
  actor.service.ts    — Who does something: the user or an agent. requireUser() refuses an agent where only the user may decide
  proposal.service.ts — Suggestions that wait for the user, and carrying out the accepted ones
  project-merge.service.ts — Previews and carries out a merge. project-merge-summary.ts puts it in the user's words
  project-removal.service.ts — What a project holds, and what goes when it is removed
  memory-deletion.service.ts — Deletes memories for good, with every reference to them
  memory-file-queue.service.ts — Writes, moves and removes files after the database change, and tries again at the next start
  memory-file-check.service.ts — Once a day: compares every memory with its file, and repairs without deleting
  replaced-files.ts   — Keeps a copy of a file whose text Vault doesn't know before it is replaced
  discarded.ts        — Archived or waiting for deletion: what recall and lists leave out
  brain-guard.ts      — Keeps open loops out of brain projects
  project.service.ts  — Project CRUD. A project has to exist before anything is saved to it
  project-lookup.service.ts — Finds a project in any casing, and suggests the closest name for an unknown one
  log.service.ts      — Activity logging to DB + JSON log files
  ai-removal.service.ts — Runs at every start. Takes out what v0.7 and older left: tasks, API keys and summaries that AI rewrote
  housekeeping.service.ts — Lets one of the open Vault processes clean up the memories each hour
rules/
  controlled-values.ts — All enums: MEMORY_TYPES, ROUTINE_TYPES, STATUS_VALUES, PRIORITY_VALUES, SOURCE_APPS, LINK_TYPES, ACTION_TYPES + ranking weight maps
  validation.ts       — Zod schemas for save/find/recall/update inputs
  naming.ts           — Slug generation, vault path construction
config/
  vault-root.ts       — Default root: C:\Users\Mini\Vault. Directory structure initialization.
  settings.ts         — Key-value settings in SQLite
types/index.ts        — All TypeScript interfaces (MemoryItem, SaveMemoryInput, RecallQuery, MemoryPack, etc.)
utils/                — UID generation (nanoid), datetime helpers
```

### Desktop app architecture

- **Electron main** (`packages/desktop/electron/main.ts`): Creates Vault instance, registers IPC handlers for vault operations, and manages MCP client setup for external Codex/Claude clients.
- **User actions** (`electron/user-actions.ts`): Everything the user does in the window that Vault records under their name. The window never says who acts.
- **Preload** (`electron/preload.ts`): Exposes `window.vaultAPI` bridge via contextBridge.
- **React renderer** (`src/`): Tab-based UI — Dashboard, Memory Bank, Recall, Activity Logs, Settings. Uses lucide-react for icons.
- External agents should connect through the `vault-memory` MCP server; Vault does not launch Codex or Claude CLI sessions itself.

### Data flow

1. Agent/user invokes MCP tool, CLI command, or desktop UI action
2. All roads lead to `Vault` class methods
3. `Vault` delegates to services (save, retrieve, ranking, file, log, project)
4. Services read/write SQLite via Drizzle ORM and Markdown files under `C:\Users\Mini\Vault/`
5. Every operation is logged to `activity_logs` table

### Key design decisions

- **Registry is source of truth**, not the filesystem. DB for fast retrieval, Markdown files for portability. Only Vault writes those files.
- **"Saved" means saved, "failed" means nothing happened** — change a memory only through `memory-write.service.ts`. A file or log file that can't be written never fails a change that was made.
- **No AI inside** — Vault calls no model and keeps no API key. What needs judgment is left to the agent that saves or recalls: replies name what it should look at, such as `may_replace` and `may_close`.
- **A loop is opened on purpose** — next steps are text until someone marks the memory. Loops nobody touches go quiet, and closing one always needs the user's yes.
- **Words, not vectors** — recall is a full-text search with fixed rules, so the same question gives the same answer. No vector DB and no model. Agents bridge different wording: they add other words in `keywords`, and the skills tell them to.
- **Say when nothing fits** — a recall says `strong`, `weak` or `none`. Only an opened memory or the first result of a strong match counts as used.
- **Controlled vocabulary** — memory types, statuses, priorities, etc. are enforced enums, not free-form.
- **Memory layers**: raw sessions -> structured summaries/decisions -> promoted long-term -> canonical project knowledge.
- **Skills decide, MCP executes** — agent behavior is defined in skill files; MCP tools are pure execution.
- **The user decides what can't be undone** — deleting for good, merging, answering suggestions, and changing a project's type need `vault.userActor()`. Only code that really asked the user may use it: `user-decision.ts` in the MCP server and `electron/user-actions.ts` in the desktop app. Everything else acts as `vault.agentActor(client)`.

## Coding Conventions

- TypeScript strict mode, ESM throughout. Use `.js` extensions in local imports.
- 2-space indent, semicolons, single quotes.
- `PascalCase` for React components, `camelCase` for functions/variables, `kebab-case` for utility filenames.
- All packages build with `tsup` (ESM + dts). Desktop uses Vite + electron-builder.
- JSON columns in SQLite stored as `*Json` fields (e.g. `keywordsJson`, `tagsJson`). Parsed to arrays in the type layer.
