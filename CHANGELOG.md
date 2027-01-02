# Changelog

## Unreleased

Makes promotion honest: only you promote, and promoting never hides open work. Makes the tools and skills say what Vault really does. Keeps open loops to what someone said must be finished, and helps to close them. Asks you before anything that can't be undone. Keeps every older version of a memory, and makes "saved" mean saved. Finds the right memory, and says so when there is none. Takes AI out of Vault: your agents do the thinking.

- Promotion: promoted is now a label next to the status. Before, it replaced the status, so a promoted memory's open loop disappeared from every list and could not be closed in a batch. Merging into a promoted memory did the same.
- Promotion: Vault no longer promotes memories by itself, neither for being recalled often nor on the AI's advice when saving. Being in the same project was enough to count as used, so a handful of recalls that found nothing could promote a whole project. Memories in heavy use are now suggested in Agent Review and through `vault_list_project_proposals`, at most 10 at a time, and only promoted when you accept.
- Recall: a memory counts as used when it is opened, or when it is the first result of a strong match. The counter starts at 0. The old count stays in the database and still protects memories from being archived, and so do references from 3 or more other memories.
- Upgrade: on the first start, closed loops stay closed, and promotions that only Vault made are undone. The database is copied first to `registry/vault.db.honest-promotion.pre-migration.bak`, the old values are also kept in `migration_ledger`, and one entry in the activity log says what changed. A closed loop that may have been opened again is shown as open and named in that entry. A memory that was saved with the status `promoted` and later promoted by Vault too loses its promotion, because the log can't tell it was wanted. Restart all clients after the upgrade: an old Vault process that is still open keeps promoting, which the next start repairs.
- Upgrade: several Vault processes can now open an old vault at the same moment. Before, two could add the same new database column, and one of them failed to open the vault.
- Start: several Vault processes can now create a new vault at the same moment. Before, one of them could fail to open it.
- Open loops: reopening a closed loop clears its old outcome.
- MCP: `vault_update_memory` can set and clear the promoted flag, and `vault_promote_memory` reports the status. `status: "promoted"` still works for saving, finding and updating.
- Desktop: Restore in Agent Review brings a closed loop back as closed.
- Open loops: a memory is an open loop only when you or an agent says it has to be finished later, with `open_loop: true` and a next step. Before, every memory with next steps counted, and so did every debugging note, so the list grew with each save. Next steps without the mark stay with the memory as notes. You can set and remove the mark in the Memory Bank.
- Open loops: Vault helps to close them. When a saved memory links to an open loop, the reply says that it `may_close` it, and in the lists a loop names the later memory that may have finished it. The desktop app shows all of these in one list, so you can close the ones you choose together. Nothing closes without your yes.
- Open loops: one that nobody touched for 30 days goes quiet. It leaves the lists, is still counted, and can be shown.
- Open loops: dedicated loops are gone, with their evidence steps, snooze requests and project gates, and so are their 13 MCP tools. There is one kind of loop now. Agents with an old skill may look for these tools, so install the skills again.
- Upgrade: what v0.7 listed as open loops stays open. Each dedicated loop becomes a normal memory with its full text, open or closed as it was, and all gates are turned off. The database is copied first to `registry/vault.db.simple-loops.pre-migration.bak`.
- Open loops: `vault_update_memory` can snooze a loop with `snoozed_until` and end the snooze with `null`. Replies say how many loops are snoozed. Before, the skills used a field that the tool ignored while it reported success. Closing a loop ends its snooze.
- MCP: all tools refuse fields they don't have, instead of ignoring them. Scripts that send such fields now get an error that names them.
- MCP: project names work in any casing. An unknown project is an error with the closest names, instead of an empty result. Recall still answers, with a note.
- MCP: date filters take a day or a timestamp and refuse anything else. `vault_find_memory` can filter by creation date and page through results.
- Projects: `vault_list_projects` shows the type, version and ID of each project. Projects from before v0.6.4 can be given their type in the desktop app under Projects, and the refusal on saving says how.
- Brains: the briefing shows a brain's canonical and reference memories, and says what was left out. Brains refuse unfinished work, but keep closed entries.
- Clean-up: the lifecycle no longer archives memories with open or snoozed work.
- Skills: corrected for both clients. They create a project before saving to it, open a loop only for work that has to be finished, save a finished fix as `resolved`, and link memories to their session. Vault Collab is explained only in its own skills. Install them again under Settings -> Client setup, which now shows when an installed guide is out of date and backs it up before replacing it.
- Tests: every tool call in the skills, the README and the desktop prompts is compared with the real server.
- CLI: errors are shown as one message, and recall says when a project doesn't exist.
- Your yes: Vault asks you itself, in the client you are using, before it deletes a memory for good, merges projects, answers a suggestion, or converts a project's type. Before, an agent could approve its own requests, and Vault recorded them as yours. If the client can't show questions, the request waits in the desktop app under Reviews; conversions are refused there.
- Merging: needs an existing project of the same kind, shows what will move and copies the database first. Either everything moves or nothing does. Before, a misspelled target created a new project. Projects whose type had ever changed can be merged now.
- Deleting: removes the file and every reference to the memory. Deleting a project in the desktop app asks where its contents should go.
- Recall: archived memories and memories waiting for deletion no longer show up. Search still finds them.
- Suggestions: a rejected one stays away.
- Graphify: the graph tools no longer run a program that the agent names.
- Log: says who really did something, you or the named client.
- History: every change to a memory's text keeps the version before it, with the date and who replaced it. The database does this itself, so edits by an older Vault process are kept too. See and put back versions in the Memory Bank, or with `vault_get_memory_history` and `vault_restore_memory_version`. History starts with this version.
- MCP: `vault_update_memory` can change `content`, `routine_type`, `related_item_ids` and `related_files`, and refuses an empty title, subject or summary. `vault_get_memory_detail` says how many older versions there are, and no longer repeats the text as `fileContent`.
- Saving: a change is made completely or not at all. Before, a file or log file that couldn't be written could turn a finished change into an error, and trying again stored it twice. Now the change counts, the reply says `file_pending`, and the file follows.
- Saving: saving the same memory again returns the one that is there, with `already_saved`, and closing a loop twice stores its note once.
- Saving: a power cut can no longer undo a change that was confirmed.
- Desktop: the edit form sends only what you changed. Before, adding one tag could undo an agent's correction made while the form was open.
- Files: once a day Vault compares every memory with its Markdown file and repairs what differs, without deleting anything. `vault verify` does it at once. After a restored backup it brings back what was saved since, from the files.
- Files: the vault folder can move to another computer, also from Windows to Linux. Before, files weren't found, and changes were written to the old place.
- Files: restoring an archived memory moves its file out of the archive folder.
- Recall: searches whole words and their forms in every part of a memory, also the full text, next steps and file names. Before, promoted or important memories could come before the one that answers the question, and "port" found "support".
- Recall: `match` says how well the best result fits: `strong`, `weak` or `none`, and `match_note` names the missing words. Each result lists the words it has.
- Recall: agents add other words for the same thing in `keywords`. The skills and the tool say how.
- Recall: results from other projects and linked memories only show up when they clearly fit.
- Replaced decisions: a memory can name the older ones it replaces, with `supersedes` on `vault_save_memory` and `vault_update_memory`. Recall, the start of a session and briefings show the current one in their place. Nothing is hidden for good or deleted. After a save, `may_replace` names older memories it may replace: those that its text says it replaces ("supersedes vm_…"), those that say nearly the same, and older versions of a decision or plan. Words in common are not enough, because all memories of a long project have them.
- MCP: a recall holds each memory once, in `top_matches`. `related`, `summaries`, `decisions`, `plans` and `other` now hold IDs, and with a question `score` is the share of it that was found, from 0 to 100. Scripts that read these need a change.
- MCP: `vault_find_memory` matches whole tags, so `auth` no longer finds `author`, and says which memories were replaced.
- CLI: `vault recall-check` asks the questions from the activity log again and counts strong, weak and missing answers.
- Upgrade: the search index is built at the first start and makes the database bigger: by about 5% in a test with short memories, and by a third with long ones. The database keeps it up to date itself, also when an older Vault process saves something, and the daily check repairs it.
- No AI inside: Vault calls no AI model and keeps no API key any more. Saving and recalling never wait for a provider, and no memory is sent to one. Before, every save could send the whole memory, and a provider that didn't answer held up a recall for 6 to 12 seconds.
- No AI inside: gone are the task queue, image generation and summaries on request with their 9 MCP tools, the agent page, and the AI settings. Agents do this work themselves and save the result. An agent with an old skill may look for these tools and not find them, so install the skills again.
- Upgrade: the first start takes out what the AI left. Tasks that someone asked for go into `exports/tasks-<date>.md`, and those still waiting become an open loop in their project. Task results are memories and stay. Short summaries that AI rewrote get their original text back unless they were edited since, and the AI's text stays as an older version. An older Vault process that is still open stops calling AI too.
- Upgrade: API keys are removed from the database and wiped from its file, and the copies Vault makes before an upgrade leave them out. Older backups can still contain them: delete an old key on the provider's website.
- Deleting: a memory deleted for good no longer leaves its text in the task list.
- Saving: a similar older memory no longer counts as changed today, which put it at the top of briefings.
- Recall: one memory with a damaged list in the database no longer stops every recall that finds it.
- Desktop: Settings has "Memory upkeep" in place of "AI & Models" and "Memory & Recall". Recall limits and "Automatic activity logging" are gone, because nothing read them. New projects are created by agents, with your OK.
- CLI: `vault status` counts every memory instead of at most 100, and shows the real version.
- Recall: an answer now holds what the agent needs and no more. The best one comes with its summary, the passage of its full text that has the rest of the question, its next steps and its files. Other results are an excerpt or one line. In a vault with nearly 5,000 memories a typical answer went from 36 KB to 5 KB.
- Recall: "strong" now needs the words of the question close together. Before, a long memory with the words spread over it counted as an answer. Of 200 real questions asked in the wrong project, 13 instead of 75 now look answered, and 175 instead of 194 in the right one. The others are "weak".
- Recall: a weak result has an excerpt instead of a summary, so an agent can't take it for the answer.
- Recall: the reply no longer has `top_score`, `reasons`, `proactive` next to an answer, or the lists of IDs by kind. An open loop's ID is `item_uid` here too, and the loops themselves are only named in a recall without a question. Install the skills again.
- MCP: briefings and lists are short, too: a briefing describes each memory once, `vault_list_open_loops` has 20 loops per page instead of 50, and what is ordinary, like the status active, is left out. A shortened text always says how much is missing.
- Reports: every tool call that fails is recorded, with the tool, the error, the client and the version, but not what the agent sent. Agents report wrong answers, missing things and ideas with the new tool `vault_report`. You see both under Reviews, each problem once with how often it happened, and decide what should be fixed. Nothing leaves your computer. Install the skills again, so that agents know about it.
- CLI: `vault reports` shows the reports you accepted as text for an agent. `vault recall-check` also asks the questions that were reported as answered wrongly, and says which are right now.
- Tests: 75 questions with known answers, asked in vaults of up to 4,561 memories, fail when search gets worse.

