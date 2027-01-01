// ============================================================================
// Vault — Memory File Queue
// Markdown files can't take part in a database transaction. A change that also
// touches files saves here what is left to do, in its own transaction. The work
// runs right after it, and what fails is tried again at every start. Until
// then the record points to where the file really is.
// ============================================================================

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { and, eq, ne } from 'drizzle-orm';
import { getSetting, setSetting } from '../config/settings.js';
import { getRawDatabase } from '../database/connection.js';
import { memoryItems } from '../database/schema.js';
import { shortUidIn, slugify } from '../rules/naming.js';
import { readMemoryFile, updateMemoryFileHeader } from './file.service.js';
import { mapMemoryRow, type MemoryRow } from './memory-record.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

const FILE_JOBS = 'memory_file_jobs';
/** `<vault>/projects/<slug>/<type>/<file>`, where the vault's own path may hold a `projects` folder too. */
const PROJECT_FILE = /^(.*\/projects\/)[^/]+(\/[^/]+\/[^/]+)$/;

/**
 * `follow` moves a memory's file to the folder of its project and updates the
 * file's header. `remove` deletes the file of a memory that no longer exists.
 */
export type FileJob =
  | { kind: 'follow'; itemUid: string }
  | { kind: 'remove'; itemUid: string; path: string };

export interface FileQueueResult {
  moved: number;
  /** Files that weren't there before either. */
  missing: number;
  /** Where the files are that couldn't be changed now. The next start tries again. */
  waiting: string[];
}

export function listFileJobs(db: DB): FileJob[] {
  return (getSetting(db, FILE_JOBS) as FileJob[] | undefined) ?? [];
}

/** Call this inside the transaction that changes the records. */
export function queueFiles(db: DB, jobs: FileJob[]): void {
  if (jobs.length === 0) return;
  const added = new Set(jobs.map(keyOf));
  setSetting(db, FILE_JOBS, [...listFileJobs(db).filter((job) => !added.has(keyOf(job))), ...jobs]);
}

/** Call this after the transaction, with the jobs it queued. */
export function runFileQueue(db: DB, jobs: FileJob[]): FileQueueResult {
  const result: FileQueueResult = { moved: 0, missing: 0, waiting: [] };
  const done = new Set<string>();

  for (const job of jobs) {
    try {
      const outcome = job.kind === 'remove' ? removeFile(db, job) : followRecord(db, job.itemUid);
      if (outcome === 'moved') result.moved += 1;
      if (outcome === 'missing') result.missing += 1;
      done.add(keyOf(job));
    } catch {
      result.waiting.push(currentPath(db, job));
    }
  }

  if (done.size > 0) {
    getRawDatabase()!.transaction(() => {
      setSetting(db, FILE_JOBS, listFileJobs(db).filter((job) => !done.has(keyOf(job))));
    }).immediate();
  }
  return result;
}

function keyOf(job: FileJob): string {
  return job.kind === 'remove' ? `remove ${job.path}` : `follow ${job.itemUid}`;
}

function currentPath(db: DB, job: FileJob): string {
  return job.kind === 'remove' ? job.path : readRow(db, job.itemUid)?.vaultPath ?? '';
}

function readRow(db: DB, itemUid: string): MemoryRow | undefined {
  return db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
}

// ---------------------------------------------------------------------------
// Following a record
// ---------------------------------------------------------------------------

type FollowOutcome = 'done' | 'moved' | 'missing';

function followRecord(db: DB, itemUid: string): FollowOutcome {
  // One transaction, so that a file that can't move leaves the record as it is
  // and two Vault processes don't move the same file.
  const outcome = getRawDatabase()!.transaction(() => moveToProject(db, itemUid)).immediate();

  const row = readRow(db, itemUid);
  if (row?.vaultPath && existsSync(row.vaultPath)) {
    const { project, status, relatedItemIds } = mapMemoryRow(row);
    updateMemoryFileHeader(row.vaultPath, {
      project,
      status,
      related_items: relatedItemIds.length > 0 ? relatedItemIds : undefined,
    });
  }
  return outcome;
}

function moveToProject(db: DB, itemUid: string): FollowOutcome {
  const row = readRow(db, itemUid);
  if (!row?.vaultPath) return 'done';

  const from = row.vaultPath;
  const exists = existsSync(from);
  const wanted = pathInProject(from, row.project);
  if (!wanted) return exists ? 'done' : 'missing';

  const { path, isOwn } = findPlace(db, wanted, itemUid, exists);
  db.update(memoryItems).set({ vaultPath: path }).where(eq(memoryItems.itemUid, itemUid)).run();
  if (!exists) return isOwn ? 'moved' : 'missing';

  mkdirSync(dirname(path), { recursive: true });
  renameSync(from, path);
  return 'moved';
}

/** The same file in the folder of `project`, or null when it is there or lives outside the project folders. */
function pathInProject(path: string, project: string): string | null {
  const normalized = path.replace(/\\/g, '/');
  const wanted = normalized.replace(PROJECT_FILE, (_, before, after) => `${before}${slugify(project)}${after}`);
  return wanted === normalized ? null : wanted;
}

/**
 * A name that no other file or record uses. When the file is gone from its old
 * place, it may already be here: Vault can stop between moving and recording.
 */
function findPlace(
  db: DB,
  wanted: string,
  itemUid: string,
  exists: boolean,
): { path: string; isOwn: boolean } {
  for (let n = 1; ; n += 1) {
    const path = n === 1 ? wanted : numbered(wanted, n);
    if (existsSync(path)) {
      if (!exists && uidInFile(path) === itemUid) return { path, isOwn: true };
    } else if (!isUsedByAnother(db, path, itemUid)) {
      return { path, isOwn: false };
    }
  }
}

/** `2026-01-31-title-ab12cd34.md` → `2026-01-31-title-2-ab12cd34.md`. The ID stays last, where Vault looks for it. */
function numbered(path: string, n: number): string {
  const id = shortUidIn(path);
  return id ? `${path.slice(0, -`${id}.md`.length)}${n}-${id}.md` : path.replace(/\.md$/, `-${n}.md`);
}

function isUsedByAnother(db: DB, path: string, itemUid: string): boolean {
  return Boolean(db
    .select({ id: memoryItems.id })
    .from(memoryItems)
    .where(and(eq(memoryItems.vaultPath, path), ne(memoryItems.itemUid, itemUid)))
    .get());
}

/** The memory a file belongs to, as far as its header can be read. */
function uidInFile(path: string): unknown {
  try {
    return readMemoryFile(path)?.frontmatter.item_uid;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Removing a file
// ---------------------------------------------------------------------------

function removeFile(db: DB, { itemUid, path }: { itemUid: string; path: string }): 'done' {
  if (!existsSync(path)) return 'done';
  const owner = uidInFile(path);
  const isAnothers = (owner !== undefined && owner !== itemUid) || isUsedByAnother(db, path, itemUid);
  if (!isAnothers) rmSync(path);
  return 'done';
}
