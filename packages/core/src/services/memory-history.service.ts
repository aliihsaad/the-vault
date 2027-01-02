// ============================================================================
// Vault — Memory History
// Reads the versions that the database keeps of a memory's text. A version
// stores only what its replacement changed; the rest is in the versions after
// it, or in the memory itself.
// ============================================================================

import { and, asc, count, desc, eq, gt, gte, max } from 'drizzle-orm';
import { memoryItems, memoryVersions } from '../database/schema.js';
import type { MemoryHistory, MemoryText, MemoryVersion, MemoryVersionSummary } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

type VersionRow = typeof memoryVersions.$inferSelect;

/** Each field of the text, its column, and how the column is read. */
const FIELDS = {
  title: 'title',
  subject: 'subject',
  summary: 'summary',
  content: 'content',
  nextSteps: 'nextStepsJson',
  keywords: 'keywordsJson',
  tags: 'tagsJson',
  relatedFiles: 'relatedFilesJson',
} as const satisfies Record<keyof MemoryText, keyof VersionRow>;

const FIELD_NAMES = Object.keys(FIELDS) as Array<keyof MemoryText>;

/** Null when there is no such memory. */
export function getMemoryHistory(db: VaultDB, itemUid: string): MemoryHistory | null {
  const item = db.select({ title: memoryItems.title }).from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
  return item ? { itemUid, title: item.title, versions: listMemoryVersions(db, itemUid) } : null;
}

/** The newest first. */
export function listMemoryVersions(db: VaultDB, itemUid: string): MemoryVersionSummary[] {
  return db
    .select()
    .from(memoryVersions)
    .where(eq(memoryVersions.itemUid, itemUid))
    .orderBy(desc(memoryVersions.id))
    .all()
    .map(summarize);
}

export function countMemoryVersions(db: VaultDB, itemUid: string): number {
  return db.select({ n: count() }).from(memoryVersions).where(eq(memoryVersions.itemUid, itemUid)).get()!.n;
}

/** One version in full, or null when this memory has no such version. */
export function getMemoryVersion(db: VaultDB, itemUid: string, versionId: number): MemoryVersion | null {
  const item = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
  const rows = db
    .select()
    .from(memoryVersions)
    .where(and(eq(memoryVersions.itemUid, itemUid), gte(memoryVersions.id, versionId)))
    .orderBy(asc(memoryVersions.id))
    .all();
  const version = rows[0];
  if (!item || version?.id !== versionId) return null;

  // The first value from this version on is the one it had.
  const columns = Object.fromEntries(FIELD_NAMES.map((field) => {
    const column = FIELDS[field];
    return [column, rows.find((row) => row[column] !== null)?.[column] ?? item[column]];
  })) as Record<(typeof FIELDS)[keyof MemoryText], string | null>;

  return { ...summarize(version), text: readText(columns) };
}

/** The last version this memory has, to recognise the one a change adds. 0 without any. */
export function latestVersionId(db: VaultDB, itemUid: string): number {
  return db
    .select({ id: max(memoryVersions.id) })
    .from(memoryVersions)
    .where(eq(memoryVersions.itemUid, itemUid))
    .get()?.id ?? 0;
}

/** Say who made a change, on the version it left. `after` is the last version from before it. */
export function signLatestVersion(db: VaultDB, itemUid: string, after: number, by: string): void {
  db.update(memoryVersions)
    .set({ replacedBy: by })
    .where(and(eq(memoryVersions.itemUid, itemUid), gt(memoryVersions.id, after)))
    .run();
}

function summarize(row: VersionRow): MemoryVersionSummary {
  return {
    versionId: row.id,
    replacedAt: row.replacedAt,
    replacedBy: row.replacedBy,
    changed: FIELD_NAMES.filter((field) => row[FIELDS[field]] !== null),
  };
}

function readText(columns: Record<(typeof FIELDS)[keyof MemoryText], string | null>): MemoryText {
  const list = (json: string | null) => JSON.parse(json || '[]') as string[];
  return {
    title: columns.title ?? '',
    subject: columns.subject ?? '',
    summary: columns.summary ?? '',
    content: columns.content || null,
    nextSteps: list(columns.nextStepsJson),
    keywords: list(columns.keywordsJson),
    tags: list(columns.tagsJson),
    relatedFiles: list(columns.relatedFilesJson),
  };
}