## v0.7.0 - 2026-12-25

Keeps the desktop app responsive while project graphs are built.

- Graphify: before each build, Vault read every file of the project in the process that also draws the window, and a Graphify update started the builds of all projects at once. With many or large projects the window stopped responding for minutes. Vault now compares file names, sizes and dates instead, and queued builds run one project at a time.
- Graphify: files over 50 MB are left out of the graph. A file over 2 GB made the build fail, and copying such files could have filled the disk.
- Graphify: a project that is turned off while its build is waiting stays off instead of showing as failed.

## v0.6.9 - 2026-12-24

Runs one fixed version of Vault Collab, and tests every push on GitHub.

- Vault Collab: managed mode now runs one fixed `vault-collab` commit instead of whatever is newest on its main branch. Clients that are already set up keep the old command and show as not connected until you press Connect Vault Collab MCP in Settings -> Client setup.
- Client setup: connecting to Codex no longer adds a second `vault-memory` or `vault-collab` section when `config.toml` uses Windows line endings, which left Codex with an invalid config. Disconnecting and the connection status work for such files too.
- Repository: every branch push now runs the type check and all tests on GitHub.

## v0.6.8 - 2026-12-24

Fixes Vault sometimes being unreachable when a client starts, adds automatic database backups, runs background tasks without a click, and updates all vulnerable dependencies that ship.

