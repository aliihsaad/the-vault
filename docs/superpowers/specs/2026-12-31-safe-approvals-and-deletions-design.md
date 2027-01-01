# Design: safe approvals and deletions

Step 3 of the reliability work. Covers findings 8, 19, 22, 23, 24 and 36 to 39 of the reliability report. The last four turned up while designing it. Written against `feat/truthful-tools` (`2020b0b`). **Waiting for approval, including decision 1.**

## Why

Vault says some things are the user's decision. Nothing makes that true. Everything below was run against the real server on throwaway vaults, unless it says otherwise.

| What happens | What Vault does today |
|---|---|
| An agent wants a live memory gone | Two calls, archive and delete. The text and the file are gone, and the log says `system` did it |
| An agent asks for a snooze | It approves its own request, recorded as the owner |
| An agent accepts a suggestion | Recorded as decided by `user`. It can also enter any name it likes |
| An agent finds the project gate in its way | It turns the gate off, recorded as the owner |
| An agent merges into a misspelled project | Vault creates the misspelled project, moves everything there and deletes the original |
| A merge is refused halfway | The memory's file has already moved. The record points to the old place, so its text no longer shows |
| You delete a project in the desktop app | Its memories always go into a project called `the-vault`, which is created if it doesn't exist (read in the code) |
| You reject a suggestion | The same suggestion comes back |
| A memory waits for deletion | It still shows up in the latest list, and in recall next to a memory that refers to it |
| An agent names a program in the graph tool | Vault runs it, if the project has a source folder set |

## Goals

1. What can't be undone, and what loosens a rule you set, happens only after **you** said yes.
2. The record says who asked and who decided.
3. A merge or a delete happens completely or not at all, and you see beforehand what it will do.

**Not in this step:** edit history, crash-safe saves, duplicate saves, and finding files that an earlier refused merge already misplaced (step 4), search (step 5), the new icon and UI (after that). Vault Collab is a separate repo and isn't changed.

**It has failed if** an agent can still do one of the listed actions without your answer, you get asked about things you can simply undo, or a client that can't show questions leaves you without another place to say yes.

**What it can't do:** stop an agent that has a terminal and sets out to get around it. Such an agent can edit Vault's files directly. This protects against mistakes, and against text that steers an agent through Vault's own tools.

## Decision 1, yours: how your yes reaches Vault

| Option | Good | Bad |
|---|---|---|
| **A. Vault asks you itself.** A question opens in the client you are using, and the agent can't answer it. If the client can't show questions, the request waits in the desktop app under Reviews | A real yes, without leaving your chat | One more click for these actions. Relies on the client to show the question |
| B. Only in the desktop app | Simplest, and the same in every client | The app has to be open for every snooze, merge or delete |
| C. The agent passes on your answer, as today, but the record says so | No extra clicks | An agent can still decide without you. Only the record gets more honest |

**My pick: A.** It is the only one that is both safe and quick. B is the better choice if you want a single place for every decision.

**What I checked for A:**

- **Codex 0.180.0** tells servers that it can show questions. It also stops its own time limit while one is open.
- **Claude Code** documents the same, with a time limit of about 28 hours.
- **Claude Desktop chat:** I found nothing that says it can. If it can't, its requests wait in Reviews.
- **Codex in full-access mode answers a plain "confirm?" by itself.** So Vault's question always needs a picked answer, and a reply without one counts as no. I tried seven cases on a prototype, including no, closed, empty, too late and a client that can't ask. Only a picked yes went through.
- **A Claude Code hook** can answer such questions automatically. It exists only if someone set it up on this computer.

## The design (option A)

### 1. What needs your yes

| Action | What the question shows |
|---|---|
| Delete memories for good | Up to 20 titles, their project, and how many other memories refer to them |
| Merge two projects | How many memories, loops and tasks move, and what happens to the rest (section 3) |
| Accept or reject a suggestion | The suggestion and Vault's reason for it |
| Snooze a dedicated loop | The loop, the reason and the date |
| Turn a project's gate off, or bypass it for an urgent safety fix | The project and the loops that block it |
| Convert a project between work and brain | What changes. A converted project starts with its gate off |

**No question** for what you can undo: saving, updating, archiving, promoting, snoozing or closing a memory loop, creating a project, giving an old project its type, turning a gate on. Closing a dedicated loop keeps its evidence rules. One gap stays until step 4: updating a memory's summary still overwrites the old one.

```
Delete this memory for good?

  "Zebra migration", a decision in Shop
  1 other memory refers to it. This can't be undone.

  ( ) Yes, delete it     ( ) No, keep it
```

- **Only a picked yes counts.** No, closing the question, an empty reply or a cancelled call changes nothing, and the tool says which it was.
- **Nothing happens late.** If the agent's call has ended, a later yes is ignored.
- **It is checked again after your answer.** If the memory, project or loop changed while the question was open, the tool says so and does nothing.
- **Titles are data.** They are quoted, put on one line and shortened, so a saved title can't pose as part of the question.

### 2. When the client can't show questions

| Action | Where it waits |
|---|---|
| Delete | The memory becomes `pending_delete` and shows under Reviews, Pending deletes |
| Merge | As a merge suggestion under Reviews, Proposals |
| Suggestion | It is already there |
| Snooze of a dedicated loop | Under Reviews, Proposals. The app has no screen for this today, so it is new |
| Gate off, bypass, convert | Refused. The reply says to do it from Claude Code or Codex. These are rare, so they get no screen now |

