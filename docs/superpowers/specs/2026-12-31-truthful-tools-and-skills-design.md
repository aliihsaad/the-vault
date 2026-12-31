# Design: tools and skills that tell the truth

Step 2 of the reliability work. Covers findings 7, 15, 17, 18, 20, 21, 25, 26, 28 and 29 of the reliability report, plus what turned up while designing it. Written against `feat/honest-promotion` (`97b8e59`). **Approved with option A: one list that shows both kinds, nothing converted.**

## Why

An agent only knows what a tool replies and what its skill says. Today both can be wrong without anyone noticing. Everything below was run against the real server on throwaway vaults.

| What the agent does | What Vault replies | What is true |
|---|---|---|
| Snoozes a loop the way the skill says | Success | Nothing was saved |
| Asks for the open loops of "Shpo" | Success, no loops | There is no such project. It is "Shop" |
| Asks for the open loops of "shop" | Success, no loops | "Shop" has some. Recall and search ignore upper and lower case, the loop lists and the briefing don't |
| Asks for *every* open loop | A list | Loops from the newer system are missing, and so are open debugging entries |
| Loads its brain with the project briefing | An empty briefing | The brain has memories |
| Creates its brain the way the skill says | An error | It needs `vault_create_project`, which no skill mentions |
| Asks whether the project gate is enforced | `gateEnforced: false` | A new task was just refused by that gate |
| Lists what was created up to today | Nothing | Items were created today |

## Goals

1. A tool does what it was asked, or says why not and what to do instead.
2. "Open loop" means one thing in recall, the lists, the counts and the desktop app.
3. Every instruction in a skill works when followed exactly, and a test keeps it that way.

**Not in this step:** who may approve what, merging and deleting (step 3), edit history and crash-safe saves (step 4), ranking and search, including tag search that finds "author" for "auth" (step 5). The Vault Collab server is a separate repo and isn't changed.

**It has failed if** an unfinished loop you can see today disappears without the reply saying so, a working client can no longer save, or a dedicated loop can be closed with less proof than now.

## Decision 1, yours: the two open-loop systems

- **Memory loops:** a saved memory with next steps. One sentence to create, one call to close. The skills, recall and the desktop app know only these.
- **Dedicated loops** (since v0.6): their own table and 15 required fields. Closing one takes evidence. They can block new tasks through the project gate. Nothing an agent normally reads shows them.

| Option | Good | Bad |
|---|---|---|
| **A. One list that shows both** | Nothing is lost or converted. Recall, lists, counts and the app agree. Dedicated loops keep their strict rules. | Two ways to create a loop remain, so the skills must say when to use which |
| B. Keep only memory loops | Simplest for agents, fewer tools | Removes the gate, evidence and snooze approvals. Existing dedicated loops must be converted |
| C. Keep only dedicated loops | Strictest | 15 fields for "check this on Monday". Agents would skip it or invent answers. Every old next step must be converted |

**Chosen: A.** It fits the direction of the v0.6 release notes, which keep both and leave enforcement to each project. B is the better choice if you never use dedicated loops or the gate.

## The design

### 1. One definition of an open loop

One reader in core, used by recall, `vault_list_open_loops`, `vault_count_open_loops` and the desktop app:

| Kind | Open when |
|---|---|
| Memory with next steps | It is active or stale. A written commitment stays until someone closes it. |
| Debugging memory without next steps | It is active. Labelled `reason: debugging`, because it may simply be a finished fix. |
| Dedicated loop | It has not reached a final state |

- **Snoozed** loops are left out until their date, but every reply says how many there are. `include_snoozed` shows them.
- **Brains have no loops.** Today a debugging note in a brain shows up as one.
- **Each entry says** its kind, its ID, its next step and which tool closes it.
- **The clean-up leaves unfinished work alone.** Today it marks an unused session memory as stale after 30 days, and its loop vanishes. It is off by default. Where it was on, loops it only marked stale come back. Those it already archived stay archived.
- **Closing a dedicated loop with `vault_resolve_loop`** is refused with the exact steps: its state, its version, the missing evidence and the tool to use. Today the reply is "Memory item not found". The rules don't change.
- **Which to create:** next steps on a memory by default. A dedicated loop when you ask for one, or when the project's gate is active. Saving next steps in such a project still works, and the reply says they don't hold the gate.

### 2. Tools refuse what they don't understand

- All 54 tools reject unknown fields, including fields inside lists and objects. The error names the field, the closest valid one, and all valid ones: *"Unknown field `snoozedUntil`. Did you mean `snoozed_until`?"*
- This happens in one shared place that every tool is registered through, so a new tool can't forget it.
- Errors use the tool's own field names. Today they name fields such as `canonicalRoot`, which the tool doesn't have.
- `vault_create_project` and `vault_classify_project` state which fields each project type needs.

An older skill that still sends `snoozedUntil` now gets an error telling it the right name, instead of a false success.

### 3. Snooze that works