- MCP: every start read and hashed all memory files for a migration that had already run, before answering the client. With about 4,650 files that Windows had not opened recently this took 40-50 seconds, past the 30-second limit in Claude Code. The snapshot is now taken only until the migration is recorded. After that, an unreadable file or broken link in the memory folders can no longer stop Vault from opening. A vault that has not run the migration yet (last used before v0.6.0) still needs every file to be readable once.
- MCP: the server answers the handshake first and opens the vault on the first tool call. If the vault cannot be opened, that call returns the reason and the next call tries again, instead of the server exiting.
- MCP: startup time, vault opening time, connection errors, crashes and the exit reason are written to stderr, which clients keep in their server log.
- MCP: a server with the task executor running now exits when its client disconnects.
- Backups: the desktop app and the MCP server back up the registry database once a day to `backups/auto` in the Vault root, check the copy, and keep the newest 7 plus one per week for the 4 weeks before. A failed backup is written to the activity log. The README explains how to restore one.
- Background tasks: the queue is now worked through whenever the desktop app or an MCP client has Vault open. Before, it only ran after pressing Start executor in the app, so tasks piled up. One process at a time does the work, another takes over when it closes, and it starts two minutes in, a minute after the first check for a due backup. Turn it off in Settings -> Agent duties -> Run background tasks, with Stop executor in the app, or with `vault_stop_task_executor`; each applies to every Vault process until turned on again. For one MCP server only, use `VAULT_AUTO_START_TASK_EXECUTOR=false`.
- Background tasks: projects listed under Settings -> Agent duties -> Projects to hold back are skipped, and their tasks stay queued. So do tasks of other projects that name one of their memories, such as a summary across projects, and memories linked from other projects are left out of the prompt. Merging a held-back project into another one holds back the target too.
- Background tasks: a failed task goes behind the others and waits before its next try, from 1 minute up to 1 hour. When different tasks fail in a row the whole queue pauses for as long, so a provider outage no longer fails every task. Tasks stay queued while no provider is configured.
- AI switch: turning off Settings -> AI & Models -> Enable enrichment now stops Vault's AI calls when saving, recalling and running background tasks, in the app and in MCP servers. Before, MCP servers ignored it and the app turned it back on at every start. It is on by default in new vaults. An existing vault where it is off stays off, also if you never chose that: turn it on there to use AI features.
- Settings: Save stays disabled until the settings have loaded. Saving after a failed load wrote the defaults over them.
- Background tasks: tagging a saved memory takes one AI call instead of three, and no longer counts as using the project's other memories.
- Lifecycle: memories get their full rest at each stage. Old ones could go from active to pending delete within hours, because only the last access counted. The on/off switch and day counts in Settings, which were ignored, now apply. The clean-up runs once an hour across all Vault processes and needs no AI provider. A failing clean-up no longer blocks the queue.
- Dependencies: MCP SDK 1.32, zod 4, Electron 42, better-sqlite3 12.11 and vitest 4. `pnpm audit --prod` reports nothing. The exact version overrides that had gone stale are gone, and the bundled MCP server takes its dependency list from the workspace packages.
- Recall: asking for a memory by its exact UID now works for UIDs ending in `-`, and for a UID followed directly by more text.

