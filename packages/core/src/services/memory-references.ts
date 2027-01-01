// ============================================================================
// Vault — Memory References
// Which memories point at which, and how many at each.
// ============================================================================

import { and, eq } from 'drizzle-orm';
import { memoryItems, memoryLinks } from '../database/schema.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

/** From this many references on, a memory counts as one that others rely on. */
export const MANY_REFERENCES = 3;

export interface Reference {
  source: string;
  target: string;
}

/** Links from a memory to the older ones that it replaces. */
export const REPLACES = eq(memoryLinks.linkType, 'supersedes');

/** What a memory says it replaces, as its file has it. */
export function listSupersedes(db: DB, itemUid: string): string[] {
  return db
    .select({ older: memoryLinks.targetItemId })
    .from(memoryLinks)
    .where(and(REPLACES, eq(memoryLinks.sourceItemId, itemUid)))
    .orderBy(memoryLinks.id)
    .all()
    .map(({ older }) => older);
}

/** Every reference, however it was made. */
export function countReferences(db: DB): Map<string, number> {
  return countSources(listReferences(db));
}

export function listReferences(db: DB): Reference[] {
  const links = db
    .select({ source: memoryLinks.sourceItemId, target: memoryLinks.targetItemId })
    .from(memoryLinks)
    .all();
  return [...listRelated(db), ...links];
}

/** Only references an author made, not the ones that older versions added between look-alikes. */
export function countDeclaredReferences(db: DB): Map<string, number> {
  const lookAlikes = new Set(
    db.select().from(memoryLinks).where(eq(memoryLinks.linkType, 'related')).all()
      .flatMap((link) => [
        pairKey(link.sourceItemId, link.targetItemId),
        pairKey(link.targetItemId, link.sourceItemId),
      ]),
  );
  return countSources(listRelated(db).filter(({ source, target }) => !lookAlikes.has(pairKey(source, target))));
}

function pairKey(source: string, target: string): string {
  return `${source} ${target}`;
}

function listRelated(db: DB): Reference[] {
  return db
    .select({ source: memoryItems.itemUid, related: memoryItems.relatedItemIdsJson })
    .from(memoryItems)
    .all()
    .flatMap(({ source, related }) =>
      (JSON.parse(related || '[]') as string[]).map((target) => ({ source, target })));
}

function countSources(references: Reference[]): Map<string, number> {
  const sources = new Map<string, Set<string>>();
  for (const { source, target } of references) {
    if (source === target) continue;
    sources.set(target, (sources.get(target) ?? new Set()).add(source));
  }
  return new Map([...sources].map(([target, found]) => [target, found.size]));
}
