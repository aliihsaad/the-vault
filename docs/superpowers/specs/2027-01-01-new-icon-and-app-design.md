# Design: a new icon and a new app

Step 7. Written against `feat/vault-without-ai` (`ce33408`). **Waiting for approval.** No app code has changed.

**What you asked for:**

- The main icon doesn't look good, and the app looks generic and needs better organization.
- *"Something more sophisticated and premium, not just organization, I want the whole UI UX changes."*
- Strongroom is a good starting point, but its visuals were still weak.
- No 3D, and the app must not become heavy.
- From step 4: Vault is the agents' tool, and you shouldn't have to change things by hand.

**See it first:** [2027-01-01-new-look-mockups.html](2027-01-01-new-look-mockups.html). This is the second version of Strongroom. Every page opens, with sample content. Some controls do nothing yet: promote, archive, the project filter, the code graph, the cards in Open work, and the parts of Setup between Keys and About. The mockup loads its font from Google; the app won't.

## Why

I opened all 14 pages with a test vault of 227 memories and 5 projects, in the app's own window size of 1200 by 800.

| What you see today | Why it's a problem |
|---|---|
| The Overview starts with "The Vault is running locally" and four numbers | Nothing says what needs you. Waiting questions are at the bottom of a page seven screens long |
| "Reviews", where you answer agents, is the last item in the sidebar | It is 1,130 pixels down, outside the window. You have to scroll the menu to find it |
| Memories has two headers and two search boxes | The first memory starts near the bottom of the window. On Loops, no loop is visible at all |
| Handoffs and Decisions are pages | They are Memories with a filter |
| Recall, Analytics and Activity are three pages | All three show the same activity log |
| Navy, glowing cyan and violet, a border around everything, words like "cockpit" and "recall surface" | This is the look that makes it generic |
| The icon is a detailed picture on a dark square | At 16 pixels it is a smudge |
| The app says "All data stays on this machine" | It loads its fonts from Google at every start |

## Goals

1. It looks like one crafted object that could only be The Vault.
2. You see within a second whether something needs you, and answer it there.
3. What an agent is told at the start is visible to you too.
4. The icon reads at 16 pixels, on light and dark.
5. The app loads nothing from the internet to draw itself.
6. It stays light: see "Light" below for the limits.

**Not in this step:** a light theme, a phone version, a Mac or Linux installer, and a new structure for the Vault Collab page.

**It has failed if** it is pretty but slower to use, something you can do today is lost without being named here, a wrong click can delete something, it feels heavy, or it still looks like any other dashboard.

## The look is decided: Strongroom

Every project is a drawer in a vault wall, and what you read is paper taken out of it. The first mockup also had a "Reading room" and an "Instrument". You chose Strongroom, so those two are dropped.

**Why the first version looked weak:** the drawers were flat boxes with a colour fade, and light never touched anything. Only Home had an object; the other pages were plain text on green.

**What is different now:** everything is made of something (enamel, brass, paper, leather) and lit by one lamp from above. Each page has its own object.

| How to draw it | Decision |
|---|---|
| **Styles and small vector drawings (chosen)** | Sharp at every size, a few kilobytes, and drawn once |
| Real 3D | You ruled it out. It needs a large library and keeps the graphics chip busy |
| Finished pictures of drawers | Heavy files, blurry on some screens, and they can't adapt to the window |

## The icon

The same drawer as in the app, open, with memory cards in it. The finger notch in the front is a V.

- Drawn as vectors, with transparent corners and no baked-in background. It fills the whole square, where today's fills about 60%.
- Three drawings of the same thing: with the brass pull and lines on the card from 96 pixels up, without them from 24 to 64, and a very simple one for 16, set on whole pixels.
- From those: a Windows `.ico` with 16, 24, 32, 48, 64, 128 and 256 pixels, and the PNG files the app uses. A small script makes them, so they can't drift apart.
- `logo.png`, `sidebar-logo*.png` and the 1.8 MB `vault-icon.svg`, which is a PNG inside an SVG, go away.

## The look

| Part | Choice |
|---|---|
| Wall | Rows of small closed deposit boxes with hinges and keyholes, in near-black green. They are decoration, and dark enough to stay in the background |
| Drawers | Green enamel, `#2f7459` at the top to `#113628`, with a bright upper edge, a pressed-in line, a soft sheen and a fine grain |
| Brass | Label holders with screws, pulls, and the line under the top row |
| Paper | `#fffdf5` to `#eae2cc` with a fine grain. Everything you read at length is on paper |
| Text | Ivory `#f4efe0` on green, dark green `#14291f` on paper |
| Type | One family, Mona Sans: slightly wide for titles and drawer names, normal for text. Nothing below 12 pixels. No all-capitals except inside the stamps |
| Light | One lamp, top right. Every bright edge is on top, every shadow falls down |