## v0.6.7 - 2026-10-10

Stops Graphify from rebuilding graphs whenever source files are read.

- Graphify: on Windows, reading a file whose last-access time is over an hour old fires a file-watcher change event, so agents, editors, git, Vault reading memory files, and the builds themselves kept queueing full rebuilds (311 builds across 31 projects in about a day). A change event now only queues a build when the file was written after the last build started; creates, deletes and renames still do.
- Graphify: the file watcher uses the build's own exclusions, including `.graphifyignore`, instead of a shorter separate list.
- MCP: saves from Claude desktop Code-tab sessions (MCP client `local-agent-mode-<server>`) are recorded as `claude` instead of `other`.

## v0.6.6 - 2026-10-09

Follow-up fixes found while verifying v0.6.5 against a live install.

- Graphify: the multiple-checkouts warning now also detects a project inside a zip wrapper folder (`repo-main/repo-main/package.json`), which v0.6.5 missed for a real clone-plus-archive folder.
- MCP: saves from the Claude desktop app, whose MCP host client is named `custom3p-main`, are now recorded as `claude` instead of `other`. The save response now includes the recorded `source_app` and the raw `mcp_client` name.

## v0.6.5 - 2026-10-09

Memory-integrity and recall-accuracy release. Fixes saved summaries being cut off by AI enrichment, grounds recall summaries, and hardens Graphify for large graphs and secret files.

