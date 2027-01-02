// ============================================================================
// Vault — Memory Record
// Reads memories, and turns a database row into a MemoryItem.
// ============================================================================

import { inArray } from 'drizzle-orm';
import { memoryItems } from '../database/schema.js';
import { parseList, parseNextSteps } from '../utils/stored-list.js';
import { locateMemoryFile } from './memory-path.js';
import type { MemoryItem } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

export type MemoryRow = typeof memoryItems.$inferSelect;

export function mapMemoryRow(row: MemoryRow): MemoryItem {
  return {
    id: row.id,
    itemUid: row.itemUid,
    title: row.title,
    project: row.project,
    sourceApp: row.sourceApp as MemoryItem['sourceApp'],
    sourceSessionId: row.sourceSessionId,
    memoryType: row.memoryType as MemoryItem['memoryType'],
    subject: row.subject,
    summary: row.summary,
    content: row.content,
    keywords: parseList(row.keywordsJson),
    tags: parseList(row.tagsJson),
    routineType: row.routineType as MemoryItem['routineType'],
    status: row.status as MemoryItem['status'],
    priority: row.priority as MemoryItem['priority'],
    promoted: row.promoted,
    nextSteps: parseNextSteps(row.nextStepsJson),
    openLoop: row.openLoop,
    relatedItemIds: parseList(row.relatedItemIdsJson),
    relatedFiles: parseList(row.relatedFilesJson),
    vaultPath: row.vaultPath && locateMemoryFile(row.vaultPath),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastAccessedAt: row.lastAccessedAt,
    accessCount: row.accessCount,
    useCount: row.useCount,
    snoozedUntil: row.snoozedUntil,
    outcome: row.outcome as MemoryItem['outcome'],
  };
}

/** Each of these memories once, in the order of the IDs. */
export function readMemories(db: VaultDB, itemUids: string[]): MemoryItem[] {
  const rows = db.select().from(memoryItems).where(inArray(memoryItems.itemUid, itemUids)).all();
  const items = new Map(rows.map((row) => [row.itemUid, mapMemoryRow(row)]));
  return [...new Set(itemUids)].flatMap((itemUid) => items.get(itemUid) ?? []);
}

/** Old and new use together, for rules that also cover memories from v0.7 and older. */
export function lifetimeUses(item: Pick<MemoryItem, 'accessCount' | 'useCount'>): number {
  return item.accessCount + item.useCount;
}
