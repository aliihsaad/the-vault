// ============================================================================
// Vault — Replaced Files
// Only Vault writes memory files, so a file normally holds its memory's text or
// an earlier version of it. Before anything else is overwritten, it is copied
// to <vault>/backups/replaced-files.
// ============================================================================

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { getOpenVaultRoot } from '../database/connection.js';
import { comparableBody, renderMemoryBody, splitMemoryFile } from './file.service.js';
import { getMemoryVersion, listMemoryVersions } from './memory-history.service.js';
import type { MemoryItem } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

/** Copies `text`, which is in the file at `path`, unless Vault has it. Returns where to. */
export function keepUnknownText(db: VaultDB, item: MemoryItem, path: string, text: string): string | null {
  if (text.trim() === '' || isKnownText(db, item, text)) return null;

  const folder = `${getOpenVaultRoot()}/backups/replaced-files`;
  mkdirSync(folder, { recursive: true });
  // A file that can't be overwritten is tried again at every start. One copy is enough.
  const earlier = readdirSync(folder)
    .filter((name) => name.endsWith(`-${basename(path)}`))
    .find((name) => readFileSync(`${folder}/${name}`, 'utf-8') === text);
  if (earlier) return `${folder}/${earlier}`;

  const moment = new Date().toISOString().replace(/[:.]/g, '-');
  const copy = `${folder}/${moment}-${basename(path)}`;
  writeFileSync(copy, text, 'utf-8');
  return copy;
}

/** Whether a file says what its memory says now, or said once. */
export function isKnownText(db: VaultDB, item: MemoryItem, text: string): boolean {
  const file = splitMemoryFile(text);
  if (!file) return false;

  const body = comparableBody(file.body);
  return body === comparableBody(renderMemoryBody(item))
    || listMemoryVersions(db, item.itemUid).some(({ versionId }) =>
      comparableBody(renderMemoryBody(getMemoryVersion(db, item.itemUid, versionId)!.text)) === body);
}