- Data loss: post-save enrichment no longer rewrites summaries. The old "polish" step replaced the author's summary with model output that was cut off at the token limit, keeping no copy of the original. Tag suggestions are unchanged.
- Breaking: `vault_save_memory` always stores the item in the requested project. Absolute `related_files` paths that point at another known project no longer re-route the save; the response returns `project_suggestion` instead. Re-routing overrode explicit choices (e.g. brain memories citing a work project's file) and wrote into projects the admission check never covered.
- MCP: when `source_app` is omitted, saves record the client from the MCP handshake (`claude`, `codex`, `openclaw`, or `other`) instead of `manual`.
- Recall: `context_summary` is built only from memories that actually match the query and is dropped when nothing matches, when the model replies that nothing is relevant, or when its reply was cut off.
- Recall: project-scoped recall with a query adds `cross_project_matches`, up to 3 phrase-level matches from other projects, without changing the project's own results.
- Search: `vault_find_memory` keywords now match when any term appears in keywords, title, subject, summary or content (previously every keyword had to be an exact keyword-array element).
- Graphify: the default graph read budget is 64 MB (was 8 MB), parsed graphs are cached while unchanged, and a `tooLarge` result states the `max_bytes` needed. `GRAPH_REPORT.md` is read in full and `max_report_bytes` now caps only the returned snippets, which removes the false "exceeds the read budget" caveat.
- Graphify security: builds exclude more credential files (`*recovery-codes*`, `credentials.json`, `secrets.*`, `*.pem`, `*.key`, `*.pfx`, SSH keys, `.npmrc`, `.netrc`, `.ssh/`, `.aws/` and similar).
- Graphify: a `.graphifyignore` file at the source root excludes extra paths per project, status warns when the source root holds several separate checkouts, and builds record the git branch and commit in the manifest and build log.

## v0.6.4 - 2026-07-24

Project-identity and Reviewer quality release. Makes project type explicit at the agent boundary, separates Work Projects from Brains in the desktop directory, and prevents low-quality project-review proposals.

- Breaking: agent memory writes require an existing project explicitly classified as `work_project` or `brain_context`; missing and legacy-unclassified projects are rejected until the agent creates or classifies them with an explicit type.
- UI: group every non-Brain project under Work Projects and render Brains in a visually distinct durable-memory section with type badges and counts.
- Reviewer: stop truncating generated project descriptions; detect provider token-limit finishes, use representative project-wide evidence, retry once, and reject incomplete, prompt-echoed, overlong, or evidence-ungrounded descriptions.
- Reviewer: replace slug-only merge suggestions with conservative multi-signal duplicate detection using repository/root identity, typo-safe names, descriptions, weighted memory topics, and related-file evidence.
- Safety: never propose a Brain/Work merge, preserve small-project typo detection, attach the actual evidence items to proposals, and test generic-name false positives.

## v0.6.3 - 2026-07-23

Corrective security release for v0.6.2. Closes five governance bypass classes and fixes a universal database-upgrade failure.

- Security: add `tasks.idempotency_key` before its unique index so every existing v0.6.2 database upgrades successfully; covered by a repeated-init regression test.
- Security: consolidate duplicate active duties on upgrade (keep the oldest, mark later duplicates `cancelled` with an auditable reason and timestamps) before enforcing the active-duty unique index.
- Security: all mutating Open-Loops MCP tools use server-derived installation identity; callers cannot supply actor, role, or provider authority.
- Security: quarantine legacy projectless/unknown-project tasks at claim time instead of running them outside project governance.
- Security: ingest external authorization decisions only through a trusted path that persists the deciding provider and binds it to the request/action/target/policy/version/scope; the evaluator authorizes external decisions only when the stored provider matches the policy provider.
- Breaking: `vault_create_task` now requires a canonical `project` and performs ordinary normal-work admission only — `work_intent`, `related_loop_uid`, `actor`, `authorization_request_uid`, `externalApproved`, and caller-selected `memory_maintenance` are removed. Use the dedicated Open-Loops v2 tools for governed evidence/closure work.
- Breaking: distinct-actor quorum cannot be satisfied through repeated ordinary MCP calls; quorum/external decisions must arrive through separately authenticated trusted channels.
- Packaging: Electron 39 / electron-builder 26; in-place `better-sqlite3` Electron rebuild with `node-pty`'s N-API prebuild preserved.

## v0.4.8 - 2026-06-15

- Added delete project support with project-card trash action and confirmation flow.
- Redesigned the Projects page with a compact searchable table and fixed the missing-projects bug.
- Fixed Overview telemetry to use a 7-day window with zero-filled empty days.
- Added deterministic handoff color-coding for Vault Collab inbox cards.
