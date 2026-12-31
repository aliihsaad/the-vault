// ============================================================================
// Vault — Memory Record
// Turns a database row into a MemoryItem and keeps its Markdown file in step.
// ============================================================================

import { memoryItems } from '../database/schema.js';
import { writeMemoryFile } from './file.service.js';
import type { MemoryItem } from '../types/index.js';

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
    keywords: JSON.parse(row.keywordsJson || '[]'),
    tags: JSON.parse(row.tagsJson || '[]'),
    routineType: row.routineType as MemoryItem['routineType'],
    status: row.status as MemoryItem['status'],
    priority: row.priority as MemoryItem['priority'],
    promoted: row.promoted,
    nextSteps: JSON.parse(row.nextStepsJson || '[]'),
    relatedItemIds: JSON.parse(row.relatedItemIdsJson || '[]'),
    relatedFiles: JSON.parse(row.relatedFilesJson || '[]'),
    vaultPath: row.vaultPath,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastAccessedAt: row.lastAccessedAt,
    accessCount: row.accessCount,
    useCount: row.useCount,
    snoozedUntil: row.snoozedUntil,
    outcome: row.outcome as MemoryItem['outcome'],
  };
}

/** Old and new use together, for rules that also cover memories from v0.7 and older. */
export function lifetimeUses(item: Pick<MemoryItem, 'accessCount' | 'useCount'>): number {
  return item.accessCount + item.useCount;
}

export function persistMemoryFile(item: MemoryItem): void {
  if (!item.vaultPath) {
    return;
  }

  writeMemoryFile(item.vaultPath, item);
}
