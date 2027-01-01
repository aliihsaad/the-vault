# Design: find the right memory

Step 5 of the reliability work. Covers findings 3, 4, 10, 13 and 16 of the reliability report, and findings 48 to 52, which turned up while measuring. Written against `feat/never-lose-anything` (`24b8d3b`). **Approved on 2027-01-01 with option A:** the agent adds other words, and Vault gets no AI model for search.

## Why

I built a question set first: 61 memories and 75 questions with known answers, written before any search ran. 35 memories are based on Vault's changelog and history, 26 are made up. 12 of the questions are about things that were never saved. Then I added unrelated memories made from real technical text, up to 4,561 in total.

| What happens | What Vault does today |
|---|---|
| An agent asks a question with a known answer | The right memory comes first for 21 of 63 questions with 61 memories, and for 14 of 63 with 4,561 |
| It asks about something that was never saved | 10 results, and nothing says that none of them fits (12 of 12) |
| A decision was replaced by a newer one | The old one comes first (6 of 6) |
| A session starts without a question | Two of the first six results are replaced decisions, in both test projects. The briefing has them too |
| The answer is only in a memory's full text | Recall never looks there |
| The answer is a file name in `related_files`, or a next step | Recall never looks there either (read in the code) |
| A recall counts which memories were "used" | 34 right ones and 273 wrong ones over the 75 questions, in the largest test vault. Use is what makes Vault suggest promoting a memory |
| A reply arrives at the agent | Every result is in it twice. In one recall that was a third of 16,204 characters |
| The vault grows to 4,561 memories | One recall takes about 117 ms, because it reads every memory |

**The cause is mostly one thing:** Vault looks for letters inside words, so "out" finds "check**out**", and then adds points for being in the same project, promoted or recent. Those points outweigh the question.

## Goals

1. The memory that answers a question comes first, or at least in the first three.
2. Vault says so when nothing fits.
3. What counts now comes before what was replaced.
4. Every later change to search can be measured.

**Not in this step:** the new icon and UI (next), search in the project graph, running the tests on Linux in GitHub, and correcting misspelled words. Agents rarely misspell, and their extra words already found all 5 misspelled questions.

**It has failed if** the question set does worse than the numbers below, a good result is hidden because Vault doubted it, or an older Vault process can make search wrong.

## Decision 1, yours: how Vault understands other words

"Why do people keep getting logged out" has no word in common with "Session token expiry fix". Something has to make that connection.

| Option | Good | Bad |
|---|---|---|
| **A. The agent names it in other words (my pick).** Recall already has a `keywords` field. The skills tell agents to put 3 to 6 other words for the same thing in it: `session`, `expired`, `token` | An agent is a language model, so it's good at this. Nothing to install or download, nothing leaves your computer, and it takes about 1 ms | Depends on the agent doing it. Without extra words, questions in other words are often missed |
| B. A, plus a small AI model inside Vault that compares meaning | Also helps when nobody gives extra words, such as in the desktop Recall Console | About 24 MB for the model and 15 MB to run it, in the app and in the MCP server. Every connected client loads its own copy. Not measured, because I'd have to download it first |
| C. A, plus your AI provider compares meaning | Nothing to install | The text of every memory and every question goes to the provider. Costs money, and doesn't work offline |

**Why A:** with the extra words, 58 to 63 of 63 right answers were in the first three. That leaves little for a model to add. B can be added later without changing anything in A.

### What I measured

Right memory first, and in the first three, out of 63 questions. The last three rows are about the 12 topics that were never saved.

| | 61 memories | 511 memories | 4,561 memories | 4,561 with long texts |
|---|---|---|---|---|
| Today, question only | 21, 33 | 18, 26 | 14, 21 | 14, 21 |
| Today, with the extra words | 34, 47 | 25, 40 | 21, 29 | 21, 29 |
| **New, question only** | 47, 53 | 43, 50 | 38, 44 | 38, 41 |
| **New, with 2 of the extra words** | 58, 61 | 56, 58 | 55, 57 | 52, 56 |
| **New, with the extra words** | **61, 63** | **61, 63** | **60, 63** | **58, 58** |
| Today: says that nothing fits | 0 of 12 | 0 of 12 | 0 of 12 | 0 of 12 |
| **New, question only:** says so | 12 of 12 | 12 of 12 | 11 of 12 | 10 of 12 |
| **New, with the extra words:** says so | 12 of 12 | 12 of 12 | 12 of 12 | 12 of 12 |

