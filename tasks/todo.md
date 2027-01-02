# Agent reports (2027-01-02)

Design: `docs/superpowers/specs/2027-01-02-agent-reports-design.md`

## Plan

- [x] Core: one row per problem, counted, with what the user decided. Forget old failures nobody decided about
- [x] MCP: `vault_report`, and every failed call recorded after its reply, wrong fields and unknown tools too
- [x] CLI: `vault reports`, and reported wrong answers in `vault recall-check`
- [x] App: Reports under Reviews, and in the overview
- [x] Skills, README, changelog, CLAUDE.md, protocol spec
- [x] Look at it in the real app, on a small made-up vault, and measure on a copy of a real one
- [ ] Try real Claude and Codex sessions with the new skills

## Review

- In the real app: 5 reports in the overview and under Reviews, decided, copied as text, opened again, and the right memory opened from a report.
- On a private copy of a real vault with nearly 5,000 memories: recording a failed call takes about 2.4 ms, after the agent has its reply.
  200 failures of 20 tools became 20 reports.

# Simple open loops (2027-01-01)

Design: `docs/superpowers/specs/2027-01-01-simple-open-loops-design.md`

## Plan

- [x] One kind of loop: a memory someone marked with `open_loop`, with a next step
- [x] Quiet after 30 days without a touch: off the list, still counted
- [x] Hints for closing: `may_close` after a save, `maybe_finished_by` in lists, a review list in the app
- [x] Remove dedicated loops, evidence, snooze requests and gates (13 MCP tools)
- [x] Upgrade: keep what v0.7 listed, turn dedicated loops into memories, back up first
- [x] Skills, README, changelog, CLAUDE.md, protocol spec
- [x] Look at the Loops page in the real app, with the upgrade on a copy of a real vault
- [ ] Try the installer, and real Claude and Codex sessions with the new skills

## Review

Tried on a private copy of a real vault with 4,876 memories:

- 249 loops afterwards, 112 on the list and 137 quiet. 133 look finished because a later memory links to them or replaces them.
- No memory is gone, and the 3 dedicated loops are memories with their full text.
- The first clean-up after the upgrade moved nothing. 85 old, little used memories stay because they are promoted or protected in another way.
- `may_close` first guessed by similar words too. That gave a hint at 340 of 380 real saves, mostly for the wrong loop, so now only links and replacements count.
- `may_replace` guessed by words in the same way: a hint at 234 of 400 real saves. It counted how many words of the new memory
  an older one has anywhere, and a long one has them all. Now it names what the text says it replaces, what says nearly the same
  when both are compared, and older versions of a decision or plan. That is a hint at 3 of the 400, and it finds 33 instead of 25
  of the 34 replacements that memories declare in their text. The same thing told in other words mostly stays unseen now.

# Codex plugin setup (2026-07-23)

## Plan
- [x] Verify repo: github.com/openai/codex-plugin-cc (official OpenAI marketplace, v1.0.6)
- [x] Inspect before installing — commands, hooks, scripts; hooks are benign
      (session lifecycle + stop-review gate, which is opt-in via /codex:setup)
- [x] `claude plugin marketplace add openai/codex-plugin-cc`
- [x] `claude plugin install codex@openai-codex` → user scope, enabled
- [x] Verify: `claude plugin list` shows codex 1.0.6; `codex login status` =
      logged in via ChatGPT (codex-cli 0.144.1, Node 24 — all requirements met)

## Review
Adds /codex:review, /codex:adversarial-review, /codex:rescue, /codex:transfer,
/codex:status, /codex:result, /codex:cancel, /codex:setup. Loads in new
sessions (or via /reload-plugins). No login needed — existing Codex CLI auth is
reused. Review gate deliberately left disabled.

---

# Graphify extension: update support + hardening

