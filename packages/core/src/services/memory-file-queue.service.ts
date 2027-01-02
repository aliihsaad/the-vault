// ============================================================================
// Vault — Memory File Queue
// Markdown files can't take part in a database transaction. A change saves here
// what is left to do for its files, in its own transaction. The work runs right
// after it, and what fails is tried again at every start. Until then the record
// points to where the file really is.
// ============================================================================

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { and, eq, ne, sql } from 'drizzle-orm';
import { getSetting, setSetting } from '../config/settings.js';
import { getRawDatabase } from '../database/connection.js';
import { memoryItems } from '../database/schema.js';
import { shortUidIn } from '../rules/naming.js';
import { renderMemoryFile, replaceFile, splitMemoryFile } from './file.service.js';
import { locateMemoryFile, placeOfMemory } from './memory-path.js';
import { mapMemoryRow, type MemoryRow } from './memory-record.js';
import { listSupersedes } from './memory-references.js';
import { keepUnknownText } from './replaced-files.js';
import type { MemoryItem } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

const FILE_JOBS = 'memory_file_jobs';

/**
 * `write` brings a memory's file to its place and makes it say what the record
 * says. `remove` deletes the file of a memory that no longer exists.
 */
export type FileJob =
  | { kind: 'write'; itemUid: string }
  | { kind: 'remove'; itemUid: string; path: string };

export interface FileQueueResult {
  moved: number;
  /** Files that were gone. They are there again now. */
  missing: number;
  /** Copies of files with text that Vault didn't know, made before they were overwritten. */
  setAside: string[];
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

/** Call this after the transaction, with the jobs it queued. Never throws. */
export function runFileQueue(db: DB, jobs: FileJob[]): FileQueueResult {
  const result: FileQueueResult = { moved: 0, missing: 0, setAside: [], waiting: [] };
  const done = new Set<string>();

  for (const job of jobs) {
    try {
      if (job.kind === 'remove') {
        removeFile(db, job);
      } else {
        const { outcome, copy } = writeFile(db, job.itemUid);
        if (outcome === 'moved') result.moved += 1;
        if (outcome === 'missing') result.missing += 1;
        if (copy) result.setAside.push(copy);
      }
      done.add(keyOf(job));
    } catch {
      result.waiting.push(currentPath(db, job));
    }
  }

  try {
    if (done.size > 0) {
      getRawDatabase()!.transaction(() => {
        setSetting(db, FILE_JOBS, listFileJobs(db).filter((job) => !done.has(keyOf(job))));
      }).immediate();
    }
  } catch {
    // The jobs stay on the list, and doing them once more changes nothing.
  }
  return result;
}

function keyOf(job: FileJob): string {
  return job.kind === 'remove' ? `remove ${job.path}` : `write ${job.itemUid}`;
}

function currentPath(db: DB, job: FileJob): string {
  if (job.kind === 'remove') return locateMemoryFile(job.path);
  try {
    const stored = readRow(db, job.itemUid)?.vaultPath;
    return stored ? locateMemoryFile(stored) : '';
  } catch {
    return '';
  }
}

function readRow(db: DB, itemUid: string): MemoryRow | undefined {
  return db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
}

// ---------------------------------------------------------------------------
// Writing a file
// ---------------------------------------------------------------------------

interface Written {
  outcome: 'done' | 'moved' | 'missing';
  /** Where the text went that was in the file before, when Vault didn't know it. */
  copy: string | null;
}

/**
 * Holds the write lock until the file is there, so that two Vault processes
 * don't write the same file, and the later one writes what the record says by
 * then. The text comes first and the move last: whatever fails, the record
 * still points to the file.
 */
function writeFile(db: DB, itemUid: string): Written {
  return getRawDatabase()!.transaction((): Written => {
    const row = readRow(db, itemUid);
    if (!row) return { outcome: 'done', copy: null };
    const item = mapMemoryRow(row);

    const isMine = item.vaultPath !== null && !isFileOfAnother(db, item.vaultPath, itemUid);
    const from = isMine && existsSync(item.vaultPath!) ? item.vaultPath : null;
    const wanted = placeOfMemory(item);
    const { path, isOwn } = isMine && wanted === item.vaultPath
      ? { path: wanted, isOwn: from !== null }
      : findPlace(db, wanted, itemUid, from !== null);

    const copy = writeText(db, item, from ?? path);
    if (row.vaultPath !== path) {
      db.update(memoryItems).set({ vaultPath: path }).where(eq(memoryItems.itemUid, itemUid)).run();
    }
    if (from && from !== path) {
      mkdirSync(dirname(path), { recursive: true });
      renameSync(from, path);
    }
    const outcome = !from && !isOwn ? 'missing' : path === item.vaultPath ? 'done' : 'moved';
    return { outcome, copy };
  }).immediate();
}

function writeText(db: DB, item: MemoryItem, path: string): string | null {
  const text = renderMemoryFile(item, listSupersedes(db, item.itemUid));
  const before = existsSync(path) ? readFileSync(path, 'utf-8') : null;
  if (before === text) return null;
  const copy = before === null ? null : keepUnknownText(db, item, path, before);
  replaceFile(path, text);
  return copy;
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

/** Looks by file name first, because a stored path can be from another computer. */
function isUsedByAnother(db: DB, path: string, itemUid: string): boolean {
  return db
    .select({ vaultPath: memoryItems.vaultPath })
    .from(memoryItems)
    .where(and(sql`instr(${memoryItems.vaultPath}, ${basename(path)}) > 0`, ne(memoryItems.itemUid, itemUid)))
    .all()
    .some(({ vaultPath }) => locateMemoryFile(vaultPath!) === path);
}

/** Two records can name the same file. It belongs to the one in its header. */
function isFileOfAnother(db: DB, path: string, itemUid: string): boolean {
  const owner = uidInFile(path);
  if (typeof owner !== 'string' || owner === itemUid) return false;
  const stored = readRow(db, owner)?.vaultPath;
  return Boolean(stored) && locateMemoryFile(stored!) === path;
}

/** The memory a file belongs to, as far as its header can be read. */
function uidInFile(path: string): unknown {
  try {
    return splitMemoryFile(readFileSync(path, 'utf-8'))?.header.item_uid;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Removing a file
// ---------------------------------------------------------------------------

function removeFile(db: DB, { itemUid, path: stored }: { itemUid: string; path: string }): void {
  const path = locateMemoryFile(stored);
  if (!existsSync(path)) return;
  const owner = uidInFile(path);
  const isAnothers = (owner !== undefined && owner !== itemUid) || isUsedByAnother(db, path, itemUid);
  if (!isAnothers) rmSync(path);
}