**How far to trust this:** I wrote the questions, the extra words and some of the memories, so the last rows are kinder than real life. That's why I also tried only 2 random extra words. In a separate run I replaced half of the extra words with unrelated ones: with 511 and 4,561 memories, 52 and 49 came first instead of 61 and 60. The replaced decisions count as found because I recorded which one replaces which, as section 3 does. Your real vault is the real test, and section 6 measures it.

**If you want B measured before you decide:** I'd download `model_quantized.onnx` (23 MB) and `tokenizer.json` (0.7 MB) of all-MiniLM-L6-v2 from Hugging Face (Apache 2.0), and the package `onnxruntime-web` from npm (151 MB unpacked), into a test folder outside the repo.

## The design (option A)

### 1. Search whole words, everywhere in a memory

- **SQLite's own full-text search** does the work. It's already inside Vault, in the app and in the MCP server.
- **It covers** title, subject, keywords, tags, summary, full text, next steps and related files. A word in the title counts more than one in the full text.
- **Word forms match:** "promoted" finds "promote". "out" no longer finds "checkout".
- **The question decides the order.** Promoted and recent memories get at most 10% extra each, so they only decide between near-equal matches. In the tests, anything from 5% to 20% gave the same result.
- **Session start stays as it is,** apart from replaced decisions (section 3). Without a question, promoted and recent are the right signals.

### 2. Say how good the match is

Vault looks at how much of the question the best result contains. Rare words count more, and at most 8 words are expected.

| `match` | When | What the agent gets |
|---|---|---|
| `strong` | The best result has at least 40% | The results |
| `weak` | Less than that | The same results, with a note |
| `none` | No memory has any of the words | No results, and a note |

```json
"match": "weak",
"match_note": "Nothing saved clearly answers this. The best result only has: handle, return. In no memory here: refunds. Try other words, or treat it as not saved."
```

- **It's a label, never a filter.** Weak results are still shown, because 4 to 6 of about 60 right answers were doubted. Funes hid results below a minimum score and gave that up.
- **Each result lists the words it matched,** so the agent can judge for itself.
- **The report's idea doesn't work.** It said "nothing found" when no search finds anything. In a bigger vault some word always matches: 0 of 12 were recognised.

### 3. Replaced decisions

- **An agent says what it replaces:** `supersedes` with one or more memory IDs, when saving or updating. It can be undone, so Vault doesn't ask you.
- **Vault helps to notice it.** After saving a decision, the reply lists up to 3 older ones in the project with a similar title and subject. In the tests the replaced one was always among them: 4 of 4, with 5 to 15 suggestions for 23 decisions. The agent decides.
- **Recall shows the current one in the old one's place,** with the old one named under it: `replaces: Use MySQL (March 2026)`. Session start, briefings and other projects' matches do the same.
- **Nothing is hidden or changed.** The old decision keeps its text and status. Search and its own page show it with `replaced_by`. Its open loops stay in the list. If the new decision is archived or deleted, the old one counts again.
- **Decisions you have now** have no such link yet. The skills tell agents to add it when two memories contradict each other.

### 4. Count real use only

A memory counts as used when an agent opens it, or when it's the **first** result of a strong match. In the largest test vault that was 54 right ones and 4 wrong ones, instead of 34 and 273. This corrects my own rule from step 1. Counts from before stay.

### 5. Smaller replies, and a better use of AI

- **Every memory is sent once.** The groups `decisions`, `plans`, `summaries` and `other` list only IDs.
- **Linked memories** are only added to strong matches.
- **Other projects:** up to 3 strong matches, as now, but found by words. Asked from the wrong project, the right memory was among them for 54 to 57 of 63 questions instead of 25. With the extra words, nothing came up for a topic that wasn't saved.
- **AI ranking,** if you use it, picks from the best 30 instead of reordering the 10 that were already chosen. I can't measure this without your AI key.
- **Tag filter:** `auth` no longer finds `author`.

