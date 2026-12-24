import Database from 'better-sqlite3';
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openSqlite } from '../database/connection.js';
import { Vault } from '../vault.js';
import { backupDatabaseIfDue, selectExpiredBackups } from './backup.service.js';

const TODAY = new Date('2026-12-24T10:00:00.000Z');
const TODAY_FILE = 'vault-2026-12-24.db';

describe('database backups', () => {
  let root: string;
  let folder: string;
  let vault: Vault;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-backup-'));
    folder = join(root, 'backups', 'auto');
    vault = new Vault(root);
    vault.initialize();
  });

  afterEach(() => {
    vault.reset();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  function saveMemory(title: string, content = 'content') {
    return vault.saveMemory({
      title, content, project: 'Backups', memoryType: 'reference', subject: 'backup', summary: 'summary', sourceApp: 'codex',
    });
  }

  function open(path: string): Database.Database {
    const nativeBinding = process.env.VAULT_BETTER_SQLITE3_NATIVE_BINDING?.trim();
    return new Database(path, { readonly: true, ...(nativeBinding ? { nativeBinding } : {}) });
  }

  it('writes one complete database file for the day', async () => {
    saveMemory('Recently saved memory');

    const path = await backupDatabaseIfDue(root, TODAY);

    expect(path).toBe(join(folder, TODAY_FILE));
    expect(readdirSync(folder)).toEqual([TODAY_FILE]);
    const copy = open(path!);
    expect(copy.prepare('SELECT title FROM memory_items').all()).toEqual([{ title: 'Recently saved memory' }]);
    copy.close();
  });

  it('does nothing when the day already has a backup', async () => {
    await backupDatabaseIfDue(root, TODAY);
    const before = readFileSync(join(folder, TODAY_FILE));
    saveMemory('Saved later that day');

    expect(await backupDatabaseIfDue(root, TODAY)).toBeNull();
    expect(readFileSync(join(folder, TODAY_FILE)).equals(before)).toBe(true);
  });

  it('leaves a backup alone that another process is writing', async () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${TODAY_FILE}.partial`), 'in progress');

    expect(await backupDatabaseIfDue(root, TODAY)).toBeNull();
    expect(readFileSync(join(folder, `${TODAY_FILE}.partial`), 'utf8')).toBe('in progress');
  });

  it('replaces a partial backup whose process died', async () => {
    mkdirSync(folder, { recursive: true });
    const partial = join(folder, `${TODAY_FILE}.partial`);
    writeFileSync(partial, 'abandoned');
    const twoHoursAgo = Date.now() / 1000 - 2 * 60 * 60;
    utimesSync(partial, twoHoursAgo, twoHoursAgo);

    expect(await backupDatabaseIfDue(root, TODAY)).toBe(join(folder, TODAY_FILE));
    expect(readdirSync(folder)).toEqual([TODAY_FILE]);
  });

  it('lets only one process replace a partial backup whose process died', async () => {
    mkdirSync(folder, { recursive: true });
    const partial = join(folder, `${TODAY_FILE}.partial`);
    writeFileSync(partial, 'abandoned');
    const twoHoursAgo = Date.now() / 1000 - 2 * 60 * 60;
    utimesSync(partial, twoHoursAgo, twoHoursAgo);

    // Stands in for the other process: it is replacing the file right now.
    const other = new Worker(`
      const { workerData, parentPort } = require('node:worker_threads');
      const { rmSync, writeFileSync } = require('node:fs');
      const Database = require(workerData.driver);
      const db = new Database(workerData.database, workerData.options);
      db.exec('BEGIN IMMEDIATE');
      parentPort.postMessage('claiming');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
      rmSync(workerData.partial, { force: true });
      writeFileSync(workerData.partial, 'the other process');
      db.exec('COMMIT');
      db.close();
    `, {
      eval: true,
      workerData: {
        driver: createRequire(import.meta.url).resolve('better-sqlite3'),
        database: join(root, 'registry', 'vault.db'),
        options: { nativeBinding: process.env.VAULT_BETTER_SQLITE3_NATIVE_BINDING?.trim() || undefined },
        partial,
      },
    });
    const finished = once(other, 'exit');
    await once(other, 'message');

    expect(await backupDatabaseIfDue(root, TODAY)).toBeNull();
    await finished;
    expect(readFileSync(partial, 'utf8')).toBe('the other process');
  });

  it('finishes while another process keeps writing', async () => {
    saveMemory('Large memory', 'x'.repeat(2_000_000));
    const otherProcess = openSqlite(join(root, 'registry', 'vault.db'));
    const write = otherProcess.prepare("UPDATE projects SET description = 'write ' || ?");
    let writes = 0;
    let writing = true;
    const keepWriting = () => {
      if (!writing) return;
      write.run(writes += 1);
      setImmediate(keepWriting);
    };
    keepWriting();

    try {
      const path = await backupDatabaseIfDue(root, TODAY);
      expect(path).toBe(join(folder, TODAY_FILE));
      expect(writes).toBeGreaterThan(5);
    } finally {
      writing = false;
      otherProcess.close();
    }
  }, 5_000);

  it('rejects a damaged database and keeps the older backups', async () => {
    mkdirSync(folder, { recursive: true });
    const older = Array.from({ length: 20 }, (_, i) => `vault-2026-11-${String(i + 1).padStart(2, '0')}.db`);
    for (const name of older) writeFileSync(join(folder, name), 'older backup');
    saveMemory('Large memory', 'x'.repeat(200_000));
    vault.reset();
    breakOverflowChain(join(root, 'registry', 'vault.db'));
    vault = new Vault(root);
    vault.initialize();

    await expect(backupDatabaseIfDue(root, TODAY)).rejects.toThrow('integrity check');
    expect(readdirSync(folder)).toEqual(older);
  });

  it('runs on its own after start-up and reports what it wrote', async () => {
    const lines: string[] = [];
    vault.startAutomaticBackups((line) => lines.push(line), { firstCheckMs: 10, intervalMs: 60_000 });

    await vi.waitFor(() => expect(lines.some((line) => line.startsWith('database backed up to '))).toBe(true));
    expect(readdirSync(folder)).toHaveLength(1);
  });

  it('records a failed backup in the activity log', async () => {
    mkdirSync(join(root, 'backups'), { recursive: true });
    writeFileSync(folder, 'a file where the backup folder belongs');
    const lines: string[] = [];
    vault.startAutomaticBackups((line) => lines.push(line), { firstCheckMs: 10, intervalMs: 60_000 });

    await vi.waitFor(() => expect(lines.some((line) => line.startsWith('database backup failed: '))).toBe(true));
    expect(vault.getRecentLogs(5, { actionType: 'error' })[0]?.message).toContain('database backup failed: ');
  });

  it('stops checking once the vault is closed', async () => {
    const lines: string[] = [];
    vault.startAutomaticBackups((line) => lines.push(line), { firstCheckMs: 20, intervalMs: 20 });
    vault.close();
    lines.length = 0;

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(lines).toEqual([]);
  });
});

describe('selectExpiredBackups', () => {
  const day = (offset: number) => `vault-${new Date(TODAY.getTime() - offset * 86_400_000).toISOString().slice(0, 10)}.db`;

  it('keeps the newest 7 plus one for each of the 4 weeks before them', () => {
    const all = Array.from({ length: 60 }, (_, i) => day(i));
    const expired = new Set(selectExpiredBackups(all));
    const kept = all.filter((name) => !expired.has(name));

    expect(kept.slice(0, 7)).toEqual(all.slice(0, 7));
    expect(kept).toHaveLength(11);
    const olderDays = kept.slice(7).map((name) => all.indexOf(name));
    expect(olderDays.slice(1).map((value, i) => value - olderDays[i]!).slice(1)).toEqual([7, 7]);
  });

  it('keeps weekly copies when it runs every day', () => {
    let files: string[] = [];
    for (let offset = 60; offset >= 0; offset -= 1) {
      files.push(day(offset));
      const expired = new Set(selectExpiredBackups(files));
      files = files.filter((name) => !expired.has(name));
    }

    expect(files).toHaveLength(11);
    expect(files[0]! <= day(22)).toBe(true); // at least three weeks back
  });

  it('never selects files it did not create', () => {
    const manual = ['pre-summary-restore-20261009.db', 'vault-2026-01-01.db.bak', 'vault-old.db', 'notes.md'];
    expect(selectExpiredBackups([...manual, ...Array.from({ length: 60 }, (_, i) => day(i))]))
      .not.toEqual(expect.arrayContaining([expect.stringMatching(/pre-|bak|old|notes/)]));
  });
});

/** Cut a long text value short on disk by ending its page chain early. */
function breakOverflowChain(dbPath: string): void {
  const bytes = readFileSync(dbPath);
  const pageSize = bytes.readUInt16BE(16);
  const filler = Buffer.alloc(pageSize - 4, 'x');
  for (let start = 0; start < bytes.length; start += pageSize) {
    if (bytes.subarray(start + 4, start + pageSize).equals(filler)) {
      const file = openSync(dbPath, 'r+');
      writeSync(file, Buffer.alloc(4), 0, 4, start);
      closeSync(file);
      return;
    }
  }
  throw new Error('No overflow page found');
}
