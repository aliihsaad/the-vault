// ============================================================================
// Vault — Promotion Service
// "Promoted" is a flag that says a memory matters. It is not a status, so it
// never decides whether work is open, closed or a draft.
// ============================================================================

import { eq, inArray, sql } from 'drizzle-orm';
import { memoryItems } from '../database/schema.js';
import { now } from '../utils/datetime.js';
import { isDiscarded } from './discarded.js';
import { refuseNextStepsInBrain } from './brain-guard.js';
import { logActivity } from './log.service.js';
import { mapMemoryRow, persistMemoryFile, type MemoryRow } from './memory-record.js';
import { parseNextSteps } from './open-loop-reader.service.js';
import { getProject } from './project.service.js';
import type { MemoryItem, MemoryUpdates } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

/** On their way out of the vault. Promoting a memory takes it back. */
const RESCUED_BY_PROMOTING = new Set(['stale', 'archived', 'pending_delete']);

/** Whether suggesting a promotion makes sense: not promoted, and not discarded. */
export function canBePromoted(row: Pick<MemoryRow, 'status' | 'promoted'>): boolean {
  return !row.promoted && !isDiscarded(row);
}

/**
 * What an update means for a memory's flag, status and outcome.
 *  - `status: 'promoted'` is shorthand for the flag; an explicit flag wins.
 *  - Promoting keeps the status, but rescues a memory that was on its way out.
 *    A closed loop comes back closed.
 *  - Making a closed loop active reopens it, so its old outcome goes.
 *  - A status that stays the same is left out, so the activity log shows real changes.
 */
export function resolvePromotion(
  row: Pick<MemoryRow, 'status' | 'outcome'>,
  updates: MemoryUpdates,
): Pick<Partial<MemoryItem>, 'promoted' | 'status' | 'outcome'> {
  const change: Pick<Partial<MemoryItem>, 'promoted' | 'status' | 'outcome'> = {};

  const promoted = updates.promoted ?? (updates.status === 'promoted' || undefined);
  if (promoted !== undefined) change.promoted = promoted;

  // Vault processes older than the flag, still running, store it as a status.
  const hasOldStatus = row.status === 'promoted';
  if (updates.status !== undefined && updates.status !== 'promoted') {
    if (updates.status !== row.status) change.status = updates.status;
  } else if (hasOldStatus || (promoted && RESCUED_BY_PROMOTING.has(row.status))) {
    change.status = row.outcome ? 'resolved' : 'active';
  }

  if (change.status === 'active' && row.outcome) change.outcome = null;
  return change;
}

/** Mark a memory as important. Someone has to decide this; nothing calls it on its own. */
export function promoteMemory(
  db: DB,
  logsPath: string,
  itemUid: string,
): MemoryItem | null {
  const row = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
  if (!row) return null;

  const change = resolvePromotion(row, { promoted: true });
  if (change.status === 'active') refuseNextStepsInBrain(getProject(db, row.project), parseNextSteps(row.nextStepsJson));

  db.update(memoryItems)
    .set({ ...change, updatedAt: now() })
    .where(eq(memoryItems.itemUid, itemUid))
    .run();

  logActivity(db, logsPath, {
    sourceClient: 'system',
    actionType: 'promote',
    targetItemId: itemUid,
    project: row.project,
    status: 'success',
    message: `Promoted: ${row.title}`,
  });

  const updated = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
  if (!updated) return null;

  const item = mapMemoryRow(updated);
  persistMemoryFile(item);
  return item;
}

/** Count one use of each memory: it was opened, or it matched a question. */
export function recordUse(db: DB, itemUids: string[]): void {
  if (itemUids.length === 0) return;

  db.update(memoryItems)
    .set({ useCount: sql`${memoryItems.useCount} + 1`, lastAccessedAt: now() })
    .where(inArray(memoryItems.itemUid, itemUids))
    .run();
}