## Findings (root causes)
1. **"Community 226" vs named communities** — the labels live inside Graphify's own
   `graph.html` (Vault embeds it verbatim; the string "Community" appears nowhere in
   Vault's renderer). The managed runtime has **graphify 0.8.18**, which has no
   community-naming logic — its `update` path fills every unlabeled community with
   `"Community {cid}"`. Current graphify (**0.9.17**) added
   `label_communities_by_hub()`: each community is named after its highest-degree
   member node (hence "APIRouter", "SecurityBase" in the reference screenshot).
   Vault wipes its staging dir every build, so after a runtime upgrade the next
   rebuild hub-names all communities — no Vault-side label surgery needed.
2. **No update path from Settings** — `planGraphifyInstall` only produces install
   commands, the Settings panel hides them once state === 'installed', and nothing
   ever checks PyPI for a newer version. Installed 0.8.18 vs latest 0.9.17 was
   invisible.
3. **`detectedGraphifyVersion` is null everywhere** — build service only carries
   forward `status.state?.detectedGraphifyVersion ?? null`; nothing ever detects it.
4. **Stuck `building` freshness** — live DB shows freshness "building" since
   2026-07-16 23:23Z with completedAt null (app quit mid-build). No recovery exists;
   the graph card stays "building" forever (same class of bug as the task-executor
   stale-running fix).

## Plan
- [x] Core `graphify-runtime.service.ts`: export version parser; add
      `compareGraphifyVersions`, `fetchLatestGraphifyVersion` (PyPI JSON, injectable
      fetch, timeout), `checkGraphifyUpdate` (detect installed + latest → status),
      `planGraphifyUpdate` (uv / pipx / venv upgrade commands; managed mode only —
      path/localSource return supported:false with reason).
- [x] Core types + `vault.ts` facade: `planGraphifyUpdate`, `checkGraphifyUpdate`
      (persists result to settings key `graphify_update_check`),
      `getGraphifyUpdateCheck`; pass vaultRoot/isBuildActive into project status.
- [x] Core `graphify-build.service.ts`: detect graphify version via the build runner
      at build start and stamp it into build records + project state; export
      `hasActiveGraphifyBuilds()` for the update guard.
- [x] Core `graphify-project.service.ts`: reconcile interrupted builds — if freshness
      is building/queued, no fresh build lock, and started > 35 min ago → flip to
      `stale` (artifacts exist) / `failed` (building, no artifacts) / `missing`
      (queued, no artifacts) and fail the dangling build record.
- [x] MCP `graphify-tools.ts`: `vault_graphify_status` includes the persisted
      update check (installed vs latest) so agents can see runtime drift.
- [x] Desktop main: IPC `vault:checkGraphifyUpdate` + `vault:updateGraphifyRuntime`
      (executes the update plan via spawn shell:false, 10-min timeout, refuses while
      builds are active, writes `logs/update-latest.log`, re-detects, then marks
      enabled projects stale + queues auto-rebuilds with reason `runtimeUpdated`).
- [x] Desktop preload + types.d.ts: expose both new APIs.
- [x] Desktop `graphify-view-model.ts`: update-check input → `latestVersion`,
      `updateAvailable`, `actions.update` (+ updating state).
- [x] Desktop `SettingsView.tsx`: auto-check on Extensions load; installed card shows
      runtime mode · installed · latest, plus a Runtime updates card with one-click
      **Update Graphify** and a result / error surface.
- [x] Tests: runtime (plan/compare/fetch/check), build (version stamping), project
      (interrupted-build recovery ×5), view model (update action states).
- [x] Full suite (326/326) + `pnpm lint` (tsc --noEmit) + `pnpm build` all green.

## Decisions
- Update execution is **user-initiated one click** (auto-*check* is automatic).
  Install stays copy-paste; "never silently installs" principle keeps holding —
  an explicit Update click is not silent.
- Latest-version lookup uses PyPI JSON API with injectable fetch (no network in
  tests, offline degrades to "check failed" without breaking detection).
- After a successful update, graphs are marked stale + auto-rebuilt so the new
  hub-named communities appear without manual action.

## Review
- **Community naming mystery solved**: the "Community 226" labels come from Graphify's
  own graph.html; Vault renders it verbatim. Installed 0.8.18 had no naming logic;
  0.9.17 names each community after its highest-degree member node
  (`label_communities_by_hub`, deterministic, LLM-free). Verified end-to-end: ran
  0.9.17 `cluster-only` on a scratch copy of the real 5.8k-node graph — all 701
  communities got real names (`main.ts`, `Vault`, `graphify-build-queue.service.ts`,
  …), zero placeholders. Because Vault wipes its staging dir per build, no label
  cleanup is needed — the next rebuild produces named communities automatically.
- **Update support**: automatic *check* (PyPI JSON, injectable fetch, offline-safe)
  runs on Extensions load and is persisted to settings (`graphify_update_check`) so
  the MCP `vault_graphify_status` reports runtime drift without network. The actual
  upgrade is one explicit click — Vault executes the exact previewed commands
  (spawn, shell:false, 10-min timeout), logs to `extensions/graphify/logs/
  update-latest.log`, refuses while builds run, re-detects, and queues debounced
  rebuilds (`runtimeUpdated` reason) for every previously built project. PATH /
  developer-source modes return a clear "not managed by Vault" reason instead of
  guessing commands.
- **Version stamping fixed**: `detectedGraphifyVersion` was null in every build row
  since launch — the build service only carried forward a value nothing ever set. It
  now runs `--version` through the injected build runner at build start and stamps
  building/failed/fresh records (fallback to last known on flaky detect).
- **Interrupted-build recovery**: stuck `building`/`queued` freshness (app quit or
  crash mid-build) now self-heals on any status read — older than 35 min, no live
  in-process build, no fresh build.lock → `stale` when graph.json survives, `failed`
  (building) / `missing` (queued) otherwise, and the dangling build row is closed as
  failed. Validated against production data: the live DB had three wedged projects
  (the-vault queued, Ali Saad Portfolio building, IronHack queued) — healed manually
  with the same transitions the code now applies automatically.
- **Live runtime upgraded** 0.8.18 → 0.9.17 in the managed venv (same command the new
  Update button runs). 0.9.17 keeps Vault's full invocation contract (`update`,
  `cluster-only`, `GRAPHIFY_VIZ_NODE_LIMIT`).
