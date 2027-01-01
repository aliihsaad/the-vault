// ============================================================================
// Vault — Automatic Database Backups
// One verified copy of the registry database per day, in <vault>/backups/auto.
// Several Vault processes can run at once; a partial file marks the one at work.
// ============================================================================

import { closeSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { getDatabasePath } from '../config/vault-root.js';
import { openSqlite } from '../database/connection.js';
import { rebuildSearchIndex } from '../database/search-index.js';
import type Database from 'better-sqlite3';

const DAILY_BACKUPS = 7;
const WEEKLY_BACKUPS = 4;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A partial file this old was left behind by a process that was stopped. */
const ABANDONED_AFTER_MS = 60 * 60 * 1000;
const MERGE_BACKUPS = 5;
const MERGE_BACKUP_NAME = /^before-merge-.*\.db$/;
const BACKUP_NAME = /^vault-(\d{4}-\d{2}-\d{2})\.db$/;

/**
 * Create today's backup unless it exists or another process is writing it.
 * Returns the path of the new backup, or null when there was nothing to do.
 * Older backups are only removed after the new one passed its check.
 */
export async function backupDatabaseIfDue(
  vaultRoot: string,
  now: Date = new Date(),
): Promise<string | null> {
  const folder = join(vaultRoot, 'backups', 'auto');
  const target = join(folder, `vault-${now.toISOString().slice(0, 10)}.db`);
  const partial = `${target}.partial`;

  mkdirSync(folder, { recursive: true });
  const source = getDatabasePath(vaultRoot);
  if (existsSync(target) || !claimPartialFile(partial, source)) {
    return null;
  }

  try {
    await copyDatabase(source, partial);
    verifyBackup(partial);
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }

  for (const name of selectExpiredBackups(readdirSync(folder))) {
    rmSync(join(folder, name), { force: true });
  }
  return target;
}

/**
 * Copy the database right before projects are merged, to <vault>/backups/merges.
 * The newest five are kept. Returns the path of the copy.
 */
export function backupBeforeMerge(vaultRoot: string): string {
  const folder = join(vaultRoot, 'backups', 'merges');
  mkdirSync(folder, { recursive: true });
  const target = unusedMergeBackup(folder);
  const partial = `${target}.partial`;

  const source = openSqlite(getDatabasePath(vaultRoot));
  try {
    source.prepare('VACUUM INTO ?').run(partial);
    verifyBackup(partial);
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  } finally {
    source.close();
  }

  const older = readdirSync(folder).filter((name) => MERGE_BACKUP_NAME.test(name)).sort().slice(0, -MERGE_BACKUPS);
  for (const name of older) rmSync(join(folder, name), { force: true });
  return target;
}

/** Named after the moment, so that sorting by name sorts by age. */
function unusedMergeBackup(folder: string): string {
  for (let moment = Date.now(); ; moment += 1) {
    const path = join(folder, `before-merge-${new Date(moment).toISOString().replace(/[:.]/g, '-')}.db`);
    if (!existsSync(path)) return path;
  }
}

/**
 * Pick the backups to delete: all but the newest 7 and, for the 4 weeks before
 * those, the newest one of each week. Other files are never selected.
 */
export function selectExpiredBackups(names: string[]): string[] {
  const older = names.filter((name) => BACKUP_NAME.test(name)).sort().reverse().slice(DAILY_BACKUPS);
  const weeks = new Set<number>();

  return older.filter((name) => {
    const week = Math.floor(Date.parse(BACKUP_NAME.exec(name)![1]!) / DAY_MS / 7);
    if (weeks.has(week) || weeks.size >= WEEKLY_BACKUPS) {
      return true;
    }
    weeks.add(week);
    return false;
  });
}

/** Create the partial file, or return false if another process holds it. */
function claimPartialFile(partial: string, source: string): boolean {
  if (createPartialFile(partial)) return true;
  if (!isAbandoned(partial)) return false;

  // Several processes can get here at once. The database's write lock lets them
  // through one by one, so that none removes the file another has just created.
  const connection = openSqlite(source);
  try {
    return connection.transaction(() => {
      if (!isAbandoned(partial)) return false;
      rmSync(partial, { force: true });
      return createPartialFile(partial);
    }).immediate();
  } finally {
    connection.close();
  }
}

function isAbandoned(partial: string): boolean {
  const file = statSync(partial, { throwIfNoEntry: false });
  return file !== undefined && Date.now() - file.mtimeMs > ABANDONED_AFTER_MS;
}

function createPartialFile(partial: string): boolean {
  try {
    closeSync(openSync(partial, 'wx'));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return false;
    }
    throw error;
  }
}

/**
 * Copy the database while other processes use it. SQLite restarts a backup
 * whenever another connection writes, so on a busy vault it would never end.
 * An open read transaction pins one snapshot, and in WAL mode blocks no writer.
 */
async function copyDatabase(source: string, destination: string): Promise<void> {
  const connection = openSqlite(source);
  try {
    connection.exec('BEGIN; SELECT 1 FROM sqlite_master;');
    await connection.backup(destination);
  } finally {
    connection.close();
  }
}

/** Check the copy, and turn off WAL so that it stays a single file. */
function verifyBackup(path: string): void {
  const copy = openSqlite(path);
  try {
    copy.pragma('journal_mode = DELETE');
    const result = check(copy);
    if (result !== 'ok' && !canRepairIndex(copy)) {
      throw new Error(`the copy failed its integrity check: ${result}`);
    }
  } finally {
    copy.close();
  }
}

function check(copy: Database.Database): string {
  return String(copy.pragma('quick_check(1)', { simple: true }));
}

/** The search index can be built again from the memories, so damage to it alone must not cost a backup. */
function canRepairIndex(copy: Database.Database): boolean {
  try {
    rebuildSearchIndex(copy);
    return check(copy) === 'ok';
  } catch {
    return false;
  }
}
