// ============================================================================
// Vault — Memory Replacement
// Which memory counts now. A new one says what it replaces. The old one
// keeps its text and status, and counts again when the new one is gone.
// ============================================================================

import { and, desc, eq, inArray, notInArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { memoryItems, memoryLinks } from '../database/schema.js';
import { now } from '../utils/datetime.js';
import { isDiscarded } from './discarded.js';
import { listSupersedes, REPLACES } from './memory-references.js';
import { CLEAR_MATCH, searchMemories, toSearchWords, type SearchScope } from './memory-search.service.js';
import { readMemories } from './memory-record.js';
import { fileFollows, readMemoryRow } from './memory-write.service.js';
import type { MemoryItem, MemoryReference, SimilarMemory } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

const MAX_SUGGESTED = 3;
/** Among the best so many, one that says nearly the same is always found. */
const MAX_COPIES = 10;

// ---------------------------------------------------------------------------
// What counts now
// ---------------------------------------------------------------------------

interface Link {
  id: number;
  newer: LinkedMemory;
  older: LinkedMemory;
}

interface LinkedMemory extends MemoryReference {
  status: string;
}

/** Who replaces whom, as it was when this was read. */
export class Replacements {
  /** For each memory what replaced it, the latest first. */
  private readonly newer = new Map<string, LinkedMemory[]>();
  private readonly older = new Map<string, LinkedMemory[]>();
  /** Links that a later one contradicts: two memories can't replace each other. */
  readonly contradicted: Link[] = [];

  /** `links`: the latest first. */
  constructor(links: Link[]) {
    for (const link of links) {
      if (this.isReplacedBy(link.newer.itemUid, link.older.itemUid)) {
        this.contradicted.push(link);
        continue;
      }
      add(this.newer, link.older.itemUid, link.newer);
      add(this.older, link.newer.itemUid, link.older);
    }
  }

  /** Whether `newerUid` replaces a memory, maybe with others in between. */
  isReplacedBy(itemUid: string, newerUid: string): boolean {
    return itemUid === newerUid
      || (this.newer.get(itemUid) ?? []).some((newer) => this.isReplacedBy(newer.itemUid, newerUid));
  }

  /** What counts now in the place of a memory, or null when it counts itself. */
  currentOf(itemUid: string): MemoryReference | null {
    for (const newer of this.newer.get(itemUid) ?? []) {
      // One that was archived doesn't count, but what replaced it does.
      const current = this.currentOf(newer.itemUid) ?? (isDiscarded(newer) ? null : toReference(newer));
      if (current) return current;
    }
    return null;
  }

  /** What a memory says itself that it replaces. */
  olderOf(itemUid: string): MemoryReference[] {
    return (this.older.get(itemUid) ?? []).map(toReference);
  }

  /** All that a memory now stands for, the newest first. What was archived is long forgotten. */
  replacedFor(itemUid: string): MemoryReference[] {
    const found = new Map<string, LinkedMemory>();
    const collect = (newerUid: string) => {
      for (const older of this.older.get(newerUid) ?? []) {
        if (found.has(older.itemUid)) continue;
        found.set(older.itemUid, older);
        collect(older.itemUid);
      }
    };
    collect(itemUid);
    return [...found.values()]
      .filter((older) => !isDiscarded(older) && this.currentOf(older.itemUid)?.itemUid === itemUid)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map(toReference);
  }
}

function add(map: Map<string, LinkedMemory[]>, itemUid: string, memory: LinkedMemory): void {
  map.set(itemUid, [...(map.get(itemUid) ?? []), memory]);
}

function toReference({ itemUid, title, createdAt }: MemoryReference): MemoryReference {
  return { itemUid, title, createdAt };
}

/** Links to memories that are not there are left out. */
export function readReplacements(db: VaultDB): Replacements {
  const [newer, older] = [alias(memoryItems, 'newer'), alias(memoryItems, 'older')];
  const fieldsOf = ({ itemUid, title, createdAt, status }: typeof newer | typeof older) =>
    ({ itemUid, title, createdAt, status });
  return new Replacements(db
    .select({ id: memoryLinks.id, newer: fieldsOf(newer), older: fieldsOf(older) })
    .from(memoryLinks)
    .innerJoin(newer, eq(newer.itemUid, memoryLinks.sourceItemId))
    .innerJoin(older, eq(older.itemUid, memoryLinks.targetItemId))
    .where(REPLACES)
    .orderBy(desc(memoryLinks.createdAt), desc(memoryLinks.id))
    .all());
}

// ---------------------------------------------------------------------------
// Saying what a memory replaces. All of these belong inside `writeMemories`.
// ---------------------------------------------------------------------------

/** Says everything that a memory replaces. An empty list undoes it. Throws, and names the reason, when it can't be. */
export function setSupersedes(db: VaultDB, itemUid: string, olderUids: string[]): void {
  const newer = readMemoryRow(db, itemUid)!;
  const replacements = readReplacements(db);
  for (const olderUid of olderUids) {
    const older = readMemoryRow(db, olderUid);
    const nameOf = (row: typeof newer) => `"${row.title}" (${row.itemUid})`;
    if (!older) throw new Error(`supersedes: ${olderUid} does not exist.`);
    if (olderUid === itemUid) throw new Error("supersedes: a memory can't replace itself.");
    if (older.project !== newer.project) {
      throw new Error(`supersedes: ${nameOf(older)} is in "${older.project}". A memory can only replace others of its own project, "${newer.project}".`);
    }
    if (replacements.isReplacedBy(itemUid, olderUid)) {
      throw new Error(`supersedes: ${nameOf(older)} already replaces ${nameOf(newer)}.`);
    }
  }
  linkOlder(db, itemUid, olderUids);
}

/** The same without any check, for what a file says. The older ones may not be there yet. */
export function linkOlder(db: VaultDB, itemUid: string, olderUids: string[]): void {
  db.delete(memoryLinks)
    .where(and(REPLACES, eq(memoryLinks.sourceItemId, itemUid), notInArray(memoryLinks.targetItemId, olderUids)))
    .run();
  const linked = new Set(listSupersedes(db, itemUid));
  for (const olderUid of new Set(olderUids)) {
    if (!linked.has(olderUid)) insertLink(db, itemUid, olderUid, now());
  }
  fileFollows(itemUid);
}

/** After a merge the kept memory counts, even when the other one had replaced it. */
export function replaceByMerge(db: VaultDB, keptUid: string, mergedUid: string): void {
  db.delete(memoryLinks)
    .where(and(REPLACES, eq(memoryLinks.sourceItemId, keptUid), eq(memoryLinks.targetItemId, mergedUid)))
    .run();
  insertLink(db, keptUid, mergedUid, now());
  fileFollows(keptUid);

  const { contradicted } = readReplacements(db);
  if (contradicted.length === 0) return;
  db.delete(memoryLinks).where(inArray(memoryLinks.id, contradicted.map(({ id }) => id))).run();
  for (const { newer } of contradicted) fileFollows(newer.itemUid);
}

/**
 * Before memories are deleted: what replaced them now replaces what they had
 * replaced. Returns the memories whose files change with this.
 */
export function closeGaps(db: VaultDB, deleted: string[]): string[] {
  const changed = new Set<string>();
  for (const itemUid of deleted) {
    const linksWhere = (side: typeof memoryLinks.sourceItemId | typeof memoryLinks.targetItemId) =>
      db.select().from(memoryLinks).where(and(REPLACES, eq(side, itemUid))).all();
    for (const { sourceItemId: newerUid } of linksWhere(memoryLinks.targetItemId)) {
      changed.add(newerUid);
      const linked = new Set(listSupersedes(db, newerUid));
      for (const { targetItemId: olderUid, createdAt } of linksWhere(memoryLinks.sourceItemId)) {
        if (olderUid !== newerUid && !linked.has(olderUid)) insertLink(db, newerUid, olderUid, createdAt);
      }
    }
  }
  return [...changed].filter((itemUid) => !deleted.includes(itemUid));
}

function insertLink(db: VaultDB, newerUid: string, olderUid: string, createdAt: string): void {
  db.insert(memoryLinks)
    .values({ sourceItemId: newerUid, targetItemId: olderUid, linkType: 'supersedes', createdAt })
    .run();
}

// ---------------------------------------------------------------------------
// Noticing it
// ---------------------------------------------------------------------------

/**
 * Older memories that say nearly the same, and for a decision, older ones about
 * the same thing. Only whoever saves the new one knows if it replaces them.
 */
export function suggestReplaced(db: VaultDB, item: MemoryItem): MemoryReference[] {
  if (isDiscarded(item)) return [];
  const replacements = readReplacements(db);
  const found = [
    ...findCopies(db, item, { project: item.project, before: item.createdAt }).map((copy) => copy.item),
    ...(item.memoryType === 'decision' ? findSameDecision(db, item) : []),
  ];
  return [...new Map(found.map((older) => [older.itemUid, older])).values()]
    .filter(({ itemUid }) => !replacements.currentOf(itemUid))
    .slice(0, MAX_SUGGESTED)
    .map(toReference);
}

/** Memories that have most of what a text says, the best first. The text may not be saved yet. */
export function findCopies(
  db: VaultDB,
  { title, subject, summary }: Pick<MemoryItem, 'title' | 'subject' | 'summary'>,
  scope: SearchScope,
  limit = MAX_COPIES,
): SimilarMemory[] {
  const hits = searchMemories(db, toSearchWords(title, subject, summary), scope, MAX_COPIES)
    .filter(({ coverage }) => coverage >= CLEAR_MATCH)
    .sort((left, right) => right.coverage - left.coverage)
    .slice(0, limit);
  const coverages = new Map(hits.map(({ itemUid, coverage }) => [itemUid, coverage]));
  return readMemories(db, [...coverages.keys()]).map((item) => ({ item, similarity: coverages.get(item.itemUid)! }));
}

/** Older decisions with a similar title and subject, or the same subject. */
function findSameDecision(db: VaultDB, { title, subject, project, memoryType, createdAt: before }: MemoryItem): MemoryItem[] {
  const hits = searchMemories(db, toSearchWords(title, subject), { project, memoryType, before });
  const shares = new Map(hits.map(({ itemUid, share }) => [itemUid, share]));
  return readMemories(db, [...shares.keys()])
    .filter((older) => shares.get(older.itemUid)! >= CLEAR_MATCH || toSubjectKey(older.subject) === toSubjectKey(subject));
}

function toSubjectKey(subject: string): string {
  return subject.trim().toLowerCase();
}
