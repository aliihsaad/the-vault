// ============================================================================
// Vault — Memory Write
// The one way to change a memory. Record, tags, log and the work left for its
// file are stored together, or not at all. The file follows after that, so a
// file that can't be written never turns a change into an error.
// ============================================================================

import { eq } from 'drizzle-orm';
import { getRawDatabase } from '../database/connection.js';
import { memoryItems } from '../database/schema.js';
import { withSearchIndex } from '../database/search-index.js';
import { logActivity } from './log.service.js';
import { queueFiles, runFileQueue, type FileJob } from './memory-file-queue.service.js';
import { latestVersionId, signLatestVersion } from './memory-history.service.js';
import { mapMemoryRow, type MemoryRow } from './memory-record.js';
import type { ActivityLogEntry, MemoryItem, WrittenMemory } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

/** Vault itself, such as a background task. Everyone else has a name. */
export const VAULT_ITSELF = 'system';

/** Fields that the log shows before and after, because no version is kept of them. */
const LOGGED_FIELDS = ['status', 'priority', 'outcome', 'openLoop'] as const;

/** The memories changed by the write that is going on, or null. */
let changed: Set<string> | null = null;

/**
 * Do `work` in one transaction, and then bring the files of the changed
 * memories in line. After the transaction nothing here throws: what couldn't be
 * written is pending, and Vault tries it again at every start.
 *
 * A write inside a write joins it. Only the outer one can say what is pending.
 * With `filesLater` the files stay on the list, for work that a start must not
 * wait for.
 */
export function writeMemories<T>(
  db: VaultDB,
  work: () => T,
  { filesLater = false } = {},
): { result: T; filePending: boolean } {
  if (changed) return { result: work(), filePending: false };

  const itemUids = new Set<string>();
  let jobs: FileJob[] = [];
  changed = itemUids;
  let result: T;
  const raw = getRawDatabase()!;
  const write = raw.transaction(() => {
    const value = work();
    jobs = [...itemUids].map((itemUid) => ({ kind: 'write', itemUid }));
    queueFiles(db, jobs);
    return value;
  });
  try {
    result = withSearchIndex(raw, () => write.immediate());
  } finally {
    changed = null;
  }
  return { result, filePending: filesLater ? jobs.length > 0 : runFileQueue(db, jobs).waiting.length > 0 };
}

/** Say that a memory's record changed, so that its file follows. Inside `writeMemories` only. */
export function fileFollows(itemUid: string): void {
  if (!changed) throw new Error('A memory can only be changed inside writeMemories().');
  changed.add(itemUid);
}

/** Store a new record. Inside `writeMemories` only. */
export function insertMemory(db: VaultDB, item: Omit<MemoryItem, 'id'>): void {
  fileFollows(item.itemUid);
  db.insert(memoryItems)
    .values({
      itemUid: item.itemUid,
      title: item.title,
      project: item.project,
      sourceApp: item.sourceApp,
      sourceSessionId: item.sourceSessionId,
      memoryType: item.memoryType,
      subject: item.subject,
      summary: item.summary,
      content: item.content,
      keywordsJson: JSON.stringify(item.keywords),
      tagsJson: JSON.stringify(item.tags),
      routineType: item.routineType,
      status: item.status,
      priority: item.priority,
      promoted: item.promoted,
      nextStepsJson: JSON.stringify(item.nextSteps),
      openLoop: item.openLoop,
      relatedItemIdsJson: JSON.stringify(item.relatedItemIds),
      relatedFilesJson: JSON.stringify(item.relatedFiles),
      vaultPath: item.vaultPath,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      outcome: item.outcome,
      snoozedUntil: item.snoozedUntil,
    })
    .run();
}

interface Change {
  values: Partial<typeof memoryItems.$inferInsert>;
  by: string;
  log: Pick<ActivityLogEntry, 'actionType' | 'message' | 'metadata'>;
}

/** Change one record, sign the version this leaves, and log it. Inside `writeMemories` only. */
export function changeMemory(
  db: VaultDB,
  logsPath: string,
  before: MemoryRow,
  { values, by, log }: Change,
): MemoryItem {
  const { itemUid, project } = before;
  fileFollows(itemUid);
  const lastVersion = latestVersionId(db, itemUid);
  const after = db.update(memoryItems).set(values).where(eq(memoryItems.itemUid, itemUid)).returning().get()!;
  signLatestVersion(db, itemUid, lastVersion, by);

  const changes = Object.fromEntries(LOGGED_FIELDS
    .filter((field) => before[field] !== after[field])
    .map((field) => [field, { from: before[field], to: after[field] }]));
  const metadata = { ...log.metadata, ...(Object.keys(changes).length > 0 ? { changes } : {}) };
  logActivity(db, logsPath, {
    ...log,
    sourceClient: by,
    targetItemId: itemUid,
    project,
    status: 'success',
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
  });
  return mapMemoryRow(after);
}

/**
 * Change one memory on its own. `decide` sees the record as it is under the
 * write lock, and returns null to leave everything as it is.
 */
export function writeMemory(
  db: VaultDB,
  itemUid: string,
  decide: (row: MemoryRow) => MemoryItem | null,
): WrittenMemory | null {
  const { result, filePending } = writeMemories(db, () => {
    const row = readMemoryRow(db, itemUid);
    return row ? decide(row) : null;
  });
  if (!result) return null;
  // The file may have moved since.
  const row = readMemoryRow(db, itemUid);
  return { ...(row ? mapMemoryRow(row) : result), filePending };
}

export function readMemoryRow(db: VaultDB, itemUid: string): MemoryRow | undefined {
  return db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
}
