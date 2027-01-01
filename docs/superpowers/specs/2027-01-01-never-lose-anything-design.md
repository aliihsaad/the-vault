# Design: never lose anything

Step 4 of the reliability work. Covers findings 5, 6, 9, 12 and 14 of the reliability report, the files that finding 36 misplaced, and findings 41 to 47, which turned up while designing it. Written against `feat/safe-approvals` (`4bb64d2`). **Approved on 2027-01-01 with option C:** the files are only copies. The user's reason: Vault is mainly a tool for agents, and they won't and shouldn't change things by hand. For the same reason the file check no longer leaves anything for the user to click (section 4).

## Why

Vault keeps each memory twice, in its database and in a Markdown file. Both get overwritten, and nothing notices when they stop matching. Everything below was run on throwaway vaults, unless it says otherwise.

| What happens | What Vault does today |
|---|---|
| A memory's text is edited | The old text is gone from the database, the file and the log |
| You add one tag in the desktop app, and an agent changed the memory while your form was open | The form saves every field as it was when you opened it. A closed loop opened again, and the agent's correction and closing note were gone (run with the same fields the form sends, not in the app itself) |
| You write something into a memory's file by hand | The next change erases it, even if that only sets the priority |
| The database is busy for more than 5 seconds during a save | The save fails, and a file without a memory stays behind |
| The same during a rename or an archive | The file has moved and the record still names the old place. The memory opens without its file, and nothing says so |
| The file can't be written during an update | The agent gets an error, but the change was made. Closing a loop, and trying again after the error, stored the closing note twice |
| The log file can't be written during a save | The agent gets an error, but the memory was saved. Trying again saved it twice |
| An agent saves the same memory twice | Two memories |
| The vault folder moves, such as to another computer | Files aren't found. The next change writes to the old place, and on Linux a Windows path creates a folder named `C:` wherever Vault was started |
| The power fails right after a save | The last saves can be undone. SQLite's documentation says so for the setting Vault uses (read, not run) |
| The AI provider fails during a recall | Nothing says so, and the log records that AI was used (read in the code) |

## Goals

1. No text disappears. Every edit, by anyone, leaves the version before it behind, and you can put it back.
2. "Saved" means saved, and "failed" means nothing happened. Trying again is always safe.
3. Vault notices by itself when a file and its memory don't match, and repairs what it can without deleting anything.

**Not in this step:** better search (step 5), the new icon and UI (after that), copies on another disk, and keeping two computers in sync. Vault Collab is a separate repo and isn't changed.

**It has failed if** any way of changing a memory leaves no old version, a call reports an error after making its change, or the file check removes text that nobody can get back.

## Decision 1, yours: text you change in the files by hand

Memory files are plain Markdown, so you can open and change them, for example in Obsidian. Today such a change shows up when the memory is opened, search doesn't find it, and the next change erases it.

| Option | Good | Bad |
|---|---|---|
| **A. Vault keeps it and says so, but doesn't apply it.** The memory shows that its file was changed by hand, with that text. Before Vault writes the file again, your text goes into the history | Nothing is lost, and nothing changes behind your back | To make it count, you or an agent still have to change the memory in Vault |
| B. Your change counts. Vault reads the file and updates the memory | Best if you often write in the files | Vault has to work out which part is summary, full text or next steps, and a half-finished edit would count too. More to build |
| C. Files are only copies. Vault overwrites them, and the README says so | Simplest | Text you type there is still lost |

**Decided: C.** Only Vault writes these files.

## The design (option C)

### 1. Every edit keeps the old version

- **What is kept:** title, subject, summary, full text, next steps, tags, keywords and related files. Each version says when it was replaced and by whom: you, a client such as `codex`, or a background AI task.
- **Nothing can skip it.** The database itself keeps the old version, not the code that makes the change. I tested this with the real v0.7.0 code: its edits were kept too. That matters, because an old Vault process can stay open after an upgrade.
- **For how long:** as long as the memory exists. Deleting it for good deletes its versions.
- **Putting one back** makes a normal edit, so the text it replaces becomes a version as well. It doesn't ask you, because you can undo it. It doesn't reopen a closed loop.
- **Status, priority and outcome** aren't text. The log will say what they were before and after.
- **Cost:** about 0.03 ms per edit.

```
History of "Use SQLite"                              3 older versions

  Dec 30, 14:02    replaced by codex     summary         [View] [Put back]
  Dec 12, 09:40    replaced by you       title           [View] [Put back]
  Dec 12, 09:38    replaced by Vault     tags            [View] [Put back]
```

With history in place, agents can also change a memory's full text. Until now they were told that it can't be changed.

### 2. "Saved" means saved

- **The database is the master copy,** and it already holds the full text. Each change is made there completely or not at all. The file is written afterwards.
- **If the file can't be written,** the change still counts. The reply says that the file will follow, and Vault tries again. Step 3 built this for merging and deleting. Now saving, editing, closing, promoting and archiving use it too.
- **A log file that can't be written** no longer turns a finished save into an error.
- **Files are replaced in one go,** so a crash can't leave half a file.
- **Power cuts:** Vault waits until the disk has really stored a change. On this computer that costs 1 ms per change.

### 3. Trying again is safe

- **Saving an exact repeat** returns the memory that is already there, with `already_saved: true`. Exact means the same project, type, title, subject, summary, full text, next steps and status. If other fields such as tags differ, the reply names them, so the agent can update the memory.
- **It is saved as new** when the earlier one was changed, closed or archived since.
- **Closing a loop again** with the same outcome and note changes nothing.
- **The desktop form** sends only the fields you changed. If someone else changed the same field meanwhile, yours counts and theirs is in the history.

### 4. Vault checks its files

