# Design: promotion you can trust

Step 1 of the reliability work. Covers findings 1, 2, 11 and 27 of the reliability report. Written against The Vault v0.7.0. Approved on 2026-12-31; [Refined while building](#refined-while-building) lists what changed after that.

## Why

Promoted memories get the strongest boost in recall, so the label has to mean something. Today:

- Any recall in a project counts as "use" for everything it returns, even when nothing matched. Ten of those promote a memory.
- Promotion replaces the memory's status, so its open loop vanishes from every loop list and can't be closed in a batch.
- One AI "yes" at save time also promotes.

## Goals

1. A memory is promoted only when a person or agent explicitly decides it.
2. Promoting never changes whether work is open, closed or a draft.
3. "Used" means someone opened the memory, or it really matched a question.
4. Vaults already affected are repaired, exactly and reversibly.

**Not in this step:** ranking weights and search (finding 3), edit history (5), snoozing (7), and hiding memories that wait for deletion (8). Each gets its own step.

**It has failed if** a closed loop reopens, a hand-made promotion is lost, or a memory becomes easier to delete.

## Approaches considered

| Approach | Good | Bad |
|---|---|---|
| A. Keep automatic promotion, count honestly | Smallest change | Still promotes silently, and promoted memories still get seen and used more |
| **B. Count honestly, suggest, and let a person approve** | Nothing changes without a decision. Uses the review queue Vault already has. | A new suggestion type in core, MCP and desktop |
| C. No popularity at all, like Funes | Simplest | You must notice every important memory yourself |

**Proposed: B.** It matches how Vault already handles project merges: the agent proposes, you approve.

## The design

### 1. Promoted is a flag, not a status

- `promoteMemory` sets `promoted` and leaves the status alone. The exception is a memory that is `stale`, `archived` or `pending_delete`: promoting it makes it `active`, because promoting is a documented way to rescue one.
- Merging two memories follows the same rule. Today it also writes the `promoted` status.
- `promoted` is no longer a stored status. The MCP tools, CLI and save/find inputs still accept `status: "promoted"` as shorthand for the flag, so older skills and prompts keep working.
- Setting a closed loop back to `active` clears its old outcome. Today it stays open and "fixed" at once.
- In the desktop app, "promoted" leaves the status editor. In the filters it stays and matches the flag. Demote only clears the flag.

### 2. One honest definition of "used"

A use is counted when either is true:

- the memory is opened in full, or
- it matched the question with a relevance of 20 or more. Vault already uses this bar to decide what its AI summary may rely on.

Not counted: recalls without a question, memories added only because they are linked, and same-project or recency bonuses.

Uses go in a new `use_count` column that starts at 0. The old `access_count` stops growing, but is kept and **still protects memories from being archived**, so nothing becomes easier to delete. `last_accessed_at` follows the new rule.

### 3. Suggestions instead of automatic promotion

- The hourly clean-up suggests a memory with 10 or more uses, or one that 3 or more other memories refer to. Links that duplicate detection added by itself don't count.
- Suggestions are a new `promotion` type in the existing proposal queue. They appear in the desktop's Agent Review and in `vault_list_project_proposals`, with the reason, for example "Used 14 times".
- At most 10 wait at once, strongest first. A memory is suggested once: if you reject it, or demote it later, it isn't suggested again.
- A waiting suggestion is withdrawn if its memory is deleted, archived or already promoted.
- The AI check at save time no longer promotes, and that AI call is removed.

### 4. Repairing existing vaults

On the first start after the upgrade, in one database transaction:

| Memory | What happens |
|---|---|
| Status is `promoted`, has an outcome, and its status wasn't changed after it was closed | Status becomes `resolved` |
| Status is `promoted`, with no outcome, or reopened after it was closed | Status becomes `active`, and any old outcome is cleared |
| Promoted only by the automatic step | Also un-promoted |
| Promoted by hand, by an agent, by a merge or by the AI check | Stays promoted |

- **How it knows:** each automatic run logged the exact memories it promoted, and Vault never deletes that log. An extra promotion entry for a memory means someone also chose it.
- **Reopened loops:** the activity log shows whether the status changed after the last close. I tested this rule on five cases, including closed, reopened and closed again.
- **Undo:** a copy of the database is made first, and every previous value is stored in the existing `migration_ledger` table.
- **Startup stays fast:** only the database is changed at startup. The Markdown files are rewritten in the background, in small batches that resume if interrupted.
- **Old Vault processes:** one still running during the upgrade could write the old status again, so the status part of the repair repeats at every start. Un-promoting runs once.
- **Visible result:** one activity-log entry with the counts.

**Known limit:** a loop closed by setting its status by hand, without an outcome, and promoted afterwards can't be recognised as closed. It will reappear as open. That is the safer mistake, and the log entry lists the reopened loops so you can check them.

### 5. MCP tools

| Tool | Change |
|---|---|
| `vault_promote_memory` | Leaves the status alone. The description says to use it on the user's decision, and the reply includes the resulting status. |
| `vault_update_memory` | Clears the outcome when a loop is reopened. New `promoted` field. Today an agent can promote a memory but has no way to undo it. |
| `vault_save_memory`, `vault_find_memory` | `status: "promoted"` still works, as shorthand for the flag |
| `vault_list_project_proposals`, `vault_decide_project_proposal` | Handle the new `promotion` type. Descriptions say approval belongs to the user. |
| `vault_get_memory_detail` | Description says that opening a memory counts as using it. Returns `useCount`. |
| `vault_recall_context`, `vault_recall_with_graph_context` | Same reply format. Only real matches count as use. |
| `vault_list_open_loops`, `vault_count_open_loops`, `vault_resolve_loop_batch` | No code change, but they include promoted memories again |

No tool is removed or renamed, so existing clients keep working. They need a restart to see the new field and descriptions.

### 6. Skills

There are three places to update, and only the first is in the repo:

| Copy | How it gets updated |
|---|---|
| `skills/claude-vault-skill.md` and `skills/codex-vault-skill.md` | Changed in the same commit as the tools |
| The copies the desktop app installs on Windows | Reinstalled from Client setup after the upgrade |
| The `vault-memory` plugin in your Claude account | Separate and already out of date: it differs from the repo by 68 lines, with outdated advice on background tasks (finding 29) and your personal `claude-desktop-brain` section. I will prepare an updated version that keeps that section, for you to upload. |

What the skills will say:

- Promoted is a label. A promoted memory can still have an open loop, so keep surfacing it.
- Promote only decisions and knowledge that will stay true, and say so when you do.
- Promotion suggestions are the user's to accept. Show the memory and the reason, then ask.
- How to undo a promotion.

## Code quality

- One small `promotion.service.ts` in core owns promoting, demoting, counting and suggesting. Today this logic is spread over four services. MCP, CLI and desktop stay thin.
- The repair lives in its own file with its own tests, not inside `connection.ts`.
- Tests are written first, and each must fail on today's code for the right reason.

**Tests that must pass:**

1. Twelve recalls that match nothing: no uses, no suggestions, no promotions.
2. A promoted memory's open loop stays listed, counted, and closable alone or in a batch.
3. Promoting a resolved memory keeps it resolved. Promoting one that waits for deletion rescues it.
4. A rejected suggestion never returns. The limit of 10 holds. Automatic links don't count.
5. The repair handles all four rows of the table above, plus a loop that was closed, reopened and then promoted. It runs twice without further changes, and survives being interrupted between the database and the files.
6. Old input `status: "promoted"` still works in save, find and update.
7. Through the real MCP server: promote, undo, list a suggestion, accept it and reject it.
8. The full existing suite, type check and build pass. The one existing test that expects automatic promotion is rewritten to expect a suggestion.

I will also repeat the original experiments from the report, before and after.

## My calls, for you to overrule

- Un-promoting is automatic, because the log is exact and the change can be undone.
- Memories the AI check promoted stay promoted, because it judged their content, not their popularity.
- The thresholds stay at 10 uses and 3 references. They only suggest now, so a wrong one costs a click.
- The README, protocol spec and changelog are updated in the same change as the tools and skills.
- A test that compares every tool call written in the skills with the tool's real fields comes in step 2. The snooze bug is exactly that kind of mismatch, so the test belongs with its fix.

## Refined while building

Reading every caller showed cases the approved text had missed. Each change below follows from the goals above.

1. **A logged `status` is weak evidence of reopening.** The desktop app's Save button and a merge always send the status, changed or not. So a close is only treated as undone when, after it, `status` was logged *without* `promoted` (a merge, the AI check and Demote always log both), or the memory was marked stale, which only happens to open ones. A desktop edit after a close can still not be told from a reopening. It is treated as reopened, the safer mistake, and is listed in the log entry.
2. **A rescued closed loop stays closed.** Promoting a `stale`, `archived` or `pending_delete` memory makes it `active`, or `resolved` if it has an outcome. Restore in Agent Review does the same.
3. **References protect from archiving.** A memory that 3 or more others refer to was promoted, and so protected. Without the label it would become easier to delete, so the lifecycle now skips such memories.
4. **Un-promoting repeats for new entries only.** Clients keep old Vault processes open for days, and those still promote automatically. Each start therefore handles the automatic runs logged since the last repair.
5. **Only the last automatic run matters.** It skipped promoted memories, so whatever someone chose before it had already been undone. A memory stays promoted if someone chose it after that run.
6. **Opening means a person or agent opened it.** The desktop app loads the newest memory by itself and reloads after each save. Those loads don't count.
7. **The repair keeps `updated_at`.** Otherwise every loop it brings back would look new.
8. **A demoted memory isn't suggested again,** also when it was promoted by hand. Demoting writes its own log entry.
9. **Two files instead of one.** `promotion-suggestion.service.ts` is separate from `promotion.service.ts`, because accepting a proposal needs the first half and creating one needs the second.
10. **An automatic promotion is kept when it may have been wanted.** Up to v0.7, writing the status `promoted` promoted a memory without setting the flag, and an automatic run could then set it. When the log shows a status update before the run, the promotion stays and is listed as `keptAutomatic`. It also stays when the memory would otherwise become easier to archive. A memory *saved* with the status `promoted` left no such trace, so its promotion is undone and listed as `undoneAutomatic`.
11. **Suggestions are withdrawn when the queue is read.** Then it doesn't matter how the memory was promoted, archived or deleted. A withdrawn suggestion was never answered, so a memory that is archived and later restored can be suggested again.
12. **An unchanged status isn't written.** The activity log then shows real changes only.
13. **Adding a column takes the write lock.** Three processes opening the same old vault at once showed that two could both add `use_count`, and one then failed to open. This was possible for every earlier column too.
