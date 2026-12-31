// ============================================================================
// Vault — Promotion Repair
// Up to v0.7, promoting replaced a memory's status, which hid its open loop,
// and Vault promoted memories by itself. This brings the statuses back and
// undoes the automatic promotions. It runs at every start, because Vault
// processes from before the upgrade can stay open for days and still do both.
// ============================================================================

import { eq, or } from 'drizzle-orm';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { getSetting, setSetting } from '../config/settings.js';
import { getRawDatabase } from '../database/connection.js';
import { memoryItems, migrationLedger } from '../database/schema.js';
import { now } from '../utils/datetime.js';
import { isLightlyUsed } from './agent-duties.service.js';
import { logActivity } from './log.service.js';
import { mapMemoryRow, persistMemoryFile } from './memory-record.js';
import { countReferences } from './memory-references.js';
import type { MemoryItem } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

/** The last activity-log row a repair has seen. Later automatic runs are new. */
const REPAIRED_UP_TO = 'promotion_repaired_up_to';
/** Memories whose Markdown file still shows the old values. */
const FILES_WAITING = 'promotion_files_waiting';

interface Change {
  item: MemoryItem;
  status: MemoryItem['status'];
  promoted: boolean;
  /** The log says it was opened again after it was closed, or can't rule it out. */
  reopened: boolean;
}

interface Plan {
  changes: Change[];
  keptAutomatic: string[];
}

/**
 * Repair what older versions did. Everything or nothing is changed. Returns
 * whether anything was. Throws when it can't, and then the next start tries again.
 */
export function repairPromotions(db: DB, dbPath: string, logsPath: string): boolean {
  if (!isRepairNeeded(db)) return false;

  const backupPath = backUp(dbPath);
  // Takes the write lock first: several Vault processes can start at once.
  return getRawDatabase()!.transaction(() => {
    const plan = planRepair(db);
    const upTo = lastLogId();
    setSetting(db, REPAIRED_UP_TO, upTo);
    if (plan.changes.length === 0) return false;

    recordOldValues(db, upTo, plan);
    for (const change of plan.changes) applyChange(db, change);
    setSetting(db, FILES_WAITING, [
      ...new Set([...listWaitingFiles(db), ...plan.changes.map(({ item }) => item.itemUid)]),
    ]);
    logRepair(db, logsPath, plan, backupPath);
    return true;
  }).immediate();
}

function isRepairNeeded(db: DB): boolean {
  const oldStatus = getRawDatabase()!.prepare("SELECT 1 FROM memory_items WHERE status = 'promoted' LIMIT 1").get();
  return Boolean(oldStatus) || findAutomaticRuns(db).size > 0;
}

/** Copies the database once, before the first repair, and keeps that copy. */
function backUp(dbPath: string): string {
  const backupPath = `${dbPath}.honest-promotion.pre-migration.bak`;
  if (existsSync(backupPath)) return backupPath;

  const partial = `${backupPath}.${process.pid}.partial`;
  try {
    getRawDatabase()!.prepare('VACUUM INTO ?').run(partial);
    // Another process may have finished its copy, and its repair, meanwhile.
    if (!existsSync(backupPath)) renameSync(partial, backupPath);
  } finally {
    rmSync(partial, { force: true });
  }
  return backupPath;
}

function planRepair(db: DB): Plan {
  const runs = findAutomaticRuns(db);
  const items = db
    .select()
    .from(memoryItems)
    .where(or(eq(memoryItems.promoted, true), eq(memoryItems.status, 'promoted')))
    .orderBy(memoryItems.id)
    .all()
    .map(mapMemoryRow)
    .filter((item) => hasOldStatus(item) || runs.has(item.itemUid));
  const history = readHistory(items.map((item) => item.itemUid));
  const references = countReferences(db);

  const plan: Plan = { changes: [], keptAutomatic: [] };
  for (const item of items) {
    const events = history.get(item.itemUid)!;
    const run = runs.get(item.itemUid);
    const automatic = item.promoted && run !== undefined && !wasChosenAfter(events, run);
    const undo = automatic
      && !mayHaveBeenChosenBefore(events, run)
      // The flag protected it from being archived. Its use has to do so now.
      && !isLightlyUsed(item, references);
    if (automatic && !undo) plan.keptAutomatic.push(item.itemUid);
    if (!undo && !hasOldStatus(item)) continue;

    const reopened = hasOldStatus(item) && item.outcome !== null && wasReopened(events, item);
    plan.changes.push({
      item,
      promoted: !undo,
      status: !hasOldStatus(item) ? item.status : item.outcome && !reopened ? 'resolved' : 'active',
      reopened,
    });
  }
  return plan;
}

