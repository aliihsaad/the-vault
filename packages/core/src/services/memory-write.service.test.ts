// ============================================================================
// Vault — Memory Write Tests
// "Saved" means saved, and "failed" means nothing happened. Files follow.
// ============================================================================

import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import { renderMemoryFile } from './file.service.js';
import { listSupersedes } from './memory-references.js';
import { listMemoryVersions } from './memory-history.service.js';
import type { MemoryItem } from '../types/index.js';

let root: string;
let vault: Vault;
let uid: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-write-'));
  open();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Shop', canonicalRoot: root });
  uid = save('Zebra migration').item.itemUid;
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function open(): void {
  vault = new Vault(root);
  vault.initialize();
  getRawDatabase()!.pragma('busy_timeout = 20');
}

function save(title: string) {
  return vault.saveMemory({
    title, project: 'Shop', memoryType: 'decision', subject: title, summary: 'Summary', content: 'Details.',
    nextSteps: ['Deploy'],
  });
}

const db = () => getDatabase(join(root, 'registry', 'vault.db'));
const all = (sql: string) => getRawDatabase()!.prepare(sql).all();
const read = (itemUid: string) => vault.getMemoryDetail(itemUid, { countUse: false })!;

const CHANGES: Array<[string, () => { filePending: boolean }]> = [
  ['saving', () => save('Yak')],
  ['editing', () => vault.updateMemory(uid, { summary: 'New summary.', priority: 'high' })!],
  ['renaming', () => vault.updateMemory(uid, { title: 'Yak' })!],
  ['closing a loop', () => vault.resolveLoop({ itemUid: uid, outcome: 'fixed', resolutionNote: 'Deployed.' })!],
  ['promoting', () => vault.promoteMemory(uid)!],
  ['archiving', () => vault.archiveMemory(uid)!],
  ['marking stale', () => vault.markMemoryStale(uid)!],
];

/** Every record and every file, to see that nothing changed. */
function snapshot() {
  const files = (readdirSync(join(root, 'projects'), { recursive: true }) as string[])
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => [name, readFileSync(join(root, 'projects', name), 'utf-8')]);
  const tables = ['memory_items', 'memory_versions', 'activity_logs', 'tags', "settings WHERE key = 'memory_file_jobs'"];
  return { files, tables: tables.map((table) => all(`SELECT * FROM ${table}`)) };
}

function expectFilesInStep(): void {
  for (const { item_uid: itemUid } of all('SELECT item_uid FROM memory_items') as Array<{ item_uid: string }>) {
    const item: MemoryItem = read(itemUid);
    expect(readFileSync(item.vaultPath!, 'utf-8')).toBe(renderMemoryFile(item, listSupersedes(getDatabase(join(root, 'registry', 'vault.db')), item.itemUid)));
  }
  expect(vault.getSetting('memory_file_jobs') ?? []).toEqual([]);
}

describe.each(CHANGES)('%s', (_, change) => {
  it('leaves the file in step with the record', () => {
    expect(change().filePending).toBe(false);
    expectFilesInStep();
  });

  it('changes nothing when the database is busy', () => {
    const before = snapshot();
    const other = new Database(join(root, 'registry', 'vault.db'));
    other.exec('BEGIN IMMEDIATE');

    expect(change).toThrow(/locked/);

    other.exec('ROLLBACK');
    other.close();
    expect(snapshot()).toEqual(before);
  });

  it('changes nothing when its last step in the database fails', () => {
    const before = snapshot();
    getRawDatabase()!.exec("CREATE TEMP TRIGGER boom BEFORE INSERT ON main.activity_logs BEGIN SELECT RAISE(ABORT, 'boom'); END");

    expect(change).toThrow(/boom/);

    getRawDatabase()!.exec('DROP TRIGGER boom');
    expect(snapshot()).toEqual(before);
  });

  it('counts when only the log file can not be written', () => {
    rmSync(join(root, 'logs'), { recursive: true });
    writeFileSync(join(root, 'logs'), 'in the way');

    expect(change().filePending).toBe(false);
    expectFilesInStep();
  });

  it('counts when the memory file can not be written, and the next start writes it', async () => {
    const before = all('SELECT item_uid, updated_at, title FROM memory_items');
    // Vault writes a new file first and then swaps it in. This keeps it from writing one.
    const folders = ['decisions', 'archive'].map((name) => join(root, 'projects', 'shop', name));
    const inTheWay = folders.flatMap((folder) => blockWriting(folder));

    expect(change().filePending).toBe(true);
    expect(all('SELECT item_uid, updated_at, title FROM memory_items')).not.toEqual(before);

    inTheWay.forEach((restore) => restore());
    vault.reset();
    open();
    await vi.waitFor(() => expectFilesInStep());
  });
});