**What needs you stands out by shape and words, not by brass alone**, because brass is now also on the hardware: a tab with "2 questions" sticks out of the drawer, and a number sits next to Home. A gate is a brass bolt across the drawer, with "Gate on" on its label.

**Contrast, calculated from the colours:**

| Text | Contrast |
|---|---|
| Text on the darkest paper | 11.9 |
| Quiet text on the darkest paper | 5.4 |
| Text on a drawer, lower half, the only place it is used | 8.1 |
| Menu in the top row | 6.2 |
| Text on brass buttons | 6.9 |
| Warning text on paper | 5.1 to 5.7 |

The grain on top changes these slightly, so they are measured again in the finished app.

**Motion:** it follows the objects. Cards in a drawer rise a little when you point at it. A project's sheet comes up out of its drawer. An answered card leaves the pile and the next one comes forward. Search drops in from above. Each takes half a second or less and never makes you wait. With "reduce motion" on in Windows, nothing moves.

**Window:** the app's own fake title bar goes. The real Windows buttons sit in the top row, in the app's colours.

## Light

| Limit | Mockup today |
|---|---|
| No 3D, no video and no pictures, except the icon | None |
| Styles and drawings together stay under 100 KB, without the font. Today's styles alone are 191 KB | 63 KB, sample content included |
| Changing a page takes under 50 ms, also with 4,561 memories | Under 5 ms, with 10 sample memories |
| Nothing moves or redraws while you do nothing | Nothing does |
| Motion keeps up with the screen | It did on this computer's built-in graphics, also with every drawer moving at once. The slowest single picture took two screen refreshes |

The wall is one small drawing that repeats, so a larger window costs nothing extra. A test fails when the size limit is passed.

## Five pages instead of fourteen

| Page | What it answers | Takes over from |
|---|---|---|
| **Home** | Does anything need me? Where does each project stand? | Overview, Reviews, Projects |
| **Memories** | What exactly was saved? | Memories, Handoffs, Decisions |
| **Open work** | What isn't finished? | Loops |
| **Activity** | What did my agents do, and do they find what they ask for? | Recall, Analytics, Activity |
| **Setup** | Is everything connected and up to date? | Settings, Files, and the setup part of Graphify |

A project opens from its drawer and has three tabs: Briefing, Memories and Code graph. **Vault Collab** is a sixth page that only shows when it is installed. It gets the new look, and keeps its structure and everything it can do.

Ctrl K opens search from everywhere.

Each page is one object, so you know where you are without reading:

| Page | Object |
|---|---|
| Home | The vault wall, with filing cards on the left |
| Project | Its open drawer, with the briefing standing in it |
| Memories | A tray of cards, and the one you picked as a sheet next to it |
| Open work | A card rack, one column per project |
| Activity | An open logbook |
| Setup | A key cabinet |

### Home

- **The cards, left.** One question at a time: suggestions, merges, snooze requests and memories waiting for deletion. The title counts them. Each card says what happens, who asked and why. When the pile is empty, it says so.
- **The wall, right.** A drawer for each project, with its memories, open work and the latest handoff. The two with the latest work are large, the next four are wide, the rest are small. Brain projects come last. With many projects the wall scrolls and the cards stay.
- **Since yesterday.** One or two sentences about what agents saved.

**No accidents.** The next card appears where the last one was, so a double click could answer two. Therefore a new card takes no click for its first half second. On a card that can't be undone, the safe answer is the main button, and "Delete for good" has to be held down for a second. A merge always shows its preview first.

### A project

- **Briefing:** the same briefing an agent gets, from the same code, with the gate note on top when a gate is on.
- **Still open** and **who works here**, beside it.
- **Code graph:** today's Graphify page for this project.
- Under "More": gate, project type, source folder, merge and remove. They do what they do today, with the same questions.

### Memories

- The list by day, with filters for type and project, and archived ones on request.
- The memory on paper. Its older versions are tabs at the edge of the sheet: click one to see the older text with what changed marked, and put it back.
- What replaced it or what it replaced, related memories, files and next steps.
- You can promote and archive, as today. **You can't write or edit here.** Agents do that. What is waiting for deletion comes to you as a card on Home.

### Open work

- A column per project with the most urgent first. Cards older than ten days turn yellow. With more than four projects the rack scrolls sideways.
- Each item opens what it came from. You can close it with an outcome, as today.

### Activity