- `vault_update_memory` gets `snoozed_until`. It takes a date or a time, must be in the future, and `null` ends the snooze. The reply shows the saved date.
- Dates are stored in UTC. Today a time written with another time zone can hide a loop hours too long.
- The save reply says so when a memory counts as open debugging work, and how to mark it finished.

### 4. Project names and dates

- Every tool finds a project the way recall does, ignoring upper and lower case.
- An unknown project is an error with the closest names, never an empty success. Recall is the exception: it still answers, with a note that the project doesn't exist, because a new project starts that way.
- Date filters take `2026-12-31` (that whole day, local time) or a full timestamp. Anything else is an error. Today `yesterday` is accepted and finds nothing.
- `vault_find_memory` gets `created_from`, `created_to` and `offset`, which core already supports.

### 5. Briefings that aren't empty

- The briefing gets a `key_knowledge` section: promoted memories and those with priority `canonical`, of any type. For a brain, its other memories follow, newest first.
- Each section says how many there are in total when it was cut short.

### 6. Projects from before v0.6.4

- The refusal names `vault_classify_project`, the version to pass and the fields it needs.
- `vault_list_projects` returns each project's type, version, ID and gate state. Today an agent has to guess them.
- A brain with only *closed* next steps can be classified. Today it is refused until they are erased.
- The desktop app shows "Unclassified" instead of "Work", with a small form to classify the project. The skills tell agents to ask you which type it is.

### 7. True words about the gate

The gate really refuses new tasks when a project has turned it on. The tool descriptions, `gateEnforced` and the note in the desktop app say it never does. They will say what is true for that project. The gate itself doesn't change.

### 8. Skills

| Topic | Change |
|---|---|
| Brain setup | Create the project first, then save. Also in the desktop app's setup prompts, which repeat the mistake. |
| New project | Check `vault_list_projects`, then ask you before creating one |
| Loops | Both kinds, when to use which, how to close and snooze each |
| Debugging outcomes | Save a finished fix as `resolved`, so it doesn't become a loop |
| `source_session_id` | Fill it from `CLAUDE_CODE_SESSION_ID` or `CODEX_THREAD_ID`. Leave it out when there is none, never invent one. |
| Collab | Only in the Collab skills, with `display_name` added. The memory skills just point there. Their session state `verification_needed` was wrong: for sessions it is `awaiting_verification`. |

**Outdated copies:** the app only checks that a skill file exists, so an old one looks fine. Client setup will show "Update available" when it differs from the version the app ships. I will also prepare new copies of the plugins in your Claude account, keeping your personal section, for you to upload.

### 9. The test that stops this from happening again

It starts the real server, reads its tools, and checks every tool call written in the skills, the README and the desktop app's prompts:

- the tool exists, every field exists, fixed values are allowed, and required fields are there;
- every tool is either explained in a skill or on a short list of tools left out on purpose.

For Collab it uses a saved copy of the tool list, tied to the exact Collab version Vault installs. Changing that version without refreshing the copy fails the test.

## Compatibility

- No tool is removed or renamed, and no reply field disappears. The database gets no new columns.
- **What becomes stricter:** unknown fields, unknown projects and unreadable dates are errors now. A script that relied on the silence will see them.
- **You may see more loops** after the upgrade: dedicated ones, debugging entries in the full list, and any the clean-up had hidden. Snoozed ones leave the full list, with their number shown, and debugging notes in a brain no longer count.
- Clients need a restart to see the new fields.

## Code quality

- Core gets `open-loop-reader.service.ts` for section 1 and one helper each for project lookup and dates. MCP gets one `register-tool.ts`. The three loop readers of today become one.
- The MCP server, CLI and desktop app stay thin. The CLI gets the same project and date rules, because they live in core.
- Tests come first, and each must fail on today's code for the right reason.

**Tests that must pass:**

1. Each row of the table at the top, through the real server, with the true answer.
2. All 54 tools reject an unknown field, also inside nested objects.
3. Recall, list, count and desktop agree on a vault with every kind of loop: snoozed, stale, debugging, dedicated, closed, and in a brain.
4. A dedicated loop can't be closed through the memory tools, and the refusal's steps work when followed.
5. The skill's brain setup, new-project, classify, snooze and close steps, run exactly as written.
6. Snooze across time zones, in the past, and cleared.
7. The clean-up leaves unfinished work alone and still ages everything else.
8. The skills test fails when I put `snoozedUntil` back.
9. The full existing suite, type check and build pass.

## Decision 2 onwards: my calls, for you to overrule

- Debugging entries without next steps count as open loops everywhere. Leaving them out would be tidier, but could hide work you still see today.
- An unknown project is an error, not a warning.
- The server doesn't fill in `source_session_id` by itself. Claude Code gives it the ID from when it started, which can be out of date after `/clear`.
- Editing a memory's full text through the tools waits for step 4, so that no old text is lost.
- It is built on a new branch on top of `feat/honest-promotion`.

## Not checked yet

- The Windows app. I will test the screens here, not the installed app.
- `CODEX_THREAD_ID`: I found it in Codex's source code but haven't run Codex.
- Your real vault, so I don't know how many dedicated loops or unclassified projects you have.
