# Design: Vault without AI

Step 6 of the reliability work. Covers the built-in AI agent, which has its own section in the reliability report, and findings 53 to 61, which turned up while testing. Written against `feat/find-the-right-memory` (`75d7309`). **Approved on 2027-01-01**, with option A for Decision 2: the gate tells every agent.

**Your decisions:** AI goes out of Vault completely. Not only out of saving and recalling, but also the task queue, images, API keys and the agent page. And a project's gate becomes a clear note that every agent sees at the start (Decision 2).

## Why

Everything here was tested on throwaway vaults. No real model was called: where one was needed, a pretend one answered on this computer.

| What happens | What Vault does today |
|---|---|
| An agent saves a memory, and a provider is set up | The title, summary and **full text** go to the provider, to suggest tags. That also happens for a project you hold back (read in the code). Perfect tags and keywords would be worth 1 question of 63 |
| The summary is shorter than 100 characters | A model rewrites it, without asking. A made-up fact got into a decision this way, and recall then gave it as a strong match |
| An agent recalls something while the provider is stuck | The answer takes 6 seconds, or 12 with a fallback provider. Without AI the same recall took 0.1 second |
| Nobody set up a provider | Saves still queue work for it: 62 saves left 81 tasks that wait forever. The day you add a provider, all of them run |
| You delete a memory for good | Its full text **stays in the task list**, in the task that was going to "organize" it |
| An agent queues a task | A model answers it without files, tools or the web. Claude or Codex, which queued it, have all three |
| A new memory looks like an older one | Vault links the two and marks the **old** one as changed today, so it can jump to the top of the briefing. The links didn't improve any recall |
| The same fact is saved again in slightly different words | Found for 5 of 5 near-copies, but 0 of 5 that were half reworded. Nobody is told, apart from that waiting task |

## Goals

1. Vault never calls a model and holds no API key. Same question, same answer.
2. Nothing an agent wrote is changed by anyone but an agent or you.
3. Copies are noticed, and the saving agent is told.
4. Summaries that AI already rewrote get their author's text back.
5. Nothing that came out of a task is lost.

**Not in this step:** the new icon and UI (next), and Vault Collab. The project graph's semantic mode also stays. It belongs to Graphify, is off by default, asks for permission, and never used Vault's keys.

**It has failed if** the question set does worse than today, Vault still contacts a provider, a memory or a task result loses text, or an old Vault process that is still open breaks.

## Decision 2, decided: what a project's gate does without tasks

A gate is meant to say "finish the open dedicated loops before new work". In my test it refused exactly one thing: a new task in Vault's queue. A new plan and a new loop went through, and neither recall nor the briefing mentioned the gate. Without tasks it would stop nothing.

| Option | Good | Bad |
|---|---|---|
| **A. The gate tells every agent (chosen).** Recall and the briefing start with "the gate is on" and name the loops to finish first | More agents learn about it than today. Turning it off still needs your yes | It's a clear instruction, not a lock |
| B. Remove the gate. Dedicated loops stay | Less to understand, and 2 fewer tools | Nothing asks an agent to finish old work first |

**Why A:** the gate never could stop an agent that simply does the work itself. Telling it at the start is what can really change what it does.

## The design

### 1. What goes, and what takes its place

| Today | Instead |
|---|---|
| Suggesting tags after a save | The saving agent gives tags and keywords, as the skills already say |
| The "organize" task | A hint in the reply to the save (section 2) |
| Rewriting short summaries | Nothing. Short summaries are found as well as long ones: 15 of 15 first, against 46 of 48 |
| Re-ranking a recall, and summarizing it | Nothing. The agent that asked reads the results, and it is the better model |
| Drafting project descriptions | Nothing. A project already needs a description when an agent creates it or you give it a type |
| Tasks: research, analysis, code, summaries on request | The agent does it and saves the result. Work for later is a memory with next steps. Work for another agent is a Vault Collab handoff |
| Images | An agent or app that can make them. Vault can still remember where the file is |
| Provider settings, API keys, model choice, the agent page | Gone |
| "Projects to hold back" | Gone. Vault sends nothing to an AI provider any more, so there is nothing to hold back |

Merge and promotion suggestions, the clean-up, briefings and open loops already are plain software and stay. The task runner also started the clean-up and the promotion suggestions, so these move to the hourly check that already makes the backups.

### 2. Tell the saving agent about copies

`may_replace` names older decisions that a new one may take the place of. It now works for every kind of memory, and also names one that says nearly the same.

- **The rule:** the older memory has at least 40% of the new one's title, subject and summary. Rare words count more. It's the same search and the same limit as in recall.
- **The agent decides.** If the new memory takes the older one's place, it says so with `supersedes`, as for decisions. Recall then shows one instead of two. If not, there is nothing to do.
- **Vault changes nothing by itself.** It no longer links look-alikes or touches the older memory. Links that are there stay.

| Measured | Today | New rule |
|---|---|---|
| Near-copies found | 5 of 5 | 5 of 5 |
| Half reworded | 0 of 5 | 5 of 5 |
| In completely other words | 0 of 5 | 0 to 1 of 5 |
| Hints for the 61 test memories, which have no copies | 4 to 5, from `may_replace` for decisions | The same 4 to 5, and 4 of them are real replacements |
| Time this check adds to a save, 4,561 memories | 93 ms | 6 ms |

The desktop app's "similar memories" list uses the same rule.

### 3. What happens to your data at the first start

Vault copies the database first. If that fails, it changes nothing and tries again at the next start. Then, in this order:

1. **Your agents' summaries come back.** Vault's log has kept the author's text of each summary that AI rewrote, since July 2026. It is put back only if the summary is still exactly what the model wrote. The AI's text goes into the memory's history, and the activity log names each memory. Tags and keywords from AI stay, because they did no harm in the tests.
2. **Results of tasks stay.** With a project they already are memories, and images are files in the project's folder. In my test two results existed only in the task list: one without a project, which was possible before v0.6.3, and one that was marked not to be saved.
3. **So every task that someone asked for is written to one file,** `exports/tasks-<date>.md`, with its question and its result.
4. **Tasks still waiting become an open loop,** one for each project, so that an agent sees them. Those without a project are at the top of the file.
5. **The task list is emptied.** "Organize" and "rewrite" tasks are not exported: they only hold copies of memories, also of deleted ones.
6. **API keys and provider settings are removed,** in a way that also wipes them from the database file. A plain delete left the key in the file in my test.

Steps 3 to 5 run again at a later start if an old Vault process has added tasks.

### 4. Old Vault processes

An old process that is still open must neither call a model nor break. I tested this with v0.7.0 open during the change:

| What the new version does | What the old process did |
|---|---|
| Turns off the old AI switch in the shared database | 0 AI calls for a save and a recall, against 3 before |
| Empties the task list and removes the keys | Saving, editing, recalling and creating a project went on without an error |
| Keeps the empty table | Without the table, changing a project's type and everything about tasks failed. Saving and recalling still worked |

## What changes for agents

| Tool | Change |
|---|---|
| `vault_create_task`, `vault_list_tasks`, `vault_get_task`, `vault_cancel_task`, `vault_get_task_queue_stats`, `vault_request_summary`, and the three executor tools | Gone. 47 tools instead of 56, and about 10% less text that every session has to load |
| `vault_save_memory` | `may_replace` for every kind of memory, and for near-copies |
| `vault_recall_context`, `vault_recall_with_graph_context` | `context_summary` and `ai_note` are gone. New: a note when the gate is on |
| `vault_get_project_briefing` | New: the same note about the gate |
| `vault_create_open_loop` | `source_task_uid` is gone. Old loops keep theirs |
| Merging and removing projects | No longer mention tasks. A project that held only finished tasks counts as empty |

Both skills change with them:

- **The task chapters go.** In their place: do the work yourself, or leave it as next steps or a handoff.
- **Look at `may_replace`** after every save, not only after decisions.
- **Put the details in `content`:** names, numbers, error messages. In the test set, questions without extra words found 44 of 63 first with the full texts and 34 without.

An agent with an old skill may look for a task tool and not find it. Everything else keeps working.

## What changes in the app

- **The agent page goes,** and so do "AI & Models" in Settings and the task panels in Overview and Analytics.
- **"Agent duties"** keeps the clean-up and the project review.
- **Old entries stay** in the activity log, also those about tasks.

This is only removal. How the app looks and is organized comes with the redesign, which then has less to arrange.

## How it is built

| Way | Verdict |
|---|---|
| **Remove the code** | Chosen. What isn't there can't call anything |
| Hide it and leave it in | Cheaper now, but it has to be kept working, and one wrong setting brings it back |

On one new branch, in this order: first saving and recalling (sections 1 and 2), then the data (section 3), then tasks, keys and pages.

- **Gone:** about 5,000 lines in the task system, the executor, the provider clients, the key encryption and the agent page, and parts of `vault.ts`, `agent-duties.service.ts`, the desktop app's `main.ts` and Settings.
- **`memory-replacement.service.ts`:** the wider `may_replace`.
- **`ai-removal.service.ts`** (new): section 3, built like the promotion repair from step 1.
- **Settings of the MCP server** such as `VAULT_OPENROUTER_API_KEY` are ignored, without an error.

## How it will be tested

- **Every row of the first table** becomes a test that fails on today's code.
- **No calls:** the real MCP server with a provider on this computer that counts requests. It must count 0. A second test fails when the code names a provider's address again.
- **The question set** at all sizes, plus the 15 copies, which join it as a test.
- **Real old vaults made with v0.7.0:** tasks that are finished, failed, cancelled and waiting, an image, a task without a project, and rewritten summaries that are untouched, edited, deleted, archived or rewritten twice.
- **A stop in the middle** of the first start, and two processes that start at once.
- **An old process** that stays open during and after the upgrade.
- **Keys:** the database file must not contain them after the first start.
- **The full suite,** type checks, the skills test, and every remaining page in a browser. The Windows app is yours to try.

## After the upgrade

- Restart every client, and upload the new plugin together with the new version, as before.
- **If you ever entered an API key, delete it on the provider's website.** Only you can do that. Older backups of the database still contain it. It is encrypted there, but with a key made from your folder, user and computer name, which is not a secret.
- Some summaries may be shorter than you remember: they are the author's own again.

## Calls I made

Tell me if you want one of these differently.

- **One hint, not two:** copies come under `may_replace`, because the agent does the same thing with both.
- **The exported file isn't a memory.** Most of it already is one, and a long list of old answers would get in the way of recall.
- **Promotion suggestions no longer have an off switch.** They hung on "Run background tasks". You still accept or reject each one.
- **The project review** stays, without its description drafts. It is off by default.

## Risks

| Risk | What limits it |
|---|---|
| You do use tasks or images and miss them | The results stay. Going back to the old version also works, but it needs the key again |
| A good AI summary goes back to a thin one | It's in the history, and the activity log names each memory |
| The exported file holds text of a memory you deleted, if you once asked for a summary of it | The activity log says where the file is, and you can delete it |
| Agents ignore `may_replace` or the note about the gate | Then it is as today. Nothing is lost |
| Questions without extra words lose AI's help | In the best case, a perfect model would add 9 to 15 of 63 there. The note on a weak match asks the agent for other words, which adds more |
| The test memories are mine | The copies and questions are made up or from Vault's own history, so your real numbers will differ |