- What happened, in sentences, by day. Filter by agent, project and kind.
- One chart: recalls and saves per day.
- How many questions got a clear answer, a weak one or none, and **what was asked but never saved**. That list shows what is worth telling an agent to save.

### Setup

- Agents: each connected one has a key with a tag. One that isn't connected is an empty hook with "Set it up". The tag says whether its skills are current. Vault can't see the skills inside Claude Desktop, so there it shows which version to upload instead of guessing.
- Code graph, clean-up, backups, files and folder, about.

### Search (Ctrl K)

The same search the agents use, with the same strong, weak or none. So you see what an agent would find.

## What goes away

| Gone | Instead |
|---|---|
| Writing and editing memories by hand | Tell an agent. Older versions can still be put back |
| The form for new projects (unused since step 6) | Agents create them, with your yes |
| "Run review now" | The review already runs by itself after saves |
| Estimated "tokens saved" and "signal strength" | They were guesses. Clear, weak and no answer are counted |
| The picture of linked memories | Related memories are listed on the memory. The code graph stays |
| The vault folder, version and "Local" shown on every page | In Setup |

## Under the hood

**New in the core, each with tests first:**

1. **A recall records which agent asked.** Today every recall is logged as "system" (`retrieve.service.ts:184`), so nobody can see who asked what. Older entries show as "an agent".
2. Nothing else in the core changes. Briefing, recall check, versions, suggestions and deletions exist already. Two of them, the briefing and the recall check, get a channel to the window.

**In the app:**

- Branch `feat/new-look`, on top of step 6.
- Order: icon; colours, type, and the shared parts (drawer, label, pull, sheet, card, buttons); the frame with navigation and search; Home; project; Memories; Open work; Activity; Setup; Vault Collab; then removing the old pages and styles. The app works after each part.
- Today's 9,874 lines of styles are replaced, not added to. Each part gets its own small style file.
- What decides what a page shows stays out of the page, in small functions with tests, as the app does in places today.
- `recharts` and `d3-force` go, because nothing uses them any more.
- **One download:** the Mona Sans font, as the package `@fontsource-variable/mona-sans` (free licence, OFL). Its files ship inside the app. Approving this design covers that download. Other scripts, such as Arabic, use the fonts of Windows.
- A content rule in the window blocks every outside address, so a page can't load something from the internet again by mistake. The code graph is checked separately, because it shows a page made by Graphify.

**Cases the mockup doesn't show:**

| Case | What happens |
|---|---|
| New, empty vault | Home shows an empty wall and one card: connect your first agent |
| Something can't be loaded | That part says what went wrong and offers to try again. The rest works |
| Small window, down to 720 by 560 | Parts get smaller, and drawers drop their pull before their text. The mockup already does this |
| Long names | On a label they end in "…", with the full name on hover |
| Thousands of memories | The list loads in parts while you scroll |
| Something changed while a card was open | Vault refuses, says so, and shows the new card. That is how step 3 works |

## How it's tested

- Tests first for every function that decides what is shown, for the recall's agent name, and for the card rules: no click in the first half second, hold to delete.
- A test that fails when the window's files name an outside address.
- A test that every icon size comes from the current drawing, and one for the size limit under "Light".
- All existing tests, and the 75 search questions.
- In a browser with the test vault: every page at 1200 by 800, 720 by 560 and full screen, with an empty vault and with 4,561 memories, by mouse and by keyboard only, with reduced motion, and the contrast of all text.
- The same jobs before and after, such as "answer the waiting question" and "find a decision and read its older version", in clicks and seconds.

**Only you can test:** the real Windows window, its title buttons, and the icon in the taskbar and Start menu.

## Choices I made

1. Dark only. A light version of a strongroom would be a second design.
2. One font family instead of two.
3. The objects take some room: a project's drawer front uses the lowest 150 pixels of its page. It shrinks in small windows.
4. Closing open work stays possible in the app, because you often know first that something is done.
5. Vault Collab keeps its structure. It has many functions, and deserves its own step if you want it redone.
6. No sounds, no tray icon and no notifications. They can come later.

## Risks

- **Drawn objects can look cheap or get in the way.** So Home is built first and compared with the mockup before the rest follows, and text always stays plain text on a calm surface.
- **The speed numbers come from sample content** on a Linux computer. The real app is measured again with 4,561 memories, and on your Windows computer by you.
- **It is a large change:** almost every screen is new. Each part is a commit-sized piece with its own check.
- **I can't run the Windows app here.** The title buttons and the installer need a look from you before this is released.

I checked this document myself, as the person who would have to build it. Nobody independent has read it.
