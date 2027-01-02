// ============================================================================
// Vault — Loop Upgrade
// Up to v0.7 every memory with next steps was an open loop, and a second kind
// of loop had tables of its own, with evidence, history and project gates. Now
// a loop is a memory that someone marked. This gives the old ones their mark,
// once, and turns loops of the second kind into memories.
// ============================================================================

import type Database from 'better-sqlite3';
import { and, eq, ne } from 'drizzle-orm';
import { getRawDatabase, type VaultDB } from '../database/connection.js';
import { backUpBefore } from '../database/pre-migration-backup.js';
import { memoryItems, migrationLedger, projects } from '../database/schema.js';
import type { OutcomeValue, PriorityValue } from '../rules/controlled-values.js';
import { now } from '../utils/datetime.js';
import { quote } from '../utils/quote.js';
import { parseNextSteps } from '../utils/stored-list.js';
import { generateShortUid } from '../utils/uid.js';
import { buildVaultPath } from './file.service.js';
import { logActivity } from './log.service.js';
import { resolutionBlock } from './loop-resolution.service.js';
import { fileFollows, insertMemory, VAULT_ITSELF, writeMemories } from './memory-write.service.js';

const MARKED = 'simple-open-loops';
const LONGEST_NEXT_STEP = 500;

interface Paths {
  dbPath: string;
  vaultRoot: string;
  logsPath: string;
}

// ---------------------------------------------------------------------------
// Memories with next steps
// ---------------------------------------------------------------------------

/**
 * Mark what v0.7 listed as an open loop: active, with next steps, outside
 * brains. This happens once for each vault, also for a new one, because after
 * that next steps without the mark are meant to be text. It has to come before
 * promotions are repaired, which makes memories active that v0.7 didn't list.
 */
export function markOldLoops(db: VaultDB, logsPath: string): void {
  if (isMarked(db)) return;
  writeMemories(db, () => {
    // Another process may have done it meanwhile.
    if (isMarked(db)) return;
    const listed = db
      .select({ itemUid: memoryItems.itemUid, nextStepsJson: memoryItems.nextStepsJson, projectType: projects.projectType })
      .from(memoryItems)
      .leftJoin(projects, eq(projects.name, memoryItems.project))
      .where(and(eq(memoryItems.status, 'active'), ne(memoryItems.nextStepsJson, '[]')))
      .all()
      .filter((row) => row.projectType !== 'brain_context' && parseNextSteps(row.nextStepsJson).length > 0)
      .map(({ itemUid }) => itemUid);

    for (const itemUid of listed) {
      db.update(memoryItems).set({ openLoop: true }).where(eq(memoryItems.itemUid, itemUid)).run();
      fileFollows(itemUid);
    }
    db.insert(migrationLedger)
      .values({ migrationUid: MARKED, phase: 'upgrade', version: 1, preStateJson: JSON.stringify({ marked: listed }), appliedAt: now() })
      .run();
    if (listed.length === 0) return;
    logActivity(db, logsPath, {
      sourceClient: VAULT_ITSELF,
      actionType: 'update',
      status: 'success',
      message: `${listed.length === 1 ? '1 memory with next steps is an open loop' : `${listed.length} memories with next steps are open loops`}, `
        + 'as before. From now on only what someone marks as an open loop becomes one.',
      metadata: { marked: listed },
    });
  }, { filesLater: true });
}

function isMarked(db: VaultDB): boolean {
  return db.select({ id: migrationLedger.id }).from(migrationLedger).where(eq(migrationLedger.migrationUid, MARKED)).get() !== undefined;
}

// ---------------------------------------------------------------------------
// Dedicated loops and gates
// ---------------------------------------------------------------------------