function hasOldStatus(item: MemoryItem): boolean {
  return (item.status as string) === 'promoted';
}

// ---------------------------------------------------------------------------
// What the activity log tells
// ---------------------------------------------------------------------------

/** The last automatic run that promoted each memory, among runs not yet repaired. */
function findAutomaticRuns(db: DB): Map<string, number> {
  const rows = getRawDatabase()!.prepare(`
    SELECT id, metadata_json AS metadata FROM activity_logs
    WHERE action_type = 'promote' AND target_item_id IS NULL AND id > ?
    ORDER BY id
  `).all((getSetting(db, REPAIRED_UP_TO) as number | undefined) ?? 0) as Array<{ id: number; metadata: string | null }>;

  const runs = new Map<string, number>();
  for (const { id, metadata } of rows) {
    const { promotedItemUids = [] } = JSON.parse(metadata ?? '{}') as { promotedItemUids?: string[] };
    for (const itemUid of promotedItemUids) runs.set(itemUid, id);
  }
  return runs;
}

interface Event {
  id: number;
  /**
   *  - `closed`: closed with an outcome.
   *  - `flag`: someone set or cleared the promoted flag.
   *  - `status`: the status was written, to a value the log doesn't tell.
   *  - `stale`: marked stale, which only happens to an active memory.
   */
  kind: 'closed' | 'flag' | 'status' | 'stale';
}

function readHistory(itemUids: string[]): Map<string, Event[]> {
  const rows = getRawDatabase()!.prepare(`
    SELECT id, target_item_id AS itemUid, action_type AS action, message, metadata_json AS metadata
    FROM activity_logs
    WHERE action_type IN ('promote', 'resolve_loop', 'update')
      AND target_item_id IN (SELECT value FROM json_each(?))
    ORDER BY id
  `).all(JSON.stringify(itemUids)) as Array<{
    id: number; itemUid: string; action: string; message: string | null; metadata: string | null;
  }>;

  const history = new Map<string, Event[]>(itemUids.map((itemUid) => [itemUid, []]));
  for (const row of rows) {
    const kind = readKind(row.action, row.message ?? '', row.metadata);
    if (kind) history.get(row.itemUid)!.push({ id: row.id, kind });
  }
  return history;
}

function readKind(action: string, message: string, metadata: string | null): Event['kind'] | null {
  if (action === 'promote') return 'flag';
  if (action === 'resolve_loop') return 'closed';
  if (metadata && JSON.parse(metadata).lifecycleStage === 'stale') return 'stale';

  const prefix = 'Updated: ';
  if (!message.startsWith(prefix)) return null;
  const fields = message.slice(prefix.length).split(', ');
  // A merge and Demote write the status too, but only along with the flag.
  if (fields.includes('promoted')) return 'flag';
  if (!fields.includes('status')) return null;
  return fields.includes('outcome') ? 'closed' : 'status';
}

/** An automatic run skips promoted memories, so a flag set after it is a choice. */
function wasChosenAfter(events: Event[], run: number): boolean {
  return events.some(({ id, kind }) => id > run && kind === 'flag');
}

/** Writing the status `promoted` was a way to promote by hand that left the flag unset. */
function mayHaveBeenChosenBefore(events: Event[], run: number): boolean {
  // The run itself logs each promotion just before its own entry.
  const before = events.filter(({ id }) => id < run).slice(0, -1);
  return before.slice(lastIndexOf(before, 'flag') + 1).some(({ kind }) => kind === 'status');
}

