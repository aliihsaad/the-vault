# The Vault

<img src="assets/screenshots/readme-header.png" alt="The Vault - Operational Memory OS for AI Agents" width="100%" />

[![Windows Installer Release](https://github.com/aliihsaad/the-vault/actions/workflows/release-windows.yml/badge.svg)](https://github.com/aliihsaad/the-vault/actions/workflows/release-windows.yml)
![Node](https://img.shields.io/badge/node-22%2B-339933)
![pnpm](https://img.shields.io/badge/pnpm-workspace-F69220)
![Electron](https://img.shields.io/badge/desktop-Electron-47848F)
![MCP](https://img.shields.io/badge/MCP-vault--memory-6D5EFc)
![License](https://img.shields.io/badge/license-MIT-green)

The Vault is a local-first memory operating system for AI-assisted work. It gives coding agents and human operators a durable project memory layer: decisions, handoffs, implementation summaries, project relationships, and recallable context survive across sessions instead of being lost in chat history.

It ships as a TypeScript workspace with a shared core engine, command-line interface, MCP server, and Electron desktop console. Windows releases also bundle their own `vault-memory` MCP runtime, so installed users can connect Codex, Claude Desktop, or Claude Code without keeping the source repo on disk.

The Vault also includes an optional Graphify extension. When enabled for a project, Vault manages the Graphify runtime and artifacts, embeds Graphify's generated project graph in the desktop app, and exposes graph-aware MCP tools so agents can ask structural questions before reading large parts of a repository.

The Vault also includes an optional Vault Collab extension: a live, provider-neutral multi-agent collaboration layer with sessions, roles, handoff inboxes, launch requests, policy packs, and append-only discussions over its own separate local SQLite store (the memory engine only reads it). Agents coordinate by pulling their own inbox via a `receive` work-loop. New workers launch only after explicit user approval; on Windows the app can open a visible PowerShell worker window, and every approved launch still exposes a copyable command fallback.

## The 60-Second Version

- AI agents forget between sessions, even when the project has a long history.
- The Vault stores project memory outside the model, on your machine. It calls no AI model itself and needs no API key: your agents do the thinking.
- Agents ask the Vault MCP server for relevant context instead of reading the whole memory store.
- Graphify can add a local project graph so agents can narrow file reads through graph queries, paths, neighbors, and impact checks.
- Work can continue later from Codex, Claude Desktop, Claude Code, or another MCP client.
- Vault does not silently spawn agents; launch requests require explicit approval and use a visible terminal or copyable command fallback.
- You stay in control because memory is local, inspectable, and important cleanup changes are reviewable.

## How It Feels To Use

| Without The Vault | With The Vault |
| --- | --- |
| Start a new AI session. | Start a new AI session. |
| Re-explain the project state. | The agent recalls the current project state. |
| Rediscover decisions and old bug causes. | The agent sees recent decisions, files touched, and next steps. |
| Repeat handoff work manually. | The agent saves a new handoff for the next session. |

The result is not magic memory. It is a practical continuity layer: the important project facts are saved, ranked, reviewed, and reused when they are relevant.

## Visual Overview

### System Topology

```text
Codex / Claude / Agent
        |
        v
Vault MCP Server
        |
        v
Vault Core
        |
        +--> Memory Store
        +--> Search Index
        +--> Desktop Console
```

### Cross-Agent Continuity

```text
Codex implements change
        |
        v
Vault saves files touched, intent, decisions, next steps
        |
        v
Claude recalls context later
        |
        v
Claude reviews, debugs, or continues the work
```

### Recall Funnel

```text
A question, with other words for the same thing
        |
        v
Word search in every part of every memory
        |
        v
Best answer first, replaced decisions swapped for current ones
        |
        v
Strong match, weak match, or nothing saved
        |
        v
Recall pack in the agent's context
```

### Project Hygiene

```text
Naming drift / duplicate projects
        |
        v
Vault detects related records
        |
        v
Proposal generated
        |
        v
Human review
        |
        v
Canonical project memory
```

## Why It Exists

AI coding sessions are productive but forgetful. The next agent often has to rediscover architecture decisions, bug causes, deployment notes, naming decisions, and unfinished work. The Vault turns that context into structured local memory that can be saved, ranked, recalled, curated, and reused by multiple clients.

The goal is not to replace a repo, issue tracker, or documentation site. The Vault fills the space between them: high-signal operational memory for ongoing work.

## Who This Is For

- Developers using Codex, Claude Code, Claude Desktop, or other MCP-aware tools.
- People juggling multiple projects where decisions and handoffs get scattered.
- AI-assisted workflows that need continuity across sessions and agents.
- Local-first users who do not want memory locked inside one chat product.
- Small teams that want durable implementation context without adopting a heavy knowledge system.

## Real-World Scenarios

### Resume a project after days or weeks

Ask an agent to recall the project before it starts work. The Vault can surface the current phase, latest decisions, open issues, files touched, and saved next steps so the session starts from the real project state.

### Switch between Codex and Claude

One agent can implement a change and save the handoff. Later, another client can recall the same project context through MCP and continue from the saved intent, decisions, and file references.

### Debug with historical context

Before debugging, an agent can recall recent changes, related bug notes, prior fixes, and implementation files. That reduces time spent rediscovering what changed and why.

### Keep project identity clean

Long-running AI work can create naming drift: old project names, duplicate records, or inconsistent casing. The Vault tracks canonical project decisions, detects related records, and supports reviewable merge workflows.

### Use Vault while juggling multiple projects

Inactive projects stay warm. When you return, their decisions, handoffs, and next steps are still available without keeping every detail in your head or in a single chat thread.

## Use Cases

- Continue feature work across Codex, Claude, and desktop sessions without re-explaining the project.
- Save implementation handoffs with exact files touched, decisions made, and next steps.
- Record canonical project decisions such as naming, architecture, release strategy, and integration rules.
- Recall relevant prior context before debugging or changing a feature.
- Maintain project identity when names drift or duplicate project records appear.
- Keep results, summaries, and research attached to the right project.
- Inspect and curate memory through a desktop dashboard instead of raw files.
- Connect MCP clients to one shared local memory source.

## What Makes It Different

The Vault is not:

- a chat history archive
- a generic notes app
- a replacement for GitHub issues or documentation
- memory locked inside one model provider
- a dump of every saved note into every prompt
- an unsupervised Codex or Claude process spawner

The Vault is:

- an external project memory layer
- local-first by default
- MCP-accessible from multiple clients
- ranked and pruned recall for agent context
- cross-agent continuity for AI-assisted work
- project lifecycle hygiene for naming drift, duplicates, and cleanup

## Trust And Control

- Storage is local-first: memory files and SQLite state live on your machine.
- MCP clients receive recall packs, not the entire memory store.
- Destructive cleanup uses lifecycle states and review before final deletion.
- Every edit keeps the text it replaces, whoever made it, and an older version can be put back.
- Client setup backs up existing config files before changing them.
- The desktop setup flow edits only Vault-owned MCP entries and leaves other client config intact.
- The desktop UI lets you inspect saved memory, file placement, activity logs, project proposals, suggested promotions, and pending-delete flows.

## Core Concepts

| Concept | Meaning |
| --- | --- |
| Project memory | Structured records tied to a project: decisions, sessions, plans, handoffs, artifacts, references, and summaries. |
| Recall packs | Ranked, compact sets of relevant memories returned for a task or session. |
| MCP clients | Tools such as Codex, Claude Desktop, and Claude Code that connect to Vault through the `vault-memory` MCP server. |
| Agent skills | Client-facing guide files that teach agents when to recall, when to save, and how to structure memory. |
| Graphify extension | Optional Vault-managed graph runtime that builds project graph artifacts, serves `graph.html`, and powers graph-aware recall. |
| Project hygiene | Naming, relationship, duplicate, and canonical-decision workflows that keep project memory organized. |
| Lifecycle states | Reversible memory states such as `active`, `stale`, `archived`, and `pending_delete` before final deletion. |
| Project types | Every new project is created explicitly as a Work Project or a Brain / Memory-Context project, which never has open loops. Legacy projects stay `unclassified` until governed classification; names never determine type. |

## Feature Overview

| Area | What The Vault Provides |
| --- | --- |
| Structured memory | Saves typed records with project, subject, summary, tags, keywords, priority, status, related files, and next steps. |
| Smart recall | Searches every part of a memory for the words of a question, puts the best answer first, and says whether it is a strong match, a weak one, or nothing at all. |
| Current decisions | A memory can say which older ones it replaces. Recall shows the current one and names the old ones, which stay saved. |
| Graphify extension | Optional project graph integration that detects or installs Graphify, stores artifacts under Vault-managed paths, embeds real `graph.html`, and keeps the rest of Vault working when Graphify is missing or failed. |
| Graph-aware recall | Combines Vault memory recall with Graphify context when a fresh or usable graph exists, while logging graph use, fallback reasons, and token-savings telemetry locally. |
| Vault Collab extension | Optional live collaboration layer: provider-neutral sessions with roles, handoff inboxes, append-only discussions, lease-based ghost cleanup, policy packs, event registry, and permission-gated agent launch — surfaced in a desktop operator cockpit (Needs You plus Work / Agents / Events / Policy / Registry). Uses a separate local SQLite store and pull-based (`receive`) delivery. |
| Desktop console | Electron app with overview, memories, projects, handoffs, decisions, loops, recall, analytics, Graphify, Vault Collab, settings, and inspector tabs. |
| MCP integration | `vault-memory` MCP server for external agents and clients, including memory tools, loop and project tools, and Vault-owned Graphify graph tools. |
| One-click client setup | Desktop Settings -> Client setup can connect Codex, Claude Desktop, and Claude Code to the bundled memory runtime, add Vault Collab as a second MCP server, and install/remove the matching agent guide files. |
| CLI access | Command-line entry point over the same core APIs. |
| Project hygiene | Project descriptions, project listing, naming drift handling, duplicate project merging, and relationship tracking. |
| Lifecycle controls | Reversible memory states such as `active`, `stale`, `archived`, and `pending_delete` before deletion. |
| Your yes | Vault asks you itself before an agent can delete a memory for good, merge projects, answer a suggestion, or change a project's type. The question opens in the client you are using. |
| History | Every change to a memory's text keeps the version before it, with the date and who replaced it. You can put one back in the Memory Bank, and agents can with `vault_restore_memory_version`. |
| File check | Once a day Vault compares every memory with its Markdown file and repairs what differs, without deleting anything. |
| Promotion | A label for memories that matter long-term. It puts them near the top at the start of a session and keeps them from being archived automatically. Vault suggests memories in heavy use; you decide. |
| Project momentum | Per-project week-over-week activity delta (↑/↓/inactive) shown on the Overview to make stagnating projects visible. |
| Open loops | Work that you or an agent marked as unfinished, in one list. Sorted by a derived priority (high/medium/low), with the number of snoozed and quiet ones. |
| Close-the-loop on recall | `vault_recall_context` returns the most urgent open loops at the start of a session and says how many there are in all. After work that links to a loop is saved, Vault asks whether it is done. |
| Local privacy | SQLite database and memory files stay on the user's machine unless the user explicitly pushes or exports them. Saving and recalling send nothing anywhere. |

## Interfaces

The Vault is built around one shared core package and several thin interfaces:

- **Desktop app**: the primary operator UI for installed users.
- **MCP server**: exposes memory tools to Codex, Claude Desktop, Claude Code, and other MCP clients.
- **CLI**: useful for quick local checks and scripts.
- **TypeScript core**: reusable services for saving, recalling, ranking, project maintenance, and settings.

## Screens And Workflows

The desktop app currently includes:

- **Overview**: local memory status, activity, recall, open loops, relationship graph, and project radar in one cockpit.
- **Memories**: search, filter, inspect, edit, and save structured memory items.
- **Projects**: searchable project directory with memory counts, descriptions, workspace signals, and momentum. Deleting a project that holds something asks which project it moves to.
- **Handoffs**: filtered workspace for transfer notes and preserved next actions.
- **Decisions**: promoted project choices and rationale.
- **Loops**: open-loop control surface with project/routine/tag filtering, snooze, open, and resolve actions, and one list of loops that look finished, to close together.
- **Recall**: inspect recall activity, how much of the memory each answer left out, and compact recall logs.
- **Analytics**: operational charts from logs and memory state.
- **Graphify**: choose a project source folder, build or rebuild Graphify artifacts, inspect graph freshness, open reports, and view the real Graphify graph.
- **Vault Collab**: operator cockpit for the optional collaboration extension — Needs You plus Work, Agents, Events, Policy, and Registry tabs. Request agents for a selected project/workspace, approve or reject launch requests, and inspect role/session state.
- **Settings**: configure project reviews and the clean-up of old memories, Graphify and Vault Collab extension detection/install, prompt guides, and client setup.
- **Inspectors**: Activity, Files, and Reviews tabs for operational logs, vault files, and everything that waits for your decision: suggestions, memories to delete, and what went wrong for agents.

### Operations Overview

The Overview is the daily operator surface: live local status, activity, project radar, recent relationship graph, open loops, recall trends, telemetry, and review queues.

![The Vault Operations Overview showing local runtime status, memory footprint, open loops, recall efficiency, activity, relationship graph, and project radar](assets/screenshots/overview-dashboard.png)

### Open Loops

The Loops page turns unfinished work into an explicit queue. Operators can filter by project, routine, and tag, inspect the selected loop, then open, snooze, or resolve it. Loops that look finished are in a list of their own.

![The Vault Open Loops page showing priority metrics, filters, ranked loop queue, selected loop detail, and resolve/snooze actions](assets/screenshots/open-loops.png)

### Recall Efficiency

Recall shows how much prompt context Vault avoided sending to the agent window: estimated tokens saved, candidate pruning, recall volume, signal strength, and a compact signal log. When Graphify is enabled, recall activity also records graph-aware context use so operators can see when the project graph is contributing to the answer path.

![The Vault Recall page showing estimated tokens saved, candidate reduction, recall volume, signal strength, a pruning chart, and compact recall log](assets/screenshots/recall-dashboard.png)

### Graphify Project Graph

The Graph page is now Graphify-aware. Vault keeps Graphify optional, but when it is installed and enabled for a project, Vault stores graph artifacts under managed extension paths, embeds Graphify's generated `graph.html`, preserves the last good graph when rebuilds fail, and asks for a source folder before building projects that do not yet have one.

![The Vault Graphify page showing graph freshness, source folder controls, artifact actions, and the embedded Graphify graph](assets/screenshots/graphify-dashboard.png)

### Vault Collab Cockpit

Vault Collab is a separate live coordination layer for multi-agent work. The desktop cockpit shows approval-needed items, routed handoffs, role-grouped sessions, policy packs, and the event registry. Launches stay permission-gated: after approval, The Vault opens a visible worker terminal on supported Windows builds or leaves a copyable command for manual launch.

![Vault Collab process showing an external coordination session alongside The Vault's live handoff cockpit](assets/screenshots/vault-collab-proccess.png)

![The Vault Collab Work tab showing routed handoffs across available, in-progress, verification, and resolved columns](assets/screenshots/vault-collab-handoffs.png)

![The Vault Collab Agents tab showing role profiles, live sessions, and routed handoffs](assets/screenshots/vault-collab-agents.png)

### Memory Bank

The Memory Bank is the main inspection surface for saved project context: search, filter, select a record, inspect metadata, and review the full saved summary without leaving the desktop console. A memory that was changed also shows its older versions, and you can put one back.

## Install For Normal Use

For Windows users, use the GitHub Release installer:

1. Open the repository's **Releases** page.
2. Download `The-Vault-<version>-win-x64.exe`.
3. Run the installer.
4. Open **The Vault**.
5. Go to **Settings -> Client setup**.
6. Connect Codex, Claude Desktop, or Claude Code.
7. Restart the client so it launches the updated `vault-memory` server.

Do not download the `.blockmap` file unless you are debugging release assets. It is used by updater tooling, not manual installation.

Installed builds store user data separately from the app installation. Updating the app should not delete an existing vault database or memory files.

Upgrading from a 0.2.x build auto-migrates existing Vault MCP entries and the Claude Code skill install path on app startup when a previous Vault connection is detected.

## Install From Source

Requirements:

- Node.js 22 or newer
- pnpm 10 or newer
- Git
- Windows if you want to build the NSIS installer locally

Install dependencies:

```powershell
pnpm install
```

Run the desktop app in development:

```powershell
pnpm --filter @the-vault/desktop dev
```

Run the CLI directly:

```powershell
pnpm --filter @the-vault/cli dev -- status
```

Run the MCP server over stdio:

```powershell
pnpm --filter @the-vault/mcp-server dev
```

## MCP Setup

### Installed Desktop App

Installed releases include a bundled MCP sidecar runtime:

```text
resources/mcp/node.exe
resources/mcp/dist/index.js
```

Use **Settings -> Client setup** in the desktop app. The UI writes only Vault-owned MCP entries such as `vault-memory` and `vault-collab`, leaves other client config entries intact, shows connection status, and includes a troubleshooting panel.

![The Vault Client setup screen showing the bundled MCP runtime, all-client connection status, and troubleshooting details](assets/screenshots/client-setup.png)

### Source Checkout

For development machines using the repo directly:

```powershell
pnpm setup:mcp
```

That command:

- builds `@the-vault/core` and `@the-vault/mcp-server`
- deploys a standalone MCP runtime to `mcp-standalone/`
- verifies an MCP initialize handshake
- backs up existing client config files before editing
- writes `vault-memory` entries for supported clients

Configure only one client:

```powershell
pnpm setup:mcp -- --client codex
pnpm setup:mcp -- --client claude-desktop
pnpm setup:mcp -- --client claude-code
```

Dry-run the setup without changing files:

```powershell
pnpm setup:mcp:dry-run
```

## Agent Skill Guides

The repo includes agent-facing operating guides:

- `skills/claude-vault-skill.md`
- `skills/codex-vault-skill.md`
- `skills/claude-vault-collab-skill.md`
- `skills/codex-vault-collab-skill.md`

Installed releases package these guide files under app resources. The desktop **Client setup** page can install or reference them at:

- Claude Code Vault memory: `%USERPROFILE%\.claude\skills\vault-memory\SKILL.md`
- Claude Code Vault Collab: `%USERPROFILE%\.claude\skills\vault-collab\SKILL.md`
- Codex memory and Collab references: `%USERPROFILE%\.codex\AGENTS.md`

The guides teach agents when to recall, when to save, how to structure memory, how to bootstrap client brain projects, and how to leave work for later.

Client brain projects are provider-specific operating memory, not fixed roles:

- Codex uses `Codex-brain`.
- Claude Code uses `claude-code-brain`.
- Claude Desktop uses `claude-desktop-brain`.

Each guide tells the client to call `vault_list_projects` first. If its brain project is missing, the client creates it with `vault_create_project` and then saves one canonical bootstrap memory in it. It loads the brain with `vault_get_project_briefing` and keeps ordinary implementation facts in the relevant project memory.

**Settings -> Client setup** shows "Update available" when an installed guide differs from the one this version ships. Updating backs up the installed one first. A test compares every tool call in the guides with the tools the server really has.

They also include Graphify routing guidance. For code structure, dependency, path, neighbor, and impact questions, agents should call Vault's Graphify MCP tools first instead of jumping straight to broad file search. Vault remains the interface; agents should not call the raw Graphify CLI during normal use.

Vault Collab has separate opt-in guide files because it is a live coordination layer, not durable memory. Vault MCP stays the memory layer; Vault Collab MCP is the session, attention, handoff, discussion, permission, and launch-request layer when its `vault_collab_*` tools are attached. Clients should read `vault_collab_get_agent_guide` as the live loop, register sessions deliberately, drain their own attention feed, claim handoffs only when idle or user-approved, and save full execution briefs back to Vault memory.

## Graphify Extension

Graphify is integrated as an optional local extension, not vendored into The Vault. Vault owns the lifecycle and policy surface, while Graphify owns graph extraction and the generated graph UI.

What Vault manages:

- runtime detection and install guidance from **Settings -> Extensions -> Graphify**
- per-project source folder selection
- Graphify builds into Vault-managed extension directories
- artifact discovery for `graph.json`, `GRAPH_REPORT.md`, and `graph.html`
- safe desktop embedding of the generated graph
- stale, failed, or missing graph fallback without breaking memory save/recall
- local telemetry for graph-aware recall and token-saving estimates

Graphify adds these agent-facing MCP tools through Vault:

| Tool | Purpose |
| --- | --- |
| `vault_recall_with_graph_context` | Combine ranked Vault memory with graph-guided project context. |
| `vault_graphify_status` | Check runtime, project graph state, freshness, and artifact availability. |
| `vault_graphify_build_project_graph` | Queue or run a project graph build through Vault's managed pipeline. |
| `vault_graphify_query` | Ask a structural graph question for a project. |
| `vault_graphify_get_node` | Fetch a file or symbol node and compact metadata. |
| `vault_graphify_get_neighbors` | Expand context around a known graph node. |
| `vault_graphify_shortest_path` | Find the graph path between two files or symbols. |
| `vault_graphify_explain_impact` | Estimate likely affected files and tests for a proposed change. |

If Graphify is not installed, disabled, stale, or failed, Vault keeps normal memory features working and reports the fallback reason instead of hiding the failure.

## Vault Collab Extension

Vault Collab is an optional, provider-neutral collaboration layer for real-time multi-agent work, kept separate from the memory engine: it uses its own local SQLite store and the Vault core only ever reads it, so memory works identically whether Vault Collab is on, off, or uninstalled.

It lets Codex, Claude Code, and other MCP clients coordinate live:

- Sessions register with a role; the live roster auto-cleans stale/ghost sessions via lease + heartbeat.
- Role profiles describe the session's operating posture, capability scope, and suggested next roles.
- Work is shared as handoffs (publish -> claim -> progress -> resolve) with labels, queues, dependencies, and append-only discussion threads.
- **Pull-based delivery:** each agent drains its own attention feed with `receive`, so coordination never depends on injecting messages into another agent's terminal.
- **Permission-gated launch:** an agent or user can request a new worker for a selected project and workspace. The user approves, rejects, or cancels in the cockpit. On supported Windows builds The Vault opens a visible PowerShell worker window after approval; otherwise it shows the approved command to run manually.
- **Operator cockpit:** Needs You plus Work, Agents, Events, Policy, and Registry tabs show launch approvals, handoff state, session HUDs, role profiles, event streams, policy packs, and the event type registry.

Vault Collab ships as a separate package/repo and connects through its own `vault_collab_*` MCP tools. Connect it from **Settings -> Client setup -> Connect Vault Collab MCP**.

## Memory Model

Common memory types:

- `session`
- `summary`
- `decision`
- `plan`
- `artifact`
- `handoff`
- `reference`

## Memory Quality Principles

A good memory is specific enough to help a future agent act without re-reading the whole repo. Include:

- exact project name
- precise subject
- what changed
- why it changed
- files touched
- decisions made
- next steps
- tags and keywords

High-quality memory improves future recall. Vague saves create vague recall packs; specific saves give agents concrete project state, file context, and next actions.

## Recall Model

**With a question,** Vault looks for its words in every part of a memory: title, subject, keywords, tags, summary, full text, next steps and related files. Rare words count more than common ones, and a word in the title more than one in the full text. Being promoted or recent adds at most 10% each, so an important memory about something else doesn't come first.

Vault compares words, not meanings. Agents therefore add a few other words for the same thing in `keywords`, and the skills tell them to. Nothing leaves your computer for this.

Every answer says how well it fits:

| `match` | Meaning |
| --- | --- |
| `strong` | The best result has at least 60% of the question close together, counting rare words more. With the other words an agent adds, 40% is enough. |
| `weak` | Something has a few of the words, or has them far apart. `match_note` says what is missing. |
| `none` | No memory has any of them. |

**An answer holds what the agent needs, and no more.** Only a strong first result comes in full: its summary, the passage of its full text that has the rest of the question, word for word, its next steps and the files it is about. The next two results have a short excerpt, and the others are one line each. A weak result never has a summary, so it can't be taken for the answer. Where a text is shortened, it says how much is missing.

**Without a question,** as at the start of a session, recall shows what matters most in the project: promoted and canonical memories, decisions, plans and recent work.

**When a decision changes,** the new memory names the older one in `supersedes`. Recall, briefings and lists then show the current one, and recall names the one it replaced. Nothing is deleted, and it can be undone. After every save, Vault names older memories that the new one may replace: those that its text says it replaces, those that say nearly the same, and older versions of a decision or plan. It names clear cases only.

To see how this works out for you, `vault recall-check` asks the questions from your activity log again. It counts strong, weak and missing answers, and lists the questions without a clear one. It also asks those that an agent reported as answered wrongly, and says whether the right memory comes first now. It changes nothing.

Promoted is a label next to the status, so a promoted memory can still be an open loop. Only an explicit decision promotes a memory. When one was opened or was the clear answer to a question 10 times, or 3 others refer to it, Vault suggests it under Reviews, with at most 10 suggestions waiting. Reject one and it isn't suggested again.

An open loop is work that has to be finished later. A memory becomes one only when you or an agent says so, and then it needs a next step that says what is left. Next steps without that are notes: they stay with the memory, and nobody is asked about them.

- **It comes up at the start of every session** until it is closed with an outcome or snoozed until a date.
- **It reminds you to close it.** When an agent saves work that links to a loop, the reply asks whether it is done now. In the lists, a loop names the later memory that may have finished it. Vault only points these out: nothing closes without your yes.
- **It goes quiet** when nobody touches it for 30 days. It leaves the list and is still counted, and both the app and the tools can show it.

In the desktop app, Loops shows everything that looks finished in one list, so you can close the ones you choose together.

The main tools:

| Tool | Purpose |
| --- | --- |
| `vault_save_memory`, `vault_update_memory` | `open_loop: true` opens a loop, and `false` takes it off the list without closing it. The reply to a save names the loops it links to and `may_close`. `snoozed_until` snoozes one, and `null` ends the snooze. |
| `vault_recall_context` | With only a project, returns the most urgent few `open_loops`. Always says how many there are in all. |
| `vault_resolve_loop` | Closes a loop with an outcome: `fixed`, `wont_fix`, `obsolete`, or `duplicate`. |
| `vault_resolve_loop_batch` | Closes many confirmed loops at once and says which ones failed. |
| `vault_list_open_loops` | Lists open loops page by page. `maybe_finished` lists only those that look finished. `include_snoozed` and `include_quiet` add the hidden ones. |
| `vault_count_open_loops` | Counts open, snoozed and quiet loops, optionally grouped by project. |

## What Only You Decide

Agents work for you, but some changes can't be undone or loosen a rule you set. Vault asks you about these itself, and an agent can't answer in your place:

| Change | Tool | If the client can't ask you |
| --- | --- | --- |
| Delete memories for good | `vault_confirm_delete` | They wait under Reviews, Pending deletes. |
| Merge two projects | `vault_merge_project` | It becomes a suggestion under Reviews, Proposals. |
| Accept or reject a suggestion | `vault_decide_project_proposal` | It keeps waiting under Reviews, Proposals. |
| Turn a work project into a brain, or back | `vault_convert_project_type` | Refused. Do it from a client that can ask, such as Claude Code or Codex. |

The question opens in the client you are using, if it supports MCP elicitation. Only an option you pick counts: a closed question or an empty answer changes nothing. If something changed while the question was open, Vault does nothing and says so.

A merge needs two existing projects of the same kind. Vault shows what will move, and backs up its database first.

This protects you from an agent that is mistaken or too eager. It can't stop one that has a terminal and sets out to change Vault's files directly.

## When Vault Itself Goes Wrong

Only the agent sees when a tool fails or an answer is wrong. Vault keeps both, so that they can be fixed:

- **Failed calls are recorded by themselves:** the tool, the error, the client and the version. Not what the agent sent, though an error can quote a name or an ID from it.
- **Agents report the rest** with `vault_report`: a wrong answer, something missing, an error that makes no sense, or an idea.

Both are under Reviews, Reports. The same problem is listed once, with how often it happened. You accept or decline it, and "Copy for an agent" gives the accepted ones as text, as does `vault reports`. One that you marked as done comes back when it happens again. Failed calls that you didn't decide about are forgotten when they stay away for 90 days.

A report changes nothing by itself, and nothing leaves your computer.

## Project Hygiene

The Vault treats project identity as data, not just a folder name. It supports:

- searchable project listing
- project descriptions
- project relationship records
- duplicate and old-name cleanup
- workspace registration
- canonical naming decisions
- merge workflows for duplicated project entries
- desktop delete controls that ask which project the contents move to, show what will happen, and remove an empty project directly

This matters because long-running AI work often creates naming drift across sessions and clients.

## Lifecycle Management

The Vault avoids immediate destructive cleanup. Low-signal records can move through reversible states:

```text
active -> stale -> archived -> pending_delete -> deleted
```

Recall leaves out `archived` and `pending_delete`. The last step always takes your yes and has no undo: it also deletes the memory's older versions. This keeps recall quality manageable without silently losing useful history.

## Workspace Layout

```text
packages/
  core/          Shared Vault engine, database, search, ranking, services
  cli/           Command-line entry point over core APIs
  mcp-server/    MCP stdio server for agent integrations
  desktop/       Electron and React desktop console

docs/            Protocol notes, roadmap status, implementation plans
skills/          Agent-facing Vault memory guides
scripts/         MCP setup, deployment, and maintenance scripts
.github/         Release workflow for Windows installer builds
```

Core logic belongs in `packages/core`. The CLI, MCP server, and desktop app should stay thin wrappers around shared core APIs.

## Common Commands

```powershell
pnpm install
pnpm lint
pnpm test
pnpm build
pnpm --filter @the-vault/desktop dev
pnpm --filter @the-vault/cli dev -- status
pnpm --filter @the-vault/cli dev -- verify
pnpm --filter @the-vault/cli dev -- recall-check
pnpm --filter @the-vault/cli dev -- reports
pnpm --filter @the-vault/mcp-server dev
pnpm setup:mcp
```

## Build And Release

Build everything locally:

```powershell
pnpm build
```

The root build:

1. builds core, CLI, and MCP packages
2. deploys the standalone MCP runtime
3. builds the Electron desktop app
4. creates a Windows installer under `packages/desktop/dist/`

Release builds are created by GitHub Actions when a version tag is pushed:

```powershell
git tag -a vX.Y.Z -m "vX.Y.Z"
git push origin vX.Y.Z
```

The workflow typechecks the repo, builds the installer, verifies the bundled MCP sidecar, uploads artifacts, and publishes a GitHub Release. See `CHANGELOG.md` for the current release notes.

## Data And Privacy

The Vault is local-first:

- memory data is stored locally
- SQLite is used for registry and operational state
- memory files live under the configured Vault root
- Graphify runtime state and graph artifacts live under Vault-managed local extension paths
- client config writes are local machine changes
- generated build output and local vault data should not be committed

Secrets and machine-specific files should stay out of Git:

- `.env*`
- local Vault data
- generated `dist/` folders
- generated `mcp-standalone/`
- client-local settings
- API keys and runtime state

### Memory Files

The database is the real copy of every memory. The Markdown files under `<Vault root>` are copies that only Vault writes, so that you can read, search and take your memories elsewhere. A change you make in a file doesn't reach the memory.

Once a day, after the backup, Vault compares every memory with its file. `vault verify` on the command line does it at once.

| What it finds | What it does |
| --- | --- |
| The file is missing, empty, or doesn't say what the memory says | Writes it again. A file with text that Vault doesn't know is copied to `backups/replaced-files` first. |
| The file is in another place than the record says | Uses the file it found. |
| The file is newer than the memory, which happens after a backup was restored | Takes the text into the memory. The older text goes into the memory's history. |
| A file belongs to no memory | Adds the memory again, unless it was deleted or the same one exists. |

The activity log says what was repaired. If a file can't be written, for example because another program has it open, the memory is saved all the same, and Vault writes the file at its next start.

### Moving The Vault

To take your memories to another computer, close Vault and every MCP client on both, then copy the whole Vault folder. It may come from Windows and go to Linux or macOS. Two things stay behind: choose each project's source folder for its graph again, and paths that are only noted, such as a memory's related files, stay as they were written. The two copies don't sync afterwards.

### Automatic Backups

While the desktop app or an MCP client is using Vault, the registry database is backed up once a day to `<Vault root>/backups/auto`. Each copy passes an integrity check before older ones are removed. Vault keeps the newest 7, plus one per week for the 4 weeks before those. The memory Markdown files are not included, and the copies are on the same disk, so back up the whole Vault folder elsewhere to survive a disk failure.

To restore a backup:

1. Quit the desktop app and every MCP client that uses Vault.
2. In `<Vault root>/registry`, move `vault.db`, `vault.db-wal` and `vault.db-shm` to another folder. A leftover `-wal` file can damage the restored database.
3. Copy the backup into `registry` and rename it to `vault.db`.
4. Start Vault again. The next file check brings back what was saved and changed after the backup, from the Markdown files. `vault verify` does it at once.

### No AI Inside

Vault calls no AI model and keeps no API key. Saving, searching and recalling follow fixed rules on your computer. Your own agents write the memories and decide what to do with them.

Up to v0.7, Vault could call a provider for tags, summaries and background tasks. The first start of a newer version takes that out:

- Task results are memories and stay. The tasks that you or an agent asked for go into one file, `<Vault root>/exports/tasks-<date>.md`, and those still waiting become an open loop in their project.
- Short summaries that AI rewrote get their original text back, unless someone edited them since. The AI's text stays as an older version.
- API keys are removed from the database. Backups made before the upgrade can still contain them, so delete an old key on the provider's website too.

The optional Graphify extension can use a model of its own for semantic graphs. That is off by default and separate from Vault.

## Troubleshooting

### Desktop Opens But MCP Client Does Not See Vault

Use **Settings -> Client setup -> Troubleshoot MCP**. Check that the configured client points to the bundled runtime for installed builds or `mcp-standalone/dist/index.js` for source checkouts.

Restart Codex, Claude Desktop, or Claude Code after changing MCP config.

### Codex Skill Shows Not Configured

Open **Settings -> Client setup** and click **Install guide** under Codex skill. Installed builds write the guide reference to:

```text
%USERPROFILE%\.codex\AGENTS.md
```

Then refresh the connection status.

### Windows Build Fails Around Native Modules

`better-sqlite3` is a native dependency. Stop running desktop, MCP, and Node processes that may be holding `better_sqlite3.node`, then rebuild.

### Installed App Uses Existing Dev Data

That is expected when the installed app and source checkout resolve the same Vault root. App updates should not delete existing Vault data.

## Current Maturity

The Vault is usable today for:

- local memory
- MCP integration
- desktop workflows
- client setup
- recall and save flows
- optional Graphify project graphs and graph-aware MCP context
- optional Vault Collab live coordination, handoff routing, policy visibility, and permission-gated worker launch
- exhaustive open-loop audits and batch loop resolution
- searchable project directory and reviewable delete/merge controls
- Windows installer releases

It is still evolving in these areas:

- recall explainability
- Graphify graph quality, semantic mode tuning, and project relationship views
- Vault Collab managed install/package polish for users without a local checkout
- analytics for usage, recall quality, and project activity
- onboarding polish
- release hardening
- deeper memory curation

See `docs/master-plan-status.md` for a more detailed implementation status map.

## Project Tags

`local-first` `ai-memory` `agent-memory` `mcp-server` `vault-collab` `graphify` `project-graph` `codex` `claude` `electron` `sqlite` `typescript` `developer-tools` `workflow-continuity` `knowledge-management` `project-context`

## Repository Discipline

- Keep domain behavior in `packages/core`.
- Keep interface packages thin.
- Do not commit generated build output.
- Do not commit local vault data or secrets.
- Prefer focused commits with imperative subjects.
- Do not add `Co-authored-by` trailers unless explicitly requested.

## License

The Vault is licensed under the MIT License. See [LICENSE](LICENSE).
