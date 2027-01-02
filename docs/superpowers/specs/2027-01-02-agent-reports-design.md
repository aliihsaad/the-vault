# Agent reports

The user asked for this on 2027-01-01: an agent that uses Vault can say what went wrong, in Vault.

## Why

Only the agent sees when Vault fails it. It gets an error, or an answer that is wrong, works around it
and the session ends. Six failing calls in a test left no trace anywhere. So the same mistakes stay.

## Two kinds of reports, one list

- **Failed calls record themselves.** Every tool call that ends with an error: the tool, the error as
  the agent saw it (at most 1,000 characters), the client and Vault's version. Not what the agent
  sent, because that can be the text of a memory. It happens after the reply, so a call never waits
  for it or fails because of it.
- **An agent reports the rest** with `vault_report`: an error it can't explain, a wrong answer,
  something missing, or an idea. What happened is required. What it expected, the tool and the project
  are not. For a wrong answer it can name the question and the memory that should have come first.

Errors that differ only in IDs, numbers and quoted text are one problem. It is listed once, with how
often and when it last happened.

## What the user decides

Reports are under Reviews in the app. Only the user decides, and deciding changes nothing else.
The app says "done" for fixed, because a report can be an idea too:

| Status | Meaning |
|---|---|
| new | Nobody looked at it yet |
| accepted | Should be fixed. Stays on the list |
| fixed | Is fixed. When it happens again, it is new again, and the list says so |
| declined | Not a problem. It is still counted, but doesn't come back |

An agent that reports something declined is told so. Nothing leaves the computer.

**From a report to a fix:** "Copy for an agent" in the app and `vault reports` on the command line give
the accepted ones as text. There is no tool to list them, because every agent would pay for its
description in every session, and only one that works on Vault needs it.

**Wrong answers become a test:** `vault recall-check` asks the question of every accepted or fixed
wrong answer again, and says whether the right memory comes first now.

## Where it is

- **`agent_reports`**: a new table, one row per problem, found by a fingerprint. Older Vault processes
  don't know it and aren't disturbed by it.
- **`report.service.ts`** (core): store, count, decide, forget.
- **`failed-calls.ts`** (MCP server): watches the one place that every call passes through, so wrong
  fields and unknown tools are seen too, which fail before a tool runs.
- A failed call that nobody decided about is forgotten when it didn't happen for 90 days.
- A merge takes a project's reports along.

## Not part of it

- Failures in the app and on the command line: there the user sees them.
- Sending reports anywhere, or changing Vault because of one.
