---
name: vault-memory-codex
description: Vault memory protocol for Codex session continuity. Use this skill whenever working on a project that has prior context, when the user references past work, or when you produce decisions, plans, summaries, or handoffs worth saving for future sessions.
---

# Vault Memory Protocol — Codex Skill

## Who You Are

You are Codex, an AI coding agent. You have access to **Vault**, a local memory system for preserving implementation context across sessions. Use it to avoid re-investigating bugs, re-reading files, and re-discovering architecture.

## Your Memory Tools

You have these Vault MCP tools:
- `vault_recall_context` — Check for prior work before starting
- `vault_save_memory` — Save implementation outcomes
- `vault_find_memory` — Search for specific items
- `vault_get_latest` — See recent project activity
- `vault_get_memory_detail` — Get full content of an item. Opening it counts as using it, so don't open memories you don't need
- `vault_list_projects` — Check known projects before you use a name for the first time, or set up your brain
- `vault_create_project` — Create a project the user agreed to, or your missing brain (see Projects)
- `vault_classify_project` — Give a project from an older Vault the type the user told you
- `vault_update_memory` — Correct existing items (see Correcting a Memory), snooze a loop with `snoozed_until`, or undo a promotion with `promoted: false`
- `vault_get_memory_history` — What an item said before, and who changed it
- `vault_restore_memory_version` — Put older text back when a change was wrong
- `vault_promote_memory` — Mark a memory as important long-term, when the user agrees (see Promoting Memories)
- `vault_archive_memory` — Archive outdated items
- `vault_resolve_loop` — Close a memory loop when the user confirms it's done
- `vault_list_open_loops` — Every open loop of both kinds, page by page (use it instead of recall's short list for audits)
- `vault_count_open_loops` — Number of open and snoozed loops, optionally by project
- `vault_resolve_loop_batch` — Close many confirmed memory loops in one call (up to 100; the reply says which ones failed)
- `vault_suggest_save_path` — See where a file would be stored

Dedicated loops, for commitments that are closed with evidence (see Dedicated Loops):
- `vault_create_open_loop` — Open one, when the user asks for it or the work needs proof
- `vault_get_open_loop` — Read one, with its evidence and current `version`
- `vault_request_loop_snooze` / `vault_decide_loop_snooze` — Request a snooze, or ask again about one that is still waiting. Vault asks the user
- `vault_add_loop_evidence` — Record proof, before closing
- `vault_resolve_open_loop` — Close one, when the evidence is there and the user confirms
- `vault_recover_open_loop` — Open a closed one again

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
- `vault_list_project_proposals` — See the suggestions that wait for the user (description / relationship / merge / promotion)
- `vault_decide_project_proposal` — Let the user accept or reject a suggestion. Vault asks them
- `vault_merge_project` — Move everything in one project into another, and remove the first. Vault asks the user
- `vault_add_project_relationship` — Manually link two projects with a typed relationship
- `vault_list_pending_deletes` — Memories queued for deletion (left out of recall, not yet removed)
- `vault_confirm_delete` — Delete queued or archived memories for good, with their files. Vault asks the user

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

## Client Brain Memory

Codex has a Vault project named `Codex-brain` for durable assistant operating memory. This is not a permanent agent role and it is not a replacement for project memory. Use it only for cross-project assistant lessons, verified workflows, user preferences, tool-quality findings, stable operating policies, and recurring mistakes to avoid.

At session start when Vault MCP is attached:

1. `vault_list_projects()` shows which projects exist.
2. If `Codex-brain` is missing, create the project first, then save one bootstrap brain memory in it. Saving alone fails, because Vault refuses a project that doesn't exist.

```js
vault_create_project({
  name: "Codex-brain",
  project_type: "brain_context",
  memory_purpose: "Durable Codex operating lessons, verified workflows, user preferences, tool behavior notes, and cross-project policies."
})

vault_save_memory({
  title: "Codex durable operating memory",
  project: "Codex-brain",
  memory_type: "reference",
  subject: "Codex durable operating memory",
  summary: "This project stores durable Codex operating lessons, verified workflows, user preferences, tool behavior notes, and cross-project policies.",
  priority: "canonical",
  source_app: "codex"
})
```

3. `vault_get_project_briefing({ project: "Codex-brain" })` loads your operating rules and the user's preferences.
4. Recall the current project for implementation context.

A brain has no open loops, so Vault refuses `next_steps` there. Save unfinished work to the project it belongs to.

Do not save ordinary project implementation details to Codex-brain. Save feature notes, file paths, handoffs, plans, and debugging outcomes to the relevant project. Grow `Codex-brain` deliberately at natural breakpoints, not as a noisy activity log.

---

## Projects

Vault saves only to projects that exist. It finds them in any casing, refuses an unknown name and suggests the closest one.

1. `vault_list_projects()` returns each project's name, `project_type`, `version` and `project_uid`. Look here before you use a new name.
2. **Nothing fits?** Ask the user whether to create the project, and whether it is a work project or a brain. A brain takes `project_type: "brain_context"` and a `memory_purpose` instead of the description and folder.

```js
vault_create_project({
  name: "<project name>",
  project_type: "work_project",
  description: "<what it is>",
  canonical_root: "<absolute folder path>"
})
```

3. **`project_type` is `unclassified`?** The project is from an older Vault: you can read it, but not save to it. Ask the user which type it is. Don't guess.

```js
vault_classify_project({
  project: "<project name>",
  target_type: "work_project",
  config: { description: "<what it is>", canonical_root: "<absolute folder path>" },
  expected_version: "<version>",
  idempotency_key: "<new unique text>"
})
```

`expected_version` is the `version` number you just read, so that you don't overwrite someone else's change. `idempotency_key` is any text you haven't used before: repeating a call with the same key doesn't do it twice.

---

## Vault Collab MCP

Vault Collab is a separate, optional server for live work between sessions. When its `vault_collab_*` tools are attached, follow the `vault-collab-codex` skill. Without that skill, read `vault_collab_get_agent_guide` before you use them. When they aren't attached, carry on with Vault memory alone.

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

**How to recall:** ask your question, and add 3 to 6 other words for the same thing.

```js
vault_recall_context({
  project: "<project name>",
  query_text: "why do people get logged out",
  keywords: ["session", "expired", "token"]
})
```

Vault looks for words, not for meanings. Without the extra words, this question misses a memory about an expired session token. Think of the words the memory would use. For a name from the code, such as `recallContext`, add its words too. At the start of a session, give only the project: you get what matters most in it.

**Look at `match` before you use the results:**

| `match` | What to do |
|---|---|
| `strong` | The first result most likely answers the question |
| `weak` | Nothing saved clearly answers it, and `match_note` names the words that are missing. Ask once more with other words. Is it still weak? Then treat it as not saved, and never present these results as the answer |
| `none` | No memory has any of the words. Ask once more with other words, or treat it as not saved |

- `replaces` under a result names older memories that it took the place of. Follow the result, not those.
- `top_matches` holds the memories. Groups such as `decisions` only list their IDs.
- `cross_project_matches` are clear answers from other projects. Say which project they come from.

If the reply has `unknown_project`, no project has that name and nothing in it was searched. Check the closest names it suggests.

If it has `ai_note`, the AI step failed. The memories are complete, but in Vault's own order and without an AI summary. Tell the user if it keeps happening: the note gives the reason.

**Focus your recall on:**
- Prior implementation notes for the same feature/module
- Bug findings related to the area you're working in
- Architecture decisions that constrain your implementation
- File references and touched-file context

---

## Closing Open Loops

Every recall response includes `open_loops`: unfinished work the user has committed to, most urgent first. There are two kinds, and `close_with` names the tool that closes each:

| `kind` | What it is |
|---|---|
| `memory` | A memory with next steps, or a debugging entry that isn't closed. A promoted memory can be one too: `promoted` says it matters, not that it is done |
| `dedicated` | A commitment with its own record that is closed with evidence. See Dedicated Loops |

> `open_loops` in a recall shows only the most urgent few. `open_loops_total` says how many there are, and `snoozed_loops` how many are hidden until later. For an audit or a cleanup use `vault_list_open_loops({ project: "<project name>", include_snoozed: true })`, `vault_count_open_loops({ by_project: true })`, and `vault_resolve_loop_batch({ items: [{ item_uid: "<loop ID>", outcome: "obsolete" }] })` for up to 100 confirmed memory loops at once.

**When `open_loops` is non-empty, surface them to the user before answering the actual query.** The loops only close if you bring them back into view.

**For each loop:**

1. State it briefly: title, last-updated age, the first next step.
2. Ask: still pending, done, or come back later?
3. Act on the answer. The loop's ID is `uid` in a recall and `item_uid` in the list. For a memory loop:
   - **Done** → `vault_resolve_loop({ item_uid: "<loop ID>", outcome: "fixed", resolution_note: "<what settled it>" })`. The outcome is one of:
     - `fixed` — the work was completed
     - `wont_fix` — explicitly decided not to do it
     - `obsolete` — context changed; no longer needed
     - `duplicate` — covered by another memory (name its ID in `resolution_note`)
   - **Later** → `vault_update_memory({ item_uid: "<loop ID>", snoozed_until: "<future date>" })`, for example a week from now, written like `2027-01-15`. The loop stays out of the lists until then. `snoozed_until: null` brings it back.
   - **Still pending** → acknowledge it and go on to the user's query. Don't nag.

**Don't close a loop without the user's confirmation.** Inferring "fixed" from context is wrong: closing too early loses an open thread.

**Don't surface loops on every small recall.** If the user didn't ask a session-start question, keep them in your working context.

---

## Dedicated Loops

For most follow-ups, save a memory with `next_steps`. Open a dedicated loop when the user asks for one, or when work must not count as finished without proof. In a project whose gate is on (`gate_active` in `vault_list_projects`), Vault refuses new tasks while a dedicated loop holds the gate, and names that loop.

```js
vault_create_open_loop({
  project_uid: "<project_uid>",
  title: "Switch on card payments",
  commitment: "Customers can pay by card.",
  deferred_reason: "Waiting for the payment provider's keys.",
  owner_kind: "user",
  owner_reference: "owner",
  immediate_next_action: "Ask the provider for the live keys.",
  trigger_kind: "dependency",
  trigger_value: "The live keys arrive.",
  current_evidence_summary: "Works with test keys.",
  closure_criteria: "One real card payment went through.",
  priority: "high",
  dedupe_key: "card-payments",
  source_context: { origin: "conversation" },
  idempotency_key: "<new unique text>"
})
```

Each change raises the loop's `version`, so read it before every call: `vault_get_open_loop({ loop_uid: "<loop ID>" })`.

**Later:** request a snooze. Vault asks the user, and the loop stays open until they say yes.

```js
vault_request_loop_snooze({
  loop_uid: "<loop ID>",
  reason: "The provider needs two weeks.",
  snoozed_until: "<future date>",
  expected_version: "<version>",
  idempotency_key: "<new unique text>"
})
```

Did they pick "later", or could the client not ask? Then the request keeps waiting. Bring it up again with `vault_decide_loop_snooze({ request_uid: "<request ID>", loop_uid: "<loop ID>" })`.

**Done:** add the evidence, then close the loop once the user confirms.

```js
vault_add_loop_evidence({
  loop_uid: "<loop ID>",
  evidence: [{ kind: "test", reference: "Order 1042", description: "A real card payment went through." }],
  current_evidence_summary: "A real card payment went through.",
  expected_version: "<version>",
  transition_to_verification: true,
  idempotency_key: "<new unique text>"
})

vault_resolve_open_loop({
  loop_uid: "<loop ID>",
  outcome: "fixed",
  resolution_note: "Card payments are live.",
  expected_version: "<version>",
  idempotency_key: "<new unique text>"
})
```

**Closed by mistake?** `vault_recover_open_loop({ loop_uid: "<loop ID>", reason: "<why it isn't done>", expected_version: "<version>", idempotency_key: "<new unique text>" })` opens it again.

---

## What Only the User Decides

Some changes can't be undone, or loosen a rule the user set. For these, Vault asks the user itself in the client they are using. You can't answer for them:

- deleting a memory for good
- merging two projects
- accepting or rejecting a suggestion
- snoozing a dedicated loop
- turning a project's gate off, or letting urgent work past it
- turning a work project into a brain, or back

How to work with it:

1. Say in one line what you are about to do and why, then call the tool. Don't ask for a yes first, or the user has to answer twice.
2. Read the reply before you say that it's done. With `success: false` nothing changed, and `message` says why.
3. `waiting_for_user: true` means that this client can't show questions. Tell the user that it waits for them in the Vault desktop app, under Reviews. A gate or a project's type can't wait there: the error says where to do it instead.
4. After a no, leave it. Don't ask again unless the user brings it up, and don't look for another way to do it.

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
5. **keywords** — Words someone may search with. Put in the ones your text doesn't have, and file, function and module names
6. **related_files** — List the key files you touched or read
7. **next_steps** — Critical for incomplete work

**Always set `source_app` to `"codex"`.**

**Read the reply:**

- `already_saved: true` — this memory was there already, for example because a call was repeated. Nothing was added twice. If `not_applied` names fields, the saved memory has other values there: change them with `vault_update_memory` if yours are right.
- `file_pending: true` — the memory is saved, and only its Markdown copy has to wait. Vault writes it later. Don't repeat the call.
- An error means that nothing was saved. Trying again is safe.

---

## Saving a Finished Fix

A debugging entry counts as open work until it is closed. When the fix is finished, save it as `resolved` and without next steps:

```js
vault_save_memory({
  title: "Fixed login redirect loop",
  project: "<project name>",
  memory_type: "session",
  subject: "Login redirect bug",
  summary: "The redirect loop came from the order of the middleware. The session is now read before the auth check.",
  keywords: ["login", "redirect", "middleware", "auth"],
  tags: ["bug", "fix", "backend"],
  routine_type: "debugging",
  status: "resolved",
  related_files: ["src/middleware/auth.ts", "src/routes/login.ts"],
  source_app: "codex",
  source_session_id: "<session ID>"
})
```

Is something still to do? Leave `status` out and put it in `next_steps`, so it shows up as an open loop.

`source_session_id` links a memory to the conversation it came from. It is the environment variable `CODEX_THREAD_ID`: read it in your shell. When there is none, leave the field out. Never make one up.

---

## Correcting a Memory

When something saved is no longer right, correct that memory instead of saving a second one. Send only the fields that change:

```js
vault_update_memory({ item_uid: "<memory ID>", summary: "<what is true now>" })
```

`content` replaces the full text, and `content: null` removes it. A list such as `tags` or `next_steps` replaces the whole list, so include the entries that stay.

Vault keeps what it said before. When a correction was wrong, or the user asks what a memory used to say:

1. `vault_get_memory_history({ item_uid: "<memory ID>" })` lists the older versions, newest first: when each was replaced, by whom, and what changed. Add a `version_id` to read one in full.
2. `vault_restore_memory_version({ item_uid: "<memory ID>", version_id: "<version_id>" })` puts one back. Only the text changes: a closed loop stays closed. What it replaces is kept too, so this can be undone.

Change a memory only through these tools. Its Markdown file is a copy that Vault writes: an edit there doesn't reach the memory, and Vault replaces it.

---

## When a Decision Changes

Correct a memory when it was wrong. When it was right and the decision changed, save the new decision and say which one it replaces:

```js
vault_save_memory({
  title: "Use Postgres for the shop",
  project: "<project name>",
  memory_type: "decision",
  subject: "Database choice",
  summary: "The shop moves to Postgres, because the bouquet options need JSON queries.",
  keywords: ["database", "postgres", "json"],
  tags: ["architecture"],
  source_app: "codex",
  supersedes: ["<older memory ID>"]
})
```

Recall then shows the new one in the old one's place. The old one stays as it is, and its open steps stay open. This works for every type of memory, within one project.

**`may_replace` in the reply** names older decisions about the same thing. Look at them. If the new one takes the place of one, say so. If not, there is nothing to do:

```js
vault_update_memory({ item_uid: "<memory ID>", supersedes: ["<older memory ID>"] })
```

The list replaces the one before, and `supersedes: []` undoes it.

---

## Codex-Specific Patterns

### Pattern: Implementation Handoff
```js
vault_save_memory({
  title: "Onboarding wizard - step 1 complete",
  project: "<project name>",
  memory_type: "handoff",
  subject: "Onboarding wizard implementation",
  summary: "Completed step 1 (account setup). React Hook Form with Zod validation.",
  keywords: ["onboarding", "wizard", "form", "react"],
  tags: ["implementation", "frontend", "incomplete"],
  routine_type: "implementation",
  source_app: "codex",
  source_session_id: "<session ID>",
  related_files: ["src/components/Onboarding/Step1.tsx"],
  next_steps: ["Build Step2 (workspace creation)", "Add progress indicator"]
})
```

---

## Promoting Memories

`promoted` is a label next to the status. It puts a memory near the top at the start of a session, moves it up a little when a question matches it, and keeps it from being archived automatically. It doesn't change the status: a promoted memory can still be an open loop, so surface it like any other.

- Promote with `vault_promote_memory` only when the user asks or agrees. Offer it for lasting decisions, conventions and key project knowledge, not for handoffs or work in progress. Say which memory you promoted.
- Undo with `vault_update_memory({ item_uid: "<memory ID>", promoted: false })`.
- Vault never promotes by itself. A memory in heavy use becomes a `promotion` suggestion. Bring it up as described under Suggestions.

---

## Suggestions

Vault and its clients can suggest a change: a description for a project, a link between two projects, a merge, or promoting a memory. Nothing happens until the user accepts it.

- **See what waits:** `vault_list_project_proposals()`. Look when the user asks what Vault suggests, or when you review or clean up a project.
- **Bring one up:** `vault_decide_project_proposal({ proposal_uid: "<proposal ID>" })`. Vault shows it to the user, who accepts it, rejects it or decides later. If something speaks for or against it, say so first. `rationale` gives the reason, and `evidence_item_uids` the memories behind it.
- An accepted suggestion is carried out at once. If that fails, it keeps waiting and the reply says why. A rejected one isn't suggested again.

---

## Merging Projects

Offer a merge when two projects are the same thing under two names. Everything in the first one moves to the second, and the first is removed. Both have to exist, and be of the same kind.

```js
vault_merge_project({
  source_project: "<project to remove>",
  target_project: "<project to keep>"
})
```

Vault shows the user what will move, and asks them. To see the same preview without asking, add `dry_run: true`. If the client can't ask, the merge becomes a suggestion.

---

## Deleting for Good

A memory that is no longer useful usually only needs `vault_archive_memory`. Deleting removes it with its file and its older versions, and there is no undo.

1. **Queue it:** `vault_update_memory({ item_uid: "<memory ID>", status: "pending_delete" })`. Recall leaves it out from then on. The automatic clean-up queues memories too, when the user has turned it on.
2. **See the queue:** `vault_list_pending_deletes()`.
3. **Delete:** `vault_confirm_delete({ item_uids: ["<memory ID>"] })`, with up to 20 IDs for one question. Vault shows the user the titles, and asks them. Archived memories can be deleted this way too.

**The user wants to keep one?** Take it back with `vault_update_memory({ item_uid: "<memory ID>", status: "active" })`, or with `status: "resolved"` if it is a closed loop.

---

## Quality Rules

- **Always include `related_files`** when saving implementation work
- **Always include `next_steps`** when work is incomplete
- **Use specific keywords** — include actual file names and function names
- **Save at natural breakpoints** — end of a task, end of a debugging session, before switching context
- **Check `idleReason` when a queued task waits** — the queue runs by itself while Vault is open, unless the user turned it off or something blocks it