interface DedicatedLoop {
  loop_uid: string;
  project: string;
  title: string;
  commitment: string;
  deferred_reason: string;
  owner_kind: string;
  owner_reference: string;
  immediate_next_action: string;
  trigger_kind: string;
  trigger_value: string;
  current_evidence_summary: string;
  closure_criteria: string;
  evidence_json: string;
  terminal_outcome: string | null;
  priority: string;
  source_memory_uid: string | null;
  source_session_uid: string | null;
  source_handoff_uid: string | null;
  external_reference: string | null;
  source_context_json: string;
  snoozed_until: string | null;
  dependency_trigger: string | null;
  resolution_note: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Turn dedicated loops into memories and the gates off. Everything or nothing
 * is changed, and the database is copied first. The tables stay, empty: Vault
 * processes of v0.7 can stay open for days and still need them, and may add
 * loops, so this looks at every start. Throws when it can't.
 */
export function moveDedicatedLoops(db: VaultDB, paths: Paths): void {
  const raw = getRawDatabase()!;
  if (!hasOldSystem(raw)) return;

  const backupPath = backUpBefore('simple-loops', paths.dbPath);
  writeMemories(db, () => {
    const loops = hasTable(raw, 'open_loops')
      ? raw.prepare('SELECT l.*, p.name AS project FROM open_loops l JOIN projects p USING (project_uid) ORDER BY l.id').all() as DedicatedLoop[]
      : [];
    const gates = raw.prepare("SELECT name FROM projects WHERE lifecycle_state = 'gate_active' ORDER BY name").pluck().all() as string[];

    for (const loop of loops) insertMemory(db, toMemory(loop, paths.vaultRoot));
    raw.exec("UPDATE projects SET lifecycle_state = 'shadow' WHERE lifecycle_state = 'gate_active'");
    emptyTables(raw);

    if (loops.length === 0 && gates.length === 0) return;
    logActivity(db, paths.logsPath, {
      sourceClient: VAULT_ITSELF,
      actionType: 'update',
      status: 'success',
      message: describe(loops, gates),
      metadata: { moved: loops.map(({ loop_uid }) => ({ from: loop_uid, to: toItemUid(loop_uid) })), gates, backupPath },
    });
  }, { filesLater: true });
}

function hasOldSystem(raw: Database.Database): boolean {
  return raw.prepare("SELECT 1 FROM projects WHERE lifecycle_state = 'gate_active' LIMIT 1").get() !== undefined
    || ['open_loops', 'gate_events'].some((table) => hasTable(raw, table) && raw.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get() !== undefined);
}

function hasTable(raw: Database.Database, name: string): boolean {
  return raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

/** The history of loops and gates could not be deleted. It is in the copy. */
function emptyTables(raw: Database.Database): void {
  for (const table of ['loop_events', 'open_loops', 'gate_events']) {
    if (!hasTable(raw, table)) continue;
    const guards = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?").pluck().all(table) as string[];
    for (const guard of guards) raw.exec(`DROP TRIGGER "${guard}"`);
    raw.exec(`DELETE FROM ${table}`);
  }
}

/** The same ID with the letters of a memory, so that it can still be found. */
function toItemUid(loopUid: string): string {
  return loopUid.replace(/^vl_/, 'vm_');
}

/** As old as the loop was. */
function toMemory(loop: DedicatedLoop, vaultRoot: string): Parameters<typeof insertMemory>[1] {
  const nextStep = loop.immediate_next_action;
  return {
    itemUid: toItemUid(loop.loop_uid),
    title: loop.title,
    project: loop.project,
    sourceApp: 'other',
    sourceSessionId: loop.source_session_uid,
    memoryType: 'handoff',
    subject: loop.title,
    summary: loop.commitment,
    content: toText(loop),
    keywords: [],
    tags: [],
    routineType: null,
    status: loop.terminal_outcome ? 'resolved' : 'active',
    priority: loop.priority as PriorityValue,
    promoted: false,
    nextSteps: [nextStep.length > LONGEST_NEXT_STEP ? `${nextStep.slice(0, LONGEST_NEXT_STEP - 1)}…` : nextStep],
    openLoop: true,
    relatedItemIds: loop.source_memory_uid ? [loop.source_memory_uid] : [],
    relatedFiles: [],
    vaultPath: buildVaultPath(vaultRoot, loop.project, 'handoff', loop.title, generateShortUid(), loop.created_at),
    createdAt: loop.created_at,
    updatedAt: loop.updated_at,
    lastAccessedAt: null,
    accessCount: 0,
    useCount: 0,
    snoozedUntil: loop.snoozed_until,
    outcome: loop.terminal_outcome as OutcomeValue | null,
  };
}

function toText(loop: DedicatedLoop): string {
  const section = (heading: string, text: string | null | false) => text && `## ${heading}\n\n${text}`;
  const context = loop.source_context_json === '{}' ? null : loop.source_context_json;
  return [
    section('What is left', loop.immediate_next_action.length > LONGEST_NEXT_STEP && loop.immediate_next_action),
    section('Done when', loop.closure_criteria),
    section('Why it was put off', loop.deferred_reason),
    section('When to look at it', `${loop.trigger_kind.replace('_', ' ')}: ${loop.trigger_value}`),
    section('Waits for', loop.dependency_trigger),
    section('Evidence so far', [loop.current_evidence_summary, ...listEvidence(loop.evidence_json)].join('\n')),
    section('Where it comes from', [
      `- Loop ${loop.loop_uid}, owned by ${loop.owner_reference} (${loop.owner_kind})`,
      loop.source_session_uid && `- Session ${loop.source_session_uid}`,
      loop.source_handoff_uid && `- Handoff ${loop.source_handoff_uid}`,
      loop.external_reference && `- ${loop.external_reference}`,
      context && `- ${context}`,
    ].filter(Boolean).join('\n')),
    loop.terminal_outcome && loop.resolution_note
      && resolutionBlock(loop.terminal_outcome as OutcomeValue, loop.resolved_at ?? loop.updated_at, loop.resolution_note),
  ].filter(Boolean).join('\n\n');
}

function listEvidence(json: string): string[] {
  const evidence = JSON.parse(json) as Array<{ kind: string; reference: string; description: string; immutableHash: string | null }>;
  return evidence.map(({ kind, reference, description, immutableHash }) =>
    `- ${kind}: ${reference} — ${description}${immutableHash ? ` (hash ${immutableHash})` : ''}`);
}

function describe(loops: DedicatedLoop[], gates: string[]): string {
  const open = loops.filter(({ terminal_outcome }) => !terminal_outcome).length;
  const names = gates.map((name) => quote(name));
  const [one, last] = [loops.length === 1, names.at(-1)];
  return [
    loops.length > 0 && `${one ? '1 dedicated loop is a normal memory' : `${loops.length} dedicated loops are normal memories`} now, and `
      + `${one ? (open ? 'it is still open' : 'it stays closed') : `${open} of them ${open === 1 ? 'is' : 'are'} still open`}.`,
    gates.length > 0 && (gates.length === 1
      ? `The gate of ${last} is gone.`
      : `The gates of ${names.slice(0, -1).join(', ')} and ${last} are gone.`),
  ].filter(Boolean).join(' ');
}