/** Makes `folder` a place where no file can be created or replaced, on every system. */
function blockWriting(folder: string): Array<() => void> {
  const kept = readdirSync(folder).map((name) => [name, readFileSync(join(folder, name), 'utf-8')] as const);
  rmSync(folder, { recursive: true });
  writeFileSync(folder, 'in the way');
  return [() => {
    rmSync(folder);
    mkdirSync(folder);
    for (const [name, text] of kept) writeFileSync(join(folder, name), text);
  }];
}

describe('the file', () => {
  it('is never half written', () => {
    vault.updateMemory(uid, { summary: 'New summary.' });
    expect(readdirSync(join(root, 'projects', 'shop', 'decisions')).filter((name) => !name.endsWith('.md'))).toEqual([]);
  });

  it('says how a loop was closed', () => {
    const closed = vault.resolveLoop({ itemUid: uid, outcome: 'wont_fix' })!;
    expect(readFileSync(closed.vaultPath!, 'utf-8')).toMatch(/^outcome: wont_fix$/m);
  });
});

describe('who changed it', () => {
  it('is in the log and on the version', () => {
    vault.updateMemory(uid, { summary: 'New summary.' }, 'codex');
    expect(listMemoryVersions(db(), uid)[0]).toMatchObject({ replacedBy: 'codex', changed: ['summary'] });
    expect(vault.getRecentLogs(1)[0]).toMatchObject({ sourceClient: 'codex', actionType: 'update', targetItemId: uid });
  });

  it('is Vault itself when nobody is named', () => {
    vault.updateMemory(uid, { summary: 'New summary.' });
    expect(listMemoryVersions(db(), uid)[0]).toMatchObject({ replacedBy: 'system' });
  });

  it.each([
    ['updateMemory', () => vault.updateMemory(uid, { title: 'Yak' }, 'codex')],
    ['promoteMemory', () => vault.promoteMemory(uid, 'codex')],
    ['archiveMemory', () => vault.archiveMemory(uid, 'codex')],
    ['resolveLoop', () => vault.resolveLoop({ itemUid: uid, outcome: 'fixed' }, 'codex')],
  ])('is logged by %s', (__, change) => {
    change();
    expect(vault.getRecentLogs(1)[0]).toMatchObject({ sourceClient: 'codex', targetItemId: uid, project: 'Shop' });
  });
});

describe('the log', () => {
  it('says what status, priority and outcome were before and after', () => {
    vault.updateMemory(uid, { priority: 'high', summary: 'New summary.' });
    expect(vault.getRecentLogs(1)[0]!.metadata).toEqual({ changes: { priority: { from: 'normal', to: 'high' } } });

    vault.resolveLoop({ itemUid: uid, outcome: 'fixed' });
    expect(vault.getRecentLogs(1)[0]!.metadata).toMatchObject({
      changes: { status: { from: 'active', to: 'resolved' }, outcome: { from: null, to: 'fixed' } },
    });
  });
});

describe('a write inside a write', () => {
  it('joins it: merging two memories happens completely or not at all', () => {
    const other = save('Yak').item.itemUid;
    const before = snapshot();
    getRawDatabase()!.exec(`CREATE TEMP TRIGGER boom BEFORE INSERT ON main.activity_logs
      WHEN NEW.message LIKE 'Merged memory%' BEGIN SELECT RAISE(ABORT, 'boom'); END`);

    expect(() => vault.mergeMemoryItems(uid, other)).toThrow(/boom/);

    getRawDatabase()!.exec('DROP TRIGGER boom');
    expect(snapshot()).toEqual(before);
    vault.mergeMemoryItems(uid, other);
    expect(read(other).status).toBe('archived');
    expectFilesInStep();
  });
});

it('waits for the disk, so that what was reported as saved survives a power cut', () => {
  const FULL = 2;
  expect(getRawDatabase()!.pragma('synchronous', { simple: true })).toBe(FULL);
  expect(existsSync(join(root, 'registry', 'vault.db'))).toBe(true);
});
