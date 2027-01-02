// ============================================================================
// Vault — Memory Deletion
// Deletes memories for good: the record, every reference to it and its file.
// Only memories that were set aside before can go, and only the user decides.
// ============================================================================

import { createHash } from 'node:crypto';
import { eq, inArray, or } from 'drizzle-orm';
import { getRawDatabase } from '../database/connection.js';
import { agentReports, memoryItems, memoryLinks } from '../database/schema.js';
import { withSearchIndex } from '../database/search-index.js';
import { answerOrigin, requireUser } from './actor.service.js';
import { logActivity } from './log.service.js';
import { queueFiles, runFileQueue, type FileJob } from './memory-file-queue.service.js';
import { listReferences } from './memory-references.js';
import { closeGaps } from './memory-replacement.service.js';
import type { MemoryRow } from './memory-record.js';
import { OpenLoopServiceError } from './open-loop-errors.js';
import type { MemoryType } from '../rules/controlled-values.js';
import type { DeleteMemoriesInput, DeleteMemoriesResult, MemoryDeletionPlan } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

/** What would be deleted. Throws when one of them can't be, and names each reason. */
export function planMemoryDeletion(db: DB, itemUids: string[]): MemoryDeletionPlan {
  return readDeletion(db, itemUids).plan;
}

export function deleteMemories(db: DB, logsPath: string, input: DeleteMemoriesInput): DeleteMemoriesResult {
  requireUser(input.actor, 'delete memories for good');

  const raw = getRawDatabase()!;
  const deletion = raw.transaction(() => {
    const { rows, referring, plan } = readDeletion(db, input.itemUids);
    if (input.expected !== undefined && input.expected !== plan.fingerprint) {
      throw new OpenLoopServiceError(
        'CHANGED_SINCE_ASKED',
        'One of these memories changed since the user was asked. Nothing was deleted. Ask again.',
      );
    }

    const deleted = rows.map(({ itemUid }) => itemUid);
    const jobs: FileJob[] = [
      ...rows.flatMap(({ itemUid, vaultPath }): FileJob[] =>
        (vaultPath ? [{ kind: 'remove', itemUid, path: vaultPath }] : [])),
      ...forgetReferences(db, deleted),
    ];
    db.delete(memoryItems).where(inArray(memoryItems.itemUid, deleted)).run();
    queueFiles(db, jobs);
    for (const row of rows) recordDeletion(db, logsPath, row, input);
    return { deleted, referring, jobs };
  });
  const { deleted, referring, jobs } = withSearchIndex(raw, () => deletion.immediate());

  return { deleted, referencesRemoved: referring, filesWaiting: runFileQueue(db, jobs).waiting };
}

interface Deletion {
  rows: MemoryRow[];
  /** How many memories refer to one that goes. */
  referring: number;
  plan: MemoryDeletionPlan;
}

function readDeletion(db: DB, itemUids: string[]): Deletion {
  const wanted = [...new Set(itemUids)];
  if (wanted.length === 0) throw new OpenLoopServiceError('DELETE_NOT_POSSIBLE', 'Name at least one memory to delete.');

  const found = new Map(db.select().from(memoryItems).where(inArray(memoryItems.itemUid, wanted)).all()
    .map((row) => [row.itemUid, row]));
  const obstacles = wanted.flatMap((itemUid) => describeObstacle(itemUid, found.get(itemUid)) ?? []);
  if (obstacles.length > 0) {
    throw new OpenLoopServiceError('DELETE_NOT_POSSIBLE', `Nothing was deleted. ${obstacles.join(' ')}`);
  }

  const rows = wanted.map((itemUid) => found.get(itemUid)!);
  const references = listReferences(db)
    .filter(({ source, target }) => found.has(target) && !found.has(source));
  const sourcesOf = (itemUid: string) =>
    new Set(references.filter(({ target }) => target === itemUid).map(({ source }) => source));
  const items = rows.map(({ itemUid, title, memoryType, project, status }) => ({
    itemUid,
    title,
    memoryType: memoryType as MemoryType,
    project,
    status,
    referencedBy: sourcesOf(itemUid).size,
  }));
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([items, rows.map(({ updatedAt }) => updatedAt)]))
    .digest('hex');
  return { rows, referring: new Set(references.map(({ source }) => source)).size, plan: { items, fingerprint } };
}

function describeObstacle(itemUid: string, row: MemoryRow | undefined): string | null {
  if (!row) return `${itemUid} doesn't exist.`;
  const name = `"${row.title}" (${itemUid})`;
  if (row.promoted) return `${name} is promoted: demote it first.`;
  if (row.status !== 'archived' && row.status !== 'pending_delete') {
    return `${name} is ${row.status}: archive it first.`;
  }
  return null;
}

/** Returns the file work this makes. The memories keep their dates, because nobody edited them. */
function forgetReferences(db: DB, deleted: string[]): FileJob[] {
  const gone = new Set(deleted);
  const standIns = new Set(closeGaps(db, deleted));
  db.update(agentReports).set({ rightItemUid: null }).where(inArray(agentReports.rightItemUid, deleted)).run();
  db.delete(memoryLinks)
    .where(or(inArray(memoryLinks.sourceItemId, deleted), inArray(memoryLinks.targetItemId, deleted)))
    .run();

  return db.select({ itemUid: memoryItems.itemUid, related: memoryItems.relatedItemIdsJson }).from(memoryItems).all()
    .flatMap(({ itemUid, related }): FileJob[] => {
      const before = JSON.parse(related || '[]') as string[];
      const after = before.filter((uid) => !gone.has(uid));
      if (gone.has(itemUid)) return [];
      if (after.length < before.length) {
        db.update(memoryItems).set({ relatedItemIdsJson: JSON.stringify(after) }).where(eq(memoryItems.itemUid, itemUid)).run();
      }
      return after.length < before.length || standIns.has(itemUid) ? [{ kind: 'write', itemUid }] : [];
    });
}

function recordDeletion(db: DB, logsPath: string, row: MemoryRow, { actor }: DeleteMemoriesInput): void {
  logActivity(db, logsPath, {
    sourceClient: 'user',
    actionType: 'delete',
    targetItemId: row.itemUid,
    project: row.project,
    status: 'success',
    message: `Deleted: ${row.title}`,
    metadata: { lifecycleStage: 'deleted', ...answerOrigin(actor) },
  });
}