- Verification: pnpm build ✓, pnpm lint ✓, 326/326 tests ✓ (34 graphify-focused, 
  incl. 5 new recovery tests, 11 new runtime/update tests, 1 new view-model test).

## Codex implementation notes (open-loops v2 A–D)

### Landed
- Phase A additive/idempotent schema migration: typed/lifecycle/versioned project
  fields; authorization/evidence policies; dedicated loops, immutable events,
  approvals, gate events, and migration ledger; pre-migration SQLite backup plus
  byte-for-byte exported Markdown backup and immutable count/hash inventory.
- Stable neutral installation actor with seeded owner-mode authorization and
  evidence defaults. No person identity is embedded in reusable logic.
- Phase B explicit Work/Brain creation, governed classification/conversion,
  dry-run reports, optimistic project versions, immutable project events, and
  legacy `unclassified` preservation without name inference.
- Phase C read-only reconciliation inventory for legacy next steps, snoozes,
  debugging routines, and resolved rows. Candidate reports always create zero
  dedicated loops.
- Phase D dedicated read/count APIs and shadow telemetry against the unchanged
  legacy `memory_items` predicate. Existing legacy MCP reads/writes remain and
  now label their source; dedicated tools use distinct v2 names.
- Full core lifecycle: strict authorized admission and dedupe, deterministic gate
  evaluation, explicit state machine, evidence and outcome-specific resolution,
  governed owner/role/quorum/external snooze decisions, exact-state resume and
  expiry, governed recovery, idempotency-conflict detection, optimistic versions,
  and transactional row/event/approval writes with rollback coverage.
- Brain invariant enforced in save/update services and SQLite triggers. Project
  merge preserves dedicated loop references and rejects unsafe type/dedupe moves.
- MCP and desktop IPC/preload/type surfaces for all dedicated operations. Minimal
  desktop UI adds explicit type-specific project creation and visible shadow
  legacy-vs-dedicated telemetry with enforcement shown as off.

### Deviations and safest additive interpretations
- Internal legacy `ensureProject` behavior remains available only for existing
  save/task compatibility and creates `unclassified`; the public new-project API
  requires an explicit type. Removing that path belongs to the enforcement/cutover.
- The Brain zero-loop rule is interpreted strictly: Work -> Brain is refused while
  any dedicated loop row, including resolved history, still references the project.
  History must first be preserved by reassigning it to an owning Work Project; no
  loop evidence or event is deleted.
- The default evidence policy is deliberately generic (one durable reference plus
  outcome-specific kinds) because the current required loop contract has no typed
  work-category field. The versioned policy table supports stricter installations.
- Gate decisions are transactional and audited, but are not coupled to real task
  admission in shadow mode. Wiring them into task admission would activate Phase E,
  which was explicitly out of scope.

### Deferred
- Phase E gate enforcement/cutover, Phase F legacy removal, focus-lock/dependency
  propagation beyond the initial project blocking scope, policy-management UI,
  evidence-policy editing UI, and the full section 16 desktop redesign.
- The full Vitest/build commands were attempted. Builds and most reruns were blocked
  by Vite/esbuild child-process `spawn EPERM`; one Vitest launch completed 310/335
  tests, with the 25 database tests blocked before assertions by the root
  `better-sqlite3` Node-ABI mismatch and two import suites unable to load after the
  failed build cleaned core output. Direct TypeScript checks across every package
  and fresh/legacy/lifecycle/merge/rollback runtime smokes using a compatible local
  binding passed; core output was restored, and the normal suite/build still needs
  one run outside this sandbox.

