// ============================================================================
// Vault — Project Lookup
// The one way to turn what a caller typed into a project.
// ============================================================================

import { projects } from '../database/schema.js';
import { slugify } from '../rules/naming.js';
import { closestMatches } from '../utils/closest-match.js';
import { OpenLoopServiceError } from './open-loop-errors.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

export type ProjectRow = typeof projects.$inferSelect;

/**
 * Find a project by its name, its ID, its name in another casing, or its slug,
 * in that order.
 */
export function findProjectRow(db: DB, identifier: string): ProjectRow | null {
  const wanted = identifier.trim();
  const rows = db.select().from(projects).all();
  const folded = wanted.toLowerCase();

  return rows.find((row) => row.name === wanted)
    ?? rows.find((row) => row.projectUid !== null && row.projectUid === wanted)
    ?? rows.find((row) => row.name.toLowerCase() === folded)
    ?? (hasSlug(wanted)
      ? rows.find((row) => hasSlug(row.name) && slugify(row.name) === slugify(wanted))
      : undefined)
    ?? null;
}

/** Like findProjectRow, but an unknown project is an error that names the closest ones. */
export function requireProjectRow(db: DB, identifier: string): ProjectRow {
  const row = findProjectRow(db, identifier);
  if (row) return row;

  throw new OpenLoopServiceError(
    'PROJECT_NOT_FOUND',
    describeUnknownProject(db, identifier),
    { project: identifier, closest: closestProjectNames(db, identifier) },
  );
}

/** `Project not found: "Shpo". Did you mean "Shop"?` */
export function describeUnknownProject(db: DB, identifier: string): string {
  const closest = closestProjectNames(db, identifier).map((name) => `"${name}"`);
  const suggestion = closest.length > 0 ? ` Did you mean ${closest.join(' or ')}?` : '';
  return `Project not found: "${identifier}".${suggestion}`;
}

/** Names a caller may have meant, closest first. */
export function closestProjectNames(db: DB, identifier: string): string[] {
  const names = db.select({ name: projects.name }).from(projects).all().map((row) => row.name);
  return closestMatches(identifier, names);
}

/** Names without Latin letters or digits all share one fallback slug, so it says nothing. */
function hasSlug(name: string): boolean {
  return /[a-z0-9]/i.test(name);
}