### 6. Keep measuring

- **The question set becomes a test in the repo.** It fails when search gets worse than the numbers above. It uses only public and made-up text.
- **`vault recall-check`** asks your real questions again. The activity log already has them. It reports how many get a strong, weak or no match, and it changes nothing. An agent can run it on your Windows computer.

## What changes for agents

| Tool | Change |
|---|---|
| `vault_recall_context`, `vault_recall_with_graph_context` | `match`, `match_note`, `matched_words`, `replaces`. Groups hold IDs. `score` is the share of the question that was found, from 0 to 100. Without a question it stays as it is |
| `vault_save_memory`, `vault_update_memory` | Take `supersedes`. Saving a decision returns `may_replace` |
| `vault_get_memory_detail`, `vault_find_memory` | `replaced_by` |
| `vault_find_memory` | Tags match exactly. Keywords still match parts of words, newest first, so this stays the tool for exact filters |
| `vault_get_project_briefing` | Leaves replaced decisions out of its lists and says how many |

Both skills explain the extra words, what to do with a weak match and when to use `supersedes`. The README and the skills test change with them. Agents with an old skill keep working: they already send `keywords`.

## How it is built

| Way | Verdict |
|---|---|
| **A full-text index in the database, kept up to date by the database itself** | Chosen. No code path can forget it. I had the real v0.7.0 code save and edit memories in such a vault, and the index stayed right |
| Improve the letter search in the code | Still reads every memory for every question |
| An index that Vault's code updates | Goes wrong as soon as an old Vault process saves something |

- **`memory-search.service.ts`** (core): the index and the search, with the matched words and the strength of the match. Recall, other projects and `may_replace` all use it.
- **`memory-replacement.service.ts`** (core): which memory replaces which. It refuses circles and other projects.
- **`ranking.service.ts`**: keeps the points for session start. The letter search goes.
- **`retrieve.service.ts`**: reads only the memories it shows.
- **The daily check** from step 4 also compares the index with the memories, and builds it again if they differ.
- **Cost:** for 4,561 memories with long texts, building took 0.2 seconds, once. The database grew from 14.6 to 19.9 MB, and a search took 1.3 ms.

## How it will be tested

- **Every row of the first table** becomes a test that fails on today's code.
- **The question set,** at the sizes above, with and without extra words.
- **Old processes:** v0.7.0 saves, edits and deletes in a vault with the index.
- **Difficult input:** quotation marks, `AND`, `*`, file paths, only common words, other alphabets, an empty question, 50 keywords.
- **Replacing:** chains, circles, a replaced decision that is archived, deleted, merged or still has open loops.
- **The full suite,** type checks, the skills test, and the memory page in a browser. The Windows app is yours to try.

## After the upgrade

- The index is built at the first start. There is nothing to do.
- Restart every client, and upload the new plugin together with the new version, as before.
- Let an agent run `vault recall-check` once. If many real questions get a weak match, that's the reason to look at option B.

## Calls I made

Tell me if you want one of these differently.

- **The existing `keywords` field** is used for the extra words, not a new one.
- **Common English words** such as "the" and "how" are ignored. Word forms are English too. Other languages are found by the exact word.
- **The limits** of 40% and 8 words come from the question set. They only affect the label, what counts as used, other projects and `may_replace`.
- **Without AI by default.** Everything here works without a provider.

## Risks

| Risk | What limits it |
|---|---|
| Agents don't send other words | Even the question alone finds more than twice as many as today. The note on a weak match asks for other words, and the tool's description says so too |
| Agents send too many useless words | With 14 useless words added, 52 to 59 still came first. In the vault with long texts, never-saved topics were then often called strong, so the skills say 3 to 6 words |
| An agent marks the wrong decision as replaced | Nothing is hidden, the old one is named under the new one, and it can be undone |
| The question set is too easy | `vault recall-check` uses your real questions |
| Scripts that read the old groups or scores | The changelog says what changed |