The reply says the request is waiting and where. The agent must not report it as done.

### 3. Merging

- **The target must exist.** A misspelled name gets the closest one, like everywhere else since step 2.
- **Both must be the same kind.** Work into work, brain into brain. An unclassified project can go into either. The target must have its type.
- **Everything is checked before anything moves,** including open next steps and duplicate loops.
- **The database changes together or not at all.** Files move after that, from a saved list. If one can't be moved, because Windows has it open or the computer stops, the record keeps pointing to where the file really is, and the next start tries again.
- **A file with the same name at the target** no longer keeps the memory's file in the old folder. It gets a free name.
- **Nothing is left behind.** Files get the new project name. The source folder setting moves if the target has none, and is named in the reply if it has. The old project's graph is removed, because the target's next build covers it.
- **A backup of the database is made first.**
- **`dry_run: true`** returns the same preview without asking you.
- **Two old projects that differ only in casing** can be merged. The tool promises this today and refuses it.

### 4. Deleting

- **`vault_confirm_delete`** takes `item_uids`, 1 to 20, so that one question covers a clean-up.
- **References go too.** Other memories no longer point to something that isn't there.
- **If the file can't be removed,** the reply says so and the next start tries again. Today a failure is hidden.
- **The reply is honest about backups:** automatic backups made earlier still contain the memory until they are replaced.
- **Deleting a project in the desktop app** asks where its memories should go, from the projects of the same kind. An empty project is simply removed. Nothing goes to `the-vault` unless you pick it.

### 5. Who did it

- **Agents get their own identity,** taken from the client's own name, such as `claude-code`. They no longer act as the owner. The default rules let them do everything that needs no yes. Projects with stricter rules keep them.
- **Your decisions are recorded as `user`,** with where you answered: `claude-code`, `codex` or `desktop`.
- **`decided_by` and `created_by` disappear** from the tools for suggestions, merges and relationships. An agent could write anything there.
- **Core has no default for "who" any more.** Every caller must say.
- **Old records stay as they are.** A decision before this version that says `user` may have been an agent's, and Vault can't tell.

### 6. Rejected means rejected

- **Relationship:** the same one isn't suggested again.
- **Merge:** not suggested again, in either direction.
- **Description:** the automatic review doesn't suggest one for that project again. Running the review yourself does.
- **Promotion:** unchanged, already works this way.

You can still do any of these directly. Rejections from before this version count too.

### 7. Discarded memories stay out of sight

One rule in core, "archived or waiting for deletion", replaces the checks spread over the code, which don't agree with each other. It applies to recall and its related memories, the latest list, duplicate detection, project reviews and similar memories in the desktop app. `vault_find_memory` still finds them, because each result shows its status. When the clean-up changes a status, the file says so too.

### 8. The graph tool

`graphify_command` is removed. The program set in the desktop app is used.

## What changes for agents

| Tool | Change |
|---|---|
| `vault_confirm_delete` | `item_uids` replaces `item_uid`. Asks you |
| `vault_merge_project` | `dry_run` is new, `decided_by` is gone. Asks you |
| `vault_decide_project_proposal` | Needs only `proposal_uid`. You pick accept, reject or later |
| `vault_request_loop_snooze` | Asks you at once |
| `vault_decide_loop_snooze` | Needs only the request and the loop. Asks again after a "later" |
| `vault_transition_project_lifecycle`, `vault_evaluate_project_gate`, `vault_convert_project_type` | Ask you in the cases above |
| `vault_add_project_relationship` | `created_by` is gone |
| `vault_graphify_build_project_graph` | `graphify_command` is gone |

An old skill that still sends `decision` gets an error that says the user is asked directly now. Both skills, the README and the skills test change with the tools.

## How it is built

- **`ask-user.ts`** (MCP server): the only place that asks. It returns yes, no, or "this client can't ask", and carries no Vault logic.
- **`actor.ts`** (MCP server): the identity of the connected client.
- **`project-merge.service.ts`** (core): moved out of `project.service.ts`, split into plan, apply and move files. The preview and the merge use the same plan.
- **`memory-deletion.service.ts`** (core): the delete, its references and its file.
- **`discarded.ts`** (core): the one rule from section 7.
- **Core refuses** the listed actions from an actor that isn't the user, so a new tool can't forget to ask.

## How it will be tested

- **For each listed action, on the real server:** yes, no, closed, empty reply, cancelled call, client that can't ask, and something that changed while the question was open.
- **Merges:** a failure forced at every stage, checking that records and files still match. A locked file and a stop halfway, then a new start.
- **Old vaults:** one made by v0.7.0 opens, and its rejected suggestions stay away.
- **Skills:** the existing test against the real tools.
- **The full suite,** type checks, and the desktop screens in a browser. The Windows app and real clients are yours to try. I'll give you a short list.

## After the upgrade

- Agents will ask you more often for these six kinds of actions, and no longer for you.
- Restart every client. An old Vault process keeps the old behaviour until it is closed.
- Upload the new plugin together with the new version, as before.

## Risks

| Risk | What limits it |
|---|---|
| A client says it can ask but shows nothing | The call waits and nothing changes. The memory or suggestion can still be handled in Reviews |
| A client is set to refuse all questions | The reply says the question was refused and points to Reviews |
| Too many questions | Only six kinds of actions, and one question covers up to 20 deletions |