---

# v0.6.1 hotfix — blank window on startup (2026-07-23)

## Root cause
v0.6.0 opened to a blank window. The desktop renderer (VaultAgentView.tsx,
SettingsView.tsx) imported `resolveAiProviderSettings` from the `@the-vault/core`
package entry point. That entry transitively loads better-sqlite3 + drizzle +
node:fs, which have no browser build, so the renderer bundle threw on load and
React never mounted. `pnpm build` passed because bundling doesn't execute the
code; the crash only shows at runtime.

## Fix (ef57ec2)
- New browser-safe module `packages/core/src/config/provider-resolution.ts` holds
  the pure resolution helpers (resolveAiProviderSettings, getAiProviderDisplayName,
  getEnrichmentModelKey, getRoutingTableKey + types) with zero db/node imports.
- `@the-vault/core/provider-resolution` subpath export added; core build emits it
  as a second tsup entry. settings.ts re-exports the same symbols so existing core
  consumers are unchanged.
- Renderer components import from the subpath. Verified: renderer bundle no longer
  references better-sqlite3/node:fs/drizzle; app boots to the full cockpit.

## Verified
pnpm lint ✓, pnpm test 346/346 ✓, pnpm build ✓, packaged app launches and renders
(confirmed on screen). Released v0.6.1 (56f4fca, tag pushed); v0.6.0 GitHub release
marked with a blank-window warning pointing to v0.6.1.

## Local ABI note (not a code issue)
better-sqlite3 has no N-API prebuild at v12.9.0, so its binding is ABI-specific:
tests need the Node-v137 build in node_modules, electron-builder needs Electron-v132.
They overwrite each other locally. Sequence that works: `prebuild-install` (Node
build) → run tests → `pnpm --filter @the-vault/desktop build` (electron-builder
rebuilds to v132 during packaging). CI does a clean install so it is unaffected.

---

# Vault unreachable at startup (2026-12-24)

## Root cause
`initializeSchema()` took the Open-Loops v2 pre-migration snapshot (read + SHA-256 of
every memory file) on every start, although the ledger row has existed since 23 July.
The MCP server did this before `server.connect()`, so clients timed out.

## Done
- [x] Skip the snapshot once the migration is in `migration_ledger`
- [x] Connect first, open the vault on the first tool call, retry after a failure
- [x] Log startup timings, connection errors, crashes and exits to stderr
- [x] Packaged-runtime check calls a tool before looking for the database

## Verified
Fresh copy of the live vault (4,650 files not opened yet): v0.6.7 answered the
handshake in 42.7 s and 50.9 s, this change in 0.46 s.

## Open
- [ ] Release and install; running clients keep the old server until then
- [ ] 8 mid-session disconnects are unexplained; check the new stderr lines next time

# Bundled with it: backups and UID recall (2026-12-24)

- [x] `extractMemoryUidTokens` keeps a trailing `-` (70 live UIDs end in one; it also made
      `task-system.test.ts` fail about 1 run in 64)
- [x] Daily verified backup in `backups/auto`, 7 daily + 4 weekly, run by MCP server and app
- [x] Copy from a pinned read snapshot: plain `db.backup()` restarts on every write by
      another process and never finished while one kept writing

Trial on a copy of the live vault (74 MB): five processes at once plus a constant writer
gave one backup in under a second, longest pause 176 ms, and it opened as a working vault.

# Bundled with it: background tasks and dependencies (2026-12-24)

## Root cause
Nothing started the task executor except the Start button in the app (or an undocumented
env var), so 324 `post_save_organize` tasks had waited since 4 November.

## Done
- [x] Start it in the MCP server and the app two minutes in; one process holds the
      `task_runner` role, released on stop, taken over after 2 minutes of silence
- [x] Pause after failures, wait without a provider, survive database errors
- [x] Metadata duties skip project context: one AI call per task instead of three
- [x] Lifecycle clean-up rests by last change or access, and follows its settings
- [x] `background_tasks_enabled` switch in Settings -> Agent duties
- [x] `background_tasks_held_projects`: those tasks stay queued, and the project review
      after a save skips them too
- [x] Dependencies: 154 advisories (6 critical) down to 25, none in what ships
- [x] `deploy-mcp.js` reads its dependencies from the workspace packages

