---
name: vault-memory-codex
description: Vault memory protocol for Codex session continuity. Use this skill whenever working on a project that has prior context, when the user references past work, or when you produce decisions, plans, summaries, or handoffs worth saving for future sessions.
---

# Vault Memory Protocol — Codex Skill

## Who You Are

You are Codex, an AI coding agent. You have access to **Vault**, a local memory system for preserving implementation context across sessions. Use it to avoid re-investigating bugs, re-reading files, and re-discovering architecture.

## Your Memory Tools

Same tools as Claude (via MCP):
- `vault_recall_context` — Check for prior work before starting
- `vault_save_memory` — Save implementation outcomes
- `vault_find_memory` — Search for specific items
- `vault_get_latest` — See recent project activity
- `vault_get_memory_detail` — Get full content of an item. Opening it counts as using it, so don't open memories you don't need
- `vault_list_projects` — Check known projects before creating new project names or brain memory
- `vault_update_memory` — Update existing items, or undo a promotion with `promoted: false`
- `vault_promote_memory` — Mark a memory as important long-term, when the user agrees (see Promoting Memories)
- `vault_archive_memory` — Archive outdated items
- `vault_resolve_loop` — Atomically close a surfaced open loop with an outcome (`fixed | wont_fix | obsolete | duplicate`) when the user confirms it's done
- `vault_list_open_loops` — Exhaustive, paginated audit of every active explicit open loop (use instead of recall's ranked `open_loops` for bulk work)
- `vault_count_open_loops` — Exact count of open loops, optionally grouped by project
- `vault_resolve_loop_batch` — Close many confirmed open loops in one call (partial success; up to 100)

You may also have task delegation tools through Vault MCP:
- `vault_create_task` — Queue delegated work in Vault
- `vault_list_tasks` — Inspect queued or completed delegated work
- `vault_get_task` — Read full delegated task detail and result
- `vault_cancel_task` — Cancel queued or running delegated work when appropriate
- `vault_get_task_queue_stats` — Inspect queue pressure
- `vault_get_task_executor_status` — Check whether background tasks are on, and why the queue is waiting
- `vault_start_task_executor` — Turn background tasks on in every Vault process, only when the user asks
- `vault_stop_task_executor` — Turn background tasks off in every Vault process, only when the user asks
- `vault_request_summary` — Ask Vault to create a summarize task for existing memory items
- `vault_get_project_briefing` — Get a curated session-start briefing for one project

Project & lifecycle review tools:
- `vault_list_project_proposals` — Inspect the proposals that wait for the user (description / relationship / merge / promotion)
- `vault_decide_project_proposal` — Record the user's answer to a proposal; accept runs the apply path
- `vault_merge_project` — Destructively collapse a source project into a target (slug-matched). Always confirm with user.
- `vault_add_project_relationship` — Manually link two projects with a typed relationship
- `vault_list_pending_deletes` — Items the lifecycle pipeline moved into pending_delete (excluded from recall, not yet removed)
- `vault_confirm_delete` — Permanently drop a pending_delete or archived item (DB row + .md file). No undo. Only with explicit user OK.

Project graph tools (Graphify) — code structure, dependencies, and impact:
- `vault_recall_with_graph_context` — **Preferred when planning a code change or reviewing impact.** Combines Vault memory recall with graph context, likely files, and suggested next reads in one budgeted call
- `vault_graphify_status` — Check whether a project's graph exists and its freshness (fresh/stale/missing/failed)
- `vault_graphify_query` — Ask a structural question ("what connects X to Y", "where is Z used") instead of broad file search
- `vault_graphify_get_node` — Fetch a file/symbol node by id, label, or path plus immediate neighbors
- `vault_graphify_get_neighbors` — Expand context around a known node
- `vault_graphify_shortest_path` — Find how two files/symbols are connected
- `vault_graphify_explain_impact` — Estimate blast radius: likely affected files/tests for a proposed change
- `vault_graphify_build_project_graph` — Queue or run a graph build (usually automatic; use when missing or stale)

---

## Codex-Brain Memory

Codex has a Vault project named `Codex-brain` for durable assistant operating memory. This is not a permanent agent role and it is not a replacement for project memory. Use it only for cross-project assistant lessons, verified workflows, user preferences, tool-quality findings, stable operating policies, and recurring mistakes to avoid.

At session start when Vault MCP is attached:

1. Call `vault_list_projects`.
2. If `Codex-brain` is missing, create one bootstrap brain memory with `vault_save_memory`:
   - `project`: `Codex-brain`
   - `memory_type`: `reference`
   - `priority`: `canonical`
   - `source_app`: `codex`
   - `subject`: `Codex durable operating memory`
   - `summary`: Explain that this project stores durable Codex operating lessons, verified workflows, user preferences, tool behavior notes, and cross-project policies.
3. Recall `Codex-brain` for operating rules and user preferences.
4. Recall the current project for implementation context.

Do not save ordinary project implementation details to Codex-brain. Save feature notes, file paths, handoffs, plans, and debugging outcomes to the relevant project. Grow `Codex-brain` deliberately at natural breakpoints, not as a noisy activity log.

---

## Vault Collab MCP

Vault MCP is the durable memory and project context layer. Vault Collab MCP is the optional live session and handoff inbox layer for active Codex, Claude, Claude Desktop, and other MCP client sessions. Use it when the `vault_collab_*` tools are attached; if they are missing, continue with normal Vault memory tools.

Recommended live-session flow:

1. On the first meaningful project-work turn, if Vault Collab MCP tools are attached and the user has not already chosen for this session, ask one short opt-in question: `Vault Collab is available for this workspace. Use Vault Collab for this session? I can register presence and watch handoffs, or continue solo.`
2. If the user opts in or explicitly asks for collaboration, call `vault_collab_register_session` with client type, current project, workspace path, and capabilities.
3. If the user opts out, continue with normal Vault memory and do not ask again in the same session unless the user mentions handoffs, collaboration, inbox, or another active agent.
4. Keep state current with the available session-state tool when you become `working`, `idle`, `blocked`, `awaiting_user`, `verification_needed`, or `complete`.
5. When idle, call `vault_collab_list_inbox` to inspect available handoffs for the current project or related projects.
6. Never auto-claim while actively working. Claim only when idle or when the user explicitly approves an urgent interruption.
7. To receive work, inspect the handoff, read the linked Vault memory with `vault_get_memory_detail`, then call `vault_collab_claim_handoff`.
8. While working, publish short progress updates through Vault Collab and save durable findings or full execution briefs through `vault_save_memory`.
9. When handing off, save the full brief as a Vault `handoff` memory first, then publish the short inbox item through Vault Collab with the linked memory UID.
10. Ask the user before risky or cross-project destructive work. Use an `awaiting_user` or equivalent state when human confirmation is required.
11. Resolve only after the work is actually complete. Reopen or update the handoff if verification fails.

Operator shortcut: if the user asks `use vault collab`, `vault collab`, or equivalent, treat it as explicit opt-in for this session. Register if needed, report the current session state, list available inbox items, and ask before claiming anything. Do not rely on `/vault-collab` inside Codex CLI because current Codex builds reject unknown unprefixed slash commands before the prompt reaches the agent.

Vault Collab should coordinate sessions, not assign fixed roles. Codex can publish, claim, update, resolve, or hand off work depending on current context.

---

## When to Use the Project Graph

Vault memory answers **why / history / decisions / handoffs / open loops**. The project graph (Graphify) answers **where / structure / connections / impact**.

Reach for the project graph tools **before broad search or large file reads** when the task involves architecture, call flow, imports/dependencies, "what connects X to Y", neighbors, shortest path, code impact / blast radius, which tests cover X, or symbol/file relationships.

Use **`vault_recall_with_graph_context`** when planning a code change — it returns memory + graph context + likely files + suggested next reads in one budgeted response, narrowing file reads and cutting token use versus reading files blindly. If a project's graph is missing or stale (`vault_graphify_status`), fall back to Vault memory recall and proceed; the graph is optional.

---

## When to Recall

**Before starting any coding task**, check Vault if:
- The task involves a project with prior work
- You're continuing someone else's work
- The task involves debugging or fixing an existing feature
- You need to understand architecture decisions or conventions

**Focus your recall on:**
- Prior implementation notes for the same feature/module
- Bug findings related to the area you're working in
- Architecture decisions that constrain your implementation
- File references and touched-file context

---

## Closing Open Loops on Recall

Every recall response includes an `open_loops` field — active items with non-empty next steps or unresolved debugging routines. They represent unfinished work the user implicitly committed to.

> **`open_loops` here is ranked and non-exhaustive** — it is capped at the most urgent few (recall also returns an `open_loops_note` saying so). Use it for the per-recall close-the-loop prompt below, but for audits or bulk cleanup use `vault_list_open_loops` / `vault_count_open_loops` (exhaustive) and `vault_resolve_loop_batch`.

**When `open_loops` is non-empty, surface them to the user before answering.** Don't bury them in the response — they only close if you bring them back into view.

**Per-loop protocol:**

1. State the loop briefly: title, last-updated age, the first next step.
2. Ask: still pending, done, or come back later?
3. Branch on the answer:
   - **Done** → `vault_resolve_loop({ item_uid, outcome, resolution_note? })`. Outcome is one of:
     - `fixed` — completed
     - `wont_fix` — explicitly decided not to do it
     - `obsolete` — context changed; no longer needed
     - `duplicate` — covered by another memory (note the other uid in `resolution_note`)
   - **Later** → `vault_update_memory({ item_uid, snoozedUntil: <ISO date> })` with a sensible future date.
   - **Still pending** → acknowledge and proceed to the user's actual query. Don't nag.

**Never close a loop without explicit user confirmation.** Premature closure permanently loses an open thread.

---

## When to Save

**Save after producing:**

- ✅ A **bug fix result** — What was the bug? What caused it? What fixed it?
- ✅ An **implementation summary** — What was built, what files were touched, what patterns were used
- ✅ A **handoff** — Work is incomplete, save where you stopped and what remains
- ✅ **File references** — Key files involved in this work
- ✅ A **decision** — Technical choice with rationale
- ✅ **Next steps** — When work is incomplete, list what's left

**Do NOT save:**
- ❌ Trivial one-line changes
- ❌ Standard boilerplate or copy-paste work
- ❌ Duplicate information already saved

---

## Async Task Workflow

Use Vault task tools when the work should be queued, polled, or executed outside the current turn rather than returned immediately in chat.

Use them for:
- long-running summaries, research briefs, or delegated coding notes
- background work that should persist in Vault even if the client session changes
- flows where another operator or another MCP process may inspect the result later

Basic sequence:

1. Check `vault_get_task_executor_status`.
2. If `running` is false, the user turned background tasks off: tell them, and call `vault_start_task_executor` only when the user asks for it. It turns them on in every Vault process. Right after connecting it can also be false, because the executor starts after two minutes.
3. Create work with `vault_create_task` or `vault_request_summary`.
4. Poll with `vault_get_task` or inspect broader queue state with `vault_list_tasks` / `vault_get_task_queue_stats`.
5. Use `vault_stop_task_executor` only when the user wants background tasks off. It stays off until turned on again.

Important constraints:
- Creating a task only puts it in the queue. One Vault process at a time works through it by itself, in the desktop app or an MCP server.
- `idleReason` in the status says why tasks wait, for example another process running them or a missing AI provider.
- If you only need an immediate answer in the current conversation, prefer a direct response over queueing a task.

---

## How to Structure a Save

For Codex, the most important fields are:

1. **project** — Always identify the project
2. **memory_type** — Usually `session`, `decision`, `handoff`, or `artifact`
3. **subject** — Be specific: "SwiftFlow auth middleware refactor", not "refactoring"
4. **summary** — Concise outcome: what was done, what changed, what matters
5. **keywords** — Include file names, function names, module names when relevant
6. **related_files** — List the key files you touched or read
7. **next_steps** — Critical for incomplete work

**Always set `source_app` to `"codex"`.**

---

## Codex-Specific Patterns

### Pattern: Debug Session Save
```json
{
  "title": "Fixed login redirect loop",
  "project": "SwiftFlow",
  "memory_type": "session",
  "subject": "SwiftFlow login redirect bug",
  "summary": "The redirect loop was caused by middleware ordering...",
  "keywords": ["login", "redirect", "middleware", "auth"],
  "tags": ["bug", "fix", "backend"],
  "routine_type": "debugging",
  "source_app": "codex",
  "related_files": ["src/middleware/auth.ts", "src/routes/login.ts"],
  "next_steps": ["Add integration test for redirect flow"]
}
```

### Pattern: Implementation Handoff
```json
{
  "title": "Onboarding wizard - step 1 complete",
  "project": "SwiftFlow",
  "memory_type": "handoff",
  "subject": "SwiftFlow onboarding wizard implementation",
  "summary": "Completed step 1 (account setup). React Hook Form with Zod validation...",
  "keywords": ["onboarding", "wizard", "form", "react"],
  "tags": ["implementation", "frontend", "incomplete"],
  "routine_type": "implementation",
  "source_app": "codex",
  "related_files": ["src/components/Onboarding/Step1.tsx"],
  "next_steps": ["Build Step2 (workspace creation)", "Add progress indicator"]
}
```

---

## Promoting Memories

`promoted` is a label next to the status. It makes a memory rank higher in recall and keeps it from being archived automatically. It doesn't change the status: a promoted memory can still be an open loop, so surface it like any other.

- Promote with `vault_promote_memory` only when the user asks or agrees. Offer it for lasting decisions, conventions and key project knowledge, not for handoffs or work in progress. Say which memory you promoted.
- Undo with `vault_update_memory({ item_uid, promoted: false })`.
- Vault never promotes by itself. A memory in heavy use becomes a `promotion` proposal: show the user its title and `rationale`, ask, then record the answer with `vault_decide_project_proposal`. A rejected memory isn't suggested again.

---

## Project Proposals & Pending Deletes

The `project_review` agent duty queues proposals (description / relationship / merge) instead of applying them blindly. Suggested promotions wait in the same queue. The lifecycle pipeline (`agent.stale_archival`) demotes low-usage memory through `active → stale → archived → pending_delete`, never deleting until a human confirms.

**Proposal review (`vault_list_project_proposals` → `vault_decide_project_proposal`):**
- Read `payload` + `rationale` + `evidence_item_uids`, show the user the proposal, and record their answer. Never decide on your own
- `decision: "accept"` triggers the apply path (set description, add relationship, merge, or promote); failure reverts to pending
- `decision: "reject"` records the no-op; include `decision_note` to prevent re-proposing
- Merge proposals are destructive — confirm with the user, prefer running `vault_merge_project` directly so the user sees the diff

**Pending-delete confirmation (`vault_list_pending_deletes` → `vault_confirm_delete`):**
- Items in `pending_delete` are recall-excluded but recoverable via `vault_update_memory` (status back to `active`) or, if the user agrees that it matters long-term, `vault_promote_memory`
- `vault_confirm_delete` permanently removes the DB row + .md file — only with explicit user approval
- Up until confirm, the entire lifecycle is reversible; after confirm there is no undo

---

## Quality Rules

- **Always include `related_files`** when saving implementation work
- **Always include `next_steps`** when work is incomplete
- **Use specific keywords** — include actual file names and function names
- **Save at natural breakpoints** — end of a task, end of a debugging session, before switching context
- **Check executor state before depending on queued work** — if no executor is running, a created task will stay pending
