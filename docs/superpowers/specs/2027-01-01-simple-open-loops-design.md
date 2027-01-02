# Simple open loops

Decided by the user on 2027-01-01. Replaces the dedicated loops, evidence, snooze requests and
project gates from July 2026.

## Why

An agent asks "what is unfinished?" at the start of a session. The answer has to be short and true.
It was neither:

- Every memory with next steps was a loop, so the list grew with each save: 248 in the user's vault,
  and 924 after the upgrade to this version, which brought back those hidden by promotion.
- Nothing reminded anyone to close one. 133 of the 248 have a later memory that links to them.
- The second system had 1 open loop and 2 finished ones, and took 13 of the tools.

## One kind of loop

- A loop is a memory that someone marked: `open_loop: true` when saving or updating it. It needs a
  next step that says what is left. Next steps without the mark are text.
- It is open while its status is active or stale. Closing it works as before, with an outcome.
  Opening it again brings it back. `open_loop: false` takes the mark away without closing anything.
- Snoozing works as before. A loop that nobody changed or opened for 30 days is quiet: it leaves the
  lists, every reply counts it, and `include_quiet` shows it. Nothing is written for that.

## Closing

- **When something is saved:** the reply names the open loops it links to or replaces, in `may_close`.
  The agent asks the user and closes them with `vault_resolve_loop`. Similar words don't count: tried
  on 380 real saves, they gave a hint at 340, mostly for the wrong loop. Links gave one at 27.
- **In the lists:** `maybe_finished_by` names the latest later memory of the same project that links
  to the loop or replaces it. It is a hint. In a sample of 14, a few were not finished.
- Nothing is ever closed without the user's yes. The desktop app shows all that look finished in one
  list and closes the chosen ones together. Agents do the same with `maybe_finished: true` and
  `vault_resolve_loop_batch`.
- Loops that look finished come last in what a session starts with.

## What goes

Dedicated loops with their evidence, snooze requests, recovery, gates, gate bypass, project lifecycle
states, the inventory of old loops and the shadow telemetry: 13 tools. What stays: project types, and
the user's yes before deleting, merging, answering a suggestion or converting a project.

## Upgrade

1. Once, before promotions are repaired: every memory that v0.7 listed as a loop gets the mark. That
   is status active with next steps, outside brains. All others keep their next steps as text.
2. At every start, because older processes can stay open for days: dedicated loops become memories
   with their full text, open ones as open loops and finished ones with their outcome. Gates are
   turned off. The database is copied first. The old tables are emptied, not removed, so that an
   older process doesn't fail. New vaults don't get them.