function wasReopened(events: Event[], item: MemoryItem): boolean {
  const lastClosed = lastIndexOf(events, 'closed');
  if (lastClosed < 0) return false;

  // Without the flag, the last status written was `promoted` itself.
  const promoting = item.promoted ? -1 : lastIndexOf(events, 'status');
  return events.some(({ kind }, index) =>
    index > lastClosed && index !== promoting && (kind === 'status' || kind === 'stale'));
}

function lastIndexOf(events: Event[], kind: Event['kind']): number {
  return events.map((event) => event.kind).lastIndexOf(kind);
}

function lastLogId(): number {
  return (getRawDatabase()!.prepare('SELECT MAX(id) AS id FROM activity_logs').get() as { id: number | null }).id ?? 0;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** Leaves `updatedAt` alone: a loop that comes back is as old as it was. */
function applyChange(db: DB, { item, status, promoted }: Change): void {
  db.update(memoryItems)
    .set({ status, promoted, outcome: status === 'active' ? null : item.outcome })
    .where(eq(memoryItems.itemUid, item.itemUid))
    .run();
}

function recordOldValues(db: DB, upTo: number, plan: Plan): void {
  db.insert(migrationLedger)
    .values({
      migrationUid: `honest-promotion:${upTo}`,
      phase: 'repair',
      version: 1,
      preStateJson: JSON.stringify({
        items: plan.changes.map(({ item: { itemUid, status, promoted, outcome } }) =>
          ({ itemUid, status, promoted, outcome })),
      }),
      appliedAt: now(),
    })
    .run();
}

function logRepair(db: DB, logsPath: string, plan: Plan, backupPath: string): void {
  const restored = plan.changes.filter(({ item }) => hasOldStatus(item));
  const openLoops = restored.filter(({ item, status }) => status === 'active' && item.nextSteps.length > 0);
  const undone = plan.changes.filter(({ item, promoted }) => item.promoted && !promoted);
  const reopened = plan.changes.filter((change) => change.reopened);

  const parts = [
    restored.length > 0 && `${count(restored.length, 'memory', 'memories')} got their status back`
      + `${openLoops.length > 0 ? `, ${openLoops.length} of them open loops` : ''}.`,
    undone.length > 0 && `Undid ${count(undone.length, 'automatic promotion')}.`,
    plan.keptAutomatic.length > 0 && `Kept ${plan.keptAutomatic.length} that may be wanted.`,
    reopened.length === 1 && '1 loop was closed once and is open again: please check it.',
    reopened.length > 1 && `${reopened.length} loops were closed once and are open again: please check them.`,
  ].filter(Boolean);

  logActivity(db, logsPath, {
    sourceClient: 'system',
    actionType: 'update',
    status: 'success',
    message: `Repaired promotions: ${parts.join(' ')}`,
    metadata: {
      openLoops: openLoops.map(({ item }) => item.itemUid),
      reopened: reopened.map(({ item: { itemUid, title } }) => ({ itemUid, title })),
      undoneAutomatic: undone.map(({ item }) => item.itemUid),
      keptAutomatic: plan.keptAutomatic,
      backupPath,
    },
  });
}

function count(amount: number, one: string, many = `${one}s`): string {
  return `${amount} ${amount === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------
// Markdown files, written after the start so that they don't delay it
// ---------------------------------------------------------------------------

export function listWaitingFiles(db: DB): string[] {
  return (getSetting(db, FILES_WAITING) as string[] | undefined) ?? [];
}

/**
 * Bring these memories' files in line with the database. A file that can't be
 * written now stays on the list for the next start.
 */
export function writeWaitingFiles(db: DB, itemUids: string[]): void {
  const done = new Set(itemUids.filter((itemUid) => {
    const row = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
    // Only existing files: the path may be from another computer.
    if (!row?.vaultPath || !existsSync(row.vaultPath)) return true;
    try {
      persistMemoryFile(mapMemoryRow(row));
      return true;
    } catch {
      return false;
    }
  }));

  getRawDatabase()!.transaction(() => {
    setSetting(db, FILES_WAITING, listWaitingFiles(db).filter((itemUid) => !done.has(itemUid)));
  }).immediate();
}
