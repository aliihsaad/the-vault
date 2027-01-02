// ============================================================================
// Vault — Loop Hints
// Which open loops may be finished already. Only whoever knows the work can
// say so, and nothing here closes one.
// ============================================================================

import { and, eq, ne } from 'drizzle-orm';
import { memoryItems } from '../database/schema.js';
import { parseList } from '../utils/stored-list.js';
import { isDiscarded, NOT_DISCARDED } from './discarded.js';
import { readMemories } from './memory-record.js';
import { listSupersedes } from './memory-references.js';
import { readReplacements } from './memory-replacement.service.js';
import type { MemoryItem, MemoryReference } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

/** For each loop the latest later memory of its project that links to it or replaces it, if there is one. */
export function findFinishers(
  db: VaultDB,
  loops: Array<Pick<MemoryItem, 'itemUid' | 'project' | 'createdAt'>>,
  project?: string,
): Map<string, MemoryReference> {
  const finishers = new Map<string, MemoryReference>();
  if (loops.length === 0) return finishers;
  const suggest = (loopUid: string, { itemUid, title, createdAt }: MemoryReference) => {
    const known = finishers.get(loopUid);
    if (!known || known.createdAt < createdAt) finishers.set(loopUid, { itemUid, title, createdAt });
  };

  const byUid = new Map(loops.map((loop) => [loop.itemUid, loop]));
  const linking = db
    .select({
      itemUid: memoryItems.itemUid,
      title: memoryItems.title,
      project: memoryItems.project,
      createdAt: memoryItems.createdAt,
      related: memoryItems.relatedItemIdsJson,
    })
    .from(memoryItems)
    .where(and(ne(memoryItems.relatedItemIdsJson, '[]'), NOT_DISCARDED, project ? eq(memoryItems.project, project) : undefined))
    .all();
  for (const memory of linking) {
    for (const loopUid of parseList(memory.related)) {
      const loop = byUid.get(loopUid);
      if (loop && loop.project === memory.project && loop.createdAt < memory.createdAt) suggest(loopUid, memory);
    }
  }

  const replacements = readReplacements(db);
  for (const { itemUid } of loops) {
    const current = replacements.currentOf(itemUid);
    if (current) suggest(itemUid, current);
  }
  return finishers;
}

/**
 * Of these open loops, those that a memory links to or replaces. Similar words
 * don't count: in a real vault they pointed to a wrong loop at most saves.
 */
export function suggestClosed(db: VaultDB, item: MemoryItem, openUids: string[]): MemoryReference[] {
  if (isDiscarded(item)) return [];
  const named = new Set([...item.relatedItemIds, ...listSupersedes(db, item.itemUid)]);
  return readMemories(db, openUids.filter((itemUid) => named.has(itemUid)))
    .map(({ itemUid, title, createdAt }) => ({ itemUid, title, createdAt }));
}