Once a day after the backup, and with `vault verify` on the command line. With 6,000 memories, comparing takes 1.4 seconds here and writing every file again 7.6 seconds, in the background and in small batches.

| What it finds | What it does |
|---|---|
| The record names the wrong place, and the file is somewhere else in the vault | Brings the two together. This finds the files that an old refused merge misplaced |
| The file is gone or empty | Writes it again from the database |
| The file is behind its memory, or someone changed it | Writes it again. If its text isn't the memory's or one of its earlier versions, the old file goes to `backups/replaced-files` first |
| The file is newer than its memory, which only happens after a backup was restored or the power failed | Takes the file's text into the memory. The older text goes into the history |
| A file that belongs to no memory | Adds it as a memory again, unless the memory was deleted or an identical one exists |

- **Nothing for you to do, and nothing is thrown away.** The log says what was repaired.
- **The comparison works on old files too.** All 13 files in two older test vaults were recognised as unchanged, 9 of them written by v0.7.0. So were 13 new memories with difficult text.
- **Adding a file** first checks that the memory it makes would write the same text. If not, the file stays where it is and the log names it.
- **After you restore a backup,** start Vault and it brings back what was saved and changed since then, from the files. The README gets that step.

### 5. Moving a vault to another computer

Vault works out where its files are from the folder it was opened in, whatever the record says. Nothing is converted, so older versions keep working with the same vault, and you can copy the folder from Windows to Linux.

Two things don't follow. Each project's graph needs its source folder chosen again in the desktop app. Paths that are only noted, such as a memory's related files or a project's folder, stay as they were written.

### 6. Say when AI didn't work

- A recall where AI ranking or the AI summary failed says so in one line, and why. The results are then in Vault's own order.
- The log records AI as used only when it was.
- A failed tag suggestion after a save is logged. It never affects the save.

### 7. Two small corrections

- Restoring an archived memory moves its file out of the archive folder again.
- `vault_archive_memory` still says that archived memories rank lower in recall. Since step 3 recall leaves them out.

## What changes for agents

| Tool | Change |
|---|---|
| `vault_get_memory_history` | New. Lists a memory's versions, or shows one in full |
| `vault_restore_memory_version` | New. Puts a version back |
| `vault_update_memory` | Takes `content`. The reply says how many older versions there are |
| `vault_save_memory` | `already_saved` for an exact repeat |
| `vault_get_memory_detail` | Says how many versions there are. `fileContent`, which repeated the summary and the full text, is gone |
| `vault_resolve_loop`, `vault_archive_memory`, `vault_promote_memory` | `file_pending` when the file couldn't be written yet |
| `vault_recall_context` | One line when AI failed |

Both skills, the README and the skills test change with the tools.

## How it is built

I compared three ways to keep old versions:

| Way | Verdict |
|---|---|
| **A rule inside the database that copies the old text before it is replaced** | Chosen. No code path can forget it, old Vault processes included |
| Each function saves the old version itself | Seven files in core write to the memory table today. The next one would forget it, and old processes don't know it |
| Never edit, only add, as Funes does | Every read would have to work out the newest version, and older Vault versions couldn't open the vault |

- **`memory-history.service.ts`** (core): reads versions and puts one back. Only the fields that changed are stored, so an extra tag doesn't copy a long text.
- **`memory-write.service.ts`** (core): the one way to save, edit, close, promote or archive a memory. Record, tags, log and file job go in one transaction. This also makes `retrieve.service.ts` about retrieving again.
- **`memory-file-queue.service.ts`** (core, from step 3): gets a third kind of job, writing a file from its record. It replaces the separate list that step 1 made for repaired files.
- **`memory-file-check.service.ts`** (core): section 4.
- **`memory-path.ts`** (core): the one place that turns a stored path into a real one.

## How it will be tested

- **Every row of the first table** becomes a test that fails on today's code. For the power cut, the test checks the setting.
- **A failure forced at every stage** of saving, editing, closing, promoting and archiving: a locked database, a file in use, a log that can't be written, a stop halfway. Afterwards the reply, the record and the file have to agree.
- **Two processes at once:** the same save, and edits of the same memory.
- **Old vaults:** one made by v0.7.0 opens, v0.7.0 keeps working with it afterwards, and a vault with Windows paths works on Linux.
- **Skills:** the existing test against the real tools.
- **The full suite,** type checks, and the desktop screens in a browser. The Windows app is yours to try.

## After the upgrade

- History starts with the upgrade. Text that was overwritten before can only come from an old backup.
- The first file check also repairs what earlier versions left behind. Afterwards the log says what it did.
- Restart every client, and upload the new plugin together with the new version, as before.

## Calls I made

Tell me if you want one of these differently.

- **No limit on versions.** A memory of 3 KB that is rewritten 10 times takes about 30 KB more.
- **No time limit on repeats.** The same text saved again a month later is still a repeat. An agent that wants to record that something happened again has to say so in the text.
- **Putting a version back doesn't ask you,** because it can be undone.
- **Agents can also change** a memory's type of work, related memories and related files, which only the desktop app could. An empty title, subject or summary is refused.
- **`vault verify` is on the command line, but agents get no tool for it.** They have no use for it, and the daily check runs by itself.

## Risks

| Risk | What limits it |
|---|---|
| The database grows | Only changed fields are stored. Deleting a memory removes its versions |
| The check replaces a file it shouldn't | A file with text that Vault doesn't know is set aside first, never overwritten |
| A file left behind by a failed save comes back as a memory nobody expects | It was meant to be saved, the log names it, and an identical memory counts as the same one |
| A summary that contains the line `## Content` is split in the wrong place when its file is added back to Vault | No text is lost, only the border between summary and full text moves. Tested |
| The copies are on the same disk as the vault | Unchanged. Only a copy of the whole folder on another disk helps, and the README says so |
