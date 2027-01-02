// ============================================================================
// Vault — Pre-Migration Backup
// A copy of the database from just before Vault changes what an older version
// wrote. It is made once for each such change, and stays.
// ============================================================================

import { existsSync, renameSync, rmSync } from 'node:fs';
import { API_KEY_SETTINGS, deleteSettings } from '../config/settings.js';
import { getRawDatabase, openSqlite } from './connection.js';

/**
 * Copy the open database, unless it was copied for this change before. Returns
 * where the copy is. It has no API keys: Vault removes them, and a copy that
 * stays for good must not keep them.
 */
export function backUpBefore(change: string, dbPath: string): string {
  const backupPath = `${dbPath}.${change}.pre-migration.bak`;
  if (existsSync(backupPath)) return backupPath;

  const partial = `${backupPath}.${process.pid}.partial`;
  try {
    getRawDatabase()!.prepare('VACUUM INTO ?').run(partial);
    removeKeys(partial);
    // Another process may have finished its copy, and its change, meanwhile.
    if (!existsSync(backupPath)) renameSync(partial, backupPath);
  } finally {
    rmSync(partial, { force: true });
  }
  return backupPath;
}

function removeKeys(path: string): void {
  const copy = openSqlite(path);
  try {
    copy.pragma('secure_delete = ON');
    deleteSettings(copy, API_KEY_SETTINGS);
  } finally {
    copy.close();
  }
}