## Verified
Four real servers on a copy of the live vault with a fake local provider: 324 tasks in
33 s, 324 AI calls, never two at once, takeover in under 50 ms. zod 3 and 4 agree on 270
validation inputs, and the tool list clients see has the same 54 tools and required fields.

## Open
- [ ] The first clean-up after installing moves about 414 idle memories (202 to stale,
      83 archived, 129 to pending delete); it runs a minute after the first check for a
      due backup, and does not wait for that backup
- [ ] The rest is in electron-builder's own tar, minimatch and semver (build machine only)

# Fixes from the v0.6.8 review (2026-12-24)

- [x] Settings and the agent page can't be saved before they have loaded
- [x] Stop and Start change `background_tasks_enabled`, so they apply to every process
- [x] `enrichment_enabled` stops all saves, recalls and background tasks from calling the AI;
      the app no longer turns it back on
- [x] The memory clean-up has its own hourly claim (`memory_clean_up_at`), apart from the AI queue
- [x] Tasks that name a held-back project's memory wait too, and linked memories stay out of prompts
- [x] Merging a held-back project holds back the target
- [x] A failed task waits behind the others; only different tasks failing in a row pause the queue
- [x] Agent guides no longer say to start a stopped executor

## Verified
476 tests, type checks and builds. On a copy of the live vault: 283 of 324 waiting tasks were
claimed in 0.36 s, none from the held-back project, and one task from another project that names
one of its memories stayed queued. Settings and the agent page were tried in a browser with fake data.

## Open
- [ ] The first start of the bundled server after its files are written takes 14-17 s, then 0.5 s.
      Most likely Windows scanning new files; the client limit is 30 s

# Fixes from the PR review comments (2026-12-24)

- [x] Held-back names match in any case, also with accents and umlauts (SQLite's NOCASE only
      folds A to Z), and a memory's UID counts in any letter case
- [x] Held-back list is one name per line, so names with commas survive a save
- [x] Recall by UID prefers the longest UID that exists and ignores dashes after it
- [x] Only one process can replace an abandoned partial backup (database write lock)
- [x] The agent page refreshes the executor status every 5 seconds
- [x] Changelog: unreadable files still matter until the migration is recorded, and the
      executor waits for the backup check, not for the backup

## Verified
486 tests, type checks and builds. Three rounds of five processes racing for an abandoned
backup: one backup each, no errors. Both screens checked in a browser with made-up data.

# Tests on every push, fixed vault-collab version (2026-12-24)

- [x] Managed mode runs one `vault-collab` commit, in all five places that start it or show the
      command. Written with 12 characters: with all 40, npm rebuilds the package on each start
      (about 10.7 s instead of 4 to 5 s)
- [x] `.github/workflows/ci.yml` runs the type check and all tests on every branch push
- [x] Connecting to Codex replaces the old section in a `config.toml` with Windows line endings
      too. Found by pressing the button in the built app with a throwaway home folder

To move to a newer vault-collab, change the commit in `vault-collab-runtime.service.ts` and in
`ConnectPanel.tsx`; a test fails if the two differ.

# App freezes after a Graphify update (2026-12-25)

- [x] Cause: 31 graph builds started together, and each read its whole source folder in the
      app's main process. That code is unchanged since v0.6.7
- [x] One build at a time across all projects
- [x] Fingerprint from path, size and date, without reading contents; nothing blocks in between
- [x] Files over 50 MB are neither fingerprinted nor copied
- [x] A waiting build that is no longer wanted is skipped and does not count as a failure; a
      build uses the mode that is set when its turn comes
- [x] Built app with four test projects changed at once (8,000 files, a 3 GB file): one build at
      a time, slowest answer 0.07 s

## Verified
502 tests and all type checks.

# Short and exact answers for agents (2027-01-01)

Goal: an agent gets exactly what it asked for, without opening other files, and is never told
something more surely than Vault knows it.

- [x] Measured first: a typical recall was 36 KB, and facts that only the full text has were missing
- [x] Compared with open source: Lucene scores short passages (taken over, as an idea), qmd wants a
      clear lead over the second result (not taken over: a real vault often has several memories on
      one subject, and then nearly half of the good answers would be lost). No other order of the
      results was better than the present one in all test vaults
- [x] "strong" needs the words in one place (`passage.service.ts`). Copies and same decisions keep
      their own limit of 40%
- [x] The passage that answers comes along, never from a memory that was replaced
- [x] One answer in full, two excerpts, the rest one line each (`memory-rows.ts`, `recall-replies.ts`)
- [x] Briefing, loops, find, latest and projects in short, without cutting anything silently
- [x] Both skills, README and changelog
